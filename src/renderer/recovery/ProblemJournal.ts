import type {UiProblem} from '../../shared/ui-problem-api';
export type LocalProblem=UiProblem;

const surfaces = new Set(['workbench', 'note', 'pdf', 'image', 'html', 'compare', 'web', 'map', 'tool']);

/** Deliberately ephemeral and bounded. Never stores message/stack, filenames,
 * URLs, source content or rejected promise payloads. No I/O or network. */
export class ProblemJournal {
  private entries: LocalProblem[] = [];
  private listeners = new Set<() => void>();
  private revision = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  getSnapshot = () => this.revision;
  snapshot = () => this.entries.map(entry => ({...entry}));

  record(surface: string, event: LocalProblem['event'], error: unknown): LocalProblem {
    let kind:UiProblem['kind'] = 'Error';
    try {
      if (error instanceof TypeError) kind = 'TypeError';
      else if (error instanceof RangeError) kind = 'RangeError';
      else if (error instanceof ReferenceError) kind = 'ReferenceError';
      else if (error instanceof SyntaxError) kind = 'SyntaxError';
    } catch { /* Error reporting must not execute arbitrary error properties. */ }
    const entry: LocalProblem = {
      id: 'PB-UI-' + crypto.randomUUID(),
      at: new Date().toISOString(),
      surface: surfaces.has(surface) ? surface as UiProblem['surface'] : 'tool',
      event,
      kind,
    };
    this.revision++;
    this.entries = [...this.entries.slice(-49), entry];
    for (const listener of this.listeners) listener();
    return {...entry};
  }
}

export const rendererProblems = new ProblemJournal();
