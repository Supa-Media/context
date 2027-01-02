// A share can arrive before the workspace has mounted.
let waiting: string | null = null;
const listeners = new Set<() => void>();

export function shareWaiting(): string | null {
  return waiting;
}

export function shareArrived(url: string): void {
  waiting = url;
  for (const listener of listeners) listener();
}

export function shareTaken(url: string): void {
  if (waiting !== url) return;
  waiting = null;
  for (const listener of listeners) listener();
}

/** What one person shared is never kept in the next person's notes. */
export function forgetShare(): void {
  if (waiting !== null) shareTaken(waiting);
}

export function onShare(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
