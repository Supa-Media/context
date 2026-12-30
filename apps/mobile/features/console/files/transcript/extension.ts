/**
 * A meeting note's transcript, folded to one row at the end of the note
 * ("Transcript · 32 min", the mock approved on 2026-12-27) and opened in place.
 *
 * Only what is drawn changes. The words stay in the Markdown where they are, so
 * they still save, merge, search and export like the rest of the note, and once
 * the row is open they are edited like any other words.
 *
 * What is folded away must not be changed unseen: a match found in it and a
 * comment on it open it, and so does typing or deleting at its edge, where the
 * press that would have deleted a whole meeting's words only shows them.
 */

import { EditorState, Prec, StateEffect, StateField, type Extension, type Range, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { setActiveThread } from "../comments/extension";
import { el } from "../comments/dom";
import { externalDoc } from "../editorSetup";
import { transcriptSection, turnsIn, type TranscriptSection } from "./model";

export const setTranscriptOpen = StateEffect.define<boolean>();

/**
 * How long the meeting ran, for an editor whose text has no front matter: a
 * phone's, which is given the note's words alone. `null` is not a meeting.
 */
export const setMeetingLength = StateEffect.define<string | null>();

const toldLength = StateField.define<string | null>({
  create: () => null,
  update: (value, tr) => tr.effects.reduce((told, effect) => (effect.is(setMeetingLength) ? effect.value : told), value),
});

interface Folded {
  readonly section: TranscriptSection | null;
  readonly open: boolean;
  readonly set: DecorationSet;
}

/** A selection of words inside, as find makes one: a caret beside the row, or a selection of the whole note, is not one. */
function selectsInside({ headingTo, to }: TranscriptSection, tr: Transaction): boolean {
  const { main } = tr.newSelection;
  return tr.selection !== undefined && !main.empty && main.from >= headingTo && main.to <= to;
}

function commentsInside({ from, to }: TranscriptSection, tr: Transaction): boolean {
  return tr.effects.some((effect) => effect.is(setActiveThread) && typeof effect.value === "string" && tr.newDoc.sliceString(from, to).includes(`<!--c:${effect.value}-->`));
}

function typesInside({ headingFrom, to }: TranscriptSection, tr: Transaction): boolean {
  if (!tr.docChanged || !tr.isUserEvent("input")) return false;
  let inside = false;
  tr.changes.iterChangedRanges((_a, _b, from, end) => (inside ||= from > headingFrom && end <= to));
  return inside;
}

class TranscriptRow extends WidgetType {
  constructor(
    readonly length: string,
    readonly open: boolean,
  ) {
    super();
  }

  eq(other: TranscriptRow): boolean {
    return other.length === this.length && other.open === this.open;
  }

  toDOM(view: EditorView): HTMLElement {
    const row = el("button", `cm-transcript${this.open ? " cm-transcript-open" : ""}`);
    row.type = "button";
    row.setAttribute("contenteditable", "false");
    row.setAttribute("aria-expanded", String(this.open));
    row.setAttribute("aria-label", this.open ? "Hide the transcript" : "Show the transcript");
    row.dataset.testid = "note-transcript";
    const chevron = el("span", "cm-transcript-chev");
    chevron.setAttribute("aria-hidden", "true");
    row.append(chevron, el("span", "cm-transcript-name", "Transcript"), el("span", "cm-transcript-length", this.length));
    row.addEventListener("click", (event) => {
      event.preventDefault();
      // Opening or folding draws the row again; a keyboard that pressed it stays on it.
      const held = row.ownerDocument.activeElement === row;
      view.dispatch({ effects: setTranscriptOpen.of(!this.open) });
      if (held) view.dom.querySelector<HTMLElement>(".cm-transcript")?.focus({ preventScroll: true });
    });
    return row;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

/** Who said it and when, over their words, as the meeting's own page draws it while it records. */
class TurnHead extends WidgetType {
  constructor(
    readonly who: string,
    readonly when: string,
  ) {
    super();
  }

  eq(other: TurnHead): boolean {
    return other.who === this.who && other.when === this.when;
  }

  toDOM(): HTMLElement {
    const head = el("span", "cm-transcript-turn");
    head.setAttribute("contenteditable", "false");
    head.append(el("span", "cm-transcript-who", this.who), el("span", "cm-transcript-when", this.when));
    return head;
  }
}

/** Only how a turn starts is drawn another way; its words stay ordinary words. */
function turnHeads(state: EditorState): DecorationSet {
  const { section, open } = state.field(transcriptFold);
  if (section === null || !open) return Decoration.none;
  return Decoration.set(turnsIn(state.doc, section).map(({ from, to, who, when }) => Decoration.replace({ widget: new TurnHead(who, when) }).range(from, to)));
}

const turns = StateField.define<DecorationSet>({
  create: turnHeads,
  update: (value, tr) => (tr.state.field(transcriptFold) === tr.startState.field(transcriptFold) && !tr.docChanged ? value : turnHeads(tr.state)),
  provide: (field) => [EditorView.decorations.from(field), EditorView.atomicRanges.of((view) => view.state.field(field))],
});

function drawn(section: TranscriptSection | null, open: boolean): Folded {
  if (section === null) return { section, open, set: Decoration.none };
  const widget = new TranscriptRow(section.length, open);
  const row: Range<Decoration> = Decoration.replace({ block: true, widget }).range(section.headingFrom, open ? section.headingTo : section.to);
  return { section, open, set: Decoration.set([row]) };
}

export const transcriptFold = StateField.define<Folded>({
  create: (state) => drawn(transcriptSection(state.doc, state.field(toldLength)), false),
  update(value, tr) {
    const told = tr.state.field(toldLength);
    const section = tr.docChanged || told !== tr.startState.field(toldLength) ? transcriptSection(tr.newDoc, told) : value.section;
    let open = value.open && value.section !== null;
    // Another note in the same editor, and a note's own text arriving, start folded.
    if (tr.annotation(externalDoc) === true && tr.startState.doc.toString().trim() === "") open = false;
    for (const effect of tr.effects) if (effect.is(setTranscriptOpen)) open = effect.value;
    if (!open && section !== null) open = selectsInside(section, tr) || commentsInside(section, tr) || typesInside(section, tr);
    if (section === value.section && open === value.open) return value;
    return drawn(section, open);
  },
  provide: (field) => [
    EditorView.decorations.from(field, (value) => value.set),
    EditorView.atomicRanges.of((view) => view.state.field(field).set),
  ],
});

/** Backspace just under the folded row, or Delete just over it, opens it in place of deleting everything it holds. */
const neverDeletedUnseen = EditorState.transactionFilter.of((tr) => {
  const { section, open } = tr.startState.field(transcriptFold);
  if (section === null || open || !tr.isUserEvent("delete") || !tr.startState.selection.main.empty) return tr;
  let eats = false;
  tr.changes.iterChangedRanges((from, to) => (eats ||= from < section.to && to > section.headingFrom));
  return eats ? { effects: setTranscriptOpen.of(true) } : tr;
});

/** The editor's folded transcript. Needs `comments(...)` installed for a thread's own mark. */
export function noteTranscript(): Extension {
  return [toldLength, Prec.high(transcriptFold), Prec.high(turns), neverDeletedUnseen];
}
