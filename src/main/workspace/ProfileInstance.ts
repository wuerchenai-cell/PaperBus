interface InstanceApp {
  requestSingleInstanceLock(): boolean;
  exit(code: number): void;
  on(event: 'second-instance', listener: () => void): unknown;
}
interface ExistingWindow {
  isDestroyed(): boolean;
  isMinimized(): boolean;
  isVisible(): boolean;
  restore(): void;
  show(): void;
  focus(): void;
}

/** Call after choosing the existing userData profile and before opening the
 * vault. Electron owns this OS lock; never remove a lock file or import argv. */
export function prepareProfileInstance(app: InstanceApp, current: () => ExistingWindow | null, isClosing: () => boolean) {
  const isOwner = app.requestSingleInstanceLock();
  let pendingFocus = false;

  const focusExisting = () => {
    if (!pendingFocus || isClosing()) return;
    const window = current();
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    if (!window.isVisible()) window.show();
    window.focus();
    pendingFocus = false;
  };

  if (!isOwner) {
    app.exit(0);
  } else {
    app.on('second-instance', () => {
      pendingFocus = true;
      focusExisting();
    });
  }

  return {isOwner, windowReady: focusExisting};
}
