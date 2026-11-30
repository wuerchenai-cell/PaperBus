import { useEffect, type KeyboardEvent, type RefObject } from 'react';

/** Local help-window keyboard ownership. Never intercept composition keys or
 * hand a Tab target to a control hidden inside a collapsed details element. */
export function useDialogKeyboard(root: RefObject<HTMLElement>, onEscape: () => void) {
  useEffect(() => {
    const dialog = root.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.querySelector<HTMLElement>('button:not([disabled])')?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [root]);

  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onEscape();
      return;
    }
    if (event.key !== 'Tab' || !root.current) return;
    const dialog = root.current;
    const scope = dialog.querySelector<HTMLElement>('[role="alertdialog"]') ?? dialog;
    const targets = [...scope.querySelectorAll<HTMLElement>(
      'button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],summary,[tabindex]',
    )].filter(element => {
      if (element.tabIndex < 0 || element.closest('[hidden],[inert]') || element.getAttribute('aria-disabled') === 'true') return false;
      let parent = element.parentElement;
      while (parent && parent !== scope) {
        if (parent.tagName === 'DETAILS' && !parent.hasAttribute('open')) {
          const summary = [...parent.children].find(child => child.tagName === 'SUMMARY');
          if (!summary?.contains(element)) return false;
        }
        parent = parent.parentElement;
      }
      return true;
    });
    const first = targets[0];
    const last = targets.at(-1);
    if (!first || !last) {
      event.preventDefault();
      scope.focus({ preventScroll: true });
    } else if (!scope.contains(document.activeElement) || event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
}
