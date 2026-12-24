import { StateEffect, type Extension } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  hoverTooltip,
  type DecorationSet,
  type Tooltip,
  type ViewUpdate,
} from "@codemirror/view";
import { indexByName, linkAnchor, looseName, parseLinks, resolveLink, styleOf } from "@context/shared/src/links";

import { webUrl } from "./webUrl";
import { tagUnder } from "./tagUnder";
import { linkHoldGesture, type HeldLink } from "./linkHold";
import { noteUxOn } from "./noteUx";

export { webUrl } from "./webUrl";
export {
  TAP_MAX_MS,
  TAP_SLOP,
  followChord,
  isAppleKeyboard,
  opensBehind,
  webLinkAt,
  type WebLinkSpan,
} from "./noteLinkGestures";
import {
  MIDDLE_BUTTON,
  TAP_MAX_MS,
  TAP_SLOP,
  followChord,
  opensBehind,
  webLinkAt,
} from "./noteLinkGestures";

/**
 * A link to another note is a link you can follow.
 *
 * ## What was wrong
 *
 * `[[../../2-products/context-lc/overview]]` rendered as that exact string.
 * Not underlined, not coloured, and above all not *clickable* — the notes in
 * these buckets are full of links to each other and following one meant reading
 * the path, finding it in the tree, and clicking that. The owner's words: "links
 * like [[…]] dont actually link to the page they are referencing".
 *
 * ## One click follows it, and the caret keeps a way in
 *
 * This was ⌘-click (Ctrl elsewhere), with a tooltip naming the chord, because
 * the text under the pointer is text somebody may be about to retype and a
 * mistyped path lives *inside* a link. The reasoning was sound and the
 * conclusion was wrong: a modifier is invisible, so the feature had to announce
 * its own keystroke to exist at all, and the gesture everybody already has —
 * pointing at a link and clicking it — did nothing. Obsidian follows on a plain
 * click and so does this now.
 *
 * What made that safe is that **the caret keeps two ways in**, and they are the
 * whole of the old argument's answer:
 *
 *  - **⌥/Alt-click** places the caret and navigates nothing. It is the
 *    deliberate "I am editing this link" gesture.
 *  - **A click on a link with the caret already inside it** places the caret
 *    too. Live preview has already unfolded that link to its `[[…]]` source,
 *    and source is text: clicking text puts the caret in it. The caret has to
 *    be strictly inside, not at an edge. See `editing` for why an edge caret
 *    made links unreliable on a phone.
 *
 * ⌘/Ctrl-click opens the note **behind** the one you are reading, which is what
 * the modifier means in a browser and is the one thing the old binding was
 * quietly spending. Middle-click is the same. On an Apple keyboard the Ctrl
 * half is deliberately dropped: Ctrl-click *is* a right-click there, and
 * claiming it would take the note's own context menu away over every link.
 *
 * On a touch screen a **tap** follows — a tap is not an ambiguous gesture, so
 * the confirmation sheet that used to stand in front of a long press is gone,
 * and with it the whole `touchcancel`/`contextmenu` reading of WebKit's
 * long-press recogniser. Long press is selection again, as it is everywhere
 * else in the note.
 *
 * ## What is drawn as a link, and what deliberately is not
 *
 * A target that resolves to a **path** — relative or rooted — is drawn as a
 * link, and whether that note exists is not checked. That is a decision, and
 * the reason is that this surface cannot answer the question: the file tree
 * loads folder by folder, so the console knows the notes somebody has expanded
 * and nothing about the rest. Requiring existence would mean a link to a note
 * in an unexpanded folder — the normal case — rendering as plain text, which is
 * a worse lie than the one it avoids. Following a link to a note that is not
 * there lands on the editor's own "that file does not exist", which is the same
 * answer Obsidian gives and an honest one.
 *
 * A **bare** `[[name]]` is the exception and is drawn only when the paths this
 * surface does know resolve it unambiguously. It has no path to resolve to
 * otherwise, so there is nothing to open — the alternative would be underlining
 * a word and doing nothing when it is clicked.
 *
 * ## A web link opens too
 *
 * `[site](https://example.com)`, `<https://…>` and a bare `https://…` were
 * drawn as links and a click put the caret in them — the owner's words:
 * "clicking on a [regular](link.com) does not work". They follow on the same
 * click, with the same two ways into their text, and open wherever the host
 * says (`onOpenUrl`): a new tab on the web, the real browser from the desktop
 * shell, and on a phone after a sheet naming the address, because that is the
 * one message the web view sends that leaves the app. What counts as a web
 * address is `webUrl.ts`, which allow-lists the scheme.
 *
 * Resolution is `@context/shared`'s — the same engine that rewrites these links
 * when a note moves, so what the editor calls a link and what a rename follows
 * are the same set by construction. They would otherwise drift into a state
 * where following a link worked and renaming its target did not, or the
 * reverse.
 */

/**
 * Where a followed link lands.
 *
 * `"foreground"` is the click: the note opens and you go to it. `"background"`
 * is ⌘-click and middle-click: the note opens in a tab behind, and the caret,
 * the scroll position and the note in front of you are all left alone.
 *
 * Carried as a *mode* rather than as two callbacks because the host decides
 * what a tab is — on a phone there is no strip and both modes are the same
 * arrival — and a second callback would push that decision into every caller.
 */
export type NoteLinkOpen = "foreground" | "background";

/** Everything the extension needs from the app, read at event time. */
export interface NoteLinkContext {
  /** The note being edited. Relative targets are resolved against its folder. */
  path: string | null;
  /**
   * Note paths this surface happens to know about, for bare `[[name]]` links.
   *
   * Optional, and usually incomplete: the file tree loads folder by folder, so
   * the console knows the notes somebody has expanded and no more. That is why
   * existence is **not** a condition for the other two link styles — see the
   * module comment.
   */
  paths?: readonly string[];
  /**
   * A click, a ⌘-click, a middle-click, or a tap. `anchor` is the place inside
   * the note the link names (`[[day#msg-…]]`), for the note to scroll to.
   */
  onOpen: (path: string, mode: NoteLinkOpen, anchor?: string) => void;
  /**
   * A link out of the bucket was clicked — a web page or an email address,
   * already checked by `webUrl`. Absent means this surface cannot open one,
   * and such a link then takes the caret like any other text.
   */
  onOpenUrl?: (url: string, mode?: NoteLinkOpen) => void;
  /**
   * A `#tag` written in the note was clicked or tapped (`tagGrammar.ts`), to
   * show the notes carrying it. Absent means this surface has nowhere to show
   * them, and the tag takes the caret like any other text.
   */
  onOpenTag?: (tag: string) => void;
  /**
   * A bare name this surface has no note for was clicked or tapped: find it on
   * the server, or make it (`useLinkedNote.ts`). Absent where this person
   * can't add notes, and the click then takes the caret.
   */
  onMissing?: (target: string) => void;
  /** A link was held on a touch screen: show its menu. Absent means a hold is the platform's selection. */
  onHold?: (link: HeldLink) => void;
}

/**
 * Held in a ref for the reason `HandlerRef` is: CodeMirror builds its
 * extensions once, so an extension closing over the note list directly would
 * hold the list as it was when the first note opened.
 */
export interface NoteLinkRef {
  current: NoteLinkContext;
}

/** A followable link in the buffer. */
export interface NoteLinkSpan {
  /** The whole construct, brackets included, so all of it is a target. */
  from: number;
  to: number;
  /** Where it points, already resolved to a path this context holds. */
  path: string;
  /** The place inside that note it names — `msg-…` of `[[day#msg-…]]` — when it names one. */
  anchor?: string;
}

/**
 * Every followable link in `text`.
 *
 * Pure, and exported for its own test: what makes this correct is which links
 * it *refuses*, and that is a property of text and a note list rather than of a
 * mounted editor.
 *
 * The span is widened from the target to the whole link — `[[` and `]]`, the
 * alias, the `!` of an embed, `[label](…)` — because a person aiming at a link
 * aims at the words, and in an inline link the words are the label, which is
 * not the part `parseLinks` returns.
 */
export function noteLinksIn(
  text: string,
  context: { path: string | null; paths?: readonly string[] },
): NoteLinkSpan[] {
  if (context.path === null) return [];
  const byName = indexByName(context.paths ?? []);
  const spans: NoteLinkSpan[] = [];

  for (const link of parseLinks(text)) {
    /*
      `resolveLink` answers `null` for everything that is not a path into this
      bucket — an external URL, a bare anchor, a traversal above the root — and
      for a bare name these paths cannot settle. Each of those is a thing not to
      draw, for a different reason, and they are one branch here because the
      resulting behaviour is the same: leave the text alone.
    */
    /*
      `[site](example.com/page)` is a web page somebody forgot the scheme on,
      not a note in a folder called `example.com` — see `webUrl`. Left to
      `webLinkAt`, which opens it, rather than drawn as a note that is not there.
    */
    if (link.kind === "inline" && webUrl(link.target) !== null) continue;
    const path = resolveLink(link, context.path, byName);
    if (path === null) continue;
    const anchor = linkAnchor(link.target);
    spans.push(anchor === "" ? { ...widen(text, link), path } : { ...widen(text, link), path, anchor });
  }
  return spans;
}

/**
 * Every bare `[[name]]` that no note this surface knows answers to — drawn as
 * an unresolved link rather than as one that works.
 *
 * Live preview paints every `[[…]]` in link colour (it cannot know what
 * resolves), so a bare name nothing matched looked exactly like a link and
 * opened nothing when clicked: the owner's `[[Eve]]`, 2026-10-11. This is the
 * list `noteLinks` dims, with the tooltip saying why, so what looks followable
 * and what is followable are one set again. An embed is not words and is left
 * to `imageBlock`.
 */
export function unresolvedNoteLinksIn(
  text: string,
  context: { path: string | null; paths?: readonly string[] },
): { from: number; to: number; name: string }[] {
  if (context.path === null) return [];
  const byName = indexByName(context.paths ?? []);
  const out: { from: number; to: number; name: string }[] = [];
  for (const link of parseLinks(text)) {
    if (link.kind !== "wiki") continue;
    const name = link.target.trim().split("#")[0]!;
    if (name === "" || styleOf(name) !== "bare") continue;
    if (resolveLink(link, context.path, byName) !== null) continue;
    const span = widen(text, link);
    if (text[span.from] === "!") continue;
    out.push({ ...span, name: name.replace(/\.md$/, "") });
  }
  return out;
}

/**
 * Grow a target's span to the whole link.
 *
 * Done by scanning outward from the target rather than by re-matching, because
 * the parser has already decided where the link is and a second regex here
 * would be a second, disagreeing answer to the same question.
 */
function widen(text: string, link: { kind: string; start: number; end: number }): {
  from: number;
  to: number;
} {
  if (link.kind === "wiki") {
    const close = text.indexOf("]]", link.end);
    const open = text.lastIndexOf("[[", link.start);
    if (open === -1 || close === -1) return { from: link.start, to: link.end };
    return { from: text[open - 1] === "!" ? open - 1 : open, to: close + 2 };
  }
  const close = text.indexOf(")", link.end);
  const open = text.lastIndexOf("[", link.start);
  if (open === -1 || close === -1) return { from: link.start, to: link.end };
  return { from: text[open - 1] === "!" ? open - 1 : open, to: close + 1 };
}

/** The link under a position, or `null`. */
export function noteLinkAt(spans: readonly NoteLinkSpan[], pos: number): NoteLinkSpan | null {
  return spans.find((span) => pos >= span.from && pos <= span.to) ?? null;
}


/** The note list changed under an open note: draw its links again. The list is not in the document, so no other change says so. */
export const refreshNoteLinks = StateEffect.define<null>();

const linkMark = Decoration.mark({ class: "cm-note-link" });
const unresolvedMark = Decoration.mark({ class: "cm-note-link-unresolved" });
const makesNoteMark = Decoration.mark({ class: "cm-note-link-unresolved cm-note-link-makes" });

/** What a press landed on: a note, a web address, a tag, or a name with no note (`missing`). */
type LinkTarget = { from: number; to: number; path?: string; anchor?: string; url?: string; tag?: string; missing?: string };

/**
 * The extension.
 *
 * A `ViewPlugin` rather than a `StateField` because what it draws depends on
 * the *note list*, which is not in the document: the plugin reads it off the
 * ref at build time, and whoever changes the list says so with
 * `refreshNoteLinks`, so a late list is drawn as it lands.
 */
export function noteLinks(ref: NoteLinkRef): Extension {
  /** Whether pressing a name nothing answers to does something here. */
  const canMake = (): boolean => ref.current.onMissing !== undefined;

  /** A name is unresolved because nothing has it, or because several notes do and none is nearest. */
  const tied = (name: string): boolean =>
    [...indexByName(ref.current.paths ?? []).keys()].some((known) => looseName(known) === looseName(name));

  const spansOf = (view: EditorView): NoteLinkSpan[] =>
    noteLinksIn(view.state.doc.toString(), ref.current);

  const decorations = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = build(view);
      }
      update(update: ViewUpdate) {
        const told = update.transactions.some((tr) => tr.effects.some((effect) => effect.is(refreshNoteLinks)));
        if (update.docChanged || update.viewportChanged || told) this.decorations = build(update.view);
      }
    },
    { decorations: (plugin) => plugin.decorations },
  );

  function build(view: EditorView): DecorationSet {
    const text = view.state.doc.toString();
    const marks = [
      ...noteLinksIn(text, ref.current).map((span) => linkMark.range(span.from, span.to)),
      ...unresolvedNoteLinksIn(text, ref.current).map((span) =>
        (canMake() ? makesNoteMark : unresolvedMark).range(span.from, span.to),
      ),
    ];
    return Decoration.set(marks, true);
  }

  const tooltip = hoverTooltip((view, pos): Tooltip | null => {
    const span = noteLinkAt(spansOf(view), pos);
    if (span === null) return unresolvedTooltip(view, pos) ?? webTooltip(view, pos);
    return {
      pos: span.from,
      end: span.to,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-note-link-tooltip";
        const name = document.createElement("span");
        name.className = "cm-note-link-name";
        name.textContent = span.path;
        const hint = document.createElement("span");
        hint.className = "cm-note-link-hint";
        /*
          It names the note, and then says what the two modifiers do. It no
          longer has to teach the gesture that *opens* the link, which is the
          difference between an affordance and a feature's only documentation.
        */
        hint.textContent = `Click to open · ${followChord(navigatorAgent())} behind · ⌥ edit`;
        dom.append(name, hint);
        return { dom };
      },
    };
  });

  /** Over a bare name nothing answers to: say so, rather than look followable. */
  const unresolvedTooltip = (view: EditorView, pos: number): Tooltip | null => {
    const missing = unresolvedNoteLinksIn(view.state.doc.toString(), ref.current).find(
      (span) => pos >= span.from && pos <= span.to,
    );
    if (missing === undefined) return null;
    return {
      pos: missing.from,
      end: missing.to,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-note-link-tooltip";
        const name = document.createElement("span");
        name.className = "cm-note-link-name";
        name.textContent = missing.name;
        const hint = document.createElement("span");
        hint.className = "cm-note-link-hint";
        hint.textContent = !noteUxOn()
          ? "No note has this name, or more than one does"
          : tied(missing.name)
            ? "Two notes have this name"
            : canMake()
              ? "No note yet. Click to create it"
              : "No note has this name";
        dom.append(name, hint);
        return { dom };
      },
    };
  };

  /** The same card over a web link: where it goes, and how to edit it instead. */
  const webTooltip = (view: EditorView, pos: number): Tooltip | null => {
    if (ref.current.onOpenUrl === undefined) return null;
    const web = webLinkAt(view.state, pos);
    if (web === null) return null;
    return {
      pos: web.from,
      end: web.to,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-note-link-tooltip";
        const name = document.createElement("span");
        name.className = "cm-note-link-name";
        name.textContent = web.url;
        const hint = document.createElement("span");
        hint.className = "cm-note-link-hint";
        hint.textContent = "Click to open · ⌥ edit";
        dom.append(name, hint);
        return { dom };
      },
    };
  };

  /**
   * Whether somebody is working *inside* this link, so a click or tap on it
   * belongs to the caret rather than to the link.
   *
   * The second of the two ways into a link's text: once the caret is inside a
   * link, live preview has unfolded it to `[[…]]` source, and clicking source
   * has to put the caret where somebody aimed, exactly as clicking any other
   * text does.
   *
   * **Inside means strictly inside, and a caret at either edge does not count.**
   * This was live preview's own `selectionTouches`, which counts the edges
   * because an edge caret unfolds the link. With that rule, clicking beside a
   * link and then on it placed a caret, when the owner wanted "only open the
   * link if I click directly on the link". A caret at an edge now leaves the
   * link followable, and ⌥-click is how a pointer gets into the words
   * directly. **Only a click asks this.** A tap never does; see `touchstart`
   * for why.
   *
   * **`hasFocus` is what stops a freshly opened note eating its first click.**
   * A view that nobody has clicked into still has a selection at position 0,
   * which is inside a link a note opens with. An unfocused editor has no caret
   * anybody can see and nobody is editing it; there is nothing to protect.
   */
  const editing = (view: EditorView, span: { from: number; to: number }): boolean =>
    view.hasFocus &&
    view.state.selection.ranges.some((range) => range.to > span.from && range.from < span.to);

  /**
   * What is under the pointer: a note to open, a web address to open, or
   * nothing. A note link wins where both could answer, because the note
   * resolver is the one that knows this bucket.
   *
   * A web link is only offered when the surface can open one — without
   * `onOpenUrl` it stays text the caret goes into, which is what it was.
   */
  const targetUnder = (
    view: EditorView,
    under: EventTarget | null,
  ): LinkTarget | null => {
    // Only the link's words are the link (`onLinkText`), and the words say
    // which link they are; see `linkTextPos` for why not the coordinates.
    const pos = linkTextPos(view, under);
    if (pos === null) return ref.current.onOpenTag === undefined ? null : tagUnder(view, under);
    const note = noteLinkAt(spansOf(view), pos);
    if (note !== null) return note;
    if (canMake()) {
      const missing = unresolvedNoteLinksIn(view.state.doc.toString(), ref.current).find((span) => pos >= span.from && pos <= span.to);
      if (missing !== undefined) return { from: missing.from, to: missing.to, missing: missing.name };
    }
    if (ref.current.onOpenUrl === undefined) return null;
    return webLinkAt(view.state, pos);
  };

  /** Follow what `targetUnder` found. */
  const follow = (target: Omit<LinkTarget, "from" | "to">, mode: NoteLinkOpen): void => {
    if (target.path !== undefined) ref.current.onOpen(target.path, mode, target.anchor);
    else if (target.url !== undefined) ref.current.onOpenUrl?.(target.url, mode);
    else if (target.tag !== undefined) ref.current.onOpenTag?.(target.tag);
    else if (target.missing !== undefined) ref.current.onMissing?.(target.missing);
  };

  /*
    A tap is state that belongs to one gesture, so it is held here rather than
    on the view: two fingers are two touches and only the first of them can be
    a tap.

    **This is all that is left of the long press**, and the deletion is the
    feature. The old gesture had to be told apart from a scroll *and* from
    WebKit's own long-press recogniser, which claims a stationary touch and
    announces it by sending `touchcancel` — so this module carried a timer, a
    cancel floor, a `contextmenu` handler and a rule about which of two signals
    got to fire first, and the host carried a confirmation dialog in front of
    all of it. A tap needs none of that: it is over before any of those
    recognisers has an opinion, and it is not ambiguous, so there is nothing to
    ask about.
  */
  let tap: (Omit<LinkTarget, "from" | "to"> & { x: number; y: number; startedAt: number }) | null = null;
  const forget = () => {
    tap = null;
  };

  const events = EditorView.domEventHandlers({
    mousedown(event, view) {
      // The secondary button is the context menu's, and `rightClick.web.ts`
      // draws it over links like anything else.
      if (event.button !== 0 && event.button !== MIDDLE_BUTTON) return false;
      /*
        ⌥ is the deliberate "I am editing this link" gesture, and it is checked
        before anything is even looked up: whatever is under the pointer, this
        click belongs to the caret.
      */
      if (event.altKey) return false;
      const span = targetUnder(view, event.target);
      if (span === null) return false;
      // The link is unfolded to its source and somebody is working inside it.
      if (editing(view, span)) return false;
      // Only a plain click makes a note: there is nothing yet to open behind.
      if (span.missing !== undefined && opensBehind(event, navigatorAgent())) return false;
      /*
        Handled on `mousedown` rather than on `click`: the browser has already
        moved the caret by then, and preventing the default here is what stops
        both that and, on a middle click, the paste-on-select some platforms
        still do.
      */
      event.preventDefault();
      follow(span, opensBehind(event, navigatorAgent()) ? "background" : "foreground");
      return true;
    },
    touchstart(event, view) {
      forget();
      if (event.touches.length !== 1) return false;
      const touch = event.touches[0]!;
      const span = targetUnder(view, event.target);
      if (span === null) return false;
      /*
        A TAP ON A LINK'S WORDS ALWAYS OPENS IT. Unlike a click, a tap does not
        ask `editing`, and that asymmetry is deliberate.

        On a phone the caret-inside rule decided almost at random. Link
        brackets are hidden, so a tap just past a link, or at the end of a line
        of links like `home - pricing - dev log`, leaves the caret between the
        label and its hidden `]]`. That is strictly inside the link, which
        unfolds to source, and the next tap on it placed a caret. Measured in
        Chromium with touch against the WebView bundle: tap past the end of
        that line, then tap "dev log", and nothing opened. The owner's words:
        "sometimes it goes into editing, and sometimes it opens, it should
        always open up the page, and only go into an editing position if i
        directly click the side of the link".

        So the phone's way into a link's text is beside it: a tap there places
        the caret, which unfolds the link. The caret then moves in with the
        phone's own caret drag or a long-press selection, and neither is a tap.
      */
      tap = {
        x: touch.clientX,
        y: touch.clientY,
        path: span.path,
        anchor: span.anchor,
        url: span.url,
        tag: span.tag,
        missing: span.missing,
        startedAt: Date.now(),
      };
      // Deliberately `false`: the touch keeps behaving like a touch — the note
      // still scrolls, the caret still lands — until `touchend` decides it was
      // a tap. Claiming the event here would break scrolling over any note
      // with a link in it, which is most of them.
      return false;
    },
    touchmove(event) {
      if (tap === null) return false;
      const touch = event.touches[0];
      if (touch === undefined) return false;
      const drifted =
        Math.abs(touch.clientX - tap.x) > TAP_SLOP || Math.abs(touch.clientY - tap.y) > TAP_SLOP;
      if (drifted) forget();
      return false;
    },
    touchend(event) {
      if (tap === null) return false;
      const { startedAt } = tap;
      const target = tap;
      forget();
      // Held too long: a selection, and the platform's to finish.
      if (Date.now() - startedAt > TAP_MAX_MS) return false;
      /*
        Claimed, unlike `touchstart`. The synthetic click a browser sends after
        a touch would otherwise land on the note we have just left and put a
        caret in it — the arriving note scrolled to wherever the finger was.
      */
      event.preventDefault();
      follow(target, "foreground");
      return true;
    },
    touchcancel() {
      /*
        An ordinary give-up now, which it could not be while a long press lived
        here: a cancel over a stationary finger was iOS *recognising* the
        gesture, so the handler had to keep a timer running through it. A tap
        that the platform takes away was not a tap.
      */
      forget();
      return false;
    },
  });

  // A hold on a link's words opens the host's link menu (`linkHold.ts`).
  return [decorations, tooltip, events, linkTheme, linkHoldGesture(targetUnder, () => ref.current.onHold)];
}

/**
 * Whether the pointer is on a link's drawn words, rather than merely on its line.
 *
 * `posAtCoords` answers "the nearest position", not "the character under the
 * pointer": a click in the empty space past the end of a line lands on the
 * line's last position, and when the line ends in a link that position is the
 * link's closing edge. So a click beside a link opened it — the owner's words:
 * "the hitbox is just too wide" — when all anybody wanted was the caret at the
 * end of the line. The same snapping reached a link from the blank margin of a
 * wrapped line and from the gap below a short one.
 *
 * The element under the pointer is the honest answer, because it is the one
 * the browser hit-tested: a link is drawn inside `.cm-note-link` (this module's
 * mark) or `.cm-lp-link` (live preview's), and empty space past the text is the
 * line element itself. Both classes are the same ones that give a link its
 * pointer cursor, so the words that look clickable and the words that are
 * clickable are one set.
 */
export function onLinkText(view: EditorView, under: EventTarget | null): boolean {
  return linkElement(view, under) !== null;
}

/** The drawn link the pointer is on, or `null`. */
function linkElement(view: EditorView, under: EventTarget | null): Element | null {
  const element =
    under instanceof Element ? under : under instanceof Node ? under.parentElement : null;
  const link = element?.closest(".cm-note-link, .cm-note-link-unresolved, .cm-lp-link") ?? null;
  return link !== null && view.contentDOM.contains(link) ? link : null;
}

/**
 * The document position of the link the pointer is on, read off the element
 * rather than off the coordinates.
 *
 * `posAtCoords` reads CodeMirror's height map, and that map is only as right
 * as the last measure. A block widget whose drawn height the map missed (the
 * homepage's join card, whose bottom margin collapsed out of its box) shifts
 * every line below it, and a click on a link near the end of the note resolved
 * to the end of the document instead. The last link on the page then answered
 * every click: the owner's report of 2026-09-30, where each of the homepage's
 * footer links (home, pricing, use cases, devlog) opened the devlog. The
 * element is what the browser hit-tested, so it cannot drift.
 */
function linkTextPos(view: EditorView, under: EventTarget | null): number | null {
  const link = linkElement(view, under);
  return link === null ? null : view.posAtDOM(link, 0);
}

/** A user agent, or nothing, without assuming there is a browser. */
function navigatorAgent(): string | undefined {
  return typeof navigator === "undefined" ? undefined : navigator.userAgent;
}

/**
 * The link's own look, and the tooltip's.
 *
 * Colours come from the editor's CSS custom properties rather than from the
 * design tokens directly: the guest bundle runs inside a WebView that is handed
 * a palette at mount (`webview/styles.ts`), and a token imported here would be
 * the *build's* palette rather than the viewer's — dark links on a light phone.
 */
const linkTheme = EditorView.theme({
  /*
    `--lp-link` and friends are the same variables `livePreview.ts` draws
    everything else from, and they are set per mount: `themeVars` in `host.ts`
    for the WebView, and the web editor's own wrapper for the browser. A colour
    imported from the design tokens here would be the *build's* palette rather
    than the viewer's — dark links on a light phone.
  */
  // Link blue words, underlined only under the pointer or keyboard focus (guide call 10c).
  ".cm-note-link": {
    color: "var(--lp-link)",
    textDecoration: "none",
    textUnderlineOffset: "3px",
    cursor: "pointer",
    /*
      Safari's own long-press callout is deliberately **not** suppressed any
      more. It was off here because long press used to be this feature's
      gesture and the system menu was the other thing answering to it; now a
      tap follows the link and a long press is a selection, so a link is the
      one piece of text in the note with no reason left to behave differently
      from the rest of it.
    */
  },
  /*
    A bare name nothing answers to (`unresolvedNoteLinksIn`): the link colour,
    faded, with no underline. The nested selector is for live preview's span.
  */
  ".cm-note-link:hover, .cm-note-link:focus-visible": { textDecoration: "underline", textDecorationThickness: "1px" },
  ".cm-note-link-unresolved, .cm-note-link-unresolved .cm-lp-link": {
    color: "var(--lp-link)",
    textDecorationLine: "none",
    cursor: "text",
  },
  ".cm-note-link-makes, .cm-note-link-makes .cm-lp-link": { cursor: "pointer" },
  // On the outer span alone: opacity multiplies, and faded twice the words fell under what can be read.
  ".cm-note-link-unresolved": { opacity: "var(--lp-missing)" },
  ".cm-note-link:hover, .cm-note-link:focus-visible, .cm-note-link-unresolved:hover, .cm-note-link-unresolved:focus-visible": {
    textDecorationLine: "underline",
    textUnderlineOffset: "2px",
  },
  ".cm-note-link-tooltip": {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
    padding: "6px 9px",
    borderRadius: "8px",
    border: "1px solid var(--lp-code-bg)",
    background: "var(--lp-bg)",
    color: "var(--lp-content)",
    font: "12px/1.4 system-ui, sans-serif",
    maxWidth: "320px",
    boxShadow: "0 6px 20px rgba(0,0,0,0.18)",
  },
  ".cm-note-link-name": { fontWeight: "500", wordBreak: "break-all" },
  ".cm-note-link-hint": { color: "var(--lp-muted)" },
});
