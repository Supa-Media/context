/**
 * A formal position review opened from an ask in Agent Mail (SUPA-521): the mail page's own `ReviewPane` over the
 * existing `project_authority` door. The review's row (`position`) and the seats the reader holds (`mine`) come from
 * the door's `owed` answer, never from an ask's `waiting_on`, which the wire folds to the reader.
 */

import { usePositionNames } from "../../mailPage/usePositionNames";
import { owedFrom, type OwedItem } from "../../mailPage/owedInbox";
import { ReviewPane } from "../../mailPage/ReviewPane";
import { readOwed, type OwedAsk } from "../../mailPage/useOwed";
import type { AskRow } from "../data/types";

/** A review's `OwedItem`: the list's own row where the owed answer has it, else what the ask says. */
export function owedItemOf(path: string, ask: Pick<AskRow, "ask" | "topic" | "since" | "overdue"> | null): OwedItem {
  const openedAt = ask === null ? 0 : Date.parse(ask.since);
  return {
    id: ask?.ask ?? path,
    source: "review",
    path,
    thread: "",
    topic: ask !== null && ask.topic !== "" ? ask.topic : null,
    position: null,
    owedBy: null,
    handledBy: null,
    via: "holder",
    power: null,
    openedAt: Number.isFinite(openedAt) ? openedAt : 0,
    dueAt: null,
    state: "waiting",
    blockedOn: null,
    blockedUntil: null,
    overdue: ask?.overdue === true,
    startedBy: null,
    mayClaim: false,
  };
}

export function ReviewAsk({
  path,
  askRow,
  authority,
  wide,
  onDecided,
  onOpenNote,
  onBack,
  onClose,
}: {
  /** The review's `rv-` id. */
  path: string;
  /** The ask row, while the list still holds it. */
  askRow: AskRow | null;
  authority: OwedAsk | null;
  wide: boolean;
  onDecided: () => void;
  /** Opens the reviewed note, at its thread when the review names one. */
  onOpenNote: (path: string, thread: string | null) => void;
  onBack?: () => void;
  onClose?: () => void;
}) {
  usePositionNames(authority);
  return (
    <ReviewPane
      key={path}
      item={owedItemOf(path, askRow)}
      ask={authority}
      mine={[]}
      readSeats={readSeats}
      closeLabel="Hide this panel"
      wide={wide}
      backTo="Needs you"
      onDecided={onDecided}
      onOpenNote={onOpenNote}
      onBack={onBack}
      onClose={onClose}
    />
  );
}

// Re-read the obligation with every revision, including after a partial approval or handover.
async function readSeats(ask: OwedAsk, path: string) {
  const body = await readOwed(ask);
  const owed = owedFrom(body);
  if (!owed || !body || typeof body !== "object" || !("positions" in body) || !Array.isArray(body.positions) ||
      body.positions.length !== owed.positions.length) return null;
  const item = [...owed.yours, ...owed.team].find((each) => each.source === "review" && each.path === path);
  return { item, mine: owed.positions };
}
