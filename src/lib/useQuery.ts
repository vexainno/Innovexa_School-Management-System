import { useCallback, useEffect, useRef, useState } from 'react';
import { toUserError, type UserError } from './errors';

export type QueryState<T> =
  | { status: 'loading'; data: undefined; error: null }
  | { status: 'error'; data: undefined; error: UserError }
  | { status: 'success'; data: T; error: null };

export type Query<T> = QueryState<T> & {
  /** Re-runs the query. While refreshing, the previous data stays visible. */
  reload: () => void;
  refreshing: boolean;
};

/**
 * Loads server data for a screen. The server is the source of truth: there
 * is no fallback data, and a failure is shown as an error with a retry.
 * `deps` re-run the query when they change; stale responses are ignored.
 */
export function useQuery<T>(load: () => Promise<T>, deps: readonly unknown[]): Query<T> {
  const [state, setState] = useState<QueryState<T>>({ status: 'loading', data: undefined, error: null });
  const [refreshing, setRefreshing] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const id = ++seq.current;
    setRefreshing(true);
    loadRef.current()
      .then((data) => { if (id === seq.current) setState({ status: 'success', data, error: null }); })
      .catch((err) => { if (id === seq.current) setState({ status: 'error', data: undefined, error: toUserError(err) }); })
      .finally(() => { if (id === seq.current) setRefreshing(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tick, ...deps]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload, refreshing } as Query<T>;
}

export interface Mutation<A extends unknown[]> {
  run: (...args: A) => Promise<boolean>;
  busy: boolean;
  error: UserError | null;
  success: string | null;
  reset: () => void;
}

/**
 * Wraps a write. Returns true on success; the error is kept for display.
 * Double submits are ignored while a write is in flight.
 */
export function useMutation<A extends unknown[]>(
  write: (...args: A) => Promise<unknown>,
  options: { successMessage?: string; onSuccess?: () => void } = {},
): Mutation<A> {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<UserError | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const inFlight = useRef(false);
  const writeRef = useRef(write);
  writeRef.current = write;
  const optsRef = useRef(options);
  optsRef.current = options;

  const run = useCallback(async (...args: A) => {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      await writeRef.current(...args);
      setSuccess(optsRef.current.successMessage ?? null);
      optsRef.current.onSuccess?.();
      return true;
    } catch (err) {
      setError(toUserError(err));
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);

  const reset = useCallback(() => { setError(null); setSuccess(null); }, []);
  return { run, busy, error, success, reset };
}
