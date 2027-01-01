/**
 * The wire between the native `LiveEditor` and the CodeMirror instance running
 * inside its `WebView`.
 *
 * This module is the *only* thing both halves import. It has no dependencies —
 * not React, not React Native, not CodeMirror — because one half of it is
 * compiled by Metro for Hermes and the other is compiled by esbuild for
 * WKWebView, and anything either bundler cannot see through would have to be
 * written twice. The one exception is `linkMarkdown.ts`, which is imported for
 * `decodeLinkTarget` and is itself dependency-free apart from two modules that
 * are too (`webUrl`, `noteChoices`) — the native path may import it, and
 * `editorBundle.test.ts` says so.
 *
 * ## Why the message set is this small
 *
 * The editor's contract with the rest of the app is `LiveEditorProps`: text in,
 * text out, an `editable` flag, a save, the caret taken and let go, and the
 * handful of commands a *button* can run. Nothing above `LiveEditor` reads a
 * selection, an undo depth or a scroll position, so none of those cross. A
 * selection *is* preserved — that is what `echoes` below exists for — but it is
 * preserved by never being written over, not by being marshalled back and
 * forth. A protocol carrying state nobody consumes is state that can go wrong.
 *
 * ## Why a command crosses as a name and not as text
 *
 * `NoteAccessory` presses Bold. The obvious implementation is string surgery on
 * the host — slice the note, insert two asterisks, send the result back as a
 * `doc` — and it is wrong twice over. The host does not have the selection (see
 * above, and it must not, or the caret starts jumping), and a `doc` message is
 * *authoritative text*, which is the one write a read-only note still accepts.
 * A bar built that way would edit `privacy.md`.
 *
 * So a command crosses as `{ name: "wrap", before, after }` and is run **by the
 * guest, against the real editor state**, through the same CodeMirror commands
 * the desktop's keymap runs. The selection stays where it is, the undo history
 * is one history rather than two, and every one of these is an ordinary
 * transaction that `editability`'s `changeFilter` refuses on a note the viewer
 * may not write.
 *
 * ## Why everything is JSON over `postMessage`, and nothing is injected
 *
 * `WebView.injectJavaScript` would be the shorter route and it evaluates a
 * string as source in the page. The string would have to contain the note —
 * somebody's private markdown — escaped correctly for a JavaScript literal, on
 * every keystroke, forever. `ref.postMessage(json)` hands the same bytes across
 * as *data*, so there is no escaping to get wrong and no path by which note
 * content becomes note code.
 *
 * ## Versioned, because the two halves ship apart
 *
 * The guest bundle is generated and committed (`bundle.generated.ts`); the host
 * is ordinary app source. A stale bundle paired with a new host is a real
 * state, so every message carries `v` and the receivers drop anything they do
 * not recognise rather than acting on a half-understood message.
 */

import { decodeLinkTarget, type LinkTarget } from "../linkMarkdown";
import type { LineState } from "../lineState";
import type { BotFaceMap } from "../../faces/botIdentity";
import type { HeldLink } from "../linkHold";
import type { PresenceMember } from "../../presence/protocol";
import type { LinkRect } from "../linkRect";

export const PROTOCOL_VERSION = 1;

/**
 * What a button can ask the editor to do.
 *
 * The same verbs `EditorControls` declares, as data rather than as
 * methods, because on iOS they have to survive a JSON round trip. The web half
 * never encodes one — it holds the `EditorView` — but it runs the *same*
 * `runCommand` against it, so a command is defined once and behaves once.
 *
 * **Deliberately a short, closed list and not a command registry.** Everything
 * here is something the accessory bar actually does; one added speculatively
 * is a verb one of the two surfaces will get wrong quietly, because only one
 * of them is exercised by any given run. `insertLink` (A2) grew the list from
 * five to six on that standard, not as a precedent for a seventh.
 * `applyLink` and `cancelLink` are the two answers the Link sheet gives to an
 * `insertLink` that asked — the same key, finished — and both surfaces run
 * them (`linkSelection.test.ts`, `accessoryBarCommands.test.ts`).
 */
export type EditorCommand =
  /** Wrap the selection, or insert the pair at the caret with it between them. */
  | { name: "wrap"; before: string; after: string }
  /** Put `prefix` at the start of the caret's line, or take it off again. */
  | { name: "toggleLinePrefix"; prefix: string }
  /** Set the caret line's heading marks (`# `, `## `, `""`): Aa's styles. A set, never stacked. */
  | { name: "lineStyle"; prefix: string }
  /** The line under a new note's "Title" (`untitledTitle.ts`), or `null`. Draws only; never focuses. */
  | { name: "titleHint"; text: string | null }
  /** A starter note's empty-item hint (`starterItemHint.ts`), or `null`. Draws only; never focuses. */
  | { name: "itemHint"; text: string | null }
  /**
   * Room for the Ask Tex starter's button under the note's first paragraph,
   * this many CSS pixels tall, or `null` for none (`starterAskSlot.ts`). Native
   * only: the guest keeps the room and says where it is (`ask-slot`), and the
   * host draws its own button over it. Draws only; never focuses.
   */
  | { name: "askSlot"; height: number | null }
  /**
   * `[[]]`, caret between the brackets, with the `[[` completion opened
   * immediately — A2 in the editor-polish sweep. See `docs/decisions/app-and-console.md`,
   * "A link key on the accessory bar", for why this key exists at all: it
   * reverses `NoteAccessory.tsx`'s own earlier argument against one, now that
   * a bare `[[name]]` resolves (L1) and a phone has somewhere to show a link
   * at all (L3).
   */
  | {
      name: "insertLink";
      /**
       * The host has a Link sheet to show. With it, a key press over selected
       * words saves the selection and posts `link-request` instead of writing
       * `[[]]` — see "A link key on the accessory bar" in
       * `docs/decisions/app-and-console.md`. Without it (a surface with no
       * sheet, or an older host) the key does exactly what it always did.
       */
      ask?: boolean;
    }
  /** Write the link the person picked in the sheet over the saved selection. */
  | { name: "applyLink"; link: LinkTarget }
  /** The sheet was dismissed: put the saved selection back as it was. */
  | { name: "cancelLink" }
  /** A held link's menu (`linkHold.ts`): Edit link asks for the Link sheet; Remove link keeps the words. */
  | { name: "editLink" }
  | { name: "unlink" }
  | { name: "undo" }
  | { name: "redo" }
  /**
   * Let go of the editing surface.
   *
   * The only one of the five that does not touch the document, which is why
   * `writesDocument` exists rather than a flat "commands need `editable`": the
   * dismiss key has to work on a note somebody is only reading, and it is the
   * one control on the bar that must never be the one that is refused.
   */
  | { name: "blur" }
  /**
   * A phrase that a speech engine has stopped revising, at the caret.
   *
   * The seventh verb, and it clears the bar the list above sets — "everything
   * here is something the accessory bar actually does" generalises to *a
   * control in the app does this*, and the voice button does. It is here
   * rather than as a web-only method for the same reason `wrap` is: the
   * *joining* rule (when a dictated phrase needs a space in front of it) must
   * not be written twice, and `runCommand` is the one place both surfaces run.
   *
   * What is deliberately **not** a command is the unsettled guess. That is a
   * decoration over the document rather than a change to it, so it has no
   * business in a protocol whose every other member is an edit — see
   * `EditorControls.showInterim`.
   */
  | { name: "dictate"; text: string };

/**
 * Read a command off the wire.
 *
 * `decode` proves a message is one of ours and says nothing about its payload,
 * and this payload is the one that becomes an *edit*. A `wrap` whose `before`
 * arrived as an object would be inserted into somebody's note as
 * `[object Object]`, so the shape is checked here rather than assumed — same
 * rule as `decode` itself, one level in.
 */
export function decodeCommand(value: unknown): EditorCommand | null {
  if (typeof value !== "object" || value === null) return null;
  const command = value as { name?: unknown; before?: unknown; after?: unknown; prefix?: unknown };
  switch (command.name) {
    case "wrap":
      if (typeof command.before !== "string" || typeof command.after !== "string") return null;
      return { name: "wrap", before: command.before, after: command.after };
    case "toggleLinePrefix":
      if (typeof command.prefix !== "string") return null;
      return { name: "toggleLinePrefix", prefix: command.prefix };
    case "lineStyle":
      if (typeof command.prefix !== "string" || !/^(#{1,6} )?$/.test(command.prefix)) return null;
      return { name: "lineStyle", prefix: command.prefix };
    case "titleHint": {
      const text = (command as { text?: unknown }).text;
      return text === null || (typeof text === "string" && text.length <= 200) ? { name: "titleHint", text } : null;
    }
    case "itemHint": {
      const text = (command as { text?: unknown }).text;
      return text === null || (typeof text === "string" && text.length <= 200) ? { name: "itemHint", text } : null;
    }
    case "askSlot": {
      const height = (command as { height?: unknown }).height;
      if (height === null) return { name: "askSlot", height: null };
      return typeof height === "number" && Number.isFinite(height) && height >= 0 && height <= 400
        ? { name: "askSlot", height }
        : null;
    }
    case "insertLink":
      return (command as { ask?: unknown }).ask === true ? { name: "insertLink", ask: true } : { name: "insertLink" };
    case "applyLink": {
      const link = decodeLinkTarget((command as { link?: unknown }).link);
      return link === null ? null : { name: "applyLink", link };
    }
    case "cancelLink":
      return { name: "cancelLink" };
    case "editLink":
    case "unlink":
      return { name: command.name };
    case "undo":
      return { name: "undo" };
    case "redo":
      return { name: "redo" };
    case "blur":
      return { name: "blur" };
    case "dictate":
      if (typeof (command as { text?: unknown }).text !== "string") return null;
      return { name: "dictate", text: (command as { text: string }).text };
    default:
      return null;
  }
}

/** Would running this change the document? */
export function writesDocument(command: EditorCommand): boolean {
  // `cancelLink` only puts a selection back; `titleHint`, `itemHint` and `askSlot` only draw.
  return (
    command.name !== "blur" &&
    command.name !== "cancelLink" &&
    command.name !== "titleHint" &&
    command.name !== "itemHint" &&
    command.name !== "askSlot"
  );
}

/**
 * May this command run for a viewer with this clearance?
 *
 * **Every key on the accessory bar except the last is a programmatic edit**,
 * and `EditorView.editable.of(false)` does not stop one — the whole point of
 * `editability`'s third facet. So a command is refused for the same reason and
 * in the same three places a `change` is: here on the host before it is sent,
 * here in the guest before it is run, and finally by the `changeFilter` inside
 * the transaction itself. The repetition is the design; see `acceptsChange`.
 */
export function acceptsCommand(editable: boolean, command: EditorCommand): boolean {
  return editable || !writesDocument(command);
}

/** Host → guest. */
/**
 * A listed note as it crosses: `ListNote` from `listBlock/model.ts`, written
 * out here because this module imports nothing. The guest checks each field
 * before a list draws it (`guestExtras.ts`).
 */
export interface WireListNote {
  rawEtag?: string;
  noteId?: string;
  path: string;
  updatedAt?: number;
  properties: Record<string, string | string[]>;
  heading?: string | null;
  lede?: string | null;
}

export interface WireListSource {
  notes: WireListNote[];
  complete: boolean;
}

export type ToGuest =
  /**
   * Authoritative text. Sent when a different note is opened, a draft is
   * discarded, or a conflict is resolved — never as an echo of typing, which is
   * what would reset the selection. See `echoes`.
   */
  | { v: number; type: "doc"; text: string; revision?: string }
  /** Update the guest's base revision without replacing its rendered text. */
  | { v: number; type: "revision"; revision: string }
  /** Canonical Yjs state for the durable native editor. */
  | { v: number; type: "crdtSnapshot"; documentId: string; update: string }
  /** Tear down any durable binding while the next document is loading. */
  | { v: number; type: "crdtReset" }
  /**
   * The note's text as the bucket last gave it, drawn read-only while the
   * durable snapshot is on its way. Without it a freshly mounted guest in
   * durable mode drew an empty page under the note's name until the shared
   * copy arrived (Dev2, 2026-10-16: kings-18 opened blank). Ignored once a
   * snapshot is bound; the snapshot replaces it when it lands.
   */
  | { v: number; type: "preview"; text: string }
  /** `false` for `privacy.md`, and for a member who may read but not write. */
  | { v: number; type: "editable"; editable: boolean }
  /** The palette as CSS custom-property values, on mount and on every appearance change; never a reload, which costs the caret and undo. */
  | { v: number; type: "theme"; vars: Readonly<Record<string, string>> }
  /** Show Markdown (Settings › Writing), on mount and when switched. See `livePreview/symbols.ts`. */
  | { v: number; type: "symbols"; shown: boolean }
  /**
   * How much of the editor is covered by something else — the iOS keyboard, an
   * accessory bar. The guest pads its scroller by this so the caret can always
   * be scrolled clear of it, and hands the same number to CodeMirror as a
   * scroll margin so "scroll the caret into view" means *above* the keyboard
   * rather than anywhere inside the web view's rectangle.
   */
  | { v: number; type: "inset"; bottom: number }
  /**
   * Which note is open, and which note paths the console happens to know.
   *
   * The guest needs the first to resolve a relative link — `[[../beta/notes]]`
   * means nothing without knowing where it was written — and the second only
   * for a bare `[[name]]`. Sent with the document rather than derived from it,
   * because a note's own path is not in its bytes.
   *
   * `paths` is capped by the host (`LINK_PATHS_CAP`) rather than sent whole: it
   * is a nice-to-have for one link style, and a bucket's entire key list across
   * a `postMessage` on every note open is not a trade worth making for it.
   */
  | { v: number; type: "links"; path: string | null; paths?: readonly string[]; makes?: boolean; whole?: boolean } // `whole`: `paths` is every note; `makes`: answer a pressed name with `missing-note`
  /**
   * A key on the accessory bar was pressed. Run it against the real editor.
   *
   * `command` is typed rather than `unknown` because this is the host's own
   * message and the host builds it — but the guest still runs it through
   * `decodeCommand`, because the guest is a separate bundle that can be paired
   * with a host it does not know.
   */
  | { v: number; type: "command"; command: EditorCommand }
  /**
   * The answer to one `form-submit`, matched to it by `token`.
   *
   * A request/reply pair on this protocol, and the token is what makes it one:
   * most other messages are facts one side tells the other, and a fact needs
   * no correlation. Two forms on a note can be in flight at once —
   * they are separate widgets with separate buttons — so "the last reply is
   * for the last request" is not true here, and the reply carries the id of
   * the request rather than the guest assuming.
   *
   * `ok` decides how the message is drawn and nothing else. The host phrases
   * both outcomes, because the words for a refusal come from the server that
   * refused and the guest has no better one to offer.
   */
  /**
   * Whether a plugin can be asked for in-editor suggestions **right now**.
   *
   * A fact rather than a request, and the only one of these the guest cannot
   * work out for itself: the plugins run on the host side, in their own
   * sandboxes, and the guest has never heard of them.
   *
   * It exists so that the ordinary case costs nothing. Without it the guest
   * would have to ask on every completion — which CodeMirror runs on every
   * keystroke — and get an empty list back across the bridge, forever, on every
   * note on every surface with no plugin running. With it, `pluginSuggest`'s
   * source answers `null` without sending anything, which is what the web half
   * does when it was handed no callback.
   *
   * Sent whenever it changes and resent on `ready`, like every other piece of
   * desired state: a plugin started after the note was opened is the case this
   * whole path exists for, and a `WebView` can reload underneath us.
   */
  | { v: number; type: "suggest"; available: boolean }
  /**
   * The answer to one `suggest-ask`, matched to it by `token`.
   *
   * `items` is typed here and still checked by the guest, for the reason
   * `decodeCommand` gives: this is the host's own message, but the guest is a
   * separate bundle that can be paired with a host it does not know, and what
   * arrives becomes a list somebody picks from.
   */
  | {
      v: number;
      type: "suggest-result";
      token: string;
      items: ReadonlyArray<{ text: string }>;
    }
  /**
   * The answer to one `suggest-pick`: the line as the plugin rewrote it, or
   * `null` when nothing answered.
   *
   * **This one becomes an edit**, which is why the guest checks its type rather
   * than trusting the declaration above. A `text` that arrived as an object
   * would be inserted into somebody's note as `[object Object]` — the same
   * failure `decodeCommand` exists to prevent for a `wrap`.
   */
  | { v: number; type: "suggest-pick-result"; token: string; text: string | null }
  /**
   * The bytes behind one image, as a `data:` URL, or `null` when there are none.
   *
   * A data URL rather than a path or an `http` address, and that is the whole
   * design of this pair: the guest is a document with no credentials and no
   * business making a request, and a URL it could fetch would be a URL a note
   * could name. The host reads the bucket — through the action that checks who
   * is asking — and hands over the bytes it already holds.
   *
   * Big, and knowingly so: base64 inflates by a third, so a 2MB screenshot
   * crosses as ~2.7MB of string. The alternative is a local HTTP server or a
   * custom scheme handler inside the `WebView`, which is a second surface to
   * secure for a picture in a note. If this becomes a problem it is a
   * measurement, not a guess: the store already caps one image at 5MB.
   */
  | { v: number; type: "image-loaded"; token: string; src: string | null }
  /** The key a stored image landed at, or why it was refused. */
  | {
      v: number;
      type: "image-stored";
      token: string;
      target?: string;
      error?: string;
    }
  | { v: number; type: "form-result"; token: string; ok: boolean; message: string }
  /**
   * Who is commenting here: the viewer's `@handle`, or `null` where nobody can, and a thread is read-only. Resent on
   * `ready`. `moderator`, a workspace owner, may delete anybody's comments; absent, their own only.
   */
  | { v: number; type: "commenter"; author: string | null; moderator?: boolean }
  /**
   * The workspace's bots, each word one answers to with its name and logo (`faces/botIdentity.ts` `botFaceMap`), so a
   * comment signed with a bot's name is drawn with the bot's picture. Desired state, resent on `ready`; absent, as an
   * older host sends it, every bot is drawn as an agent.
   */
  | { v: number; type: "bots"; faces: BotFaceMap }
  /** Whether the editor's new controls are on (`noteUx.ts`). Resent on `ready` while on; absent, they are off. */
  | { v: number; type: "note-ux"; on: boolean }
  /** What a screen reader calls the text box (`editorName.ts`). Desired state, resent on `ready`. */
  | { v: number; type: "note-name"; name: string }
  /** How long the open meeting's note ran, for its folded transcript (`transcript/`); `null` for any other note. Resent on `ready`. */
  | { v: number; type: "meeting"; length: string | null }
  /** Open this comment thread once the text holds it (`openThread.ts`); `null` drops one still waiting. */
  | { v: number; type: "thread"; thread: string | null }
  /** Everybody else's carets, as places in the shared document. */
  | { v: number; type: "carets"; members: PresenceMember[] }
  /**
   * Whether this surface can read notes for a ```list block. `false` leaves
   * every list as its source, which is what the guest did before lists
   * crossed the bridge. Desired state, resent on `ready`. `readable` says
   * the host answers `sheet-load`, for an embedded CSV; absent, as an older
   * host sends it, the embed stays as its text.
   */
  | { v: number; type: "lists"; available: boolean; editable: boolean; readable?: boolean }
  /**
   * One embedded CSV's text, answering `sheet-load`; `null` when there is no
   * such file this viewer may read. `encrypted` when the file is an envelope.
   */
  | { v: number; type: "sheet-loaded"; token: string; text: string | null; encrypted?: boolean }
  /** The notes under one list's folder, answering `list-load`; `null` when there are none to read. */
  | { v: number; type: "list-loaded"; token: string; source: WireListSource | null }
  /** The workspace's notes may have changed: every list reloads. */
  | { v: number; type: "lists-changed" }
  /** The answer to `list-set`: `null` once written, or a sentence saying why not. */
  | { v: number; type: "list-set-result"; token: string; error: string | null }
  | {
      v: number;
      type: "form-responses-result";
      token: string;
      ok: boolean;
      text?: string;
      message: string;
    };

/** Guest → host. */
export type ToHost =
  /** The editor is mounted and listening. Nothing is sent to it before this. */
  | { v: number; type: "ready" }
  /** The document changed because a person changed it. */
  | { v: number; type: "change"; text: string; baseRevision?: string }
  /** A local Yjs update from the durable native editor. */
  | { v: number; type: "crdtUpdate"; documentId: string; update: string }
  /** `Mod-s`, which only a hardware keyboard can produce on iOS. */
  | { v: number; type: "save" }
  /**
   * A link to another note was followed. Open it.
   *
   * `mode` is the *gesture's* answer, not the destination's: `"foreground"` is
   * a click or a tap and goes there, `"background"` is a ⌘-click or a
   * middle-click and opens the note behind the one on screen. The host decides
   * what "behind" means — a tab on a pointer, and nothing at all on a phone,
   * where there is no strip to put one in.
   *
   * **This replaced a `press-link` message**, which a long press sent and the
   * host answered with a confirmation dialog. The dialog existed because a
   * press is also how a selection starts, so acting on one would have thrown
   * away the note being edited on an ambiguous gesture. A tap is not
   * ambiguous, so both the message and the dialog are gone; see `noteLinks.ts`.
   */
  | { v: number; type: "open-link"; path: string; mode: "foreground" | "background"; anchor?: string }
  /**
   * A web link in the note was tapped — `https:`, `http:` or `mailto:`, as
   * `webUrl` in `noteLinks.ts` reads it. The host checks the scheme again and
   * asks the person before leaving the app; see the `open-url` case in
   * `host.ts` for why this one is not simply opened.
   */
  | { v: number; type: "open-url"; url: string }
  /**
   * A `#tag` drawn in the note was tapped, to show the notes carrying it. The
   * host checks it is a tag before acting; see the `open-tag` case.
   */
  | { v: number; type: "open-tag"; tag: string }
  /**
   * A name the guest has no note for was tapped. The host asks the server and
   * opens, asks which, or makes it. No reply: what comes of it is a note being
   * opened, and a new note arrives in the next `links`.
   */
  | { v: number; type: "missing-note"; target: string; at?: LinkRect }
  /**
   * The link key was pressed over these words, and the selection is saved in
   * the guest until an `applyLink` or `cancelLink` command answers. Sent only
   * when the host asked for it (`insertLink.ask`), so a host with no sheet is
   * never left holding a request it cannot answer.
   */
  | { v: number; type: "link-request"; text: string }
  /** A link was held: show its menu (`linkHold.ts`), at `at`, which is in the web view's own coordinates here and in `missing-note`. */
  | { v: number; type: "link-hold"; link: HeldLink; at?: LinkRect }
  /** Focus, so the host can tell the keyboard layer the note is being typed into. */
  | { v: number; type: "focus"; focused: boolean }
  /** The finger just put down is the note's own to drag sideways (`sidewaysTouch.ts`), so the phone's page keeps still. */
  | { v: number; type: "sideways" }
  /**
   * How tall the document laid out, in CSS pixels, including the scroller's own
   * padding.
   *
   * **This is what stops the editor measuring to nothing on a phone.** At
   * compact the note is one page scroller — the inline title, the Properties
   * panel and the durability line scroll with the text — and a `flex: 1` child
   * of a scroll view's content container has no free space to grow into, so it
   * measures to zero height. That is not a styling slip that a `flexGrow` on
   * the content container would fix: a scroller's content is *defined* by its
   * children's own heights, so the editor has to state one.
   *
   * A web view cannot be measured from the outside — react-native-webview has
   * no content-size callback, and the host cannot know how markdown wrapped —
   * so the only thing that knows this number is the guest, and it says so.
   * `LiveEditor` gives its host view exactly this height, which leaves
   * CodeMirror's own scroller with nothing to scroll and the note with exactly
   * one scroller, which is the whole point.
   */
  | { v: number; type: "height"; height: number }
  /**
   * Where the caret is, in CSS pixels from the top of the editor.
   *
   * The other half of "the editor is as tall as its document". CodeMirror keeps
   * the caret off the keyboard by scrolling its own scroller — see
   * `coveredBottom` — and a scroller with nothing to scroll cannot. Worse, its
   * idea of "visible" is that scroller's client rectangle, which at this
   * density is the whole note, so it is satisfied by a caret anywhere in a
   * document that runs several screens past the bottom of the glass.
   *
   * So the guest reports where the caret is and the surface the editor is laid
   * out *inside* does the scrolling. Sent on focus, on a selection change and
   * on an edit — coalesced to one message a frame, like every other.
   */
  | { v: number; type: "caret"; top: number; bottom: number }
  /** The thread a `thread` asked for is open, and how far its line is from the top of the web view, in CSS pixels; `null` to leave the page where it is. */
  | { v: number; type: "thread-at"; top: number | null }
  /** Where this person's own selection is, for everybody else's screen. */
  | { v: number; type: "selection"; anchor: number; head: number; carried?: boolean }
  /**
   * Where the room an `askSlot` command made is, in CSS pixels from the top and
   * left of the web view, or `null` when there is none. Sent when it moves: an edit
   * above it, a resize, or the editor's own scroller scrolling, which is why
   * it is measured against the view and not the document.
   */
  | { v: number; type: "ask-slot"; box: { top: number; left: number } | null }
  | { v: number; type: "line-state"; style: LineState["style"]; list: LineState["list"]; selected?: boolean } // Aa lights it; B I U over a selection
  /** The guest failed to start. Surfaced rather than left as a blank rectangle. */
  | { v: number; type: "failed"; message: string }
  /**
   * Somebody filled in a ```form block and pressed Submit.
   *
   * The values have already passed `validateSubmission` inside the guest, with
   * the same function the control plane will check them with — so this is a
   * well-formed submission rather than raw input. That is a courtesy and never
   * the guard: the host does not re-check it either, because the **server**
   * does, behind the credential barrier, where a caller that never loaded the
   * guest still meets it.
   *
   * No `path`. The note this lands on is the one the host has open, and a
   * message that could name a different one would be a WebView — the least
   * trusted thing in this app — choosing which file a write touches.
   */
  /**
   * Ask the running plugins what they would offer here.
   *
   * `line` is the text of the caret's line **up to the caret**, and `ch` is how
   * far along it the caret is. Not the whole line and not the document: the
   * sandbox is asked the least that lets it answer, and `pluginSuggest.ts`
   * carries the argument for why the range a pick then writes is that same
   * prefix rather than the whole line.
   *
   * A request/reply pair like `form-submit`, and a token for the same reason:
   * the answer comes from a sandbox with its own timeout, so "the last reply is
   * for the last request" is not a property this side can rely on.
   */
  | { v: number; type: "suggest-ask"; token: string; line: string; ch: number }
  /**
   * Somebody picked the suggestion at `index` in the list the last `suggest-ask`
   * answered with.
   *
   * An index rather than the text, because the plugin's `selectSuggestion` is
   * what produces the replacement and it is entitled to produce something other
   * than the label it showed. The host routes it back to whichever plugin
   * offered that list; see `applySuggestion`.
   */
  | { v: number; type: "suggest-pick"; token: string; index: number }
  | {
      v: number;
      type: "form-submit";
      token: string;
      formId: string;
      values: ReadonlyArray<{ field: string; value: string }>;
    }
  | { v: number; type: "form-responses"; token: string; responsesPath: string }
  /**
   * The notes a ```list block needs: those under `folder`, and under its
   * subfolders when `subfolders`. A request/reply pair with a token, like
   * `image-load`, because a note can hold several lists that load at once.
   * The host reads through the same source the web editor does, which only
   * holds what this viewer's clearance may see.
   */
  | { v: number; type: "list-load"; token: string; folder: string; subfolders: boolean }
  /**
   * Change one frontmatter property of one listed note, from a list's value
   * menu. The host refuses unless its source can write (`lists.editable`),
   * and the server refuses again behind the credential barrier.
   */
  | { v: number; type: "list-set"; token: string; path: string; key: string; value: string | null; seen?: string | null; projectId?: string; displayedEtag?: string; noteId?: string }
  /**
   * The text of one CSV this note embeds (`csvEmbed/`). The host reads only a
   * `.csv` path, through the same source as a list, which holds only what
   * this viewer's clearance may see.
   */
  | { v: number; type: "sheet-load"; token: string; path: string }
  /**
   * Ask the host for the bytes behind an image this note embeds.
   *
   * A request/reply pair like `form-submit`, with a token for the same reason: a
   * note can hold several images and they load at once, so "the last reply is
   * for the last request" is not true here.
   */
  | { v: number; type: "image-load"; token: string; target: string }
  /**
   * Store a pasted image. `bytes` is base64 — JSON is the only thing this
   * bridge carries, and a `Uint8Array` through `JSON.stringify` is an object
   * with numeric keys, which is the encoding bug this comment exists to prevent
   * somebody rediscovering.
   */
  | {
      v: number;
      type: "image-store";
      token: string;
      bytes: string;
      contentType: string;
    }
  | {
      v: number;
      type: "form-vote";
      token: string;
      formId: string;
      responseId: string;
      vote: "up" | "none";
    }
  | {
      v: number;
      type: "form-update";
      token: string;
      formId: string;
      responseId: string;
      values: ReadonlyArray<{ field: string; value: string }>;
    }
  | {
      v: number;
      type: "form-retract";
      token: string;
      formId: string;
      responseId: string;
    };

export function encode(message: ToGuest | ToHost): string {
  return JSON.stringify(message);
}

/**
 * Read a message off the wire.
 *
 * Returns `null` for anything that is not a message of the version this build
 * speaks. That covers a stale guest bundle, but it also covers the thing worth
 * being careful about: `onMessage` fires for **any** `postMessage` from the web
 * view, and the web view is rendering somebody's markdown. A note containing a
 * script cannot run one — the document sets no `<script>` beyond the bundle and
 * the guest never evaluates note text — but the host still refuses to act on a
 * shape it did not define, rather than trusting that.
 */
export function decode<T extends ToGuest | ToHost>(
  raw: string,
  types: ReadonlySet<T["type"]>,
): T | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const message = parsed as { v?: unknown; type?: unknown };
  if (message.v !== PROTOCOL_VERSION) return null;
  if (typeof message.type !== "string") return null;
  if (!types.has(message.type as T["type"])) return null;
  return parsed as T;
}

export const TO_GUEST_TYPES: ReadonlySet<ToGuest["type"]> = new Set([
  "doc",
  "revision",
  "crdtSnapshot",
  "crdtReset",
  "preview",
  "editable",
  "theme",
  "symbols",
  "inset",
  "command",
  "links",
  "form-result",
  "form-responses-result",
  "suggest",
  "suggest-result",
  "suggest-pick-result",
  "image-loaded",
  "image-stored",
  "commenter",
  "bots",
  "note-ux",
  "note-name",
  "meeting",
  "thread",
  "carets",
  "lists",
  "list-loaded",
  "lists-changed",
  "list-set-result",
  "sheet-loaded",
] as const);

export const TO_HOST_TYPES: ReadonlySet<ToHost["type"]> = new Set([
  "ready",
  "change",
  "crdtUpdate",
  "save",
  "focus",
  "sideways",
  "height",
  "caret",
  "thread-at",
  "selection",
  "ask-slot",
  "line-state",
  "failed",
  "open-link",
  "open-url",
  "open-tag",
  "link-request",
  "link-hold",
  "missing-note",
  "form-submit",
  "form-responses",
  "form-vote",
  "form-update",
  "form-retract",
  "suggest-ask",
  "suggest-pick",
  "image-load",
  "image-store",
  "list-load",
  "list-set",
  "sheet-load",
] as const);

/**
 * Is this incoming `value` the echo of what the editor already holds?
 *
 * The single guard the whole bridge turns on, and the same one
 * `LiveEditor.web.tsx` documents at length: typing goes out through `onChange`,
 * the reducer re-renders with that same text, and if that round trip is written
 * back into the editor the document is replaced and the selection resets. On
 * screen that is the caret jumping to the end of the note on every keystroke.
 *
 * A function rather than an inline `!==` so it can be named, tested, and
 * pointed at from both halves.
 */
export function echoes(incoming: string, known: string): boolean {
  return incoming === known;
}

/**
 * Whether a `change` from the guest may be acted on.
 *
 * The guest already refuses to change a read-only document — `EditorState.readOnly`
 * is set, which is the facet that actually stops programmatic edits — but the
 * host refuses again, and the repetition is deliberate. The guest is a separate
 * bundle running separate code in a separate process; "the other side checked"
 * is exactly the assumption that made `EditorView.editable.of(false)` look
 * sufficient for a year. If a `change` ever arrives for a note this viewer may
 * not write, the answer is to drop it, not to reason about how it got here.
 */
export function acceptsChange(editable: boolean): boolean {
  return editable;
}
