import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  loading?: boolean;
}
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ variant = 'secondary', loading = false, disabled = false, type = 'button', className = '', children, ...rest }, ref) {
  return <button {...rest} ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={`pb-button pb-button--${variant} ${className}`}>{loading && <span aria-hidden="true" className="pb-spinner" />}{children}</button>;
});
export interface IconButtonProps extends Omit<ButtonProps, 'aria-label'> { label: string; children: ReactNode }
export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton({ label, children, className = '', ...props }, ref) {
  return <Button {...props} ref={ref} aria-label={label} className={`pb-icon-button ${className}`}><span aria-hidden="true">{children}</span></Button>;
});
export interface InputProps extends InputHTMLAttributes<HTMLInputElement> { label: string; hint?: string; error?: string }
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input({ label, hint, error, id, className = '', ...props }, ref) {
  const generated = useId(), inputId = id || `pb-input-${generated}`;
  const description = [props['aria-describedby'], hint ? `${inputId}-hint` : null, error ? `${inputId}-error` : null].filter(Boolean).join(' ') || undefined;
  return <div className={`pb-field ${className}`}><label htmlFor={inputId}>{label}</label><input {...props} ref={ref} id={inputId} aria-invalid={error ? 'true' : props['aria-invalid']} aria-describedby={description} />{hint && <span id={`${inputId}-hint`} className="pb-field-hint">{hint}</span>}{error && <span id={`${inputId}-error`} className="pb-field-error">{error}</span>}</div>;
});
