/**
 * Public links that were asked for and may not exist yet.
 *
 * "Create link" in the share dialog is one or two server calls (open the note
 * to the workspace, then mint the link), and the dialog learns of the link from
 * a subscription after that. Copy link sits beside it the whole time. Pressed
 * in between, it used to see no public link and copy the workspace link, so
 * the person it was sent to landed on a sign-in page (Dev, 2026-12-26).
 *
 * So each press is kept here until the share list shows its link, and Copy
 * link asks `settled` before it decides which link to copy.
 *
 * A failed press is remembered for one copy: the owner asked for a public
 * link, and quietly handing over the other kind is the same mistake again.
 */
export interface Publications {
  /** A press that should end in a public link. `work` answers whether it did. */
  start(path: string, work: Promise<boolean>): void;
  /** The owner moved the note somewhere else: whatever was asked no longer counts. */
  forget(path: string): void;
  /** The share list shows these public links now, so the list answers for them from here on. */
  seen(paths: ReadonlySet<string>): void;
  /** Waits for the newest press on this path. `null` when there is none. */
  settled(path: string): Promise<"public" | "failed" | null>;
}

interface Press {
  work: Promise<boolean>;
  forgotten: boolean;
}

export function createPublications(): Publications {
  const held = new Map<string, Press>();
  return {
    start(path, work) {
      held.set(path, { work: work.catch(() => false), forgotten: false });
    },
    forget(path) {
      const press = held.get(path);
      if (press !== undefined) press.forgotten = true;
      held.delete(path);
    },
    seen(paths) {
      for (const path of paths) held.delete(path);
    },
    async settled(path) {
      for (;;) {
        const press = held.get(path);
        if (press === undefined) return null;
        const landed = await press.work;
        const newer = held.get(path);
        // Pressed again while this waited: the newer press is the answer.
        if (newer !== undefined && newer !== press) continue;
        if (press.forgotten) return null;
        if (landed) return "public";
        held.delete(path);
        return "failed";
      }
    },
  };
}
