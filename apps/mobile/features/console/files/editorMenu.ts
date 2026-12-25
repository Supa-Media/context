/**
 * What right-clicking inside a note offers, as data.
 *
 * The same shape and the same argument as `menu.ts`, which is the file tree's
 * menu: a pure model, so the two rules that actually matter are checkable
 * without a renderer, and one list rendered by `Menu.web.tsx` — which draws a
 * popover at the pointer on a wide window and a bottom sheet on a narrow one,
 * so the same menu serves a right-click and a long press without this file
 * knowing which happened.
 *
 * The rules it inherits, because they are the same rules:
 *
 *  - **Read-only means absent, not disabled.** `privacy.md`, an encrypted note,
 *    and a workspace `member` reading somebody else's context all arrive here
 *    with `canEdit: false`. A menu of greyed-out formatting rows tells them
 *    their editor is broken; a two-row menu tells them the truth.
 *  - **Chords are printed from `keymap.ts`, never from a literal here.** That
 *    module's own doc explains why: a table of `"⌘B"` strings twelve lines from
 *    the items is how a menu ends up advertising a keystroke nothing binds, and
 *    it is also how a Windows console ends up printing `⌘`.
 *
 * ## What is deliberately not on it
 *
 * **Paste.** Reading the clipboard is a permission prompt in Chrome and a
 * second confirmation in Safari, and it is refused outright on an insecure
 * origin — so a Paste row would be a control that works for some people, some
 * of the time, with nothing useful to say when it does not. ⌘V is unaffected
 * and is what everybody uses. "An absent capability is reported honestly; it is
 * never faked" cuts the other way here: the honest thing is not to offer it.
 *
 * **Every heading level, and the browser's own menu.** Headings stop at three
 * because a menu is a list somebody reads, and `# ` through `###### ` is a
 * submenu nobody scans. Spelling suggestions, Paste, Inspect and the rest of
 * the browser's menu are one **Shift-right-click** away — `LiveEditor.web.tsx`
 * leaves that chord alone precisely so this menu is never the *only* menu, and
 * spellcheck is on in this editor by deliberate decision (P1 in the sweep).
 * Since 2026-10-27 the suggestions come from Context's own checker
 * (`spelling/`) and sit at the top with Add to dictionary and Ignore under
 * them; the Shift-right-click row (`spellingHint`) and the desktop app's
 * operating-system checker are what is left for when its dictionary has not
 * loaded (`liveEditorWeb/spelling.ts`).
 */

import { describeBinding, type Command } from "../../design/keymap";
import type { MenuItem } from "./menu";

export type EditorMenuId =
  | "cut"
  | "copy"
  | "bold"
  | "italic"
  | "strikethrough"
  | "code"
  | "highlight"
  | "link"
  /**
   * The submenu's own id, and deliberately not `heading1`.
   *
   * The same trap `menu.ts` records for `visibility`: a parent row is never
   * dispatched — the caller opens its `items` instead — but a dispatcher that
   * forgot to check `items` would run whichever real id the parent carried. An
   * id with no handler is a no-op; an id with the wrong handler silently
   * rewrites the line somebody right-clicked.
   */
  | "heading"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "numberedList"
  | "task"
  | "quote"
  | "table"
  /** A live list of a folder's notes; see `listBlock/`. */
  | "folderList"
  | "comment"
  /** Speak into the note, at the caret. */
  | "dictate"
  /** One of the checker's suggestions, by its place in the list. */
  | `spelling:${number}`
  /** A flagged word the checker could not place. Inert. */
  | "noSuggestions"
  /** Teach the checker the word, on the account (`spelling/store.ts`). */
  | "spellingAdd"
  /** Stop underlining the word in this note until it is closed. */
  | "spellingIgnore"
  /** Where a browser keeps its suggestions. Inert. */
  | "spellingHint";

export interface EditorMenuContext {
  /** False for `privacy.md`, an encrypted note, and a reader in someone else's context. */
  canEdit: boolean;
  /** Whether anything is selected. Decides Cut and Copy, and nothing else. */
  hasSelection: boolean;
  /** `⌘B` rather than `Ctrl+B`. Read from the browser by the caller. */
  apple: boolean;
  /**
   * Whether this surface can dictate into the note: a microphone and a
   * writable note.
   *
   * Absent means absent. The landing page's demo console, the fixtures, and
   * anything mounted outside the console do not supply it, and the row is gone
   * rather than present and inert — this file's first rule, applied to one
   * more capability.
   */
  canDictate?: boolean;
  /** Offer Highlight: its flag is on (`noteUx.ts`). */
  canHighlight?: boolean;
  /** The heading, checkbox and link keys are on, so their rows print them (`noteShortcuts.ts`). */
  shortcuts?: boolean;
  /** A folder list can be drawn here: the surface has a copy of the notes. */
  canList?: boolean;
  /** Somebody is signed in to sign a comment with (files/comments/). */
  canComment?: boolean;
  /**
   * The checker's suggestions for a misspelled word under the click, from the
   * desktop app's `spelling` member. `null` or absent for a word it accepts,
   * and always in a browser, which has no checker a page can ask.
   */
  spelling?: { suggestions: readonly string[] } | null;
  /**
   * Whether the checker can learn and ignore words here — Context's own
   * checker (`spelling/`), which can. The desktop app's operating-system
   * checker, the fallback when ours has no dictionary, cannot.
   */
  spellingLearns?: boolean;
  /**
   * Say where the browser keeps its suggestions. True where no checker can be
   * asked — a browser, or a desktop app from before version 8.
   */
  spellingHint?: boolean;
}

/** The chord a row prints, or nothing — which `describeBinding` treats as legitimate. */
function chord(command: Command, apple: boolean): { shortcut: string } | undefined {
  const described = describeBinding(command, apple);
  return described === null ? undefined : { shortcut: described };
}

/**
 * The menu for one right-click.
 *
 * **An empty array is a real answer**, and the caller has to honour it rather
 * than opening an empty popover: a read-only note with nothing selected has no
 * verbs at all, and the right behaviour there is to let the browser's own menu
 * open. `rowInteractions.web.ts` states the same rule for the tree — never
 * suppress a menu you are not going to answer.
 *
 * Cut and Copy have no chord printed beside them on purpose. ⌘C and ⌘X here are
 * the *browser's* text bindings, not this app's — `keymap.ts` binds those two
 * letters to copying and cutting a **file** in the tree — and printing a
 * coincidence as if it were a binding is how the next reader learns something
 * untrue about where chords come from.
 */
export function editorMenuItems(context: EditorMenuContext): MenuItem<EditorMenuId>[] {
  const { canEdit, hasSelection, apple } = context;
  const items: MenuItem<EditorMenuId>[] = [];

  /*
    SPELLING FIRST, WHERE EVERY BROWSER PUTS IT.

    A misspelled word is the most specific thing a right-click can be about,
    and somebody who right-clicked one came for the fix. Only on a note
    they can write: a suggestion is an edit.
  */
  if (canEdit && context.spelling != null) {
    const { suggestions } = context.spelling;
    if (suggestions.length === 0) {
      /*
        Disabled, which this menu otherwise never uses (see `MenuItem`), for
        the tab menu's reason rather than a permission's: the row is an answer
        to "what should this word be", and an absent row
        would read as the menu not having looked.
      */
      items.push({ id: "noSuggestions", label: "No spelling suggestions", disabled: true });
    } else {
      suggestions.forEach((suggestion, index) => {
        items.push({ id: `spelling:${index}`, label: suggestion });
      });
    }
    if (context.spellingLearns === true) {
      items.push(
        // A rule between the fixes and the two that keep the word as typed (board 1).
        { id: "spellingAdd", label: "Add to dictionary", separatorBefore: items.length > 0 },
        { id: "spellingIgnore", label: "Ignore in this note" },
      );
    }
  }
  if (hasSelection) {
    if (canEdit) items.push({ id: "cut", label: "Cut" });
    items.push({ id: "copy", label: "Copy" });
  }

  /*
    THE TWO VOICE ROWS, AT THE TOP OF THE VERBS RATHER THAN THE BOTTOM.

    They are what somebody came to this menu *for* — the formatting rows below
    are all one chord away and are here for discovery, while these two have no
    chord and no other door in the note. Obsidian puts its own plugin verbs in
    the same place for the same reason.

    **Dictate is a write and Ask is not**, which is why they are gated
    separately and why the second survives a read-only note. Asking about
    `privacy.md`, an encrypted note, or somebody else's context is an ordinary
    thing to want, and the agent reads through its own grant either way — the
    console's read-only-ness is about *typing*, not about what may be read.
  */
  const voice: MenuItem<EditorMenuId>[] = [];
  if (context.canDictate === true && canEdit) {
    voice.push({
      id: "dictate",
      label: "Dictate here",
      // The outcome, because the verb alone does not say where the words land
      // — and "here" is doing a lot of work for somebody who right-clicked in
      // a different paragraph from the one their caret was in.
      detail: "Your words land at the cursor",
    });
  }
  if (voice.length > 0) {
    items.push({ ...voice[0]!, separatorBefore: items.length > 0 }, ...voice.slice(1));
  }

  // A comment is about the selected words, so it is offered only over some.
  if (canEdit && hasSelection && context.canComment === true) {
    items.push({ id: "comment", label: "Comment", separatorBefore: items.length > 0 });
  }

  if (!canEdit) return items;

  // Printed only while the key does something.
  const flagged = (command: Command) => (context.shortcuts === true ? chord(command, apple) : undefined);

  const separatorBefore = items.length > 0;
  items.push(
    { id: "bold", label: "Bold", separatorBefore, ...chord("bold", apple) },
    { id: "italic", label: "Italic", ...chord("italic", apple) },
    { id: "strikethrough", label: "Strikethrough", ...chord("strikethrough", apple) },
    { id: "code", label: "Code" },
    ...(context.canHighlight === true
      ? [{ id: "highlight" as const, label: "Highlight", ...chord("highlight", apple) }]
      : []),

    { id: "link", label: "Link to a note", separatorBefore: true, ...flagged("link") },

    {
      id: "heading",
      label: "Heading",
      separatorBefore: true,
      items: [
        { id: "heading1", label: "Heading 1", ...flagged("heading1") },
        { id: "heading2", label: "Heading 2", ...flagged("heading2") },
        { id: "heading3", label: "Heading 3", ...flagged("heading3") },
      ],
    },
    { id: "bulletList", label: "Bulleted list" },
    { id: "numberedList", label: "Numbered list" },
    { id: "task", label: "Task checkbox", ...flagged("task") },
    { id: "quote", label: "Quote" },

    // The ellipsis is the menu convention for "this asks you something first" —
    // here, how many rows and columns. See `TableSizePicker.web.tsx`.
    { id: "table", label: "Table…", separatorBefore: true },
  );
  if (context.canList === true) items.push({ id: "folderList", label: "Folder list" });

  /*
    The browser's suggestions are one chord away, and the row says which. It
    is inert because it names a gesture rather than doing anything — a page
    cannot open the browser's menu for somebody — and it is here at all
    because a red underline with nothing under it reads as a broken feature.
  */
  if (context.spellingHint === true) {
    items.push({
      id: "spellingHint",
      label: "Spelling suggestions",
      shortcut: apple ? "⇧ Right-click" : "Shift+Right-click",
      disabled: true,
      separatorBefore: true,
    });
  }

  return items;
}

/**
 * The line prefix each block row writes, in one place.
 *
 * A map rather than a `switch` in the component for the reason this whole
 * module is data: "what does Quote insert" is answerable in a test that runs in
 * plain node, and the answer cannot drift from what the menu offers because the
 * keys of this object and the ids above are the same union.
 */
export const LINE_PREFIXES: Readonly<Partial<Record<EditorMenuId, string>>> = {
  heading1: "# ",
  heading2: "## ",
  heading3: "### ",
  bulletList: "- ",
  numberedList: "1. ",
  task: "- [ ] ",
  quote: "> ",
};
