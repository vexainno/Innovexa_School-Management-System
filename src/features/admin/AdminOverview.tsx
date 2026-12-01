import type { ReactNode } from 'react';
import { CalendarRange, KeyRound, Link2, UserCog, Users } from 'lucide-react';
import { Card, Header, Notice, Stat } from '@/components/kit';
import { AsyncState } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useQuery } from '@/lib/useQuery';
import { fmtDate, type PageProps } from '@/lib/format';
import { adminCounts, type CountKey } from '@/services/live/access';
import { getSchoolProfile, listAcademicYears } from '@/services/live/school';

interface StatDef { key: CountKey; label: string; icon: ReactNode; page?: string; visible: (can: (p: string) => boolean) => boolean }

/** A figure is shown only when the user may see every row it counts. */
const STATS: StatDef[] = [
  { key: 'staff', label: 'Staff records', icon: <UserCog className="w-5 h-5" />, page: 'staff', visible: (can) => can('staff.view') || can('staff.manage') },
  { key: 'students', label: 'Active students', icon: <Users className="w-5 h-5" />, page: 'students', visible: (can) => can('student.view_all') },
  { key: 'accounts', label: 'Active user accounts', icon: <KeyRound className="w-5 h-5" />, page: 'accounts', visible: (can) => can('users.manage') },
  { key: 'pendingGuardianLinks', label: 'Guardian links awaiting verification', icon: <Link2 className="w-5 h-5" />,
    visible: (can) => can('guardian.verify') || can('guardian.manage') },
];

export function AdminOverview({ onNavigate }: PageProps) {
  const { can } = useAuth();
  const stats = STATS.filter((s) => s.visible(can));
  const data = useQuery(async () => {
    const [counts, years, profile] = await Promise.all([adminCounts(stats.map((s) => s.key)), listAcademicYears(), getSchoolProfile()]);
    return { counts, activeYear: years.find((y) => y.status === 'active') ?? null, profile };
  }, [stats.map((s) => s.key).join()]);

  return (
    <div>
      <Header title="Administration" subtitle="School configuration, people and access. Figures come directly from the school database." />
      <AsyncState query={data}>
        {({ counts, activeYear, profile }) => (
          <div className="space-y-6">
            {(!profile || !activeYear) && (
              <Notice tone="warning">
                <b>Setup is not complete.</b>{' '}
                {!profile && <>Enter the school profile. </>}
                {!activeYear && <>Create and activate the current academic year.</>}
              </Notice>
            )}
            {stats.length > 0 && (
              <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {stats.map((s) => (
                  <Stat key={s.key} label={s.label} value={counts[s.key] ?? 0} icon={s.icon}
                    tone={s.key === 'pendingGuardianLinks' && counts[s.key] ? 'warning' : 'navy'}
                    onClick={s.page ? () => onNavigate(s.page!) : undefined} />
                ))}
              </div>
            )}
            <Card title="Academic year" action={can('academic_year.manage') && <button type="button" className="btn-secondary text-sm" onClick={() => onNavigate('academic-years')}><CalendarRange className="w-4 h-4" /> Manage years</button>}>
              {activeYear ? (
                <p className="text-sm text-navy-700"><b>{activeYear.name}</b> is active ({fmtDate(activeYear.starts_on)} – {fmtDate(activeYear.ends_on)}), with {activeYear.terms.length} term{activeYear.terms.length === 1 ? '' : 's'}.</p>
              ) : (
                <p className="text-sm text-navy-600">No academic year is active.</p>
              )}
            </Card>
          </div>
        )}
      </AsyncState>
    </div>
  );
}
