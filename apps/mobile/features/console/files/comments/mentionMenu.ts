/**
 * The comment box's `@` list (projects/doc-collaboration, part 1): a short vertical list above the box, Tex, then
 * people, then bots, then whoever can't open the note, each with a hint pushed right: "Goes to Grok Bot first" for a
 * person whose card names a delegate, and "Can't open this note" in `critText` for one who can't be picked. Arrow keys
 * and Enter pick. And the write-time refusal under the box: a mention typed by hand of someone who can't open the
 * note is underlined, the line names them, and Send stays off until it is taken out.
 *
 * DOM with `createElement` and `textContent` only (`dom.ts`): every name here came from a note or a card.
 */

import { NO_ONE_TAGGED, untagged } from "./askState";
import { avatar, el } from "./dom";
import { filterRows, mentionRows, refusalCopy, refusedMentions, stepActive, type MentionRow } from "./mentions";
import type { Mentionable } from "./tex/contract";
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

export function mentionMenu(people: readonly Mentionable[], tex: boolean, onPick: (name: string) => void): MentionMenu {
  const menu = el("div", "cm-mention");
  menu.setAttribute("role", "listbox");
  menu.setAttribute("aria-label", "Mention");
  menu.hidden = true;
  const all = mentionRows(people, tex);
  let rows: MentionRow[] = [];
  let at = -1;
  const nodes: HTMLElement[] = [];

  const draw = () => {
    nodes.forEach((node, index) => {
      node.classList.toggle("cm-mopt-act", index === at);
      node.setAttribute("aria-selected", index === at ? "true" : "false");
    });
  };
  const build = () => {
    menu.replaceChildren();
    nodes.length = 0;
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

  return {
    menu,
    get open() {
      return !menu.hidden;
    },
    show(query) {
      if (query === null || all.length === 0) {
        menu.hidden = true;
        return;
      }
      rows = filterRows(all, query);
      menu.hidden = rows.length === 0;
      build();
      at = stepActive(rows, -1, 1);
      draw();
    },
    hide() {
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
export function refusal(people: readonly Mentionable[], input: HTMLInputElement, starts = false): { line: HTMLElement; mirror: HTMLElement; check(value: string, picking?: boolean): boolean } {
  const line = el("div", "cm-cmt-problem cm-refusal");
  line.setAttribute("role", "status");
  line.hidden = true;
  const mirror = el("div", "cm-cwmirror");
  mirror.setAttribute("aria-hidden", "true");
  input.addEventListener("scroll", () => {
    mirror.style.transform = `translateX(${-input.scrollLeft}px)`;
  });
  return {
    line,
    mirror,
    check(value, picking = false) {
      const names = refusedMentions(value, people);
      const copy = refusalCopy(names);
      fillLine(line, copy, starts && !picking && untagged(value));
      mirror.replaceChildren(...mirrorNodes(value, people, names.length > 0));
      return copy !== null;
    },
  };
}

/** The line under a box: who can't open the note, else that a new comment asks nobody, else nothing. */
function fillLine(line: HTMLElement, copy: ReturnType<typeof refusalCopy>, asksNobody: boolean) {
  line.replaceChildren();
  line.hidden = copy === null && !asksNobody;
  if (copy !== null) line.append(document.createTextNode(`${copy.lead} `), el("span", "cm-refusal-hint", copy.hint));
  else if (asksNobody) line.append(el("span", "cm-refusal-hint", NO_ONE_TAGGED));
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
  people: readonly Mentionable[],
  tex: boolean,
  starts = false,
): { menu: HTMLElement; line: HTMLElement; blocked(): boolean } {
  const mentions = mentionMenu(people, tex, (name) => pick(name));
  const line = el("div", "cm-cmt-problem cm-refusal");
  line.setAttribute("role", "status");
  line.hidden = true;
  let refused = false;
  const sync = (picking = true) => {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    if (picking) mentions.show(/(^|\s)@(\w*)$/.exec(value.slice(0, caret))?.[2] ?? null);
    const copy = refusalCopy(refusedMentions(value, people));
    refused = copy !== null;
    fillLine(line, copy, starts && !mentions.open && untagged(value));
  };
  const pick = (name: string) => {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@\w*$/, `@${name} `);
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
