/**
 * The pieces a comment card is built from, shared by the card under the words (`popover.ts`)
 * and the phone's bottom sheet (`sheet.ts`), so a thread reads the same in
 * both.
 *
 * Plain DOM with `createElement` and `textContent` only, never `innerHTML`:
 * every name and word here came out of a Markdown file that anybody with write
 * access, or any agent, could have written, so a string never reaches the DOM
 * as markup.
 */

import { botNode, faceNode } from "../../faces/faceDom";
import { botIdentityFor, isAppName, shownAgentName } from "../../faces/botIdentity";
import { isPerson, whenLabel } from "./model";
import { TEX_AUTHOR } from "./tex/contract";
import { delegateLabel } from "./mentions";
import { texMarkNode } from "../../../chaos/texMarkDom";
import { isComposing } from "../../../engine/composing";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * A person is their face (`faces/`), Tex its one mark, a bot its own logo (or its character), any
 * other agent its character, never the robot. A comment signed "Steve Jobs" or "Billy for @sayo" is that bot's: the gateway signs a bot's
 * comments with its own name (`tools/notes/comment.js`), never the app's.
 */
export function avatar(author: string): HTMLElement {
  if (author === TEX_AUTHOR) return texMarkNode("cm-cmt-av", 22);
  if (isPerson(author)) return faceNode(author, "cm-cmt-av");
  const bot = botIdentityFor(delegateLabel(author).name);
  // Never the generic robot (Seyi, 2026-12-03): a signer no bot here answers to is drawn by its own initial, and one
  // signed with an app's name before the gateway signed as the person ("Cursor") by "An agent"'s (2026-12-05).
  return botNode(bot ?? { name: shownAgentName(delegateLabel(author).name || author), src: null }, bot !== undefined ? "cm-cmt-av cm-cmt-av-bot" : "cm-cmt-av cm-cmt-av-agent");
}

/**
 * The name a comment's signer is shown by: as signed, except an older comment signed with its app's name ("Cursor",
 * "Claude"), which is "An agent": the app never names who wrote it (Seyi, 2026-12-05). A bot named like an app is its
 * own name.
 */
export function authorShown(author: string): string {
  if (author === TEX_AUTHOR || isPerson(author) || botIdentityFor(author) !== undefined || !isAppName(author)) return author;
  return shownAgentName(author);
}

/** A button that never takes the editor's selection away when pressed. */
export function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const node = el("button", className, label);
  node.type = "button";
  node.addEventListener("mousedown", (event) => event.preventDefault());
  node.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return node;
}

/**
 * How a comment the viewer may delete is deleted. `thread` says the whole
 * thread goes with it (it is the first comment), which the confirmation says
 * out loud; `run` deletes and returns an error to show, or null.
 */
export interface Deletion {
  thread: boolean;
  run: () => string | null;
}

/**
 * One comment: who, when, and what they said. With `deletion`, a Delete link
 * sits at the end of the name row, and pressing it asks first, in the card
 * itself: the iOS web view draws no `window.confirm`, and a question beside
 * the comment says which comment it means.
 */
export function message(author: string, at: string, text: string, deletion?: Deletion, viewer: string | null = null): HTMLElement {
  const row = el("div", "cm-cmt-msg");
  const face = avatar(author);
  face.setAttribute("aria-hidden", "true");
  const main = el("div", "cm-cmt-main");
  const who = el("div", "cm-cmt-who");
  // A delegate's reply names who it stands in for, muted, never the uppercase agent tag: "Billy for Sayo".
  const signed = delegateLabel(author);
  const bot = botIdentityFor(signed.name);
  who.append(el("b", undefined, author === viewer ? "You" : authorShown(signed.name)));
  if (signed.forWhom !== null) who.append(el("span", "cm-cmt-for", `for ${signed.forWhom}`));
  // A bot is its own name and picture; only an app's name (Claude, Cursor) is tagged as an agent.
  else if (!isPerson(author) && bot === undefined) who.append(el("span", "cm-cmt-tag", "agent"));
  const when = el("span", "cm-cmt-when", whenLabel(at));
  when.title = at;
  who.append(when);
  main.append(who, el("div", "cm-cmt-body", text));
  if (deletion) {
    const ask = button("Delete", "cm-cmt-del", () => {
      ask.hidden = true;
      main.append(confirmDelete(deletion, () => {
        ask.hidden = false;
        ask.focus({ preventScroll: true });
      }));
    });
    ask.setAttribute("aria-label", deletion.thread ? "Delete this thread" : "Delete this comment");
    who.append(ask);
  }
  row.append(face, main);
  return row;
}

function confirmDelete(deletion: Deletion, onCancel: () => void): HTMLElement {
  const box = el("div", "cm-cmt-confirm");
  box.setAttribute("role", "group");
  const question = el("span", "cm-cmt-confirm-q", deletion.thread ? "Delete this thread and its replies?" : "Delete this comment?");
  const yes = button("Delete", "cm-cmt-danger", () => {
    const error = deletion.run();
    if (error !== null) {
      question.textContent = error;
      question.classList.add("cm-cmt-problem");
    }
  });
  const no = button("Cancel", "cm-cmt-link", () => {
    box.remove();
    onCancel();
  });
  box.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    box.remove();
    onCancel();
  });
  box.append(question, el("span", "cm-cmt-confirm-actions"));
  box.lastElementChild!.append(no, yes);
  queueMicrotask(() => no.focus({ preventScroll: true }));
  return box;
}

/**
 * A textarea that sends on Enter and takes a new line on Shift-Enter, the
 * convention of every chat box a person already knows.
 */
export function composer(
  placeholder: string,
  onSend: (text: string) => string | null,
  onCancel: () => void,
): { root: HTMLElement; input: HTMLTextAreaElement } {
  const root = el("div", "cm-cmt-compose");
  const input = el("textarea", "cm-cmt-input");
  input.placeholder = placeholder;
  input.rows = 1;
  input.setAttribute("aria-label", placeholder);
  const problem = el("div", "cm-cmt-problem");
  problem.hidden = true;
  const send = () => {
    const text = input.value.trim();
    if (!text) return;
    const error = onSend(text);
    if (error === null) {
      input.value = "";
      problem.hidden = true;
    } else {
      problem.textContent = error;
      problem.hidden = false;
    }
  };
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter" && !event.shiftKey && !isComposing(event)) {
      event.preventDefault();
      send();
    } else if (event.key === "Escape" && !isComposing(event)) {
      event.preventDefault();
      onCancel();
    }
  });
  input.addEventListener("input", () => {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  });
  root.append(input, problem);
  return { root, input };
}

/** Show `error` at the foot of `card`, or nothing when there is none. */
export function report(card: HTMLElement, error: string | null) {
  if (error === null) return;
  let problem = card.querySelector<HTMLElement>(":scope > .cm-cmt-problem");
  if (!problem) {
    problem = el("div", "cm-cmt-problem");
    card.append(problem);
  }
  problem.textContent = error;
}

/** Keep somebody's half-typed reply, and their focus, across a rebuild. */
export function carryOver(from: HTMLElement, to: HTMLElement) {
  const before = from.querySelector("textarea");
  const after = to.querySelector("textarea");
  if (!before || !after || !before.value) return;
  after.value = before.value;
  if (document.activeElement === before) {
    const { selectionStart, selectionEnd } = before;
    queueMicrotask(() => {
      after.focus({ preventScroll: true });
      after.setSelectionRange(selectionStart, selectionEnd);
    });
  }
}
