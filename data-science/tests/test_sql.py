"""Runs sql/analytics_schema.sql against a real PostgreSQL and checks that:
- the feature view works on realistic records,
- scoring inside Postgres gives the same result as the Python scorer (and so the app),
- Row Level Security shows each role only what it may see,
- a school's switch turns predictive scoring off, and unapproved models cannot be activated.

Needs psql and a server:  INNOSYS_TEST_PG="-h /tmp -p 5433 -U postgres" python3 -m pytest tests/test_sql.py
"""
from __future__ import annotations

import io
import json
import os
import random
import shlex
import subprocess
import uuid
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import pytest

from innosys_ds.modeling import score

ROOT = Path(__file__).parent.parent
CONN = shlex.split(os.environ.get('INNOSYS_TEST_PG', ''))
pytestmark = pytest.mark.skipif(not CONN, reason='set INNOSYS_TEST_PG to run the SQL tests')
DB = 'innosys_analytics_test'

SCHOOL_A = uuid.UUID(int=1); SCHOOL_B = uuid.UUID(int=2); TEACHER = uuid.UUID(int=99)


def psql(sql: str, db: str = DB) -> str:
    r = subprocess.run(['psql', *CONN, '-d', db, '-v', 'ON_ERROR_STOP=1', '-q', '-At', '-c', sql], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)
    return r.stdout.strip()


def psql_file(path: Path) -> None:
    r = subprocess.run(['psql', *CONN, '-d', DB, '-v', 'ON_ERROR_STOP=1', '-q', '-f', str(path)], capture_output=True, text=True)
    if r.returncode:
        raise RuntimeError(r.stderr)


def q(v) -> str:
    if v is None:
        return 'null'
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return repr(v)
    if isinstance(v, bool):
        return 'true' if v else 'false'
    return "'" + str(v).replace("'", "''") + "'"


def seed_sql() -> str:
    rnd = random.Random(1)
    today = date.today()
    out = []
    ins = lambda table, cols, rows: out.append(f"insert into public.{table} ({', '.join(cols)}) values " + ', '.join('(' + ', '.join(q(v) for v in r) + ')' for r in rows) + ';')

    days = []
    d = today
    while len(days) < 25:
        if d.weekday() < 5:
            days.append(d)
        d -= timedelta(days=1)

    sid = 100
    for school in (SCHOOL_A, SCHOOL_B):
        cur = uuid.uuid4(); prev = uuid.uuid4(); structure = uuid.uuid4()
        ins('periods', ['id', 'school_id', 'name', 'start_date', 'end_date', 'is_current'], [
            (prev, school, 'Marking period 1', today - timedelta(days=120), today - timedelta(days=45), False),
            (cur, school, 'Marking period 2', today - timedelta(days=40), today + timedelta(days=30), True)])
        ins('grading_configs', ['school_id', 'version', 'is_current', 'pass_mark', 'components'], [
            (school, 1, True, 70, json.dumps([{'key': 'classwork', 'weight': 10, 'max_marks': 100}, {'key': 'quizzes', 'weight': 10, 'max_marks': 100},
                                              {'key': 'midterm', 'weight': 20, 'max_marks': 100}, {'key': 'final', 'weight': 60, 'max_marks': 100}]))])
        ins('fee_instalments', ['structure_id', 'due_date', 'percent'], [
            (structure, today - timedelta(days=70), 50), (structure, today - timedelta(days=10), 30), (structure, today + timedelta(days=40), 20)])
        books = {}
        for grade in (7, 8):
            for section in ('A', 'B'):
                for subject in ('Mathematics', 'English', 'Science'):
                    gid = uuid.uuid4(); books[(grade, section, subject)] = gid
                    ins('gradebooks', ['id', 'school_id', 'period_id', 'grade', 'section', 'subject', 'status'],
                        [(gid, school, cur, grade, section, subject, rnd.choice(['submitted', 'approved', 'approved']))])
                tasks = [uuid.uuid4() for _ in range(4)]
                ins('tasks', ['id', 'school_id', 'grade', 'section', 'status', 'closes_at'],
                    [(t, school, grade, section, 'published', (today - timedelta(days=3 + i * 5)).isoformat()) for i, t in enumerate(tasks)])
                for _ in range(12):
                    sid += 1
                    st = uuid.UUID(int=sid)
                    ability = rnd.gauss(0, 1); engaged = rnd.gauss(0, 1); money = rnd.gauss(0, 1)
                    ins('students', ['id', 'school_id', 'student_no', 'grade', 'section', 'gender', 'status'],
                        [(st, school, f'INNO-{sid}', grade, section, rnd.choice('MF'), 'active')])
                    repeats = rnd.random() < 0.1
                    ins('enrollments', ['student_id', 'year_id', 'grade', 'section'],
                        [(st, uuid.uuid4(), grade - 1, section), (st, uuid.uuid4(), grade - 1 if repeats else grade, section)])
                    p_abs = min(0.6, max(0.01, 0.07 - 0.05 * engaged + (0.25 if rnd.random() < 0.1 else 0)))
                    ins('attendance_records', ['school_id', 'student_id', 'date', 'status'],
                        [(school, st, day.isoformat(), 'absent' if rnd.random() < p_abs else 'late' if rnd.random() < 0.06 else 'present') for day in days])
                    lvl = 78 + 9 * ability
                    for subject in ('Mathematics', 'English', 'Science'):
                        m = lambda: round(min(100, max(10, lvl + rnd.gauss(0, 8))))
                        final = m() if rnd.random() < 0.5 else None
                        row = (m(), m(), m(), final)
                        total = round(row[0] * .1 + row[1] * .1 + row[2] * .2 + final * .6, 1) if final is not None else None
                        ins('gradebook_rows', ['gradebook_id', 'student_id', 'classwork', 'quizzes', 'midterm', 'final', 'total'],
                            [(books[(grade, section, subject)], st, *row, total)])
                    if rnd.random() < 0.85:
                        ins('gradesheets', ['student_id', 'period_id', 'average', 'released'], [(st, prev, round(lvl + rnd.gauss(0, 4), 1), True)])
                    for t in tasks:
                        r = rnd.random()
                        if r < 0.75 + 0.1 * engaged:
                            ins('submissions', ['task_id', 'student_id', 'status', 'late'], [(t, st, 'submitted', rnd.random() < 0.1)])
                    if rnd.random() < 0.15:
                        ins('incidents', ['school_id', 'student_id', 'reported_at', 'severity'],
                            [(school, st, (today - timedelta(days=rnd.randint(1, 35))).isoformat(), rnd.choice(['minor', 'moderate', 'serious']))])
                    fa = uuid.uuid4(); charged = 60000; conc = 15000 if rnd.random() < 0.12 else 0
                    ins('fee_accounts', ['id', 'school_id', 'student_id', 'structure_id', 'charged_minor', 'concessions_minor'], [(fa, school, st, structure, charged, conc)])
                    share = max(0.0, min(1.0, 0.85 - 0.3 * money + rnd.gauss(0, 0.15)))
                    if share > 0.05:
                        ins('payments', ['fee_account_id', 'amount_minor', 'status', 'created_at'],
                            [(fa, int((charged - conc) * share * 0.6), 'succeeded', (today - timedelta(days=rnd.randint(5, 80))).isoformat()),
                             (fa, int((charged - conc) * share * 0.4), 'succeeded' if rnd.random() < 0.8 else 'failed', (today - timedelta(days=rnd.randint(1, 30))).isoformat())])
    ins('teacher_assignments', ['school_id', 'staff_id', 'grade', 'section', 'subject', 'is_current'], [(SCHOOL_A, TEACHER, 7, 'A', 'Mathematics', True)])
    return '\n'.join(out)


@pytest.fixture(scope='module')
def db():
    subprocess.run(['dropdb', *CONN, '--if-exists', DB], check=True, capture_output=True)
    subprocess.run(['createdb', *CONN, DB], check=True, capture_output=True)
    psql_file(ROOT / 'sql' / 'core_tables.sql')
    psql_file(ROOT / 'sql' / 'analytics_schema.sql')
    seed = ROOT / 'tests' / '.seed.sql'
    seed.write_text(seed_sql())
    try:
        psql_file(seed)
    finally:
        seed.unlink()
    for mid in ('early_warning', 'dropout', 'fee_default'):
        body = (ROOT / 'models' / f'{mid}.json').read_text()
        psql(f"select analytics.load_model($json${body}$json$::jsonb)")
    psql("""
      do $$ begin if not exists (select 1 from pg_roles where rolname = 'app_user') then create role app_user nologin; end if; end $$;
      grant usage on schema analytics, public to app_user;
      grant select on analytics.student_risk, analytics.current_risk, analytics.model_access, analytics.settings to app_user;
      grant insert on analytics.risk_reviews to app_user;
      grant select on public.students, public.teacher_assignments to app_user;
      grant execute on all functions in schema analytics to app_user;
    """)
    yield
    subprocess.run(['dropdb', *CONN, '--if-exists', DB], capture_output=True)


def as_user(claims: dict, sql: str) -> str:
    return psql(f"set role app_user; select set_config('request.jwt.claims', {q(json.dumps(claims))}, false); {sql}").splitlines()[-1]


def test_feature_view_returns_every_active_student(db):
    assert psql('select count(*) from analytics.student_features') == '96'
    nulls = psql("select count(*) from analytics.student_features where att_rate_20 is null or avg_so_far is null or fee_arrears is null")
    assert nulls == '0'


def test_postgres_scores_match_the_python_scorer(db):
    assert int(psql(f"select analytics.refresh_school('{SCHOOL_A}')")) > 0
    feats = pd.read_csv(io.StringIO(psql(f"copy (select * from analytics.student_features where school_id = '{SCHOOL_A}') to stdout with csv header")))
    risk = pd.read_csv(io.StringIO(psql("copy (select student_id, model_id, probability, band, array_to_string(reasons, '|') as reasons from analytics.student_risk) to stdout with csv header")))
    for mid in ('early_warning', 'dropout', 'fee_default'):
        model = json.loads((ROOT / 'models' / f'{mid}.json').read_text())
        py = score(model, feats).assign(student_id=feats.student_id)
        sq = risk[risk.model_id == mid].set_index('student_id').loc[py.student_id]
        assert (abs(sq.probability.to_numpy() - py.probability.to_numpy()) < 1e-3).all(), mid
        assert (sq.band.to_numpy() == py.band.to_numpy()).all(), mid
        assert [str(r) if isinstance(r, str) else '' for r in sq.reasons] == ['|'.join(r) for r in py.reasons], mid


def test_each_role_sees_only_what_it_may(db):
    psql(f"select analytics.refresh_school('{SCHOOL_A}')")
    base = {'school_id': str(SCHOOL_A)}
    count = lambda role, **kw: int(as_user({**base, 'app_role': role, **kw}, 'select count(*) from analytics.current_risk'))
    models = lambda role, **kw: as_user({**base, 'app_role': role, **kw}, "select string_agg(distinct model_id, ',' order by model_id) from analytics.current_risk")
    assert count('principal') == 48 * 3
    assert models('finance') == 'fee_default'
    assert models('registrar') == 'dropout'
    assert models('counselor') == 'dropout,early_warning'
    assert count('teacher', staff_id=str(TEACHER)) == 12                    # only Grade 7A, early warning only
    assert models('teacher', staff_id=str(TEACHER)) == 'early_warning'
    assert count('student') == 0 and count('parent') == 0
    assert int(as_user({'school_id': str(SCHOOL_B), 'app_role': 'principal'}, 'select count(*) from analytics.current_risk')) == 0


def test_reviews_are_written_as_the_signed_in_staff_member(db):
    st = psql(f"select id from public.students where school_id = '{SCHOOL_A}' and grade = 7 and section = 'A' limit 1")
    claims = {'school_id': str(SCHOOL_A), 'app_role': 'teacher', 'staff_id': str(TEACHER)}
    as_user(claims, f"insert into analytics.risk_reviews (school_id, student_id, model_id, band, action, by_staff, by_role) values ('{SCHOOL_A}', '{st}', 'early_warning', 'high', 'conversation', '{TEACHER}', 'teacher') returning 1")
    with pytest.raises(RuntimeError):   # cannot log a review in someone else's name
        as_user(claims, f"insert into analytics.risk_reviews (school_id, student_id, model_id, band, action, by_staff, by_role) values ('{SCHOOL_A}', '{st}', 'early_warning', 'high', 'conversation', '{uuid.uuid4()}', 'teacher') returning 1")


def test_school_switch_and_release_checks(db):
    psql(f"insert into analytics.settings (school_id, predictive) values ('{SCHOOL_B}', false)")
    assert psql(f"select analytics.refresh_school('{SCHOOL_B}')") == '0'
    bad = json.loads((ROOT / 'models' / 'dropout.json').read_text()) | {'approved_for_use': False, 'version': 'bad'}
    with pytest.raises(RuntimeError, match='release checks'):
        psql(f"select analytics.load_model($json${json.dumps(bad)}$json$::jsonb)")
