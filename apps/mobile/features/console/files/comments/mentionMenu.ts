/**
 * The comment box's `@` list (projects/doc-collaboration, part 1): a short vertical list above the box, Tex, then
 * people, then bots, then whoever can't open the note, each with a hint pushed right: "Goes to Grok Bot first" for a
 * person whose card names a delegate, and "Can't open this note" in `critText` for one who can't be picked. Arrow keys
 * and Enter pick. And the write-time refusal under the box: a mention typed by hand of someone who can't open the
 * note is underlined, the line names them, and Send stays off until it is taken out.
 *
 * A name nobody here has is never met with silence (Dev2, 2026-12-30: "how else will i know im mentioning the right
 * person"): the list says so while it is typed, and the line under the box once it is, asked of the comments door.
 *
 * DOM with `createElement` and `textContent` only (`dom.ts`): every name here came from a note or a card.
 */

import { NO_ONE_TAGGED, untagged } from "./askState";
import { avatar, el } from "./dom";
import { asTyped, filterRows, mentionQuery, mentionRows, noMatch, refusalCopy, refusedMentions, stepActive, unlistedMentions, unreachedCopy, type MentionRow } from "./mentions";
import type { Mentionable, PeopleListener, TexInNoteHost } from "./tex/contract";
import { texMarkNode } from "../../../chaos/texMarkDom";
import { isComposing } from "../../../engine/composing";

const SVG_NS = "http://www.w3.org/2000/svg";

function glyph(paths: string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** The delegate hint's arrow. */
const routeGlyph = () => glyph(["M5 12h14", "M13 6l6 6-6 6"]);
/** The locked row's padlock. */
const lockGlyph = () => glyph(["M7 11V8a5 5 0 0 1 10 0v3", "M5 11h14v10H5z"]);

/** Who the list offers, read again at every key: the note's host where there is one, else the people a card was given. */
export interface MentionCast {
  people(): readonly Mentionable[];
  /** Whether that is everyone, so a name missing from it can be said to be missing. */
  known(): boolean;
  onPeople(listener: PeopleListener): void;
  unreached(names: readonly string[]): Promise<ReadonlySet<string> | null>;
}

export function mentionCast(host: TexInNoteHost | null, people: readonly Mentionable[] = []): MentionCast {
  return {
    people: () => host?.people() ?? people,
    known: () => host?.peopleKnown?.() ?? false,
    onPeople: (listener) => host?.onPeople?.(listener),
    unreached: (names) => host?.unreached?.(names) ?? Promise.resolve(null),
  };
}

/**
 * The names in a box that reach nobody, asked once each as they are finished. `changed` hears of an answer that found
 * one. Where the door can't say, nothing is said.
 */
function unreachedIn(cast: MentionCast, changed: () => void): (value: string, caret: number) => string[] {
  const asked = new Set<string>();
  let tries = 3;
  const none = new Set<string>();
  return (value, caret) => {
    const names = unlistedMentions(value, cast.people(), caret);
    const fresh = names.filter((name) => !asked.has(name));
    if (fresh.length > 0) {
      for (const name of fresh) asked.add(name);
      void cast.unreached(fresh).then((found) => {
        // No answer: asked again at a later key, a few times, never at every key of a door that can't say.
        if (found === null && (tries -= 1) > 0) for (const name of fresh) asked.delete(name);
        if (found === null || found.size === 0) return;
        for (const name of found) none.add(name);
        changed();
      });
    }
    return names.filter((name) => none.has(name)).map((name) => asTyped(value, name));
  };
}

export interface MentionMenu {
  readonly menu: HTMLElement;
  /** Show the rows for a typed `@query`, or hide the list for null. */
  show(query: string | null): void;
  /** Escape: the list goes, and what was typed stays. */
  hide(): void;
  /** Move the active row with the arrow keys; skips rows that can't be picked. */
  move(step: 1 | -1): void;
  /** The active row's name to insert, or null when nothing can be picked. */
  active(): string | null;
  readonly open: boolean;
}

export function mentionMenu(cast: MentionCast, tex: boolean, onPick: (name: string) => void): MentionMenu {
  const menu = el("div", "cm-mention");
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Mention");
  menu.hidden = true;
  let rows: MentionRow[] = [];
  let at = -1;
  /** What is typed after the @ now, or null while the list is away. */
  let typed: string | null = null;
  const nodes: HTMLElement[] = [];

  const draw = () => {
    nodes.forEach((node, index) => {
      node.classList.toggle("cm-mopt-act", index === at);
      node.setAttribute("aria-selected", index === at ? "true" : "false");
    });
  };
  const build = () => {
    // A line that says nobody matches is a message, not a choice in a list.
    menu.setAttribute("role", rows.length === 0 ? "status" : "listbox");
    menu.replaceChildren();
    nodes.length = 0;
    if (rows.length === 0) {
      menu.append(el("div", "cm-mopt cm-mopt-no cm-mopt-none", noMatch(typed ?? "")));
    }
    for (const row of rows) {
      const node = el("button", row.disabled ? "cm-mopt cm-mopt-no" : "cm-mopt");
      node.type = "button";
      node.setAttribute("role", "option");
      if (row.disabled) node.setAttribute("aria-disabled", "true");
      const face = row.handle === null ? texMarkNode("cm-cav cm-cav-tex", 18) : avatar(row.bot ? row.pick : row.handle);
      face.setAttribute("aria-hidden", "true");
      node.append(face, el("b", "cm-mname", row.name));
      if (row.hint !== null) {
        const hint = el("span", row.hint.kind === "locked" ? "cm-mhint cm-mhint-no" : "cm-mhint");
        hint.append(row.hint.kind === "locked" ? lockGlyph() : routeGlyph(), el("span", undefined, row.hint.text));
        node.append(hint);
      }
      node.addEventListener("mousedown", (event) => event.preventDefault());
      node.addEventListener("click", () => {
        if (!row.disabled) onPick(row.pick);
      });
      nodes.push(node);
      menu.append(node);
    }
  };

  const show = (query: string | null) => {
    typed = query;
    if (query === null) {
      menu.hidden = true;
      return;
    }
    rows = filterRows(mentionRows(cast.people(), tex), query);
    // Nobody by that name is said only once everyone here is known: an absence is a claim.
    menu.hidden = rows.length === 0 && (query === "" || query === "role" || !cast.known());
    build();
    at = stepActive(rows, -1, 1);
    draw();
  };
  // People who land while a name is being typed are offered then, not at the next key.
  cast.onPeople({
    live: () => menu.isConnected,
    changed() {
      if (typed === null) return;
      const query = typed;
      const next = filterRows(mentionRows(cast.people(), tex), query);
      // Nothing new to draw: a list redrawn under a finger or the arrow keys loses the press or the place.
      if (next.length > 0 && !menu.hidden && JSON.stringify(next) === JSON.stringify(rows)) return;
      const on = at === -1 ? null : (rows[at]?.pick ?? null);
      show(query);
      const again = rows.findIndex((row) => row.pick === on && !row.disabled);
      if (again === -1) return;
      at = again;
      draw();
    },
  });

  return {
    menu,
    get open() {
      return !menu.hidden;
    },
    show,
    hide() {
      typed = null;
      menu.hidden = true;
    },
    move(step) {
      at = stepActive(rows, at, step);
      draw();
      nodes[at]?.scrollIntoView?.({ block: "nearest" });
    },
    active() {
      return at === -1 ? null : (rows[at]?.pick ?? null);
    },
  };
}

/**
 * The refusal under the box and the wavy underline in it. `box` gets a mirror of the input behind its text, with
 * the text transparent and only the refused mentions underlined, since an input's own text can't be styled in part.
 * `check(value)` redraws both and answers whether anything is refused; while somebody is being picked it does not say yet
 * that nobody is tagged.
 */
export function refusal(cast: MentionCast, input: HTMLInputElement, starts = false): { line: HTMLElement; mirror: HTMLElement; check(value: string, picking?: boolean): boolean } {
  const line = el("div", "cm-cmt-problem cm-refusal");
  line.setAttribute("role", "status");
  line.hidden = true;
  const mirror = el("div", "cm-cwmirror");
  mirror.setAttribute("aria-hidden", "true");
  input.addEventListener("scroll", () => {
    mirror.style.transform = `translateX(${-input.scrollLeft}px)`;
  });
  let wasPicking = false;
  const check = (value: string, picking = false) => {
    wasPicking = picking;
    const people = cast.people();
    const names = refusedMentions(value, people);
    const copy = refusalCopy(names);
    fillLine(line, copy, unreachedCopy(unreached(value, input.selectionStart ?? value.length), people), starts && !picking && untagged(value));
    mirror.replaceChildren(...mirrorNodes(value, people, names.length > 0));
    return copy !== null;
  };
  const unreached = unreachedIn(cast, () => check(input.value, wasPicking));
  return { line, mirror, check };
}

/** The line under a box: who can't open the note, else the tags that reach nobody, else that a new comment asks nobody, else nothing. */
function fillLine(line: HTMLElement, copy: ReturnType<typeof refusalCopy>, nobody: string | null, asksNobody: boolean) {
  line.replaceChildren();
  line.hidden = copy === null && nobody === null && !asksNobody;
  if (copy !== null) line.append(document.createTextNode(`${copy.lead} `), el("span", "cm-refusal-hint", copy.hint));
  else if (nobody !== null) line.append(nobodyLine(nobody));
  else if (asksNobody) line.append(el("span", "cm-refusal-hint", NO_ONE_TAGGED));
}

/** Its tags stay whole where they fit: a tag broken at its dash can't be read back into the box. */
function nobodyLine(copy: string): HTMLElement {
  const hint = el("span", "cm-refusal-hint");
  for (const part of copy.split(/(@[\w-]+(?:\.[\w-]+)*[.?,]?)/)) hint.append(part.startsWith("@") ? el("span", "cm-refusal-tag", part) : document.createTextNode(part));
  return hint;
}

/** The input's text with each refused `@mention` in its own underlined span. */
function mirrorNodes(value: string, people: readonly Mentionable[], any: boolean): Node[] {
  if (!any) return [];
  const locked = new Set(people.filter((each) => each.cantOpen === true).map((each) => each.handle.replace(/^@/, "").toLowerCase()));
  const nodes: Node[] = [];
  let last = 0;
  for (const match of value.matchAll(/(^|[^\w@/.])@([a-z0-9][a-z0-9_.-]*)/gi)) {
    const start = match.index! + match[1]!.length;
    if (!locked.has(match[2]!.toLowerCase())) continue;
    nodes.push(document.createTextNode(value.slice(last, start)), el("span", "cm-refused", `@${match[2]}`));
    last = start + match[2]!.length + 1;
  }
  nodes.push(document.createTextNode(value.slice(last)));
  return nodes;
}

/**
 * The same list and refusal on the phone sheet's reply box (`sheet.ts`), a textarea: the list opens above the box on
 * `@`, the arrow keys and Enter pick from it, and the refusal line sits under it. A textarea wraps, so there is no
 * underline mirror; the line names who can't open the note. `blocked()` answers whether Send should stay off.
 */
export function sheetMentions(
  input: HTMLTextAreaElement,
  cast: MentionCast,
  tex: boolean,
  starts = false,
): { menu: HTMLElement; line: HTMLElement; blocked(): boolean } {
  const mentions = mentionMenu(cast, tex, (name) => pick(name));
  const line = el("div", "cm-cmt-problem cm-refusal");
  line.setAttribute("role", "status");
  line.hidden = true;
  let refused = false;
  const sync = (picking = true) => {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    if (picking) mentions.show(mentionQuery(value.slice(0, caret)));
    const copy = refusalCopy(refusedMentions(value, cast.people()));
    refused = copy !== null;
    fillLine(line, copy, unreachedCopy(unreached(value, caret), cast.people()), starts && !mentions.open && untagged(value));
  };
  const unreached = unreachedIn(cast, () => sync(false));
  const pick = (name: string) => {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@[\w.-]*$/, `@${name} `);
    input.value = before + value.slice(caret);
    input.focus({ preventScroll: true });
    input.setSelectionRange(before.length, before.length);
    sync();
  };
  input.addEventListener("input", () => sync());
  input.addEventListener("click", () => sync());
  // Captured, so a pick runs before the box's own Enter sends, and a refused mention never sends.
  input.addEventListener(
    "keydown",
    (event) => {
      if (isComposing(event)) return;
      const vertical = event.key === "ArrowDown" || event.key === "ArrowUp";
      const choosing = (event.key === "Enter" || event.key === "Tab") && mentions.active() !== null;
      if (mentions.open && event.key === "Escape") {
        // The list is what is on top, so it goes first; the comment stays as it was typed.
        event.preventDefault();
        event.stopImmediatePropagation();
        mentions.hide();
        sync(false);
      } else if (mentions.open && vertical) {
        event.preventDefault();
        event.stopImmediatePropagation();
        mentions.move(event.key === "ArrowDown" ? 1 : -1);
      } else if (mentions.open && choosing) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pick(mentions.active()!);
      } else if (event.key === "Enter" && !event.shiftKey && refused) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true,
  );
  return { menu: mentions.menu, line, blocked: () => refused };
}
