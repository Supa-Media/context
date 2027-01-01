/**
 * Other people's carets, drawn in this editor.
 *
 * A `StateField` holding the roster, a `StateEffect` to replace it, and a set
 * of decorations built from it. No socket, no React, no timers: the extension
 * takes members and draws them, which is why `buildCaretDecorations` is
 * exported and tested directly rather than through a mounted editor.
 *
 * ## Offsets from a peer are not positions in this document
 *
 * They arrive from somebody else's browser, relayed by a gateway that has never
 * seen the note and therefore cannot check them. They can be past the end of
 * the document, in either order, or the same. Every one of them is clamped here
 * before it becomes a range, because a CodeMirror range built past `doc.length`
 * throws — and it throws inside the update cycle of an editor somebody is
 * typing in, which loses their next keystrokes rather than their peer's caret.
 *
 * ## The label is not a tooltip
 *
 * It is an inline widget with `side: 1`, so it sits after the caret's position
 * and does not shift the text: a label that took part in layout would reflow
 * the paragraph every time somebody else moved, which is the visual equivalent
 * of somebody typing in your line. It is `pointer-events: none` for the same
 * reason — a peer's name must never eat a click meant for the word under it.
 *
 * ## A phone draws a smaller label
 *
 * The phone artboards (2026-09-27) first hid the flags on phones, because at
 * 390pt a full flag lies over the words being read and clips at the edge of the
 * glass. The owner then asked why a phone could not see who was typing
 * (2026-09-28), so a phone gets a compact flag instead: smaller type, a tighter
 * pad, and a width cap that ends a long name in an ellipsis. It still fades
 * like the full one. The editor picks the size by density and says so with
 * `setCaretLabels`; this file only obeys. A flag that would cross the note's
 * right edge opens leftwards instead (`caretFlagFit.ts`).
 *
 * ## One box
 *
 * A caret is a zero-width `inline-block` a line tall, with its bar and its flag
 * both absolutely positioned inside it. It used to be an empty inline span
 * drawing a border, with the flag positioned against that span. On a phone
 * (the owner's homepage screenshots, 2026-09-28) that left pink stubs on a
 * blank line, a second caret at the start of a line the peer had typed past,
 * and a flag floating free of any caret, while the document itself held one
 * caret per member throughout (sampled every 150ms at 390 and 440pt). So the
 * leftovers were paint, not roster: most likely WebKit not repainting a
 * relatively positioned *empty inline*, whose box is derived from line boxes
 * that change under it as the line fills. An atomic box has bounds of its own,
 * a real height on an empty line, and is never split across line fragments.
 */

import { EditorView, Decoration, ViewPlugin, WidgetType } from "@codemirror/view";
import type { DecorationSet, ViewUpdate } from "@codemirror/view";
import { StateEffect, StateField, RangeSetBuilder, Transaction } from "@codemirror/state";
import type { EditorState, Extension } from "@codemirror/state";
import { clampToDocument, type PresenceMember } from "./protocol";
import { cursorOffset } from "./cursorPlace";
import { botNode, faceNode } from "../faces/faceDom";
import { agentShown } from "../faces/botIdentity";
import type * as Y from "yjs";
import { darkColors } from "../../design/tokens/colors";
import { caretFlagFit, FLIP_CLASS, LIFT_PROPERTY, ROOM_PROPERTY } from "./caretFlagFit";

/** Replace the whole roster. Nothing here merges: the reducer already did. */
/** How carets carry their name flags: full size, the phone's compact size, or not at all. */
export type CaretLabels = "full" | "compact" | "none";


export const setRemoteCarets = StateEffect.define<PresenceMember[]>();

/**
 * How long a label stays visible after its caret last moved.
 *
 * Long enough to read a handle, short enough that four people in one paragraph
 * do not permanently cover the text they are all looking at. The caret itself
 * never fades — the label is the noisy part.
 */
export const CARET_LABEL_MS = 3_000;

/**
 * How long the caret of your own other device stays after it last moved.
 *
 * It is the device you are typing on, and only while you are (Dev2, 2026-12-31: "it's fine to hide your own cursors, but
 * we should show an active cursor"). One left where you last typed, or by a connection that died, is nobody (Dev2,
 * 2026-10-27).
 */
export const OWN_CARET_MS = 10_000;

class CaretWidget extends WidgetType {
  constructor(
    readonly name: string,
    readonly color: string,
    readonly labelled: CaretLabels,
    readonly agent: boolean,
  ) {
    super();
  }

  // Without this, every roster update replaces every widget in the document,
  // which makes the labels flicker on somebody else's keystroke.
  eq(other: CaretWidget): boolean {
    return (
      other.name === this.name &&
      other.color === this.color &&
      other.labelled === this.labelled &&
      other.agent === this.agent
    );
  }

  toDOM(): HTMLElement {
    // One positioned box, the bar and the flag both inside it: see the file
    // header's "One box" for what drawing them separately cost on a phone.
    const caret = document.createElement("span");
    caret.className = "cm-presence-caret";
    caret.setAttribute("aria-hidden", "true");
    const bar = document.createElement("span");
    bar.className = "cm-presence-bar";
    bar.style.backgroundColor = this.color;
    caret.appendChild(bar);
    // The name is set as *text*, never as markup. It has been stripped twice
    // before it got here and this is the third place it cannot become HTML.
    if (this.labelled !== "none") {
      const label = document.createElement("span");
      label.className =
        this.labelled === "compact" ? "cm-presence-label cm-presence-label-compact" : "cm-presence-label";
      label.style.backgroundColor = this.color;
      // A face, then the name: "@jon" is @jon's face and "@jon". An agent is
      // its bot, by the bot's own logo (or initial) and name, else unbound:
      // its person's face, faded in a dashed ring, and "@jon (unbound)",
      // never the person themselves, the app it runs in, nor a robot (Seyi,
      // 2026-12-03 and 2026-12-05; `faces/botIdentity.ts` `agentShown`). An
      // older gateway's "@jon's Claude" is drawn as "@jon (unbound)".
      const shown = this.agent ? agentShown(this.name) : null;
      const agent = shown === null ? this.name : shown.kind === "unbound" ? shown.name : shown.bot.name;
      const face =
        shown !== null
          ? shown.kind === "bot"
            ? botNode(shown.bot, "cm-presence-owner", "colour")
            : unboundNode(faceNode(shown.person, "cm-presence-owner"))
          : this.name.startsWith("@")
            ? faceNode(this.name, "cm-presence-owner")
            : null;
      if (face !== null) {
        face.style.cssText +=
          "display: inline-block; width: 1.15em; height: 1.15em; border-radius: 50%; margin-right: 4px; vertical-align: -0.2em; line-height: 1.15em; text-align: center;";
        label.appendChild(face);
      }
      label.appendChild(document.createTextNode(agent));
      label.title = agent;
      caret.appendChild(label);
    }
    return caret;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/**
 * The decorations for one roster against one document length.
 *
 * Pure, and exported for the tests: given members and a length, this is every
 * range that will be drawn. `RangeSetBuilder` needs them in document order, so
 * they are sorted by position first — an unsorted add is the error that reads
 * as "Ranges must be added sorted" from inside an editor somebody is using.
 */
export function buildCaretDecorations(
  members: PresenceMember[],
  docLength: number,
  now: number,
  lastMoved: Map<string, number>,
  /**
   * Resolves a peer's relative position into an offset in *this* document.
   *
   * Absent in the tests that only care about geometry, and then a member whose
   * position cannot be resolved is simply not drawn — which is also the
   * behaviour when a peer's caret refers to text this client has not received
   * yet, and is why this returns `null` rather than guessing at zero.
   */
  resolve?: (encoded: string) => number | null,
  /**
   * How a caret's name flag is drawn: compact on a phone, where a full flag
   * covers what is being read (see the file header). "none" overrides a tool's
   * never-fading flag too.
   */
  labels: CaretLabels = "full",
): DecorationSet {
  const ranges: { from: number; to: number; deco: Decoration }[] = [];

  for (const member of members) {
    const rawAnchor = member.anchor === null ? null : (resolve?.(member.anchor) ?? null);
    const rawHead = member.head === null ? null : (resolve?.(member.head) ?? null);
    // A caret whose position this document cannot place is not drawn at all.
    // Drawing it at zero would put somebody's name at the top of the note and
    // claim they are there.
    if (rawHead === null) continue;
    const movedAt = lastMoved.get(member.id) ?? 0;
    if (member.isYou && now - movedAt >= OWN_CARET_MS) continue;
    const anchor = clampToDocument(rawAnchor ?? rawHead, docLength);
    const head = clampToDocument(rawHead, docLength);
    const from = Math.min(anchor, head);
    const to = Math.max(anchor, head);

    if (from !== to) {
      ranges.push({
        from,
        to,
        deco: Decoration.mark({
          class: "cm-presence-selection",
          attributes: { style: `background-color: ${withAlpha(inkFor(member))}` },
        }),
      });
    }

    /*
      A label fades because the caret keeps moving and the colour is enough to
      tell two colleagues apart once you have read their names. A tool's caret
      does neither: it appears once when a write lands, does not move again,
      and is taken down about a minute later. Fading its label leaves an
      unexplained caret sitting in somebody's note for the rest of that minute,
      which is the question this feature exists to answer.
    */
    const labelled = member.isAgent || now - movedAt < CARET_LABEL_MS ? labels : "none";
    ranges.push({
      from: head,
      to: head,
      deco: Decoration.widget({ widget: new CaretWidget(member.isYou ? "You" : member.name, inkFor(member), labelled, member.isAgent), side: 1 }),
    });
  }

  ranges.sort((a, b) => a.from - b.from || a.to - b.to);
  const builder = new RangeSetBuilder<Decoration>();
  for (const range of ranges) builder.add(range.from, range.to, range.deco);
  return builder.finish();
}

/**
 * The colour a member is drawn in.
 *
 * A peer that sent nothing usable gets the muted chrome token rather than a
 * hue: an unknown member should read as present and unremarkable, not as a
 * ninth person in a palette of eight.
 */
function inkFor(member: PresenceMember): string {
  return member.color ?? darkColors.chromeMuted;
}

/** A selection highlight at the caret colour, kept light enough to read through. */
function withAlpha(color: string): string {
  const hex = /^#([0-9a-fA-F]{6})$/.exec(color);
  if (!hex) return `rgba(141, 133, 123, 0.22)`;
  const value = hex[1];
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, 0.22)`;
}

interface CaretState {
  members: PresenceMember[];
  /** When each member's caret last changed, for the label's fade. */
  lastMoved: Map<string, number>;
}

/** Only the time has moved on: a name flag fades, or your own other device has been still for `OWN_CARET_MS`. */
const timePassed = StateEffect.define<null>();

const caretState = StateField.define<CaretState>({
  create(): CaretState {
    return { members: [], lastMoved: new Map() };
  },
  update(value, transaction): CaretState {
    let next = value;
    for (const effect of transaction.effects) {
      // The time is what changed: a new state is what draws the carets again.
      if (effect.is(timePassed)) next = { ...next };
      if (!effect.is(setRemoteCarets)) continue;
      const now = Date.now();
      const lastMoved = new Map(value.lastMoved);
      for (const member of effect.value) {
        const previous = value.members.find((one) => one.id === member.id);
        // Your own other device counts from when it moves, not from when its place is first heard: a reconnect joins
        // with no place and then says where it was left.
        const moved = previous === undefined ? !member.isYou : previous.moves !== member.moves || previous.head !== member.head || previous.anchor !== member.anchor;
        if (moved && !(member.isYou && previous?.head === null)) {
          lastMoved.set(member.id, now);
        }
      }
      // Members who left stop being remembered, so the map cannot grow for the
      // life of a long editing session.
      for (const id of lastMoved.keys()) {
        if (!effect.value.some((one) => one.id === id)) lastMoved.delete(id);
      }
      next = { members: effect.value, lastMoved };
    }
    return next;
  },
});

/**
 * How carets carry name flags in this editor. The editor sets it from its
 * density (`LiveEditor.web.tsx`): compact on a phone. Full until told
 * otherwise, so an editor nobody configures behaves as it always did.
 */
export const setCaretLabels = StateEffect.define<CaretLabels>();

const caretLabels = StateField.define<CaretLabels>({
  create: () => "full",
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setCaretLabels)) return effect.value;
    }
    return value;
  },
});

/** Read back what `setCaretLabels` last said, for the editor's own checks. */
export function caretLabelsShown(state: EditorState): CaretLabels {
  return state.field(caretLabels, false) ?? "full";
}

/**
 * The document carets are resolved against, set when the room binds.
 *
 * A relative position is meaningless without the document it refers to, so the
 * extension needs the `Y.Doc` to draw anything at all. Held in a `StateField`
 * alongside the roster rather than captured in a closure, for the reason the
 * roster is: the editor is built before the room answers.
 */
export const setCaretDocument = StateEffect.define<Y.Doc | null>();

const caretDocument = StateField.define<Y.Doc | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setCaretDocument)) return effect.value;
    }
    return value;
  },
});

const caretDecorations = EditorView.decorations.compute(
  [caretState, caretDocument, caretLabels, "doc"],
  (state) => {
    const held = state.field(caretState);
    const doc = state.field(caretDocument);
    return buildCaretDecorations(
      held.members,
      state.doc.length,
      Date.now(),
      held.lastMoved,
      doc === null ? undefined : (encoded) => cursorOffset(encoded, doc),
      state.field(caretLabels),
    );
  },
);

/**
 * Repaint once a label is due to fade.
 *
 * Without this the label hangs until the next unrelated update — which, for
 * somebody reading rather than typing, can be a long time. One timer, armed
 * only while a label is actually showing, so an editor with nobody else in it
 * schedules nothing.
 */
const caretLabelTimer = EditorView.updateListener.of((update: ViewUpdate) => {
  if (!update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setRemoteCarets)))) return;
  const view = update.view;
  window.setTimeout(() => {
    // The carets are drawn again against a newer `Date.now()`, and the label drops out.
    if (view.dom.isConnected) view.dispatch({ effects: timePassed.of(null) });
  }, CARET_LABEL_MS + 50);
});

/** Takes your other device's caret down once it has been still: one timer, armed only while there is one. */
const ownCaretTimer = ViewPlugin.fromClass(class {
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly view: EditorView) {}
  update(update: ViewUpdate) {
    if (!update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setRemoteCarets) || effect.is(timePassed)))) return;
    clearTimeout(this.timer);
    const { members, lastMoved } = update.state.field(caretState);
    const moved = members.flatMap((member) => (member.isYou && lastMoved.has(member.id) ? [lastMoved.get(member.id)!] : []));
    const left = moved.map((at) => at + OWN_CARET_MS - Date.now()).filter((ms) => ms > 0);
    if (left.length > 0) this.timer = setTimeout(() => this.view.dispatch({ effects: timePassed.of(null) }), Math.min(...left) + 50);
  }
  destroy() {
    clearTimeout(this.timer);
  }
});

const caretTheme = EditorView.baseTheme({
  // A zero-width atomic box a line tall, on an empty line as on a full one.
  ".cm-presence-caret": {
    position: "relative",
    display: "inline-block",
    width: "0",
    height: "1.2em",
    verticalAlign: "text-bottom",
    pointerEvents: "none",
  },
  ".cm-presence-bar": {
    position: "absolute",
    left: "-1px",
    // Grows upward with a lifted flag (`caretFlagFit`), so the two stay joined.
    top: `calc(-1 * var(${LIFT_PROPERTY}, 0px))`,
    bottom: "0",
    width: "2px",
    borderRadius: "1px",
  },
  ".cm-presence-label": {
    position: "absolute",
    left: "-1px",
    bottom: `calc(100% + var(${LIFT_PROPERTY}, 0px))`,
    // Above every bar, so a lifted flag's longer bar never crosses a name.
    zIndex: "1",
    boxSizing: "border-box",
    /*
      The flag sits inside a line and would inherit its text layout. A bullet
      line's hanging indent (a negative text-indent) shifted the name left
      inside the flag's own overflow: "@priya" drew as "riya" (the owner, on
      the pricing page). Reset everything that moves text in a box.
    */
    textIndent: "0",
    textAlign: "left",
    textTransform: "none",
    letterSpacing: "normal",
    wordSpacing: "normal",
    fontStyle: "normal",
    direction: "ltr",
    width: "max-content",
    // `caretFlagFit` narrows this only when neither side has room for the name.
    maxWidth: `var(${ROOM_PROPERTY}, none)`,
    overflow: "hidden",
    textOverflow: "ellipsis",
    padding: "1px 6px",
    borderRadius: "5px 5px 5px 0",
    fontSize: "11px",
    fontWeight: "600",
    lineHeight: "1.4",
    whiteSpace: "nowrap",
    color: darkColors.ink,
    pointerEvents: "none",
    userSelect: "none",
  },
  // Opens leftwards, its right edge on the caret: set by `caretFlagFit` when
  // the flag would otherwise cross the content's right edge.
  [`.cm-presence-label.${FLIP_CLASS}`]: {
    left: "auto",
    right: "-1px",
    borderRadius: "5px 5px 0 5px",
  },
  // The phone's flag: the same flag, smaller, and never wider than a short name.
  ".cm-presence-label.cm-presence-label-compact": {
    padding: "0 4px",
    fontSize: "10px",
    maxWidth: `min(9em, var(${ROOM_PROPERTY}, 9em))`,
  },
  ".cm-presence-selection": {
    borderRadius: "3px",
  },
});

/**
 * This editor's own caret, going out to the room.
 *
 * Here rather than inline in `LiveEditor.web.tsx` for one reason: it runs
 * inside the update cycle, so it has to be impossible for it to throw, and a
 * guard that cannot be reached by a test is a guard nobody has checked. As an
 * exported extension it can be dispatched into a real `EditorState` with a
 * reporter that throws, and the document asserted to have changed anyway.
 *
 * `selectionSet || docChanged` rather than every update: a repaint, a scroll
 * and a remote caret all produce updates, and reporting on those would send a
 * frame for every keystroke of somebody else's typing.
 *
 * Text that arrived from somebody else can still carry this caret along with
 * it. The reporter is told that it was carried: nobody here did anything, so
 * the room is not to hear that they did.
 */
export function reportSelection(getReporter: () => Reporter | undefined): Extension {
  return EditorView.updateListener.of((update: ViewUpdate) => {
    if (!update.selectionSet && !update.docChanged) return;
    const range = update.state.selection.main;
    try {
      const acted = update.transactions.some((tr) => tr.selection !== undefined || tr.annotation(Transaction.userEvent) !== undefined);
      getReporter()?.(range.anchor, range.head, !acted);
    } catch {
      // The room loses this position and the next movement replaces it. Nothing
      // about the document, the draft or the save path reads this call, so a
      // socket in a state nobody predicted costs a caret rather than the note.
    }
  });
}

/** Told where this editor's caret is. Never told what is in the document. */
export type Reporter = (anchor: number, head: number, carried?: boolean) => void;

/**
 * The caret that just moved, or `null`: of several, the last in the roster.
 * One with no place in the document is not followed anywhere.
 */
export function movedCaret(before: PresenceMember[], after: PresenceMember[]): PresenceMember | null {
  let moved: PresenceMember | null = null;
  for (const member of after) {
    if (member.head === null) continue;
    const previous = before.find((one) => one.id === member.id);
    if (previous === undefined || previous.head !== member.head) moved = member;
  }
  return moved;
}

/**
 * Whether the page keeps whoever is writing in view. Only a cast turns it on
 * (Dev2, 2026-10-01: "make sure that the page moves down or up to where is
 * currently being written"): in a real note, somebody else typing must never
 * take the page from the person reading it.
 */
export const setFollowCarets = StateEffect.define<boolean>();

const followCarets = StateField.define<boolean>({
  create: () => false,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setFollowCarets)) return effect.value;
    }
    return value;
  },
});

/** Room under a followed caret, so it clears a phone's floating bar. */
const FOLLOW_MARGIN = 120;

const caretFollow = EditorView.updateListener.of((update: ViewUpdate) => {
  if (!update.state.field(followCarets)) return;
  const roster = update.transactions.flatMap((tr) => tr.effects.filter((effect) => effect.is(setRemoteCarets)));
  if (roster.length === 0) return;
  const moved = movedCaret(update.startState.field(caretState).members, roster[roster.length - 1]!.value);
  const doc = update.state.field(caretDocument);
  if (moved === null || moved.head === null || doc === null) return;
  const offset = cursorOffset(moved.head, doc);
  if (offset === null) return;
  const view = update.view;
  // Not inside this update: CodeMirror refuses a dispatch while one is running.
  window.requestAnimationFrame(() => {
    if (!view.dom.isConnected) return;
    const at = clampToDocument(offset, view.state.doc.length);
    view.dispatch({ effects: EditorView.scrollIntoView(at, { y: "nearest", yMargin: FOLLOW_MARGIN }) });
  });
});

/** The whole extension, for `editorExtensions` to include. */
export function remoteCarets(): Extension {
  return [caretState, caretDocument, caretLabels, followCarets, caretDecorations, caretLabelTimer, ownCaretTimer, caretFollow, caretFlagFit, caretTheme];
}

/** An unbound agent's face on its caret: faded, in a dashed ring, so it never reads as the person (Seyi, 2026-12-05). */
function unboundNode(face: HTMLElement): HTMLElement {
  face.style.opacity = "0.6";
  face.style.outline = "1px dashed currentColor";
  face.setAttribute("data-unbound", "true");
  return face;
}
