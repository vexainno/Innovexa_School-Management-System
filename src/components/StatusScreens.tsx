import { AlertTriangle, School, ShieldOff } from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen flex items-center justify-center bg-navy-50 p-6"><div className="card p-8 w-full max-w-md text-center">{children}</div></div>;
}

/** The build cannot run safely (e.g. production without a database). Never falls back to sample data. */
export function ConfigProblemScreen({ message }: { message: string }) {
  return (
    <Shell>
      <AlertTriangle className="w-10 h-10 mx-auto text-warning-600" />
      <h1 className="text-xl font-semibold font-display text-navy-900 mt-3">InnosysEdu is not configured</h1>
      <p className="text-sm text-navy-600 mt-2">{message}</p>
    </Shell>
  );
}

export function SessionLoading() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-navy-50" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col items-center gap-3 text-navy-500">
        <School className="w-10 h-10 animate-pulse" />
        <p className="text-sm">Opening InnosysEdu…</p>
      </div>
    </div>
  );
}

/** Signed in, but no role gives access to a workspace yet. */
export function NoAccessScreen() {
  const { access, logout } = useAuth();
  return (
    <Shell>
      <ShieldOff className="w-10 h-10 mx-auto text-navy-400" />
      <h1 className="text-xl font-semibold font-display text-navy-900 mt-3">No workspace assigned yet</h1>
      <p className="text-sm text-navy-600 mt-2">
        {access?.profile.displayName ? `${access.profile.displayName}, your` : 'Your'} account is active, but the school has not given it a role yet.
        Please contact the school administrator.
      </p>
      <button type="button" className="btn-secondary mt-5" onClick={logout}>Sign out</button>
    </Shell>
  );
}
