import type { ReactNode } from 'react';

export function EmptyState({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty">
      <div className="record" aria-hidden />
      <h2>{title}</h2>
      {children && <p>{children}</p>}
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

export function ErrorBanner({ message, onRetry, action }: { message: string; onRetry?: () => void; action?: ReactNode }) {
  return (
    <div className="banner" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button className="btn btn-sm btn-ghost" onClick={onRetry}>
          Retry
        </button>
      )}
      {action}
    </div>
  );
}

export function SkeletonRows({ count = 5 }: { count?: number }) {
  return (
    <div aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} style={{ display: 'flex', gap: 12, padding: '12px 0' }}>
          <div className="skeleton" style={{ width: 60, height: 60 }} />
          <div style={{ flex: 1 }}>
            <div className="skeleton" style={{ height: 14, width: '70%', marginTop: 6 }} />
            <div className="skeleton" style={{ height: 12, width: '45%', marginTop: 10 }} />
          </div>
        </div>
      ))}
    </div>
  );
}
