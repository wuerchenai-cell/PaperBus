import { useId, useRef, type ReactNode, type KeyboardEvent } from 'react';
export interface TabItem { id: string; label: ReactNode; disabled?: boolean; content?: ReactNode }
export interface TabsProps { items: readonly TabItem[]; value: string; onChange: (id: string) => void; label: string; orientation?: 'horizontal' | 'vertical'; className?: string }
export function Tabs({ items, value, onChange, label, orientation = 'horizontal', className = '' }: TabsProps) {
  const prefix = useId(), buttons = useRef<Array<HTMLButtonElement | null>>([]);
  const enabled = items.map((item, i) => !item.disabled ? i : -1).filter(i => i >= 0);
  const active = items.findIndex(item => item.id === value && !item.disabled), focused = active >= 0 ? active : enabled[0];
  const select = (i: number, focus = false) => { const item = items[i]; if (!item || item.disabled) return; if (focus) buttons.current[i]?.focus(); if (item.id !== value) onChange(item.id) };
  function key(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const forward = orientation === 'vertical' ? 'ArrowDown' : 'ArrowRight', backward = orientation === 'vertical' ? 'ArrowUp' : 'ArrowLeft';
    let target: number | undefined;
    if (event.key === 'Home') target = enabled[0]; else if (event.key === 'End') target = enabled.at(-1);
    else if (event.key === forward || event.key === backward) { const at = enabled.indexOf(index), delta = event.key === forward ? 1 : -1; target = enabled[(at + delta + enabled.length) % enabled.length] }
    if (target !== undefined) { event.preventDefault(); select(target, true) }
  }
  return <div className={`pb-tabs ${className}`}><div role="tablist" aria-label={label} aria-orientation={orientation} className="pb-tablist">{items.map((item, i) => <button key={item.id} ref={node => { buttons.current[i] = node }} id={`${prefix}-tab-${i}`} type="button" role="tab" aria-selected={i === active} aria-controls={item.content !== undefined ? `${prefix}-panel-${i}` : undefined} disabled={item.disabled} tabIndex={i === focused ? 0 : -1} onClick={() => select(i)} onKeyDown={e => key(e, i)}>{item.label}</button>)}</div>{items.map((item, i) => item.content !== undefined ? <div key={item.id} id={`${prefix}-panel-${i}`} role="tabpanel" aria-labelledby={`${prefix}-tab-${i}`} hidden={i !== active} tabIndex={0} className="pb-tabpanel">{item.content}</div> : null)}</div>;
}
