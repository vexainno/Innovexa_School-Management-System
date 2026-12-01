-- =====================================================================
-- Storage buckets and object policies.
--
-- All buckets are private (except `branding`, which holds the logo shown
-- on the sign-in page). Clients download through short-lived signed URLs
-- (createSignedUrl, 60–300 s); size and MIME limits are enforced by
-- Storage itself. Path convention: the first folder is the owning record.
--
--   student-documents/{student_id}/…
--   staff-documents/{staff_id}/…
--   report-cards/{student_id}/{academic_year_id}/…
--   assignment-submissions/{task_id}/{student_id}/…   (policies arrive with the assessment module)
--   learning-resources/{subject_id or 'general'}/…
--   school-documents/…
-- =====================================================================

create or replace function private.try_uuid(p text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p::uuid;
exception when invalid_text_representation then
  return null;
end;
$$;
grant execute on function private.try_uuid(text) to authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('student-documents', 'student-documents', false, 10485760,
     array['application/pdf','image/jpeg','image/png','image/webp']),
  ('staff-documents', 'staff-documents', false, 10485760,
     array['application/pdf','image/jpeg','image/png','image/webp']),
  ('assignment-submissions', 'assignment-submissions', false, 26214400,
     array['application/pdf','image/jpeg','image/png','image/webp','text/plain',
           'application/msword',
           'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
           'application/vnd.ms-powerpoint',
           'application/vnd.openxmlformats-officedocument.presentationml.presentation',
           'application/vnd.ms-excel',
           'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('learning-resources', 'learning-resources', false, 52428800,
     array['application/pdf','image/jpeg','image/png','image/webp','text/plain','video/mp4','audio/mpeg',
           'application/msword',
           'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
           'application/vnd.ms-powerpoint',
           'application/vnd.openxmlformats-officedocument.presentationml.presentation']),
  ('school-documents', 'school-documents', false, 26214400,
     array['application/pdf','image/jpeg','image/png',
           'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
           'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']),
  ('report-cards', 'report-cards', false, 10485760,
     array['application/pdf']),
  ('branding', 'branding', true, 2097152,
     array['image/png','image/jpeg','image/webp','image/svg+xml'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------
-- student-documents
-- ---------------------------------------------------------------------
create policy student_documents_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'student-documents'
    and (
      private.has_permission('student.view_all')
      or private.is_student_self(private.try_uuid((storage.foldername(name))[1]))
      or private.is_verified_guardian_of(private.try_uuid((storage.foldername(name))[1]))
    )
  );

create policy student_documents_write on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'student-documents'
    and private.has_permission('student.register')
    and exists (select 1 from public.students where id = private.try_uuid((storage.foldername(name))[1]))
  );

create policy student_documents_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'student-documents' and private.has_permission('student.register'));

-- ---------------------------------------------------------------------
-- staff-documents
-- ---------------------------------------------------------------------
create policy staff_documents_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'staff-documents'
    and (
      private.has_permission('staff.manage')
      or private.try_uuid((storage.foldername(name))[1]) = private.current_staff_id()
    )
  );

create policy staff_documents_write on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'staff-documents'
    and private.has_permission('staff.manage')
    and exists (select 1 from public.staff where id = private.try_uuid((storage.foldername(name))[1]))
  );

create policy staff_documents_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'staff-documents' and private.has_permission('staff.manage'));

-- ---------------------------------------------------------------------
-- report-cards: staff who process/publish results only, until the
-- results-release module adds student/guardian access to RELEASED cards.
-- ---------------------------------------------------------------------
create policy report_cards_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'report-cards'
    and (private.has_permission('results.process') or private.has_permission('results.publish'))
  );

create policy report_cards_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'report-cards' and private.has_permission('results.process'));

-- ---------------------------------------------------------------------
-- learning-resources: every active user reads; managers write.
-- ---------------------------------------------------------------------
create policy learning_resources_read on storage.objects
  for select to authenticated
  using (bucket_id = 'learning-resources' and private.is_active_user());

create policy learning_resources_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'learning-resources' and private.has_permission('learning_resources.manage'));

create policy learning_resources_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'learning-resources' and private.has_permission('learning_resources.manage'));

-- ---------------------------------------------------------------------
-- school-documents: staff read; configurers write.
-- ---------------------------------------------------------------------
create policy school_documents_read on storage.objects
  for select to authenticated
  using (bucket_id = 'school-documents' and private.account_type() = 'staff');

create policy school_documents_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'school-documents' and private.has_permission('school.configure'));

create policy school_documents_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'school-documents' and private.has_permission('school.configure'));

-- ---------------------------------------------------------------------
-- branding (public read through the public URL; configurers write)
-- ---------------------------------------------------------------------
create policy branding_write on storage.objects
  for insert to authenticated
  with check (bucket_id = 'branding' and private.has_permission('school.configure'));

create policy branding_update on storage.objects
  for update to authenticated
  using (bucket_id = 'branding' and private.has_permission('school.configure'))
  with check (bucket_id = 'branding' and private.has_permission('school.configure'));

create policy branding_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'branding' and private.has_permission('school.configure'));

-- assignment-submissions: intentionally no policies yet → deny by default
-- (service role only) until the assessment module defines task ownership.
