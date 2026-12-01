/**
 * Turns backend errors into messages a school user can act on.
 *
 * Database workflow functions raise errors with SQLSTATE P0001, a
 * client-safe message and a stable code in `hint` (see private.fail).
 * Edge Functions answer `{ error: { code, message } }`. Anything else is
 * mapped to a generic message so internal details never reach the screen.
 */

export interface UserError {
  code: string;
  message: string;
}

interface PgLikeError { code?: string; message?: string; hint?: string | null; details?: string | null }

const GENERIC = 'Something went wrong. Please try again.';

export function toUserError(err: unknown): UserError {
  if (!err) return { code: 'unknown', message: GENERIC };

  if (err instanceof TypeError && /fetch|network|load failed/i.test(err.message)) {
    return { code: 'network', message: 'Cannot reach the school server. Check your internet connection and try again.' };
  }

  if (typeof err === 'object') {
    const fnErr = (err as { error?: { code?: unknown; message?: unknown } }).error;
    if (fnErr && typeof fnErr.code === 'string' && typeof fnErr.message === 'string') {
      return { code: fnErr.code, message: fnErr.message };
    }

    const e = err as PgLikeError;
    switch (e.code) {
      case 'P0001':
        return { code: e.hint || 'rejected', message: e.message || GENERIC };
      case '42501':
        return { code: 'forbidden', message: 'You do not have permission to do that.' };
      case '23505':
        return { code: 'duplicate', message: 'A record with these details already exists.' };
      case '23503':
        return { code: 'in_use', message: 'This record is linked to other records and cannot be changed this way.' };
      case '23514':
      case '22P02':
      case '22007':
      case '22008':
        return { code: 'invalid', message: 'Some of the information is not valid. Check the form and try again.' };
      case 'PGRST301':
      case 'PGRST303':
        return { code: 'session_expired', message: 'Your session has expired. Please sign in again.' };
      default:
        break;
    }
    if (e.code === undefined && typeof e.message === 'string' && /invalid login credentials/i.test(e.message)) {
      return { code: 'invalid_credentials', message: 'The email or password is incorrect.' };
    }
  }
  return { code: 'unknown', message: GENERIC };
}

/** Throws the error (if any) from a Supabase result so callers can use try/catch. */
export function unwrap<T>(result: { data: T | null; error: unknown }): T {
  if (result.error) throw result.error;
  return result.data as T;
}
