import React, { useId } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from './cn';

const control =
  'w-full rounded-lg border border-line-strong bg-surface/60 text-fg text-sm placeholder:text-fg-subtle ' +
  'transition-colors duration-150 hover:border-fg-subtle focus:border-ring focus:outline-none focus:ring-2 focus:ring-ring/30 ' +
  'disabled:opacity-60 disabled:cursor-not-allowed aria-[invalid=true]:border-danger';

export interface FieldProps {
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  required?: boolean;
  className?: string;
  /** Receives the generated id so the control can be linked to its label. */
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => React.ReactNode;
}

/** Visible label + control + hint/error, linked for screen readers. */
export const Field: React.FC<FieldProps> = ({ label, hint, error, required, className, children }) => {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={id} className="block text-xs font-medium text-fg-muted">
        {label}
        {required && <span className="text-danger ml-0.5" aria-hidden>*</span>}
      </label>
      {children({ id, describedBy, invalid: !!error })}
      {error ? (
        <p id={errorId} className="text-xs text-danger">{error}</p>
      ) : (
        hint && <p id={hintId} className="text-xs text-fg-subtle">{hint}</p>
      )}
    </div>
  );
};

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...rest }, ref) => <input ref={ref} className={cn(control, 'h-10 sm:h-9 px-3', className)} {...rest} />,
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className, rows = 3, ...rest }, ref) => (
    <textarea ref={ref} rows={rows} className={cn(control, 'px-3 py-2 resize-y', className)} {...rest} />
  ),
);
Textarea.displayName = 'Textarea';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...rest }, ref) => (
    <div className="relative">
      <select ref={ref} className={cn(control, 'h-10 sm:h-9 pl-3 pr-9 appearance-none cursor-pointer', className)} {...rest}>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" aria-hidden />
    </div>
  ),
);
Select.displayName = 'Select';

export interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: React.ReactNode;
  /** Accessible name when no visible label is rendered (e.g. table row selection). */
  'aria-label'?: string;
  indeterminate?: boolean;
}

export const Checkbox: React.FC<CheckboxProps> = ({ label, className, indeterminate, ...rest }) => {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!indeterminate;
  }, [indeterminate]);
  const box = (
    <input
      ref={ref}
      type="checkbox"
      className={cn('w-4 h-4 rounded border-line-strong accent-brand-500 cursor-pointer shrink-0', !label && className)}
      {...rest}
    />
  );
  if (!label) return box;
  return (
    <label className={cn('inline-flex items-center gap-2 text-sm text-fg-muted cursor-pointer select-none', className)}>
      {box}
      {label}
    </label>
  );
};
