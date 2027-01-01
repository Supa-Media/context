/**
 * Everybody else's carets in the phone's editor, and this person's own on everybody else's screen. The web editor does
 * the same with no bridge between (`liveEditorWeb/LiveEditor.web.tsx`): the places are worked out against the shared
 * document the guest holds (`setCaretDocument` in `guest.ts`), and drawn by the same extension.
 */
import type { Extension } from "@codemirror/state";
import { remoteCarets, reportSelection, setCaretLabels } from "../../presence/remoteCarets";
import { ViewPlugin } from "@codemirror/view";
import type { PresenceMember } from "../../presence/protocol";
import { PROTOCOL_VERSION, type ToHost } from "./protocol";

/** A phone's flag is the small one. */
const compactFlags = ViewPlugin.define((view) => {
  queueMicrotask(() => {
    if (view.dom.isConnected) view.dispatch({ effects: setCaretLabels.of("compact") });
  });
  return {};
});

export const guestCarets = (post: (message: ToHost) => void): Extension => [
  remoteCarets(),
  compactFlags,
  reportSelection(() => (anchor, head, carried) => post({ v: PROTOCOL_VERSION, type: "selection", anchor, head, ...(carried === true ? { carried } : {}) })),
];

const words = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The carets off the wire, checked field by field: a name is drawn into the note. */
export function wireCarets(value: unknown): PresenceMember[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((one: Partial<PresenceMember> | null) =>
    typeof one?.id === "string" && typeof one.name === "string"
      ? [{ id: one.id, name: one.name, color: words(one.color), anchor: words(one.anchor), head: words(one.head), ...(Number.isSafeInteger(one.moves) ? { moves: one.moves } : {}), canWrite: one.canWrite === true, isAgent: one.isAgent === true, isYou: one.isYou === true }]
      : [],
  );
}
