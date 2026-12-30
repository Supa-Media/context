/**
 * The editor itself — one configuration, two hosts.
 *
 * This used to live inline in `LiveEditor.web.tsx`, which was right while web
 * was the only surface that had a Live Preview. It is not right now that iOS
 * has one too: the native half runs the same CodeMirror inside a `WebView`
 * (see `webview/`), and an editor whose read-only rule, keymap and update
 * listener are written out twice is an editor where the two surfaces drift —
 * and drift silently, because each half has its own tests passing.
 *
 * So the *configuration* is here, and the two `LiveEditor` files are reduced to
 * what genuinely differs: on web, a `<div>` and React effects; on native, a
 * `WebView` and a JSON bridge. Everything about how the document behaves is
 * below, imported by both.
 *
 * Nothing here touches React or React Native. It is compiled twice — by Metro
 * for the browser, and by esbuild into the guest bundle — so an import either
 * bundler cannot follow would break one of the two.
 */

import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  Transaction,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, undo } from "@codemirror/commands";
import { startCompletion, type CompletionSource } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { footRoom } from "./footRoom";
import { typingSoon } from "./livePreview/typingSoon";
import { parseOpening } from "./livePreview/parseOpening";
import {
  codeHighlighting,
  engageEditor,
  frontmatterBlock,
  livePreview,
  markdownLanguage,
} from "./livePreview";
import { MARKERS, toggleWrap, type MarkerName } from "./markdownFormat";
import { noteUxOn } from "./noteUx";
import { editorCompletion } from "./linkComplete";
import { formHost, type FormHostRef } from "./formBlock";
import { diagramHost, type DiagramHost } from "./livePreview/diagram";
import { mockHost, type MockHost } from "./mockFrame/host";
import { stillHost } from "./mockFrame/still";
import { markdownShown } from "./livePreview/symbols";
import { imageBlock, type ImageHostRef } from "./imageBlock";
import { noteLinks, type NoteLinkRef } from "./noteLinks";
import { titleLock } from "./titleLock";
import { emojiHost, type EmojiHostRef } from "./emoji/host";
import { emojiInline } from "./emoji/emojiInline";
import { editorName } from "./editorName";
import { emojiTyping } from "./emoji/emojiComplete";
import { wrapOnType } from "./wrapOnType";
import { dictationExtension, insertDictated } from "./dictate";
import type { EditorCommand } from "./webview/protocol";
import { applyLink, cancelLink, requestLink, requestLinkEdit } from "./linkSelection";
import { heldForEdit, unlinkHeld } from "./linkHold";
import { lineStateOf, sameLineState, type LineState } from "./lineState";
import { showTitleHint, untitledTitle } from "./untitledTitle";
import { showItemHint, starterItemHint } from "./starterItemHint";

/**
 * "This text did not come from the person; it came from the app."
 *
 * There are exactly three of those: a different note was opened, a draft was
 * discarded, or a conflict was resolved by loading somebody else's version. All
 * three replace the document, and both hosts have to mark them, for two
 * separate reasons that would otherwise each be a bug:
 *
 *  - **They are not edits.** An unmarked replacement fires the update listener,
 *    which reports a change, which marks the draft dirty. On iOS that was
 *    visible immediately: the editor is built empty and told the note over the
 *    bridge, so *opening a file* announced an edit of it and lit up Save on a
 *    note nobody had touched. On web it was invisible only because the first
 *    document is passed to `EditorState.create` rather than dispatched.
 *  - **They are the one write a read-only note must still accept.** See
 *    `editability`: a read-only note refuses every change, and refusing this
 *    one would mean `privacy.md` opening blank.
 */
export const externalDoc = Annotation.define<boolean>();

/**
 * Put an authoritative document in front of the reader.
 *
 * The one way either host replaces the whole buffer, here rather than written
 * out twice, because it carries **two** annotations and the second one is easy
 * to leave off — which is exactly what happened, and what an accessory bar with
 * an undo key on it made visible.
 *
 * `Transaction.addToHistory.of(false)` keeps this out of the undo history.
 * Without it, opening a note is the first entry in that note's history, so the
 * first press of undo on a freshly-opened file *undoes the open* and hands
 * somebody an empty editor over their own note — and then `onChange` reports
 * the empty string as an edit, and Save writes it. It was invisible while the
 * only route to undo was ⌘Z on a desktop, where the first document is passed to
 * `EditorState.create` and never dispatched at all. On iOS the editor is built
 * empty and told the note over the bridge, so every note had it, and the bar
 * put an undo key under everybody's thumb.
 *
 * `addMapping` is what CodeMirror does with the change instead, so an undo
 * across a note switch is not merely skipped — the positions it holds are
 * remapped, which is what stops it pasting one note's text into another.
 *
 * The caret lands at `openingCaret` — the start of the writing, past any
 * frontmatter — rather than wherever mapping the old selection through a
 * whole-document replacement happens to put it.
 */
export function replaceDocument(view: EditorView, text: string): void {
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: openingCaret(text) },
    /*
      A note put on screen is a note nobody has touched, so Live Preview draws
      it clean until somebody does — see `editorEngaged`. Closed here rather
      than left to the field's own `create`, because this view is built once and
      has notes swapped through it: without this, the second note you open
      inherits the first one's engagement and shows its markup on arrival.
    */
    effects: [engageEditor(false)],
    annotations: [externalDoc.of(true), Transaction.addToHistory.of(false)],
  });
  parseOpening(view);
}

/**
 * Where the caret goes when a note is opened: the first character of the note,
 * which is not always the first character of the file.
 *
 * **This exists because a note opens at position 0 and position 0 is inside
 * the frontmatter.** `livePreview.ts` hides that block until the selection
 * reaches it, and a caret parked at 0 by the act of opening reaches it — so
 * every note with a `---` block opened showing four lines of YAML above its
 * own title, which is the thing hiding it was for. Making the *reveal* rule
 * cleverer was the other option and is worse: "touching the range does not
 * count at its first character" would also mean ⌘↑ cannot get you there.
 *
 * It is right on its own terms too, and that is what makes it the fix rather
 * than a workaround: the caret belongs where the writing starts. A phone has
 * had this for free since `NoteEditor` started handing that surface the body
 * alone — the two agree now instead of differing by which density you are on.
 *
 * `frontmatterBlock` rather than `frontmatterRange`, and that difference is
 * the whole of whether this works: what is hidden is the fences *and the
 * blank lines under them*, so a caret one character past the fence would be
 * inside what is hidden and would reveal the lot. `+ 1` steps over the
 * newline that ends the block.
 *
 * `frontmatterBlock` only answers for a document that opens with a terminated
 * block, so a note with no frontmatter, an unterminated fence, or a `---`
 * further down all answer 0 — which is the first character either way.
 *
 * ## It is load-bearing for the browser suite, which is how it was measured
 *
 * Sabotaged — `return 0` — `editorFormatting.spec.ts`'s two Bold cases fail,
 * and they fail in the way that names the cause. A caret at 0 sits inside the
 * hidden block, so the block is revealed on arrival; the **first** click of
 * `selectFirstWord`'s double-click moves the caret out of it, the block
 * collapses, and the document reflows upward *between the two clicks*. The
 * second click lands on a different line than the one that was measured, and
 * the bold goes somewhere nobody asked for: the run came back
 * `A** **shared context is just a workspace…`. Nothing about that failure
 * points at the caret, which is why it is written down here.
 */
export function openingCaret(text: string): number {
  const front = frontmatterBlock(text);
  return front === null ? 0 : Math.min(front.to + 1, text.length);
}

export interface EditorHandlers {
  onChange: (text: string) => void;
  onSave: () => void;
  /** What the caret's line is, for the Aa panel to light (`lineState.ts`). Told on a change only. */
  onLineState?: (state: LineState) => void;
}

/**
 * The callbacks, read at call time rather than captured.
 *
 * CodeMirror builds its extensions once. An extension that closed over a
 * handler directly would hold the first one forever, and every keystroke after
 * the first state change would be delivered to a stale reducer.
 */
export interface HandlerRef {
  current: EditorHandlers;
}

/** The placeholder, in one place so both surfaces say the same thing. */
export const EDITOR_PLACEHOLDER = "Write in markdown…";

/**
 * Both halves of "you may not write this", which are not the same facet.
 *
 * `EditorView.editable` drops `contenteditable`, and CodeMirror's own doc for
 * it says outright that it "doesn't affect API calls that change the editor
 * content, even when those are bound to keys or buttons. See the `readOnly`
 * facet for that." Setting only the first leaves every editing command, the
 * `Mod-s` binding, the paste handler and the drop handler live on a surface
 * that looks inert — which is exactly what shipped once and what
 * `liveEditorMount.test.ts` and `webviewBridge.test.ts` now both pin.
 *
 * `readOnly` here is the VIEWER's clearance, which is a different question from
 * `OpenNote.readOnly` — that one is `key === PRIVACY_KEY`, a fact about the
 * file and never about the person. A member reading a note they cannot write
 * arrives as `editable: false`, and nothing further down stops them: the editor
 * goes dirty, the bottom bar's Save is gated on the draft being dirty rather
 * than on `canEdit`, and `save()` guards on the manifest rather than on
 * clearance. The server refuses the write, so what this costs is a note that
 * silently diverges on screen and a Save that lights up to fail — "a Save
 * button that always fails is worse than no Save button".
 *
 * It also restores `aria-readonly`, which CodeMirror emits only for the facet.
 * Without it the surface announces itself editable to a screen reader, which is
 * the one reader with no other way to tell.
 *
 * ## And a third thing, because two is still not "read-only"
 *
 * The facet is what the *commands* consult, and most of them do — `@codemirror/view`'s
 * own `drop`, `paste` and `cut` handlers open with `if (view.state.readOnly)`,
 * and so does `deleteCharBackward`. But it is a convention, not a gate, and
 * `@codemirror/commands` already breaks it: `insertNewline` replaces the
 * selection and returns `true` without looking. It happens not to be bound in
 * `defaultKeymap` today. "Happens not to be reachable" is how the last version
 * of this was safe, too.
 *
 * `EditorState.changeFilter` *is* a gate: CodeMirror consults it for every
 * transaction that carries changes, whatever produced them, and a `false`
 * drops the changes. So on a note this viewer may not write, the only document
 * change that is allowed through is one the app itself made — the annotation
 * above, which is a different note being opened rather than an edit of this
 * one.
 *
 * `webviewBridge.test.ts` sabotages this deliberately: it builds a view with
 * `EditorView.editable.of(false)` alone and proves the same command goes
 * straight through.
 */
export function editability(editable: boolean, soon = false): Extension {
  return [
    EditorView.editable.of(editable),
    EditorState.readOnly.of(!editable),
    EditorState.changeFilter.of(
      (transaction) =>
        !transaction.startState.readOnly || transaction.annotation(externalDoc) === true,
    ),
    // Drawn as it will be, and still refusing every key: see `typingSoon.ts`.
    typingSoon.of(!editable && soon),
  ];
}

/* -------------------------------------------------------------------------- */
/*                        what a button runs, as opposed to a key             */
/* -------------------------------------------------------------------------- */

/**
 * Bold, italic — the pair of markers around whatever is selected, **and off
 * again**.
 *
 * One line now, because the verb moved to `markdownFormat.ts` the day a second
 * and a third surface wanted it: ⌘B/⌘I below, and the web console's right-click
 * menu. The argument for `changeByRange`, for the range it returns, and for why
 * a multi-cursor document is an ordinary one, is there rather than deleted.
 *
 * **What changed under the accessory bar, which did not ask for it.** This used
 * to insert a pair and nothing took one off, so pressing Bold twice on the same
 * word produced `****word****`. It toggles now, because ⌘B is the chord people
 * press twice and the bar must not mean something different by Bold than the
 * keyboard does — the whole reason this configuration is one file and not two.
 */
function wrapSelection(view: EditorView, before: string, after: string): void {
  toggleWrap(view, before, after);
}

/**
 * `# `, `- [ ] ` — a prefix on the caret's line, and off it again.
 *
 * A toggle rather than an insert, because the bar has one key per prefix and
 * pressing "heading" twice on the same line otherwise produces `## `, which is
 * a different heading rather than the undo the second press means.
 *
 * Only the line the caret's *head* is on. Applying it across a multi-line
 * selection is what a desktop editor does; here the whole selection is whatever
 * a thumb dragged, and turning six lines into six headings by accident is a
 * worse failure than only doing one.
 *
 * No `selection` in the transaction: CodeMirror maps the existing selection
 * through the change, which is what keeps the caret in the same place in the
 * *text* as the line grows or shrinks under it.
 */
function toggleLinePrefix(view: EditorView, prefix: string): void {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  view.dispatch({
    changes: line.text.startsWith(prefix)
      ? { from: line.from, to: line.from + prefix.length, insert: "" }
      : { from: line.from, insert: prefix },
    scrollIntoView: true,
    userEvent: "input",
  });
}

/**
 * The Aa panel's Title, Heading and Body: the caret's line with whatever
 * heading marks it had replaced by `prefix` (`# `, `## ` or nothing).
 */
function setLineStyle(view: EditorView, prefix: string): void {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const had = /^#{1,6} /.exec(line.text)?.[0] ?? "";
  if (had === prefix) return;
  view.dispatch({
    changes: { from: line.from, to: line.from + had.length, insert: prefix },
    scrollIntoView: true,
    userEvent: "input",
  });
}

/**
 * `[[]]`, caret between the brackets, completion opened immediately — A2 in
 * the editor-polish sweep (`docs/decisions/app-and-console.md`).
 *
 * `changeByRange` for the reason `wrapSelection` uses it: more than one
 * cursor is an ordinary document here, and each range gets its own pair
 * rather than every dispatch after the first landing at positions the
 * previous one already moved. This is the key with **nothing selected**; with
 * words selected on a surface that has the Link sheet, `runCommand` opens the
 * sheet instead (`linkSelection.ts`). Where there is no sheet — the desktop
 * context menu — selected text is still replaced, as it always was.
 *
 * `startCompletion` is the explicit request `linkComplete.ts`'s own comment
 * describes: typing `[[` does not open the list on an empty query so the
 * first two keystrokes of a link are not fought over, but a request made
 * through this key already *is* the explicit ask that rule exists to
 * distinguish from typing.
 */
function insertLink(view: EditorView, keepSelected = false): void {
  view.dispatch(
    view.state.update(
      view.state.changeByRange((range) => {
        // With a sheet on this surface, selected words the sheet could not
        // link (a line break, a bracket) are kept and the pair goes after them.
        const at = keepSelected ? range.to : range.from;
        return {
          changes: [{ from: at, to: keepSelected ? at : range.to, insert: "[[]]" }],
          range: EditorSelection.cursor(at + 2),
        };
      }),
      { scrollIntoView: true, userEvent: "input" },
    ),
  );
  startCompletion(view);
}

/**
 * Run one of the accessory bar's commands against a real editor.
 *
 * **Here rather than in either `LiveEditor`**, and that is the same argument
 * this whole file is: on iOS the command arrives over a bridge and on web it
 * arrives as a method call, but what it *does* must not be written twice. A
 * `wrap` that inserted its markers differently on the two surfaces would be two
 * editors with one name, and each half's tests would keep passing while they
 * drifted.
 *
 * ## Read-only, for the third time
 *
 * `state.readOnly` is checked here even though `editability`'s `changeFilter`
 * would drop the changes anyway, because a refused transaction is still a
 * transaction: it moves the selection, it lands in the undo history, and
 * `view.focus()` below would raise a keyboard over a note nobody may type in.
 * Refusing before dispatching is what makes the key *inert* rather than merely
 * harmless. The filter remains the thing that guarantees it — see `editability`.
 *
 * `undo` is the case that makes this worth stating plainly. It is not an
 * "editing command" in any sense `@codemirror/commands` recognises; it applies
 * an inverted change, and it consults nothing. On a read-only note it would
 * cheerfully undo the app's own `externalDoc` write and hand the reader the
 * previous note.
 *
 * ## Why it takes focus back
 *
 * Pressing a native button over a web view can cost the document its selection
 * on iOS, and a bar whose second press lands somewhere else is worse than no
 * bar. `blur` is the one command that must not — it is the dismiss key, and
 * refocusing would raise the keyboard it just put away.
 */
export function runCommand(
  view: EditorView,
  command: EditorCommand,
  /**
   * The Link sheet, when the surface has one: `insertLink` over selected words
   * saves them and calls this instead of writing `[[]]`. See `linkSelection.ts`.
   */
  askLink?: (text: string) => void,
): void {
  if (command.name === "blur") {
    view.contentDOM.blur();
    return;
  }
  // Drawing, not editing: a reader sees it too, and it never takes focus.
  if (command.name === "titleHint") {
    showTitleHint(view, command.text);
    return;
  }
  if (command.name === "itemHint") {
    showItemHint(view, command.text);
    return;
  }
  if (view.state.readOnly) return;
  /*
    Dictation returns before the `view.focus()` below, and that is the one
    behavioural difference between it and the other six.

    Every other command is a *button press*, where taking focus back is the
    whole point — a bar whose second press lands somewhere else is worse than
    no bar. A dictated phrase is not a press: it arrives on its own several
    times a minute while somebody is looking at the capsule, and focusing the
    editor on each one would pull the keyboard focus off Stop mid-sentence and
    make the control unusable from a keyboard. The caret does not need focus to
    be inserted at; CodeMirror keeps the selection either way.
  */
  if (command.name === "dictate") {
    insertDictated(view, command.text);
    return;
  }
  switch (command.name) {
    case "wrap":
      wrapSelection(view, command.before, command.after);
      break;
    case "toggleLinePrefix":
      toggleLinePrefix(view, command.prefix);
      break;
    case "lineStyle":
      setLineStyle(view, command.prefix);
      break;
    case "insertLink":
      // The sheet takes the keyboard from here; focusing first would only
      // raise it for a frame.
      if (askLink !== undefined && requestLink(view, askLink)) return;
      insertLink(view, askLink !== undefined);
      break;
    case "applyLink":
      applyLink(view, command.link);
      break;
    case "cancelLink":
      cancelLink(view);
      break;
    // A held link's menu (`linkHold.ts`). Edit link hands over to the sheet,
    // which takes the keyboard; Remove link should not raise it either.
    case "editLink": {
      const held = heldForEdit(view.state);
      if (held !== null && askLink !== undefined) requestLinkEdit(view, held, askLink);
      return;
    }
    case "unlink":
      unlinkHeld(view);
      return;
    case "undo":
      undo(view);
      break;
    case "redo":
      redo(view);
      break;
  }
  view.focus();
}

/**
 * The caret line's style and list, and whether words are selected, told to the
 * host when any of them changes, so the Aa panel lights Title, Heading or Body
 * and the list it is in (board 3), and the bar shows B I U over a selection.
 */
function lineStateReporter(handlers: HandlerRef) {
  let last: LineState | null = null;
  return EditorView.updateListener.of((update) => {
    if (!update.selectionSet && !update.docChanged && last !== null) return;
    const line = update.state.doc.lineAt(update.state.selection.main.head);
    const next = lineStateOf(line.text, !update.state.selection.main.empty);
    if (last !== null && sameLineState(last, next)) return;
    last = next;
    handlers.current.onLineState?.(next);
  });
}

/**
 * How much of the editor something else is covering, as a scroll margin.
 *
 * **This is what actually keeps the caret above the keyboard**, and the
 * padding in `styles.ts` on its own is not. Padding makes it *possible* to
 * scroll the last line clear of the keyboard; it does nothing to make
 * CodeMirror do so, because CodeMirror's idea of "visible" is the scroller's
 * client rectangle, and on iOS the web view keeps its full height while the
 * keyboard is drawn over it. So `scrollIntoView` was satisfied by a caret
 * sitting underneath the keyboard.
 *
 * `scrollMargins` is the facet CodeMirror provides for exactly this — "space
 * around the sides of the scrolling element that should be considered
 * invisible" — and it applies to *every* scroll into view, including the one
 * CodeMirror does for itself on every keystroke. One facet rather than a margin
 * passed to each of our own calls, which would have covered the bar's commands
 * and not typing.
 *
 * It reads through a function rather than closing over a number so the guest can
 * change the inset without reconfiguring the editor: the facet is consulted at
 * measure time, so the next scroll uses the current value.
 *
 * Only the native half supplies one. A mobile browser shrinks the layout
 * viewport when the keyboard opens, so on web the scroller is already the size
 * of what can be seen and a margin here would push the caret up by a keyboard
 * that is not covering anything.
 */
export function coveredBottom(read: () => number): Extension {
  return EditorView.scrollMargins.of(() => {
    const bottom = read();
    return bottom > 0 ? { bottom } : null;
  });
}

/**
 * Whether every selection range sits inside a list item.
 *
 * K1 is "Tab indents a list item", not "Tab indents anything" — CM6's own
 * `indentWithTab` binds Tab unconditionally, and upstream's own doc comment
 * on it says to read the Tab example before using it: bound bare, it captures
 * Tab on *every* line, so a plain paragraph loses the browser's ordinary
 * keyboard-navigation behaviour (Tab moves focus to the next control) in
 * favour of inserting whitespace nobody asked for on that line. This note
 * editor is one of several controls on the page — Save, the accessory bar,
 * links elsewhere in the console — so trapping keyboard focus outside a list
 * is a real regression, not a hypothetical one.
 */
function selectionInList(state: EditorState): boolean {
  const tree = syntaxTree(state);
  return state.selection.ranges.every((range) => {
    for (let node: SyntaxNode | null = tree.resolveInner(range.head, -1); node; node = node.parent) {
      if (node.name === "ListItem") return true;
    }
    return false;
  });
}

/**
 * Tab/Shift-Tab, scoped to a list. Returning `false` outside one leaves the
 * key unhandled — CodeMirror's `keymap` only calls `preventDefault` on a
 * truthy result, so an unhandled Tab falls through to whatever the browser
 * would otherwise do with it (move focus), exactly as before this pair
 * existed.
 */
function listIndent(direction: 1 | -1) {
  return (view: EditorView): boolean => {
    if (!selectionInList(view.state)) return false;
    return direction === 1 ? indentMore(view) : indentLess(view);
  };
}

/**
 * ⌘B, ⌘I and ⌘⇧X, bound to the same toggles every other surface runs.
 *
 * ## Why every arm returns `true`
 *
 * The same reason `Mod-s` does, and it is not theoretical: **Ctrl-B and Ctrl-I
 * are live browser chords in Firefox** — the bookmarks sidebar and the page
 * info window. A binding that returned `false` on a note somebody may only
 * read would answer ⌘B by opening a sidebar over their note, which is a worse
 * outcome than the key doing nothing. CodeMirror calls `preventDefault()` only
 * on a truthy return, so `false` here is a real browser action rather than a
 * nicety.
 *
 * The read-only branch is therefore *inert*, not merely harmless: it refuses
 * before dispatching, for the reason `runCommand` gives at length — a refused
 * transaction is still a transaction, and `editability`'s `changeFilter`
 * dropping the changes would still have moved the selection and written the
 * undo history.
 *
 * ## Why there is no chord for an inline code span
 *
 * Every obvious one is taken by something that already works: ⌘E is
 * `togglePreview`, and ⌘⇧C is the element inspector in Chrome and Edge, which
 * this app cannot take and should not try to. Inline code is on the right-click
 * menu with no shortcut printed beside it, which `describeBinding` already
 * treats as a legitimate state rather than an error.
 */
const markerKeymap = (
  [
    ["Mod-b", "bold"],
    ["Mod-i", "italic"],
    ["Mod-Shift-x", "strikethrough"],
  ] as const satisfies readonly (readonly [string, MarkerName])[]
).map(([key, name]) => ({
  key,
  run: (view: EditorView): boolean => {
    if (view.state.readOnly) return true;
    toggleWrap(view, MARKERS[name].before, MARKERS[name].after);
    return true;
  },
}));

/**
 * ⌘⇧H, Highlight, where the new controls are on (`noteUx.ts`).
 *
 * Off, it answers `false`, so the key does what it did before. On, it answers
 * `true` even in a read-only note, for `markerKeymap`'s reason: the browser's
 * own action behind this chord leaves the page (Home in Safari and Chrome on a
 * Mac, History in Firefox).
 */
const highlightKeymap = {
  key: "Mod-Shift-h",
  run: (view: EditorView): boolean => {
    if (!noteUxOn()) return false;
    if (!view.state.readOnly) toggleWrap(view, MARKERS.highlight.before, MARKERS.highlight.after);
    return true;
  },
};

/**
 * Everything the editor is, minus where it is drawn.
 *
 * `editableCompartment` is passed in rather than made here because the host
 * has to hold it to reconfigure later — and a compartment rather than a full
 * `reconfigure` is not style: replacing the whole configuration rebuilds the
 * update listener, and an earlier draft of the web half did exactly that and
 * silently detached typing from `onChange`.
 *
 * `insetBottom` is the one option only one host passes, and the asymmetry is
 * real rather than an oversight: the keyboard covers a WKWebView and shrinks a
 * mobile browser's viewport. See `coveredBottom`.
 */
export function editorExtensions(options: {
  editable: boolean;
  /** Not editable yet, and about to be: `livePreview/typingSoon.ts`. */
  typingSoon?: boolean;
  editableCompartment: Compartment;
  handlers: HandlerRef;
  /** How many pixels of the editor the keyboard and its accessory bar cover. */
  insetBottom?: () => number;
  /**
   * What a link to another note points at, and what to do when one is
   * followed. Absent on a surface with nowhere to navigate to — the landing
   * page's demo console is one — and the links are then plain text there,
   * which is honest rather than a degraded feature.
   */
  links?: NoteLinkRef;
  /**
   * Where a filled-in form block sends its answers.
   *
   * Absent on a surface that cannot send one — the landing page's demo console
   * again — and the form then draws with its button off and says so, rather
   * than accepting a press it has nowhere to take. "An absent capability is
   * reported, never faked."
   */
  forms?: FormHostRef;
  /**
   * A running plugin's in-editor suggestions, as a completion source.
   *
   * A source rather than an extension, and passed through here rather than
   * added beside `editorExtensions(...)` by the host: `override` is one list on
   * one facet, and a second `autocompletion()` throws at state construction
   * instead of composing. See `editorCompletion`.
   *
   * Absent on every surface with no sandbox behind it — the native editor's
   * `WebView` guest and the landing page's demo console — and the editor then
   * offers its own two sources, which is what it did before plugins existed.
   */
  pluginSuggest?: CompletionSource;
  /**
   * Where an image in this note comes from, and where a pasted one goes.
   *
   * Absent on a surface with no bucket behind it — the landing page's demo
   * console — and a row then draws its own "this surface cannot load images"
   * rather than an empty box, which is the same "an absent capability is
   * reported, never faked" rule `forms` follows.
   */
  images?: ImageHostRef;
  /** Where a refused paste is said out loud. Absent means silence, honestly. */
  reportImage?: (message: string) => void;
  /**
   * This workspace's own emoji: the names the `:` menu offers and the
   * pictures `:name:` draws as. Absent on a surface with no workspace behind
   * it, and standard emoji still work there.
   */
  emoji?: EmojiHostRef;
  /**
   * Where ```` ```mermaid ```` fences are drawn from. Absent on a surface with
   * no frame page behind it — the native editor's `WebView` guest — and the
   * fence then stays a code block. See `livePreview/diagram.ts`.
   */
  diagrams?: DiagramHost;
  /** Where ```` ```html-preview ```` fences and `![[name.html]]` run live: the sandbox, the note, its reader. Absent: a still preview (`mockFrame/host.ts`). */
  mocks?: MockHost;
  /** The separate address `html-block` fences are drawn on, scripts off. Absent: they stay code (`mockFrame/still.ts`). */
  stillOrigin?: string;
  /** Show Markdown (Settings › Writing) as the note opens; off when absent. See `livePreview/symbols.ts`. */
  showMarkdown?: boolean;
}): Extension[] {
  const {
    editable,
    editableCompartment,
    handlers,
    insetBottom,
    links,
    forms,
    pluginSuggest,
    images,
    reportImage,
    emoji,
    diagrams,
  } = options;
  return [
    markdownLanguage(),
    livePreview(),
    markdownShown.init(() => options.showMarkdown === true),
    codeHighlighting(),
    /*
      Dictation's two pieces of state: the guess drawn at the caret, and the
      extent of what this run has inserted. Unconditional, and it costs an
      empty `DecorationSet` on a surface nobody dictates into — the alternative
      is reconfiguring an editor the moment somebody presses the microphone,
      which would cost the caret. See `dictate.ts`.
    */
    dictationExtension({
      openingCaret,
      isExternalDoc: (transaction) => transaction.annotation(externalDoc) === true,
    }),
    /*
      Both halves of "a link to another note": drawing one as a link and
      following it, and offering the notes a `[[` could mean. One ref feeds
      both — what the completion offers and what the resolver will accept have
      to be the same set of paths, or the editor suggests destinations it then
      refuses to draw as links.
    */
    ...(links === undefined ? [] : [noteLinks(links)]),
    /*
      A note's `# title` stays, and stays a name a file can have — see
      `titleLock`. On `links` because that is where the note's path lives on
      both hosts; a surface with no path has no file to name.
    */
    ...(links === undefined ? [] : [titleLock(() => links.current.path)]),
    /*
      Completion is unconditional where `noteLinks` is not: the `[[` half needs
      a note list and a form block needs nothing but the text it is in. A
      surface with no `links` — the landing page's demo console — still offers
      the form vocabulary, which is the half a person writing one by hand cannot
      do without.
    */
    editorCompletion(links ?? null, pluginSuggest),
    /*
      A facet rather than an argument to `livePreview()`, so the decorations
      stay a pure function of the state and the widget can still reach its host
      — see `formHost`.
    */
    ...(forms === undefined ? [] : [formHost.of(forms)]),
    ...(diagrams === undefined ? [] : [diagramHost.of(diagrams)]),
    ...(options.mocks === undefined ? [] : [mockHost.of(options.mocks)]),
    ...(options.stillOrigin === undefined ? [] : [stillHost.of(options.stillOrigin)]),
    /*
      Images: the host a row reads its bytes from, plus the paste and drop
      handlers that put one in the bucket. One extension so a surface cannot
      end up able to draw an image and unable to accept one, or the reverse —
      which is what a second argument here would have allowed.
    */
    ...(images === undefined ? [] : [imageBlock(images, reportImage ?? (() => {}))]),
    /*
      Emoji: `:name:` drawn as the emoji it names, and a typed-out standard
      shortcode turned into its character. Unconditional, because standard
      emoji need nothing from a host; a workspace's own need `emoji`.
    */
    ...(emoji === undefined ? [] : [emojiHost.of(emoji)]),
    emojiInline(),
    emojiTyping(),
    // A mark typed over selected words wraps them: `[` twice links them. See `wrapOnType.ts`.
    wrapOnType(),
    history(),
    EditorView.lineWrapping,
    footRoom(),
    placeholder(EDITOR_PLACEHOLDER),
    // A new note's "Title" and the line under it (board 3). See `untitledTitle.ts`.
    untitledTitle(),
    // A web starter note's empty item, with its hint drawn in (SUPA-205). See `starterItemHint.ts`.
    starterItemHint(),
    lineStateReporter(options.handlers),
    // The text box says which note it holds (`editorName.ts`).
    editorName(),
    /*
      P1 in the sweep. CodeMirror's own default is `spellcheck="false"` on the
      content DOM — right for a code editor and wrong here: this note was
      reported dictated on a phone, and a notes editor with spellcheck off
      leaves every misspelling silent until Save. Nobody asked for the
      opposite (squiggles under a code span or an identifier), and that cost
      is accepted rather than hidden.

      On the web this is now the fallback: `spelling/extension.ts` runs
      Context's own checker and turns this off while it does (2026-10-27).
      The iOS guest still uses it, and the system's checker with it.
    */
    EditorView.contentAttributes.of({ spellcheck: "true" }),
    editableCompartment.of(editability(editable, options.typingSoon)),
    ...(insetBottom === undefined ? [] : [coveredBottom(insetBottom)]),
    keymap.of([
      {
        key: "Mod-s",
        // Returning `true` marks the key handled, so the browser's own "Save
        // Page" dialog never opens over the app. **Both branches below return
        // `true` for that reason**, and the first version of the read-only gate
        // returned `false` — which handed ⌘S back to the browser on exactly the
        // notes a viewer is most likely to be reading rather than writing.
        //
        // CodeMirror calls `preventDefault()` only on a truthy return
        // (`@codemirror/view` `runHandlers`), and a binding's own
        // `preventDefault` defaults to false, so `false` here is a real browser
        // dialog rather than a nicety.
        run: (target) => {
          // Not a save on a note this viewer may not write. `editable` is
          // captured by whoever built this keymap, so the facet is read off the
          // live state instead — the compartment reconfigures, the closure does
          // not.
          if (target.state.readOnly) return true;
          handlers.current.onSave();
          return true;
        },
      },
      /*
        THE FORMATTING CHORDS — ⌘B, ⌘I, ⌘⇧X.

        Here rather than in the web half, even though the web console is what
        asked for them and a phone has no keyboard, because an iPad with a
        hardware keyboard runs the native editor and a ⌘B that bolds in one
        host and does nothing in the other is exactly the drift this file
        exists to prevent. `markerKeymap` is four lines; a second
        implementation on the other side of a bridge is not.

        The pairs come from `MARKERS` rather than being spelled here, so the
        bar's Bold key and this chord cannot disagree about what bold is.

        Declared in `features/design/keymap.ts` as well, and that is not a
        duplicate binding: nothing in the console's `Shortcuts` switch answers
        `bold`, so the app-level listener resolves the chord, finds no handler
        and leaves it alone. What the declaration buys is the two things a
        binding written only here cannot give — the menu prints the real chord
        through `describeBinding`, and ⌘B stops toggling the rail while the
        caret is in a note. See that file's scope-precedence rule.
      */
      ...markerKeymap,
      highlightKeymap,
      /*
        K1 in the sweep: with no indent/outdent binding at all, nesting a list
        meant typing spaces by hand — CM6 deliberately keeps `indentWithTab`
        out of `defaultKeymap`, so it has to be added. `readOnly` already
        stops it: `indentMore`/`indentLess` are ordinary commands `runCommand`
        was already trusting `state.readOnly` and `changeFilter` to gate, and
        neither is special-cased for this pair.

        Not upstream's bare `indentWithTab`: that binds Tab everywhere, and a
        plain paragraph is not a list. `listIndent` above returns `false`
        outside one so Tab keeps doing what it always did there — move focus.
      */
      { key: "Tab", run: listIndent(1), shift: listIndent(-1) },
      ...historyKeymap,
      ...defaultKeymap,
    ]),
    EditorView.updateListener.of((update) => {
      if (!update.docChanged) return;
      // A document the app itself wrote is not an edit of it. See `externalDoc`.
      if (update.transactions.some((transaction) => transaction.annotation(externalDoc) === true)) {
        return;
      }
      handlers.current.onChange(update.state.doc.toString());
    }),
  ];
}

/**
 * A fresh state holding `doc`.
 *
 * `lineSeparator` is deliberately left at CodeMirror's default, and that
 * default is worth stating because it is the one place this editor is not
 * byte-exact: CodeMirror splits on `\r\n`, `\r` or `\n` and joins on `\n`, so a
 * CRLF file that somebody *edits* is written back with LF endings. A file
 * nobody edits is never written back at all — the editor does not fire
 * `onChange` on load, so the draft stays the bytes that were read — which is
 * the property `webviewBridge.test.ts` pins, opening a note and asserting that
 * no `change` crosses at all.
 *
 * Pinning the separator to whatever the file happened to use was considered and
 * dropped: it answers only the unmixed case, and a file with both endings would
 * still be rewritten while now doing so under a name that claims otherwise.
 */
export function editorStateFor(options: {
  doc: string;
  editable: boolean;
  editableCompartment: Compartment;
  handlers: HandlerRef;
  insetBottom?: () => number;
  links?: NoteLinkRef;
  forms?: FormHostRef;
  /** See `editorExtensions`. The `WebView` guest passes one; the web half
   * builds its extensions directly and never comes through here. */
  pluginSuggest?: CompletionSource;
  images?: ImageHostRef;
  reportImage?: (message: string) => void;
  emoji?: EmojiHostRef;
  /** The guest's own additions: comments and folder lists (`webview/guestExtras.ts`). */
  extra?: Extension;
}): EditorState {
  return EditorState.create({
    doc: options.doc,
    extensions: [editorExtensions(options), options.extra ?? []],
  });
}

export { Compartment };
