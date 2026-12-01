import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Role, User } from '@/types';
import { config, type DataMode } from '@/app/config';
import { ROLE_TITLES } from '@/config/navigation';
import { mockAuthService } from '@/services/authService';
import { supabase } from '@/lib/supabase';
import { toUserError } from '@/lib/errors';
import { hasPermission, workspacesFor, type Access } from '@/features/auth/access';
import * as live from '@/features/auth/liveAuth';

/*
 * One authentication interface for every screen.
 *  - live mode: Supabase Auth sessions; who the user is and what they may do
 *    comes from the database (get_my_access). The database enforces it again
 *    on every request.
 *  - demo mode: the original browser-only sample accounts, clearly labelled.
 */

type Outcome = { success: boolean; error?: string };
export type AuthStatus = 'loading' | 'signed_out' | 'signed_in' | 'no_access';

interface AuthContextType {
  mode: DataMode;
  status: AuthStatus;
  user: User | null;
  /** Live mode only: the database's view of the user's access. */
  access: Access | null;
  /** Workspaces this user may open (more than one for multi-role staff). */
  workspaces: Role[];
  /** Message for the sign-in screen (e.g. after an account was disabled). */
  notice: string | null;
  can: (permission: string) => boolean;
  login: (email: string, password: string, remember?: boolean) => Promise<Outcome>;
  loginStudent: (studentNo: string, password: string) => Promise<Outcome>;
  activate: (identifier: string, code: string, password: string) => Promise<Outcome>;
  switchWorkspace: (role: Role) => void;
  switchDemoAccount: (role: Role) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const DEMO_SESSION_KEY = 'innosysedu.session';
const WORKSPACE_KEY = 'innosysedu.workspace';
const COLORS: Partial<Record<Role, string>> = { student: 'bg-accent-500', parent: 'bg-success-600', school_admin: 'bg-navy-800' };

const fail = (err: unknown): Outcome => ({ success: false, error: toUserError(err).message });

function storedWorkspace(): Role | null {
  try { return (sessionStorage.getItem(WORKSPACE_KEY) as Role | null) ?? null; } catch { return null; }
}
function storeWorkspace(role: Role | null) {
  try { if (role) sessionStorage.setItem(WORKSPACE_KEY, role); else sessionStorage.removeItem(WORKSPACE_KEY); } catch { /* storage unavailable */ }
}

function liveUser(access: Access, role: Role, email: string | undefined): User {
  return {
    id: access.profile.id,
    name: access.profile.displayName,
    // Students' auth emails are internal identifiers, never shown.
    email: access.profile.accountType === 'student' ? '' : email ?? '',
    role,
    title: ROLE_TITLES[role],
    avatarColor: COLORS[role] ?? 'bg-navy-600',
    linkedStudentIds: access.linkedStudentIds.length ? access.linkedStudentIds : undefined,
  };
}

/* ------------------------------- demo mode ------------------------------- */

function restoreDemo(): User | null {
  try {
    const id = localStorage.getItem(DEMO_SESSION_KEY) ?? sessionStorage.getItem(DEMO_SESSION_KEY);
    return id ? mockAuthService.getBySession(id) ?? null : null;
  } catch {
    return null;
  }
}
function rememberDemo(user: User | null, persistent: boolean) {
  try {
    localStorage.removeItem(DEMO_SESSION_KEY);
    sessionStorage.removeItem(DEMO_SESSION_KEY);
    if (user) (persistent ? localStorage : sessionStorage).setItem(DEMO_SESSION_KEY, mockAuthService.sessionFor(user));
  } catch { /* session lasts for this tab only */ }
}

/* -------------------------------- provider ------------------------------- */

export function AuthProvider({ children }: { children: ReactNode }) {
  const isLive = config.mode === 'live' && !!supabase;
  const [demoUser, setDemoUser] = useState<User | null>(() => (isLive ? null : restoreDemo()));
  const [access, setAccess] = useState<Access | null>(null);
  const [email, setEmail] = useState<string | undefined>();
  const [workspace, setWorkspace] = useState<Role | null>(storedWorkspace);
  const [status, setStatus] = useState<AuthStatus>(isLive ? 'loading' : demoUser ? 'signed_in' : 'signed_out');
  const [notice, setNotice] = useState<string | null>(null);
  const refreshSeq = useRef(0);
  /** A sign-out still in flight. Sign-in waits for it, or it could remove the new session. */
  const pendingSignOut = useRef<Promise<void> | null>(null);
  const settleSignOut = useCallback(async () => { try { await pendingSignOut.current; } catch { /* local session is cleared regardless */ } }, []);

  /** Reloads the user's access from the database after any session change. */
  const refresh = useCallback(async (): Promise<Outcome> => {
    const seq = ++refreshSeq.current;
    try {
      const { data: { session } } = await supabase!.auth.getSession();
      if (!session) {
        if (seq === refreshSeq.current) { setAccess(null); setStatus('signed_out'); }
        return { success: false, error: 'Your session could not be started. Please try again.' };
      }
      const a = await live.loadAccess();
      if (seq !== refreshSeq.current) return { success: true };
      if (a.profile.status !== 'active') {
        await live.signOut();
        setAccess(null);
        setStatus('signed_out');
        const message = a.profile.accountType === 'unassigned'
          ? 'This login was not created by the school and has no access. Please contact the school office.'
          : a.profile.status === 'disabled'
          ? 'This account is disabled. Please contact the school office.'
          : 'This account has not been activated yet. Use “Activate your account” with the code from your school.';
        setNotice(message);
        return { success: false, error: message };
      }
      const spaces = workspacesFor(a);
      setEmail(session.user.email);
      setAccess(a);
      setWorkspace((current) => (current && spaces.includes(current) ? current : spaces[0] ?? null));
      setStatus(spaces.length ? 'signed_in' : 'no_access');
      setNotice(null);
      return { success: true };
    } catch (err) {
      if (seq === refreshSeq.current) { setAccess(null); setStatus('signed_out'); }
      return fail(err);
    }
  }, []);

  useEffect(() => {
    if (!isLive) return;
    void refresh();
    const { data: { subscription } } = supabase!.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') { setAccess(null); setStatus('signed_out'); storeWorkspace(null); return; }
      // Supabase advises against awaiting its own calls inside this callback.
      if (event === 'SIGNED_IN' || event === 'USER_UPDATED') setTimeout(() => void refresh(), 0);
    });
    return () => subscription.unsubscribe();
  }, [isLive, refresh]);

  useEffect(() => { storeWorkspace(workspace); }, [workspace]);

  const enterDemo = useCallback((u: User, persistent: boolean) => {
    rememberDemo(u, persistent);
    window.location.hash = '#/dashboard';
    setDemoUser(u);
    setStatus('signed_in');
  }, []);

  const login = useCallback(async (emailAddress: string, password: string, persistent = true): Promise<Outcome> => {
    if (!isLive) {
      const r = await mockAuthService.signIn(emailAddress, password);
      if (!r.user) return { success: false, error: r.error };
      enterDemo(r.user, persistent);
      return { success: true };
    }
    try {
      await settleSignOut();
      await live.signInWithEmail(emailAddress, password);
      window.location.hash = '#/dashboard';
      return await refresh();
    } catch (err) {
      return fail(err);
    }
  }, [isLive, enterDemo, refresh, settleSignOut]);

  const loginStudent = useCallback(async (studentNo: string, password: string): Promise<Outcome> => {
    if (!isLive) return { success: false, error: 'Student number sign-in needs the school database.' };
    try {
      await settleSignOut();
      await live.signInWithStudentNumber(studentNo, password);
      window.location.hash = '#/dashboard';
      return await refresh();
    } catch (err) {
      return fail(err);
    }
  }, [isLive, refresh, settleSignOut]);

  const activate = useCallback(async (identifier: string, code: string, password: string): Promise<Outcome> => {
    if (!isLive) {
      const r = await mockAuthService.activate(identifier, code, password);
      if (!r.user) return { success: false, error: r.error };
      enterDemo(r.user, true);
      return { success: true };
    }
    try {
      await live.activateAccount(identifier, code, password);
      return { success: true };
    } catch (err) {
      return fail(err);
    }
  }, [isLive, enterDemo]);

  const switchDemoAccount = useCallback((role: Role) => {
    if (isLive || !import.meta.env.DEV) return;
    const account = mockAuthService.getDemoAccount(role);
    if (account) enterDemo(account, true);
  }, [isLive, enterDemo]);

  const switchWorkspace = useCallback((role: Role) => {
    if (!access || !workspacesFor(access).includes(role)) return;
    setWorkspace(role);
    window.location.hash = '#/dashboard';
  }, [access]);

  const logout = useCallback(() => {
    window.location.hash = '';
    storeWorkspace(null);
    if (!isLive) {
      rememberDemo(null, false);
      setDemoUser(null);
      setStatus('signed_out');
      return;
    }
    setAccess(null);
    setStatus('signed_out');
    refreshSeq.current++; // discard any access load still in flight
    pendingSignOut.current = live.signOut().finally(() => { pendingSignOut.current = null; });
  }, [isLive]);

  const value = useMemo<AuthContextType>(() => {
    const spaces = access ? workspacesFor(access) : demoUser ? [demoUser.role] : [];
    const role = workspace && spaces.includes(workspace) ? workspace : spaces[0];
    const user = isLive
      ? (status === 'signed_in' && access && role ? liveUser(access, role, email) : null)
      : demoUser;
    return {
      mode: isLive ? 'live' : 'demo',
      status,
      user,
      access,
      workspaces: spaces,
      notice,
      // Demo mode has no server-side permissions; demo screens do their own role checks.
      can: (permission: string) => (isLive ? hasPermission(access, permission) : !!demoUser),
      login,
      loginStudent,
      activate,
      switchWorkspace,
      switchDemoAccount,
      logout,
    };
  }, [isLive, status, access, demoUser, workspace, email, notice, login, loginStudent, activate, switchWorkspace, switchDemoAccount, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
