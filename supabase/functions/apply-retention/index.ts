// POST /functions/v1/apply-retention   (requires the caller's session)
//   { category: string, expected: number }   run one category
//   { category: 'pending_files' }             retry: remove leftover files only
//
// The database authorizes the caller (retention.manage), checks the count
// against the preview, de-identifies records, writes the run record and the
// audit entry, all in one transaction using the caller's own session.
//
// The database cannot delete stored files (Storage blocks SQL deletes), so
// this function then removes the document folders it was given, plus any
// leftovers from earlier runs, through the Storage API. Removal is
// idempotent: if it fails part-way, the records stay de-identified, the run
// is marked files_failed, and a retry removes what remains.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.57.4';
import { adminClient, userClient } from '../_shared/clients.ts';
import { fail, handler, json, readJson } from '../_shared/http.ts';

const BUCKETS = new Set(['student-documents', 'staff-documents', 'report-cards']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Folder = { bucket: string; prefix: string };

/** Lists every object under a folder, recursively. */
async function listAll(client: SupabaseClient, bucket: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const { data, error } = await client.storage.from(bucket).list(prefix, { limit: 1000, offset });
    if (error) throw error;
    for (const item of data ?? []) {
      const path = `${prefix}/${item.name}`;
      if (item.id === null) out.push(...await listAll(client, bucket, path)); // folder
      else out.push(path);
    }
    if (!data || data.length < 1000) return out;
  }
}

async function removeFolders(folders: Folder[]): Promise<{ removed: number; errors: string[] }> {
  const admin = adminClient();
  let removed = 0;
  const errors: string[] = [];
  for (const { bucket, prefix } of folders) {
    // Only buckets that hold personal documents, and only record-id folders.
    if (!BUCKETS.has(bucket) || !UUID.test(prefix)) continue;
    try {
      const paths = await listAll(admin, bucket, prefix);
      for (let i = 0; i < paths.length; i += 100) {
        const batch = paths.slice(i, i + 100);
        const { error } = await admin.storage.from(bucket).remove(batch);
        if (error) throw error;
        removed += batch.length;
      }
    } catch (err) {
      console.error(`retention: could not remove ${bucket}/${prefix}`, err);
      errors.push(`${bucket}/${prefix}`);
    }
  }
  return { removed, errors };
}

Deno.serve(handler(async (req) => {
  const caller = userClient(req);
  if (!caller) return fail(req, 401, 'not_authenticated', 'Sign in required');

  const body = await readJson<{ category?: unknown; expected?: unknown }>(req);
  const category = typeof body?.category === 'string' ? body.category : '';
  const expected = typeof body?.expected === 'number' && Number.isInteger(body.expected) ? body.expected : -1;
  const filesOnly = category === 'pending_files';
  if (!category || (!filesOnly && expected < 0)) {
    return fail(req, 400, 'invalid_request', 'category and the previewed count are required');
  }

  const dbError = (e: { code?: string; hint?: string; message: string }) =>
    fail(req, e.code === 'P0001' ? (e.hint === 'forbidden' ? 403 : 409) : e.code === '42501' ? 403 : 400, e.hint ?? 'rejected', e.message);

  let run: { run_id: string; processed: number; audit_entries_redacted: number; storage_paths: Folder[] } | null = null;
  if (!filesOnly) {
    const { data, error } = await caller.rpc('apply_retention', { p_category: category, p_expected: expected });
    if (error) return dbError(error);
    run = data;
  }

  // Leftover folders from earlier runs (also enforces retention.manage for retries).
  const { data: pending, error: pendingError } = await caller.rpc('retention_pending_files');
  if (pendingError) return dbError(pendingError);

  const folders = new Map<string, Folder>();
  for (const f of [...(run?.storage_paths ?? []), ...((pending as Folder[] | null) ?? [])]) folders.set(`${f.bucket}/${f.prefix}`, f);
  const { removed, errors } = await removeFolders([...folders.values()]);

  if (run && run.storage_paths.length > 0) {
    const { error } = await caller.rpc('complete_retention_run', { p_run_id: run.run_id, p_files_removed: removed, p_file_errors: errors });
    if (error) console.error('retention: could not record file step', error);
  }
  if (errors.length === 0) {
    const { error } = await caller.rpc('reconcile_retention_runs');
    if (error) console.error('retention: could not reconcile runs', error);
  }

  return json(req, 200, {
    run_id: run?.run_id ?? null,
    processed: run?.processed ?? 0,
    audit_entries_redacted: run?.audit_entries_redacted ?? 0,
    files_removed: removed,
    file_errors: errors,
  });
}));
