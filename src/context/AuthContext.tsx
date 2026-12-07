import { createContext, useContext, useState, useCallback, type ReactNode } from 'react';
import type { User } from '@/types';
import { authService } from '@/services/authService';

type Outcome = { success: boolean; error?: string };
interface AuthContextType {
  user: User | null;
  login: (email: string, password: string, remember?: boolean) => Promise<Outcome>;
  activate: (email: string, code: string, password: string) => Promise<Outcome>;
  setupAdmin: (setupCode: string, name: string, email: string, password: string) => Promise<Outcome>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const SESSION_KEY = 'innosysedu.session';

function restore(): User | null {
  try {
    const id = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
    return id ? authService.getBySession(id) ?? null : null;
  } catch {
    return null;
  }
}

function remember(user: User | null, persistent: boolean) {
  try {
    localStorage.removeItem(SESSION_KEY);
    sessionStorage.removeItem(SESSION_KEY);
    const session = user ? authService.sessionFor(user) : '';
    if (session) (persistent ? localStorage : sessionStorage).setItem(SESSION_KEY, session);
  } catch {
    /* storage unavailable: session lasts for this tab only */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(restore);

  const enter = useCallback((u: User, persistent: boolean) => {
    remember(u, persistent);
    window.location.hash = '#/dashboard';
    setUser(u);
  }, []);

  const login = useCallback(async (email: string, password: string, persistent = true) => {
    const r = await authService.signIn(email, password);
    if (!r.user) return { success: false, error: r.error };
    enter(r.user, persistent);
    return { success: true };
  }, [enter]);

  const activate = useCallback(async (email: string, code: string, password: string) => {
    const r = await authService.activate(email, code, password);
    if (!r.user) return { success: false, error: r.error };
    enter(r.user, true);
    return { success: true };
  }, [enter]);

  const setupAdmin = useCallback(async (setupCode: string, name: string, email: string, password: string) => {
    const r = await authService.setupPlatformAdmin(setupCode, name, email, password);
    if (!r.user) return { success: false, error: r.error };
    enter(r.user, true);
    return { success: true };
  }, [enter]);

  const logout = useCallback(() => {
    remember(null, false);
    window.location.hash = '';
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, login, activate, setupAdmin, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
