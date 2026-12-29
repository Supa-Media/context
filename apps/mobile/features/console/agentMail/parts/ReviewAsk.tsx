/**
 * A formal position review opened from an ask in Agent Mail (SUPA-521): the mail page's own `ReviewPane` over the
 * existing `project_authority` door. The review's row (`position`) and the seats the reader holds (`mine`) come from
 * the door's `owed` answer, never from an ask's `waiting_on`, which the wire folds to the reader.
 */

import { useEffect, useRef, useState } from "react";
import { Loading } from "../../../design/components/Loading";
import { owedFrom, type OwedItem } from "../../mailPage/owedInbox";
import { ReviewPane } from "../../mailPage/ReviewPane";
import type { OwedAsk } from "../../mailPage/useOwed";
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
  const [found, setFound] = useState<{ item: OwedItem; mine: readonly string[] } | null>(null);
  const row = useRef(askRow);
  row.current = askRow;
  useEffect(() => {
    let live = true;
    setFound(null);
    if (authority === null) return;
    void Promise.resolve(authority({ action: "owed" }))
      .then((body) => {
        if (!live) return;
        const owed = owedFrom(body);
        const item = owed === null ? null : ([...owed.yours, ...owed.team].find((each) => each.path === path) ?? null);
        setFound({ item: item ?? owedItemOf(path, row.current), mine: owed?.positions ?? [] });
      })
      .catch(() => {
        if (live) setFound({ item: owedItemOf(path, row.current), mine: [] });
      });
    return () => {
      live = false;
    };
  }, [authority, path]);
  if (authority !== null && found === null) return <Loading words="Reading the review" place="pane" />;
  return (
    <ReviewPane
      key={path}
      item={found?.item ?? owedItemOf(path, askRow)}
      ask={authority}
      mine={found?.mine ?? []}
      wide={wide}
      backTo="Needs you"
      onDecided={onDecided}
      onOpenNote={onOpenNote}
      onBack={onBack}
      onClose={onClose}
    />
  );
}
