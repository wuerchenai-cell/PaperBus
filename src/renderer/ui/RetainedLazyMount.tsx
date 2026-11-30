import {useEffect, useState, type ReactNode} from 'react';

/** Defer the first mount, then retain the same child owner. The caller controls
 * visibility and its normal save/leave guards; closing is not unmounting. */
export function RetainedLazyMount({active, children}: {active: boolean; children: ReactNode}) {
  const [visited, setVisited] = useState(active);
  useEffect(() => { if (active && !visited) setVisited(true); }, [active, visited]);
  return active || visited ? <>{children}</> : null;
}
