export type PdfSelection =
  | { kind: 'cancelled' }
  | { kind: 'selected'; name: string; bytes: number }
  | { kind: 'error'; message: string };

export interface ShellApi {
  getEnvironment(): Promise<{ version: string; platform: string }>;
  choosePdf(): Promise<PdfSelection>;
}

declare global {
  interface Window { paperbus: ShellApi }
}
