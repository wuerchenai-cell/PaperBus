import {useEffect, useMemo, useRef, useState} from 'react';

interface ReadingActionOptions {
 failure: string;
 success?: string | ((result: unknown) => string);
 onSuccess?(): void;
}

/** Ephemeral ownership of reader UI actions only. Retiring a view does not
 * cancel its already-issued storage operation or replace any business gate. */
export function useReadingAction(identity: string, scope?: unknown) {
 const owner = useMemo(() => ({}), [identity, scope]);
 const current = useRef<object | null>(owner);
 const lock = useRef<object | null>(null);
 current.current = owner;
 const [state, setState] = useState({owner, busy: false, message: ''});
 useEffect(() => {
  current.current = owner;
  return () => {
   if (current.current === owner) current.current = null;
   if (lock.current === owner) lock.current = null;
  };
 }, [owner]);

 async function run(work: () => unknown | Promise<unknown>, options: ReadingActionOptions): Promise<boolean> {
  if (current.current !== owner || lock.current === owner) return false;
  lock.current = owner;
  setState({owner, busy: true, message: ''});
  let message = '';
  try {
   const result = await work();
   if (current.current !== owner) return false;
   if (result === false) { message = options.failure; return false; }
   options.onSuccess?.();
   message = typeof options.success === 'function' ? options.success(result) : options.success ?? '';
   return true;
  } catch {
   message = options.failure;
   return false;
  } finally {
   if (lock.current === owner) lock.current = null;
   if (current.current === owner) setState({owner, busy: false, message});
  }
 }
 return {
  busy: state.owner === owner && state.busy,
  message: state.owner === owner ? state.message : '',
  run,
  isRunning() { return lock.current === owner; },
  clear() { if (current.current === owner) setState(previous => ({...previous, owner, message: ''})); },
 };
}
