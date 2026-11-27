-- InnosysEdu analytics schema (SRS section 9.3)
--
-- Computes the model features from the school's records, scores every active student with
-- the exported models inside Postgres (no separate server needed), and keeps what staff did
-- about each flag. Row Level Security keeps each school's data apart and keeps scores away
-- from students and parents.
--
-- Depends on the core tables listed in sql/core_tables.sql (the backend migrations must
-- provide those columns). Feature definitions mirror data-science/innosys_ds/features.py and
-- src/analytics/features.ts; change all three together.
--
-- Nightly refresh (Supabase pg_cron), outside school hours:
--   select cron.schedule('innosys-risk-refresh', '30 1 * * *', $$select analytics.refresh_all()$$);

create schema if not exists analytics;

-- ---------------------------------------------------------------------------------------
-- Who is asking (Supabase puts school_id and role in the JWT; tests set the same claims)
-- ---------------------------------------------------------------------------------------
create or replace function analytics.claim(name text) returns text
language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> name, '')
$$;

create or replace function analytics.my_school() returns uuid
language sql stable as $$ select nullif(analytics.claim('school_id'), '')::uuid $$;

create or replace function analytics.my_role() returns text
language sql stable as $$ select analytics.claim('app_role') $$;

create or replace function analytics.my_staff_id() returns uuid
language sql stable as $$ select nullif(analytics.claim('staff_id'), '')::uuid $$;

-- Which roles may see which model (mirrors MODEL_ACCESS in src/analytics/index.ts).
create table if not exists analytics.model_access (
  model_id text not null,
  role     text not null,
  primary key (model_id, role)
);
insert into analytics.model_access (model_id, role) values
  ('early_warning', 'principal'), ('early_warning', 'vice_principal'), ('early_warning', 'academic_officer'),
  ('early_warning', 'counselor'), ('early_warning', 'dean'), ('early_warning', 'teacher'),
  ('dropout', 'principal'), ('dropout', 'registrar'), ('dropout', 'counselor'),
  ('fee_default', 'finance'), ('fee_default', 'principal')
on conflict do nothing;

-- ---------------------------------------------------------------------------------------
-- Model registry: the JSON written by data-science/train.py, one row per version
-- ---------------------------------------------------------------------------------------
create table if not exists analytics.models (
  model_id     text        not null,
  version      text        not null,
  definition   jsonb       not null,           -- intercept, features (mean, std, coef, fill), bands, metrics, fairness
  data_source  text        not null,
  approved     boolean     not null,           -- passed baseline and fairness checks at training time
  active       boolean     not null default false,
  loaded_at    timestamptz not null default now(),
  primary key (model_id, version)
);
create unique index if not exists models_one_active on analytics.models (model_id) where active;

create or replace function analytics.load_model(def jsonb) returns void
language plpgsql as $$
begin
  if not (def->>'approved_for_use')::boolean then
    raise exception 'Model % % did not pass its release checks and cannot be activated', def->>'id', def->>'version';
  end if;
  update analytics.models set active = false where model_id = def->>'id' and active;
  insert into analytics.models (model_id, version, definition, data_source, approved, active)
  values (def->>'id', def->>'version', def, def->>'data_source', true, true)
  on conflict (model_id, version) do update set definition = excluded.definition, active = true;
end $$;

-- Each school's switch (SRS 9.4: a school can turn predictive features off).
create table if not exists analytics.settings (
  school_id        uuid primary key,
  predictive       boolean not null default true,
  disabled_models  text[]  not null default '{}',
  updated_by       uuid,
  updated_at       timestamptz not null default now()
);

-- ---------------------------------------------------------------------------------------
-- Features: one row per active student, computed from the live records
-- ---------------------------------------------------------------------------------------
create or replace view analytics.student_features as
with cur_period as (
  select distinct on (school_id) school_id, id as period_id, start_date
  from public.periods
  where start_date <= current_date
  order by school_id, (is_current) desc, start_date desc
),
prev_period as (
  select distinct on (p.school_id) p.school_id, p.id as period_id
  from public.periods p join cur_period c on c.school_id = p.school_id
  where p.end_date < c.start_date
  order by p.school_id, p.end_date desc
),
-- School days = days on which attendance was taken.
school_days as (
  select school_id, date, row_number() over (partition by school_id order by date desc) as rn
  from (select distinct school_id, date from public.attendance_records where date <= current_date) d
),
att as (
  select a.student_id,
         avg((a.status in ('present', 'late'))::int)                                    as att_rate_20,
         avg((a.status in ('present', 'late'))::int) filter (where d.rn <= 10)
           - avg((a.status in ('present', 'late'))::int) filter (where d.rn between 11 and 20) as att_trend,
         avg((a.status = 'late')::int)                                                    as late_rate_20
  from public.attendance_records a
  join school_days d on d.school_id = a.school_id and d.date = a.date and d.rn <= 20
  group by a.student_id
),
cfg as (
  select school_id, pass_mark, components from public.grading_configs where is_current
),
subject_marks as (
  select r.student_id,
         coalesce(r.total, part.so_far) as so_far,
         cfg.pass_mark
  from public.gradebook_rows r
  join public.gradebooks g on g.id = r.gradebook_id and g.status <> 'draft'
  join cur_period cp on cp.period_id = g.period_id
  join cfg on cfg.school_id = g.school_id
  cross join lateral (
    select sum(v / (c->>'max_marks')::numeric * (c->>'weight')::numeric)
             / nullif(sum((c->>'weight')::numeric) filter (where v is not null), 0) * 100 as so_far
    from jsonb_array_elements(cfg.components) c
    cross join lateral (select case c->>'key' when 'classwork' then r.classwork when 'quizzes' then r.quizzes
                                              when 'midterm' then r.midterm when 'final' then r.final end as v) x
  ) part
),
marks as (
  select student_id, avg(so_far) as avg_so_far, avg((so_far < pass_mark)::int) as subjects_below_pass
  from subject_marks where so_far is not null group by student_id
),
work as (
  select st.id as student_id,
         avg((sub.id is null or sub.status = 'in_progress' or sub.late)::int) as missing_work_rate
  from public.students st
  join public.tasks t on t.school_id = st.school_id and t.grade = st.grade and t.section = st.section
                     and t.status <> 'draft' and t.closes_at::date < current_date
  left join public.submissions sub on sub.task_id = t.id and sub.student_id = st.id
  group by st.id
),
prev as (
  select gs.student_id, gs.average as prev_avg
  from public.gradesheets gs join prev_period pp on pp.period_id = gs.period_id
  where gs.released
),
inc as (
  select i.student_id, count(*) as incidents_term, bool_or(i.severity = 'serious')::int as serious_incident
  from public.incidents i join cur_period cp on cp.school_id = i.school_id
  where i.reported_at::date >= cp.start_date
  group by i.student_id
),
paid as (
  select fee_account_id, sum(amount_minor) as paid_minor, max(created_at)::date as last_payment
  from public.payments where status = 'succeeded' group by fee_account_id
),
plan as (
  select fa.student_id, fa.id as fee_account_id,
         greatest(fa.charged_minor - fa.concessions_minor, 0)                   as net_minor,
         fa.concessions_minor,
         i.due_date,
         sum(i.percent) over (partition by fa.id order by i.due_date) / 100.0
           * greatest(fa.charged_minor - fa.concessions_minor, 0)               as cumulative_due
  from public.fee_accounts fa
  join public.fee_instalments i on i.structure_id = fa.structure_id
  where fa.is_current
),
fees as (
  select p.student_id,
         max(p.net_minor)                                                        as net_minor,
         max(p.concessions_minor)                                                as concessions_minor,
         coalesce(max(p.cumulative_due) filter (where p.due_date <= current_date), 0) as due_by_today,
         coalesce(max(pd.paid_minor), 0)                                         as paid_minor,
         count(*) filter (where p.due_date <= current_date and coalesce(pd.paid_minor, 0) < p.cumulative_due - 50) as instalments_missed,
         coalesce(max(pd.last_payment), min(p.due_date) filter (where p.due_date <= current_date)) as since
  from plan p left join paid pd on pd.fee_account_id = p.fee_account_id
  group by p.student_id
),
repeats as (
  select student_id, (count(*) > count(distinct grade))::int as repeated_grade
  from public.enrollments group by student_id
)
select st.school_id, st.id as student_id, st.student_no, st.grade, st.section, st.gender,
       att.att_rate_20::float8, att.att_trend::float8, att.late_rate_20::float8,
       marks.avg_so_far::float8, marks.subjects_below_pass::float8, work.missing_work_rate::float8,
       prev.prev_avg::float8,
       coalesce(inc.incidents_term, 0)::float8                                         as incidents_term,
       coalesce(inc.serious_incident, 0)::float8                                       as serious_incident,
       case when coalesce(fees.net_minor, 0) > 0
            then greatest(fees.due_by_today - fees.paid_minor, 0) / fees.net_minor else 0 end::float8 as fee_arrears,
       coalesce(repeats.repeated_grade, 0)::float8                                     as repeated_grade,
       case when coalesce(fees.due_by_today, 0) > 0
            then least(1.5, fees.paid_minor / fees.due_by_today) else 1 end::float8    as paid_vs_due,
       coalesce(fees.instalments_missed, 0)::float8                                    as instalments_missed,
       case when fees.since is null then 0
            else least(8, greatest(current_date - fees.since, 0) / 30.0) end::float8   as days_since_payment,
       (coalesce(fees.concessions_minor, 0) > 0)::int::float8                          as has_concession
from public.students st
left join att     on att.student_id = st.id
left join marks   on marks.student_id = st.id
left join work    on work.student_id = st.id
left join prev    on prev.student_id = st.id
left join inc     on inc.student_id = st.id
left join fees    on fees.student_id = st.id
left join repeats on repeats.student_id = st.id
where st.status = 'active';

comment on view analytics.student_features is
  'Model features per active student. Same definitions as data-science/innosys_ds/features.py and src/analytics/features.ts.';

-- ---------------------------------------------------------------------------------------
-- Scores and what staff did about them
-- ---------------------------------------------------------------------------------------
create table if not exists analytics.student_risk (
  school_id      uuid        not null,
  student_id     uuid        not null,
  model_id       text        not null,
  model_version  text        not null,
  probability    float8      not null check (probability between 0 and 1),
  band           text        not null check (band in ('high', 'watch', 'low')),
  reasons        text[]      not null default '{}',     -- feature keys, strongest first (max 3)
  scored_on      date        not null default current_date,
  primary key (student_id, model_id, scored_on)
);
create index if not exists student_risk_school_band on analytics.student_risk (school_id, model_id, scored_on desc, band);

create table if not exists analytics.risk_reviews (
  id          uuid        primary key default gen_random_uuid(),
  school_id   uuid        not null,
  student_id  uuid        not null,
  model_id    text        not null,
  band        text        not null,
  action      text        not null check (action in ('conversation', 'referred_counselor', 'contacted_guardian', 'no_action_needed')),
  note        text        not null default '',
  by_staff    uuid        not null,
  by_role     text        not null,
  at          timestamptz not null default now()
);
create index if not exists risk_reviews_student on analytics.risk_reviews (school_id, student_id, at desc);

-- Latest score per student and model, for dashboards.
create or replace view analytics.current_risk with (security_invoker = true) as
select distinct on (student_id, model_id) *
from analytics.student_risk
order by student_id, model_id, scored_on desc;

-- ---------------------------------------------------------------------------------------
-- Scoring inside Postgres: identical arithmetic to src/analytics/model.ts and modeling.score()
-- ---------------------------------------------------------------------------------------
create or replace function analytics.refresh_school(p_school uuid) returns integer
language plpgsql security definer set search_path = analytics, public as $$
declare
  n integer := 0;
  m record;
  s analytics.settings;
begin
  select * into s from analytics.settings where school_id = p_school;
  if found and not s.predictive then
    return 0;
  end if;
  for m in select * from analytics.models where active and approved
           and model_id <> all (coalesce(s.disabled_models, '{}')) loop
    insert into analytics.student_risk (school_id, student_id, model_id, model_version, probability, band, reasons)
    select f.school_id, f.student_id, m.model_id, m.version, sc.p,
           case when sc.p >= (m.definition->'bands'->>'high')::float8 then 'high'
                when sc.p >= (m.definition->'bands'->>'watch')::float8 then 'watch' else 'low' end,
           sc.reasons
    from analytics.student_features f
    cross join lateral (
      select 1 / (1 + exp(-((m.definition->>'intercept')::float8 + sum(c.effect)))) as p,
             coalesce((array_agg(c.key order by c.effect desc) filter (where c.effect > 0.05))[1:3], '{}') as reasons
      from (
        select e->>'key' as key,
               (e->>'coef')::float8
                 * (coalesce((to_jsonb(f) ->> (e->>'key'))::float8, (e->>'fill')::float8) - (e->>'mean')::float8)
                 / (e->>'std')::float8 as effect
        from jsonb_array_elements(m.definition->'features') e
      ) c
    ) sc
    where f.school_id = p_school
    on conflict (student_id, model_id, scored_on) do update
      set probability = excluded.probability, band = excluded.band, reasons = excluded.reasons, model_version = excluded.model_version;
    get diagnostics n = row_count;
  end loop;
  return n;
end $$;

create or replace function analytics.refresh_all() returns void
language plpgsql security definer set search_path = analytics, public as $$
declare sid uuid;
begin
  for sid in select distinct school_id from public.students where status = 'active' loop
    perform analytics.refresh_school(sid);
  end loop;
  -- Keep 400 days of history for trend charts and retraining.
  delete from analytics.student_risk where scored_on < current_date - 400;
end $$;

-- ---------------------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------------------
alter table analytics.student_risk  enable row level security;
alter table analytics.risk_reviews  enable row level security;
alter table analytics.settings      enable row level security;

-- Staff see scores only for their school, only for models their role may use, and teachers only
-- for the class sections they teach. Students and parents have no policy, so they see nothing.
drop policy if exists risk_staff_read on analytics.student_risk;
create policy risk_staff_read on analytics.student_risk for select using (
  school_id = analytics.my_school()
  and exists (select 1 from analytics.model_access a where a.model_id = student_risk.model_id and a.role = analytics.my_role())
  and (
    analytics.my_role() <> 'teacher'
    or exists (
      select 1 from public.students st
      join public.teacher_assignments ta on ta.school_id = st.school_id and ta.grade = st.grade and ta.section = st.section
      where st.id = student_risk.student_id and ta.staff_id = analytics.my_staff_id() and ta.is_current
    )
  )
);

drop policy if exists reviews_staff_read on analytics.risk_reviews;
create policy reviews_staff_read on analytics.risk_reviews for select using (
  school_id = analytics.my_school()
  and exists (select 1 from analytics.model_access a where a.model_id = risk_reviews.model_id and a.role = analytics.my_role())
);
drop policy if exists reviews_staff_write on analytics.risk_reviews;
create policy reviews_staff_write on analytics.risk_reviews for insert with check (
  school_id = analytics.my_school()
  and by_staff = analytics.my_staff_id()
  and by_role = analytics.my_role()
  and exists (select 1 from analytics.model_access a where a.model_id = risk_reviews.model_id and a.role = analytics.my_role())
);

drop policy if exists settings_read on analytics.settings;
create policy settings_read on analytics.settings for select using (school_id = analytics.my_school());
drop policy if exists settings_write on analytics.settings;
create policy settings_write on analytics.settings for all
  using (school_id = analytics.my_school() and analytics.my_role() in ('principal', 'academic_officer'))
  with check (school_id = analytics.my_school() and analytics.my_role() in ('principal', 'academic_officer'));

-- The feature view exposes raw signals; only the scoring job (a security definer function) reads it.
revoke all on analytics.student_features from public;
