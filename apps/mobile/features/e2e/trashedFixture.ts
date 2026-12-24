import { useMemo, useState } from "react";
import type { ToastSpec } from "../design/components/Toast";
import type { ConsoleData } from "../console/types";

const DAY = 24 * 60 * 60 * 1000;

const ANA = { userId: "ana", role: "editor", handle: "ana", name: "Ana", joinedAt: 0, isMe: false };

/** `?line=`: the quiet line under a delete, each way it can go. */
const LINES: Record<string, Omit<ToastSpec, "id">> = {
  deleted: { icon: "trash", message: "Moved context-lc to trash" },
  refused: { icon: "bang", message: "Couldn't move context-lc to trash", action: "Try again" },
  long: { icon: "offline", message: "Will move quarterly-planning-and-budget-review-for-the-riverside-studio-second-draft to trash when online" },
  offline: { icon: "offline", message: "Will move context-lc to trash when online" },
};

/**
 * The console fixture's trash states, which the demo browser never reaches on
 * its own. `?trashed=1`: the open note, deleted by somebody else a minute ago
 * while it was being read. `?trashed=opened`: one this person deleted, opened
 * from the trash; `?trashed=soon`: the same in its last week. Restore puts it
 * back to an ordinary note, as the real one does. `?line=deleted`, `refused`,
 * `offline` or `long` (a name that does not fit): the line a delete leaves.
 */
export function useTrashedFixture(data: ConsoleData, trashed: string | null, line: string | null): ConsoleData {
  const [restored, setRestored] = useState(false);
  const [said, setSaid] = useState(true);
  const [now] = useState(() => Date.now());
  const path = data.files.editor.path;
  return useMemo(() => {
    const spec = line === null || !said ? undefined : LINES[line];
    const toasts = spec === undefined ? data.files.toasts : [{ ...spec, id: "fixture", undo: () => setSaid(false) }];
    if (trashed === null || restored || path === null) return { ...data, files: { ...data.files, toasts } };
    const other = trashed === "1";
    return {
      ...data,
      members: { ...data.members, members: [...(data.members?.members ?? []), ANA] },
      files: {
        ...data.files,
        toasts,
        canEdit: true,
        trashed: {
          path,
          trash: `.context/trash/fixture/${path}`,
          at: other ? now - 60_000 : trashed === "soon" ? now - 27 * DAY : now,
          byYou: !other,
          byName: other ? "@ana" : null,
          whileOpen: other,
          eraseAt: now + (trashed === "soon" ? 3 : 30) * DAY,
        },
        restoreTrashed: () => setRestored(true),
      },
    };
  }, [data, line, now, path, restored, said, trashed]);
}
