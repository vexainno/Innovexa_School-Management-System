import { Card, Header, Pill } from '@/components/kit';
import { useAuth } from '@/context/AuthContext';
import { fmtDate, humanize } from '@/lib/format';
import { ROLE_TITLES } from '@/config/navigation';

/** The signed-in user's own account, roles and effective permissions. */
export function MyAccount() {
  const { access, user, workspaces, switchWorkspace, logout } = useAuth();
  if (!access || !user) return null;
  return (
    <div className="space-y-6">
      <Header title="My account" subtitle="Your sign-in, roles and what they allow you to do." />
      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Account">
          <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-navy-500">Name</dt><dd className="text-navy-900">{access.profile.displayName}</dd>
            {user.email && <><dt className="text-navy-500">Sign-in email</dt><dd className="text-navy-900 break-all">{user.email}</dd></>}
            <dt className="text-navy-500">Account type</dt><dd className="text-navy-900 capitalize">{access.profile.accountType}</dd>
            <dt className="text-navy-500">Status</dt><dd><Pill tone="success">{access.profile.status}</Pill></dd>
          </dl>
          <p className="text-xs text-navy-500 mt-4">To change your password or recover access, ask the school office for a recovery code.</p>
          <button type="button" className="btn-secondary mt-4" onClick={logout}>Sign out</button>
        </Card>
        <Card title="Roles">
          <ul className="space-y-2">
            {access.roles.map((r) => (
              <li key={r.key} className="flex items-center justify-between gap-3 text-sm">
                <span className="text-navy-900">{r.name}{r.expiresAt && <span className="text-xs text-navy-400"> · until {fmtDate(r.expiresAt)}</span>}</span>
                {workspaces.includes(r.key as never) && (
                  user.role === r.key ? <Pill tone="success">Current workspace</Pill>
                    : <button type="button" className="btn-ghost text-xs" onClick={() => switchWorkspace(r.key as never)}>Open {ROLE_TITLES[r.key as keyof typeof ROLE_TITLES]} workspace</button>
                )}
              </li>
            ))}
          </ul>
        </Card>
      </div>
      <Card title="What you can do" subtitle="Effective permissions from your roles and any active delegations.">
        {access.permissions.length === 0 ? <p className="text-sm text-navy-600">Your account has access to your own records only.</p> : (
          <div className="flex flex-wrap gap-2">{access.permissions.map((p) => <Pill key={p}>{humanize(p)}</Pill>)}</div>
        )}
      </Card>
    </div>
  );
}
