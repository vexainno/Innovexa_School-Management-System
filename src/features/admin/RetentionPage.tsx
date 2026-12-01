import { useState } from 'react';
import { Lock, Play, RefreshCw, Settings2, ShieldCheck, Unlock } from 'lucide-react';
import { Card, Dialog, Field, Header, Notice, Pill, Table, Tabs } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useMutation, useQuery } from '@/lib/useQuery';
import { toUserError, type UserError } from '@/lib/errors';
import { fmtDate, fmtDateTime, humanize } from '@/lib/format';
import { confirmsCount, parseRetentionPolicy } from './validation';
import {
  getRetentionPreview, listHolds, listRuns, pendingFileFolders, placeHold, releaseHold, retryFileRemoval, runRetention,
  setRetentionPolicy, type RetentionCategory, type RetentionHold, type RunResult,
} from '@/services/live/retention';

const ACTION_LABEL = { anonymize: 'De-identify', redact: 'Redact personal values', delete: 'Delete' } as const;
const RUN_TONE = { completed: 'success', records_done: 'warning', files_failed: 'error' } as const;
const RUN_LABEL = { completed: 'Completed', records_done: 'Files pending', files_failed: 'File removal failed' } as const;

/* ------------------------------ configure ------------------------------ */

/** Mounted with key={category} so each opening starts from the saved values. */
function PolicyDialog({ category, onClose, onDone }: { category: RetentionCategory; onClose: () => void; onDone: () => void }) {
  const [months, setMonths] = useState(category.retention_months?.toString() ?? '');
  const [basis, setBasis] = useState(category.basis ?? '');
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useMutation(setRetentionPolicy, { onSuccess: () => { onDone(); onClose(); } });
  const submit = () => {
    const parsed = parseRetentionPolicy(months, basis);
    setInvalid(parsed.error);
    if (!parsed.error) void save.run(category.category, parsed.months, parsed.months === null ? null : basis.trim());
  };
  return (
    <Dialog open onClose={onClose} title={`Retention: ${humanize(category.category)}`} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={save.busy} onClick={submit}>{save.busy ? 'Saving…' : 'Save'}</button>
    </>}>
      <div className="space-y-4">
        <p className="text-sm text-navy-700">{category.description}</p>
        <Field label="Retention period (months)" hint="Leave empty to switch this category off. Records are never processed without a period and a basis.">
          <input className="input" inputMode="numeric" value={months} onChange={(e) => setMonths(e.target.value)} placeholder="Not configured" />
        </Field>
        <Field label="Basis (school policy or legal reference)" hint="Recorded with every run and in the audit log.">
          <textarea className="input" rows={3} value={basis} onChange={(e) => setBasis(e.target.value)} />
        </Field>
        <Notice tone="warning">Agree retention periods with the school's records policy and legal advice before setting them. InnosysEdu does not suggest periods.</Notice>
        <FormFeedback error={invalid ? { code: 'invalid', message: invalid } : save.error} />
      </div>
    </Dialog>
  );
}

/* --------------------------------- run --------------------------------- */

function RunDialog({ category, onClose, onDone }: { category: RetentionCategory; onClose: () => void; onDone: () => void }) {
  const [typed, setTyped] = useState('');
  const [result, setResult] = useState<RunResult | null>(null);
  const [error, setError] = useState<UserError | null>(null);
  const [busy, setBusy] = useState(false);
  const close = onClose;
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      setResult(await runRetention(category.category, category.due));
    } catch (err) {
      setError(toUserError(err));
    } finally {
      setBusy(false);
      onDone();
    }
  };
  return (
    <Dialog open onClose={close} title={`Run retention: ${humanize(category.category)}`} footer={result ? (
      <button type="button" className="btn-primary" onClick={close}>Close</button>
    ) : <>
      <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
      <button type="button" className="btn-danger" disabled={busy || !confirmsCount(typed, category.due)} onClick={run}>{busy ? 'Running…' : `${ACTION_LABEL[category.action]} ${category.due} record${category.due === 1 ? '' : 's'}`}</button>
    </>}>
      {result ? (
        <div className="space-y-3 text-sm">
          <FormFeedback error={null} success={`${result.processed} record${result.processed === 1 ? '' : 's'} processed; ${result.files_removed} file${result.files_removed === 1 ? '' : 's'} removed; ${result.audit_entries_redacted} audit entr${result.audit_entries_redacted === 1 ? 'y' : 'ies'} redacted.`} />
          {result.file_errors.length > 0 && <Notice tone="warning">Some files could not be removed ({result.file_errors.length} folder{result.file_errors.length === 1 ? '' : 's'}). The records are already de-identified. Use <b>Retry file removal</b>; it is safe to repeat.</Notice>}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-navy-700">{category.description}</p>
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-navy-500">Period</dt><dd>{category.retention_months} months</dd>
            <dt className="text-navy-500">Basis</dt><dd className="break-words">{category.basis}</dd>
            <dt className="text-navy-500">Records due</dt><dd className="font-semibold">{category.due}</dd>
            <dt className="text-navy-500">On legal hold</dt><dd>{category.held} (excluded)</dd>
          </dl>
          <Notice tone="error">This cannot be undone. {category.action === 'anonymize' ? 'Personal details are removed, logins deleted and stored documents erased.' : category.action === 'redact' ? 'Personal values in old audit entries are replaced; the entries remain.' : 'The records are permanently deleted.'}</Notice>
          <Field label={`Type ${category.due} to confirm`}>
            <input className="input" inputMode="numeric" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Confirm number of records" />
          </Field>
          <FormFeedback error={error} />
          {error?.code === 'count_changed' && <p className="text-xs text-navy-500">The list below has been refreshed. Close this dialog and review the new count.</p>}
        </div>
      )}
    </Dialog>
  );
}

/* -------------------------------- holds -------------------------------- */

/** onChange refreshes the policy counts, which depend on holds. */
function Holds({ onChange }: { onChange: () => void }) {
  const [view, setView] = useState<'active' | 'all'>('active');
  const holds = useQuery(() => listHolds(view === 'all'), [view]);
  const [form, setForm] = useState({ kind: 'students' as 'students' | 'staff', identifier: '', reason: '' });
  const [releasing, setReleasing] = useState<RetentionHold | null>(null);
  const [releaseReason, setReleaseReason] = useState('');
  const place = useMutation(placeHold, { successMessage: 'Legal hold placed.', onSuccess: () => { setForm((f) => ({ ...f, identifier: '', reason: '' })); holds.reload(); onChange(); } });
  const release = useMutation(releaseHold, { onSuccess: () => { setReleasing(null); setReleaseReason(''); holds.reload(); onChange(); } });

  return (
    <Card title="Legal holds" subtitle="A record on hold is never de-identified or deleted, whatever its retention period.">
      <form className="grid sm:grid-cols-[10rem,1fr,1.5fr,auto] gap-3 items-end mb-4" onSubmit={(e) => { e.preventDefault(); void place.run(form.kind, form.identifier, form.reason); }}>
        <Field label="Record type">
          <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as 'students' | 'staff' })}>
            <option value="students">Student</option><option value="staff">Staff member</option>
          </select>
        </Field>
        <Field label={form.kind === 'students' ? 'Student number' : 'Staff number'}>
          <input className="input" value={form.identifier} onChange={(e) => setForm({ ...form, identifier: e.target.value })} />
        </Field>
        <Field label="Reason"><input className="input" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="e.g. records request, legal claim" /></Field>
        <button type="submit" className="btn-primary" disabled={place.busy || !form.identifier.trim() || !form.reason.trim()}><Lock className="w-4 h-4" /> Place hold</button>
      </form>
      <FormFeedback error={place.error ?? release.error} success={place.success} />
      <div className="mt-4">
        <Tabs<'active' | 'all'> value={view} onChange={setView} tabs={[{ id: 'active', label: 'Active holds' }, { id: 'all', label: 'History' }]} />
        <AsyncState query={holds}>
          {(rows) => (
            <Table head={['Record', 'Reason', 'Placed', 'Released', '']} empty={view === 'active' ? 'No active holds.' : 'No holds yet.'}>
              {rows.map((h) => (
                <tr key={h.id}>
                  <td className="font-medium text-navy-900">{h.label}<span className="block text-xs text-navy-400 capitalize">{h.subject_table}</span></td>
                  <td className="max-w-xs break-words">{h.reason}</td>
                  <td className="whitespace-nowrap">{fmtDate(h.placed_at)}<span className="block text-xs text-navy-400">{h.placed_by ?? '—'}</span></td>
                  <td>{h.released_at ? <>{fmtDate(h.released_at)}<span className="block text-xs text-navy-400">{h.released_by ?? '—'}: {h.release_reason}</span></> : <Pill tone="warning">On hold</Pill>}</td>
                  <td>{!h.released_at && <button type="button" className="btn-ghost text-xs" onClick={() => setReleasing(h)}><Unlock className="w-3.5 h-3.5" /> Release</button>}</td>
                </tr>
              ))}
            </Table>
          )}
        </AsyncState>
      </div>
      {releasing && (
        <Dialog open onClose={() => setReleasing(null)} title={`Release hold on ${releasing.label}?`} footer={<>
          <button type="button" className="btn-secondary" onClick={() => setReleasing(null)}>Cancel</button>
          <button type="button" className="btn-primary" disabled={!releaseReason.trim() || release.busy} onClick={() => void release.run(releasing.id, releaseReason)}>Release hold</button>
        </>}>
          <div className="space-y-3">
            <p className="text-sm text-navy-700">After release, the record is processed by its retention policy if it is due.</p>
            <Field label="Reason for release (recorded)"><textarea className="input" rows={3} value={releaseReason} onChange={(e) => setReleaseReason(e.target.value)} /></Field>
            <FormFeedback error={release.error} />
          </div>
        </Dialog>
      )}
    </Card>
  );
}

/* --------------------------------- page -------------------------------- */

export function RetentionPage() {
  const data = useQuery(async () => {
    const [categories, runs, pending] = await Promise.all([getRetentionPreview(), listRuns(), pendingFileFolders()]);
    return { categories, runs, pending };
  }, []);
  const [configuring, setConfiguring] = useState<RetentionCategory | null>(null);
  const [running, setRunning] = useState<RetentionCategory | null>(null);
  const retry = useMutation(retryFileRemoval, { onSuccess: data.reload });

  return (
    <div className="space-y-6">
      <Header title="Data retention" subtitle="How long personal information is kept after people leave, and what happens to it. Every run is previewed, confirmed and recorded." />
      <AsyncState query={data}>
        {({ categories, runs, pending }) => {
          const unconfigured = categories.filter((c) => !c.is_technical && !c.configured);
          return (
            <>
              {unconfigured.length > 0 && (
                <Notice tone="warning">
                  <b>{unconfigured.length} of {categories.filter((c) => !c.is_technical).length} personal-data categories have no retention period.</b>{' '}
                  Their records are kept until the school sets a period based on its records policy and legal advice. This must be settled before go-live.
                </Notice>
              )}
              {pending > 0 && (
                <Notice tone="warning">
                  <span className="flex flex-wrap items-center justify-between gap-3">
                    <span>Files of {pending} already de-identified record folder{pending === 1 ? '' : 's'} still need to be removed.</span>
                    <button type="button" className="btn-secondary text-sm" disabled={retry.busy} onClick={() => void retry.run()}><RefreshCw className="w-4 h-4" /> Retry file removal</button>
                  </span>
                </Notice>
              )}
              <FormFeedback error={retry.error} />

              <Card title="Policies">
                <Table head={['Category', 'Action', 'Period and basis', 'Due now', '']}>
                  {categories.map((c) => (
                    <tr key={c.category}>
                      <td className="max-w-md">
                        <span className="font-medium text-navy-900">{humanize(c.category)}</span>{c.is_technical && <> <Pill tone="muted">Technical</Pill></>}
                        <span className="block text-xs text-navy-500 mt-0.5">{c.description}</span>
                      </td>
                      <td className="whitespace-nowrap">{ACTION_LABEL[c.action]}</td>
                      <td className="max-w-xs">
                        {c.configured ? <>
                          <span className="font-medium">{c.retention_months} months</span>
                          <span className="block text-xs text-navy-500 break-words">{c.basis}</span>
                          {c.approved_at && <span className="block text-[11px] text-navy-400">Set {fmtDate(c.approved_at)}{c.approved_by ? ` by ${c.approved_by}` : ''}</span>}
                        </> : <Pill tone="warning">Not configured</Pill>}
                      </td>
                      <td>{c.due}{c.held > 0 && <span className="block text-xs text-navy-400">{c.held} on hold</span>}</td>
                      <td>
                        <div className="flex flex-wrap justify-end gap-1">
                          <button type="button" className="btn-ghost text-xs" onClick={() => setConfiguring(c)}><Settings2 className="w-3.5 h-3.5" /> Configure</button>
                          <button type="button" className="btn-ghost text-xs" disabled={!c.configured || c.due === 0} onClick={() => setRunning(c)}><Play className="w-3.5 h-3.5" /> Run</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </Table>
              </Card>

              <Holds onChange={data.reload} />

              <Card title="Run history" subtitle="Each run records the policy and basis applied, the counts and the file step.">
                <Table head={['When', 'Category', 'Records', 'Files removed', 'Status', 'Basis', 'By']} empty="No retention has been run yet.">
                  {runs.map((r) => (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap">{fmtDateTime(r.started_at)}</td>
                      <td>{humanize(r.category)}</td>
                      <td>{r.processed}{r.audit_entries_redacted > 0 && <span className="block text-xs text-navy-400">{r.audit_entries_redacted} audit entries redacted</span>}</td>
                      <td>{r.files_removed}</td>
                      <td><Pill tone={RUN_TONE[r.status]}>{RUN_LABEL[r.status]}</Pill></td>
                      <td className="max-w-xs text-xs break-words">{r.policy_months} months · {r.policy_basis}</td>
                      <td>{r.runner?.display_name ?? '—'}</td>
                    </tr>
                  ))}
                </Table>
              </Card>

              <p className="flex items-center gap-2 text-xs text-navy-500"><ShieldCheck className="w-4 h-4" /> Database backups can still contain removed data until they expire. See the retention documentation.</p>
            </>
          );
        }}
      </AsyncState>
      {configuring && <PolicyDialog key={configuring.category} category={configuring} onClose={() => setConfiguring(null)} onDone={data.reload} />}
      {running && <RunDialog key={running.category} category={running} onClose={() => setRunning(null)} onDone={data.reload} />}
    </div>
  );
}
