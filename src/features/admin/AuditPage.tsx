import { useState } from 'react';
import { Card, Header, Table } from '@/components/kit';
import { AsyncState } from '@/components/live/AsyncState';
import { useQuery } from '@/lib/useQuery';
import { fmtDateTime, humanize } from '@/lib/format';
import { listAudit } from '@/services/live/access';

const PAGE_SIZE = 50;
const TABLES = ['', 'profiles', 'user_roles', 'role_permissions', 'delegations', 'students', 'staff', 'guardians', 'guardian_links',
  'enrollments', 'academic_years', 'school_settings', 'account_activations', 'teaching_assignments', 'timetable_versions',
  'retention_policies', 'retention_holds', 'retention_runs'];

export function AuditPage() {
  const [page, setPage] = useState(0);
  const [table, setTable] = useState('');
  const audit = useQuery(() => listAudit(page, PAGE_SIZE, table || undefined), [page, table]);

  return (
    <div className="space-y-6">
      <Header title="Audit log" subtitle="Every change to accounts, roles, people records and school configuration. Entries cannot be edited or deleted." />
      <Card>
        <label className="block max-w-xs mb-4">
          <span className="label">Record type</span>
          <select className="input py-2 text-sm" value={table} onChange={(e) => { setTable(e.target.value); setPage(0); }}>
            {TABLES.map((t) => <option key={t} value={t}>{t ? humanize(t) : 'All records'}</option>)}
          </select>
        </label>
        <AsyncState query={audit}>
          {({ rows, total }) => (
            <>
              <Table head={['When', 'Who', 'Action', 'Record']} empty="No audit entries.">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{fmtDateTime(r.occurred_at)}</td>
                    <td>{r.actor?.display_name ?? <span className="text-navy-400">System</span>}</td>
                    <td>{humanize(r.action)}</td>
                    <td className="text-xs text-navy-500">{r.entity_table ? humanize(r.entity_table) : '—'}</td>
                  </tr>
                ))}
              </Table>
              <div className="flex items-center justify-between mt-4 text-sm text-navy-600">
                <span>{total === 0 ? 'No entries' : `${page * PAGE_SIZE + 1}–${Math.min(total, (page + 1) * PAGE_SIZE)} of ${total}`}</span>
                <span className="flex gap-2">
                  <button type="button" className="btn-secondary text-sm py-1.5" disabled={page === 0 || audit.refreshing} onClick={() => setPage(page - 1)}>Newer</button>
                  <button type="button" className="btn-secondary text-sm py-1.5" disabled={(page + 1) * PAGE_SIZE >= total || audit.refreshing} onClick={() => setPage(page + 1)}>Older</button>
                </span>
              </div>
            </>
          )}
        </AsyncState>
      </Card>
    </div>
  );
}
