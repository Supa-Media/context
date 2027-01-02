export interface FolderReadOptions {
  /** The source's change epoch the read observes; a newer epoch supersedes an older read. */
  readonly epoch?: number;
  readonly signal?: AbortSignal;
  /** The path is a name a file would have, not one anything has named: a device whose whole list lacks it may say so. */
  readonly guessed?: boolean;
  /** The caller has to hear a refusal, so a device does not answer in the server's place. */
  readonly refusals?: boolean;
  /** Read before anybody opened it: what the device holds is enough, and opening it asks the server. */
  readonly ahead?: boolean;
}

/** A read that was cancelled before it could answer. Nothing was dropped from a drawn page for it. */
export class ReadCancelled extends Error {
  constructor(message = "folder read cancelled") {
    super(message);
    this.name = "ReadCancelled";
  }
}

export function isReadCancelled(error: unknown): boolean {
  return error instanceof ReadCancelled || (typeof error === "object" && error !== null && (error as { name?: string }).name === "ReadCancelled");
}
