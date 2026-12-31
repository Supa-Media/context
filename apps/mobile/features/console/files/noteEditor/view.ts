import type { LineState } from "../lineState";
import type { HeldLink } from "../linkHold";
import type { LinkRect } from "../linkRect";
import type { RefObject } from "react";
import type { ScrollView, View } from "react-native";
import type { useSurfacePadding } from "../../../app/Screen";
import type { VoiceHost } from "../../../voice/VoiceHost";
import type { DurableCollaboration } from "../../collaboration/durable";
import type { saveButton } from "../editor";
import type { EditorControls } from "../LiveEditor";
import type { NoteEditorProps } from "./props";
import type { NoteEditorStyles } from "./styles";
import type { TexInNoteState } from "../comments/tex/useTexInNote";

/**
 * Everything the pieces of the note surface draw from, in one object.
 *
 * `NoteEditor` computes every one of these in its own body, in the order its
 * hooks require, and hands the result to the functions that return its
 * subtrees (`noteFlow`, `noteDocument`, `noteScroller`, `noteVoiceButton`).
 * Those are plain functions called during `NoteEditor`'s render, not
 * components, so the element tree React reconciles is exactly the one the
 * single component used to return.
 */
export type NoteView = Omit<NoteEditorProps, "activityShared" | "activityEditable"> & {
  /** A meeting is being recorded into it now, so its transcript is only the one so far. */
  recordingHere: boolean;
  activityShared: boolean;
  activityEditable: boolean;
  styles: NoteEditorStyles;
  editable: boolean;
  /** Editable once the shared document arrives, and drawn that way already. */
  typingSoon: boolean;
  passphraseLocked: boolean;
  drawing: boolean;
  /** A `.csv` note drawn as a sheet (`SheetView`) rather than as text. */
  sheet: boolean;
  activityList: boolean;
  /** A `.page.md` note drawn as the page (rather than its text) right now. */
  pageView: boolean;
  openedAt: number;
  button: ReturnType<typeof saveButton>;
  compact: boolean;
  bodyOnly: boolean;
  collaborativeChange: (text: string) => void;
  collaborativeVersionedChange: DurableCollaboration["onVersionedChange"] | undefined;
  setFocused: (focused: boolean) => void;
  dictateAsked: number | null;
  setDictateAsked: (at: number | null) => void;
  docWidth: number;
  setDocWidth: (width: number) => void;
  /** The document column itself, read before the first paint on the web (`useDocWidth`). */
  docRef: RefObject<View | null>;
  /** Where the web editor's property chips are drawn; null on native. */
  chipHost: HTMLElement | null;
  /** Where the web editor draws the Ask Tex starter's button (`starterAskSlot.ts`); null on native. */
  askHost: HTMLElement | null;
  /** Bumped to open the Properties card on its Add row. */
  addAsked: number;
  controls: { current: EditorControls | null };
  /** The line under a new note's "Title" (`untitledTitle.ts`), or null. */
  titleHint: string | null;
  /** A web starter's empty-item hint (`starterItemHint.ts`), or null. */
  itemHint: string | null;
  /** The caret line's style and list, which the Aa panel lights. */
  setLineState: (state: LineState) => void;
  /** A link was held: open its menu (`LinkHoldMenu.tsx`). */
  holdLink: (link: HeldLink, at?: LinkRect) => void;
  padding: ReturnType<typeof useSurfacePadding>;
  barUp: boolean;
  /** Puts the phone's bottom toolbar away while reading on down (`scrollAway.ts`); null off a phone. */
  onReadScroll: ((y: number) => void) | null;
  /** Where this note's scroller was left last time in this session (`pageReturnMemory.ts`); null when nothing is kept. */
  noteScroll: { read(): number; keep(y: number): void; release?(): void } | null;
  /** The phone's note content grew or laid out: put a remembered offset back once the document is tall enough for it. */
  onNoteHeight: ((height: number) => void) | null;
  /** The phone's note scroller laid out: its own viewport height, which fixes the largest reachable offset. */
  onNoteViewport: ((height: number) => void) | null;
  voice: VoiceHost | null;
  moving: { current: boolean };
  settledAt: { current: number };
  scroller: { current: ScrollView | null };
  offset: { current: number };
  frontmatter: string;
  body: string;
  titled: boolean;
  durability: string;
  canDiscard: boolean;
  explains: boolean;
  manualSave: boolean;
  /** The viewer's \`@handle\` for signing comments, or null. */
  commenter: string | null;
  /** Tex in this note: its host and log, or null where there is no Tex here. */
  texInNote: TexInNoteState | null;
};
