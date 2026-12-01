import { ChevronRight } from 'lucide-react';
import { Card, Header, Notice } from '@/components/kit';
import { useAuth } from '@/context/AuthContext';
import { liveNav } from '@/app/liveNavigation';
import type { PageProps } from '@/lib/format';

/** Home page for live workspaces whose own dashboards are not connected yet. */
export function LiveHome({ onNavigate }: PageProps) {
  const { user, access } = useAuth();
  if (!user || !access) return null;
  const links = liveNav(user.role, access).filter((n) => n.page !== 'dashboard');
  return (
    <div className="space-y-6">
      <Header title={`Welcome, ${access.profile.displayName}`} subtitle={user.title} />
      <Card title="Available to you">
        <ul className="divide-y divide-navy-50">
          {links.map((n) => (
            <li key={n.page}>
              <button type="button" onClick={() => onNavigate(n.page)} className="w-full flex items-center justify-between py-3 text-left text-sm text-navy-800 hover:text-navy-950">
                {n.label}<ChevronRight className="w-4 h-4 text-navy-400" />
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <Notice>
        InnosysEdu is being connected to the school database module by module. Attendance, gradebooks, results, fees, library,
        discipline, counseling and messaging stay switched off until each one works with real school records.
      </Notice>
    </div>
  );
}
