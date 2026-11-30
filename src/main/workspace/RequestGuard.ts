export interface LocalWindow {
  isDestroyed(): boolean;
  webContents: { mainFrame: unknown };
}
export function assertLocalCall(
  event: { sender: unknown; senderFrame: { url: string } | null },
  window: LocalWindow | null,
  args: unknown[],
  count: number,
): void {
  if (
    !window ||
    window.isDestroyed() ||
    args.length !== count ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame ||
    event.senderFrame?.url !== "paperbus://app/index.html"
  )
    throw new Error("Untrusted application request");
}
export function allowedResource(input: string, method: string): string | null {
  try {
    const url = new URL(input);
    if (
      method !== "GET" ||
      url.protocol !== "paperbus:" ||
      url.host !== "app" ||
      url.username ||
      url.password ||
      url.search
    )
      return null;
    const resource = url.pathname === "/" ? "/index.html" : url.pathname;
    return resource === "/index.html" || resource === "/note-window.html" ||
      /^\/assets\/[A-Za-z0-9_.-]+\.(js|mjs|css|svg|png|woff2)$/.test(resource)
      ? resource
      : null;
  } catch {
    return null;
  }
}
