import { Children, useId } from 'react';
import { Icon } from './Icon';
import { Select } from './Select';
import { label } from '../features/shared/format';

export function Button({
  children,
  variant = 'secondary',
  busy = false,
  className = '',
  ...props
}) {
  return (
    <button
      type="button"
      className={`button button-${variant} ${className}`}
      {...props}
      disabled={busy || props.disabled}
      aria-busy={busy}
    >
      {busy && <span className="spinner" />}
      {children}
    </button>
  );
}

export function Field({ label: title, hint, children, ...props }) {
  const id = useId();
  const options = children
    ? Children.toArray(children).flatMap((child) => {
        if (child.type === Options) {
          return child.props.values.map((value) => ({ value, label: label(value) }));
        }

        return [
          {
            value: String(child.props.value),
            label: child.props.children,
            disabled: child.props.disabled,
          },
        ];
      })
    : [];

  return (
    <div className="field">
      <label htmlFor={id}>{title}</label>
      {children ? (
        <Select
          id={id}
          options={options}
          aria-describedby={hint ? `${id}-hint` : undefined}
          {...props}
        />
      ) : (
        <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} {...props} />
      )}
      {hint && <small id={`${id}-hint`}>{hint}</small>}
    </div>
  );
}

export function Options({ values }) {
  return values.map((value) => (
    <option key={value} value={value}>
      {label(value)}
    </option>
  ));
}

export function Badge({ value }) {
  let tone = 'neutral';

  if (['REJECTED', 'OVERDUE', 'REVOKED', 'FAILED', 'DISABLED', 'EXPIRED'].includes(value)) {
    tone = 'danger';
  } else if (
    ['OFFER', 'ACCEPTED', 'JOINED', 'HEALTHY', 'ASSISTED', 'DONE', 'CONNECTED', 'ACTIVE'].includes(
      value,
    )
  ) {
    tone = 'success';
  } else if (['INTERVIEW', 'SCREENING', 'APPLIED', 'SYNCING', 'SHADOW', 'OPEN'].includes(value)) {
    tone = 'accent';
  }

  return (
    <span className={`badge badge-${tone}`} data-value={value}>
      {label(value)}
    </span>
  );
}

export function PageHeader({ title, description, children }) {
  return (
    <header className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="empty-state">
      <span className="empty-orbit" aria-hidden="true" />
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

/** Preserve the original form and explain stale writes without silently overwriting data. */
export function ErrorNotice({ error, onRetry }) {
  if (!error) {
    return null;
  }

  return (
    <div className="notice notice-error" role="alert">
      <div>
        <strong>
          {error.status === 409 ? 'This item has changed.' : 'We couldn’t complete that.'}
        </strong>
        <p>{error.message}</p>
        {Array.isArray(error.details) && (
          <ul>
            {error.details.map((issue, index) => (
              <li key={index}>
                {issue.path ? `${label(issue.path)}: ` : ''}
                {issue.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      {onRetry && (
        <Button onClick={onRetry}>{error.status === 409 ? 'Refresh' : 'Try again'}</Button>
      )}
    </div>
  );
}

export function ResourceState({ resource, children }) {
  if (resource.loading) {
    return (
      <div className="loading-state" role="status">
        <span className="spinner" /> Loading your workspace…
      </div>
    );
  }

  if (resource.error) {
    return <ErrorNotice error={resource.error} onRetry={resource.reload} />;
  }

  return children;
}

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true" />
      HireOrbit
    </span>
  );
}

export function CloseButton({ onClick }) {
  return (
    <Button onClick={onClick} className="icon-button" aria-label="Close dialog">
      <Icon name="close" />
    </Button>
  );
}
