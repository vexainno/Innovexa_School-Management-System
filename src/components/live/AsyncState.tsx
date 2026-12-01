import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Inbox, RefreshCw, PlugZap } from 'lucide-react';
import type { Query } from '@/lib/useQuery';
import type { UserError } from '@/lib/errors';

/** Renders loading / error / empty states for a query, and `children` with the data. */
export function AsyncState<T>({ query, children, isEmpty, empty, skeletonRows = 4 }: {
  query: Query<T>;
  children: (data: T) => ReactNode;
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  skeletonRows?: number;
}) {
  if (query.status === 'loading') {
    return (
      <div className="space-y-2 animate-pulse" aria-busy="true" aria-label="Loading">
        {Array.from({ length: skeletonRows }, (_, i) => <div key={i} className="h-10 rounded-lg bg-navy-100/70" />)}
      </div>
    );
  }
  if (query.status === 'error') {
    return (
      <div role="alert" className="rounded-lg border border-error-200 bg-error-50 px-4 py-4 text-sm text-error-700 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <span className="flex items-start gap-2"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{query.error.message}</span>
        <button type="button" className="btn-secondary text-sm py-1.5 shrink-0" onClick={query.reload}><RefreshCw className="w-4 h-4" /> Try again</button>
      </div>
    );
  }
  if (isEmpty?.(query.data)) {
    return (
      <div className="text-center py-10 text-sm text-navy-500">
        <Inbox className="w-8 h-8 mx-auto text-navy-300 mb-2" />
        {empty ?? 'Nothing here yet.'}
      </div>
    );
  }
  return <>{children(query.data)}</>;
}

/** Inline result of a form submission. */
export function FormFeedback({ error, success }: { error: UserError | null; success?: string | null }) {
  if (error) {
    return <p role="alert" className="flex items-start gap-2 rounded-lg border border-error-200 bg-error-50 px-3 py-2 text-sm text-error-700"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{error.message}</p>;
  }
  if (success) {
    return <p role="status" className="flex items-start gap-2 rounded-lg border border-success-200 bg-success-50 px-3 py-2 text-sm text-success-800"><CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />{success}</p>;
  }
  return null;
}

/** Shown in live mode for screens that are not connected to the database yet. */
export function ModuleNotConnected({ title }: { title?: string }) {
  return (
    <div className="card p-8 max-w-xl mx-auto text-center">
      <PlugZap className="w-10 h-10 mx-auto text-navy-400" />
      <h1 className="text-xl font-semibold font-display text-navy-900 mt-3">{title ?? 'This area is not available yet'}</h1>
      <p className="text-sm text-navy-600 mt-2">
        This part of InnosysEdu is not yet connected to the school database, so it is switched off rather than showing sample information.
        It will be enabled in a later release.
      </p>
    </div>
  );
}
