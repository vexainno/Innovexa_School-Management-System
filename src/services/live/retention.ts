/** Data retention: policies, legal holds, runs. Every call is authorized in the database (retention.manage). */
import { callFunction, db } from '@/lib/supabase';
import { unwrap } from '@/lib/errors';

export interface RetentionCategory {
  category: string;
  description: string;
  action: 'anonymize' | 'redact' | 'delete';
  retention_months: number | null;
  basis: string | null;
  is_technical: boolean;
  configured: boolean;
  approved_at: string | null;
  approved_by: string | null;
  due: number;
  held: number;
}

export interface RetentionHold {
  id: string;
  subject_table: 'students' | 'staff' | 'guardians';
  label: string;
  reason: string;
  placed_at: string;
  placed_by: string | null;
  released_at: string | null;
  released_by: string | null;
  release_reason: string | null;
}

export interface RetentionRun {
  id: string;
  category: string;
  processed: number;
  status: 'records_done' | 'completed' | 'files_failed';
  files_removed: number;
  file_errors: string[];
  policy_months: number | null;
  policy_basis: string | null;
  audit_entries_redacted: number;
  started_at: string;
  completed_at: string | null;
  runner: { display_name: string } | null;
}

export interface RunResult { run_id: string | null; processed: number; audit_entries_redacted: number; files_removed: number; file_errors: string[] }

export async function getRetentionPreview(): Promise<RetentionCategory[]> {
  return unwrap(await db().rpc('retention_preview')) ?? [];
}

export async function setRetentionPolicy(category: string, months: number | null, basis: string | null): Promise<void> {
  unwrap(await db().rpc('set_retention_policy', { p_category: category, p_retention_months: months, p_basis: basis }));
}

export async function listHolds(includeReleased: boolean): Promise<RetentionHold[]> {
  return unwrap(await db().rpc('list_retention_holds', { p_include_released: includeReleased })) ?? [];
}

export async function placeHold(kind: 'students' | 'staff', identifier: string, reason: string): Promise<void> {
  unwrap(await db().rpc('place_retention_hold', { p_kind: kind, p_identifier: identifier.trim(), p_reason: reason.trim() }));
}

export async function releaseHold(id: string, reason: string): Promise<void> {
  unwrap(await db().rpc('release_retention_hold', { p_hold_id: id, p_reason: reason.trim() }));
}

export async function listRuns(): Promise<RetentionRun[]> {
  return unwrap(await db().from('retention_runs')
    .select('id, category, processed, status, files_removed, file_errors, policy_months, policy_basis, audit_entries_redacted, started_at, completed_at, runner:profiles!retention_runs_run_by_fkey(display_name)')
    .order('started_at', { ascending: false }).limit(50)) as unknown as RetentionRun[];
}

export async function pendingFileFolders(): Promise<number> {
  const rows = unwrap(await db().rpc('retention_pending_files')) as unknown[] | null;
  return rows?.length ?? 0;
}

/** Runs one category; `expected` must be the count the administrator reviewed. */
export async function runRetention(category: string, expected: number): Promise<RunResult> {
  return callFunction<RunResult>('apply-retention', { category, expected });
}

/** Removes files left over from earlier runs. */
export async function retryFileRemoval(): Promise<RunResult> {
  return callFunction<RunResult>('apply-retention', { category: 'pending_files' });
}
