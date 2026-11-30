import { cloneElement, useId, useState, type HTMLAttributes, type ReactElement, type ReactNode, type FocusEvent, type MouseEvent, type KeyboardEvent } from 'react';
export interface ToolbarProps extends HTMLAttributes<HTMLDivElement> { label: string }
export function Toolbar({ label, className = '', ...props }: ToolbarProps) { return <div {...props} role="toolbar" aria-label={label} className={`pb-toolbar ${className}`} /> }
export interface StatusProps extends HTMLAttributes<HTMLSpanElement> { tone?: 'neutral' | 'success' | 'warning' | 'error'; urgent?: boolean }
export function Status({ tone = 'neutral', urgent = false, className = '', ...props }: StatusProps) { return <span {...props} role={urgent && tone === 'error' ? 'alert' : 'status'} className={`pb-status pb-status--${tone} ${className}`} /> }
interface TriggerProps extends HTMLAttributes<HTMLElement> { children?: ReactNode }
export interface TooltipProps { text: string; children: ReactElement<TriggerProps> }
export function Tooltip({ text, children }: TooltipProps) {
  const id = useId(), [open, setOpen] = useState(false), p = children.props;
  const trigger = cloneElement(children, {
    'aria-describedby': [p['aria-describedby'], open ? id : null].filter(Boolean).join(' ') || undefined,
    onFocus: (e: FocusEvent<HTMLElement>) => { p.onFocus?.(e); setOpen(true) }, onBlur: (e: FocusEvent<HTMLElement>) => { p.onBlur?.(e); setOpen(false) },
    onMouseEnter: (e: MouseEvent<HTMLElement>) => { p.onMouseEnter?.(e); setOpen(true) },
    onMouseLeave: (e: MouseEvent<HTMLElement>) => { p.onMouseLeave?.(e) },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => { p.onKeyDown?.(e); if (e.key === 'Escape') setOpen(false) },
  });
  return <span className="pb-tooltip-anchor" onMouseLeave={e => { if (!e.currentTarget.contains(document.activeElement)) setOpen(false) }}>{trigger}{open && <span className="pb-tooltip" role="tooltip" id={id}>{text}</span>}</span>;
}
