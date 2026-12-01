import { callFunction, db } from '@/lib/supabase';
import { parseAccess, type Access } from './access';

/** Staff and guardians sign in with email and password. */
export async function signInWithEmail(email: string, password: string): Promise<void> {
  const { error } = await db().auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  if (error) throw error;
}

/** Students sign in with their student number (resolved on the server). */
export async function signInWithStudentNumber(studentNo: string, password: string): Promise<void> {
  const { session } = await callFunction<{ session: { access_token: string; refresh_token: string } }>(
    'student-sign-in', { student_no: studentNo.trim(), password },
  );
  const { error } = await db().auth.setSession({ access_token: session.access_token, refresh_token: session.refresh_token });
  if (error) throw error;
}

/** Redeems an activation or recovery code issued by the school and sets the password. */
export async function activateAccount(identifier: string, code: string, newPassword: string): Promise<void> {
  await callFunction('activate-account', { identifier: identifier.trim(), code: code.trim().toUpperCase(), new_password: newPassword });
}

export async function loadAccess(): Promise<Access> {
  const { data, error } = await db().rpc('get_my_access');
  if (error) throw error;
  return parseAccess(data);
}

export async function signOut(): Promise<void> {
  // 'local' clears this browser even if the server cannot be reached.
  await db().auth.signOut({ scope: 'local' });
}
