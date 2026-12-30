/**
 * The popover's DOM: the card a thread, or a comment being written, is shown
 * in on a wide pane (`popover.ts`). Built the way `dom.ts` builds the margin's
 * cards: `createElement` and `textContent` only, never `innerHTML`, because
 * every word here came from a note that anybody with write access could have
 * edited.
 *
 * The card reads a `CardModel`, plain data the plugin derives from the state,
 * and reports what the person did through `CardActions`. Its log is the
 * thread's comments only (suggestion, kept and undid lines are the runner's),
 * with a Keep and Undo under each Tex message that carries a pending edit.
 */

import type { CommentEvent, CommentThread } from "@context/shared/src/comments.cjs";
import { authorShown, avatar, button, el, report as reportTo } from "./dom";
import { drawnIcon, drawnStrokes } from "../drawnIcon";
import { resolvedBy } from "./model";
import { delegateLabel, mentionQuery } from "./mentions";
import { mentionCast, mentionMenu, refusal, type MentionCast } from "./mentionMenu";
import { TEX_AUTHOR, type Mentionable } from "./tex/contract";
import { texMarkNode } from "../../../chaos/texMarkDom";
import type { TexRunLive } from "./tex/runner";
import { createMessageDictation } from "../../../voice/messageDictation";
import { joinDictated } from "../../../voice/dictation";
import { reasonFor } from "../../../voice/audience";
import { isComposing } from "../../../engine/composing";

/** The round send button's arrow. */
function sendIcon(): SVGSVGElement {
  return drawnStrokes([{ d: "M50 80V20M21 50L50 20L79 50", weight: 1 }], "cm-send-icon");
}

/** Tex's avatar: its one mark, the blue googly-eyed # (`texMarkNode`). */
export function texAvatar(): HTMLElement {
  return texMarkNode("cm-cav cm-cav-tex", 22);
}

/** The mention menu's bold `@handle`s and the highlight of them in a body. */
const MENTION = /(^|[^\w@])(@[a-z0-9_][\w-]*)/gi;

/** A message's text as nodes: plain text, with each `@name` in its own span. */
export function bodyNodes(text: string): Node[] {
  const nodes: Node[] = [];
  let last = 0;
  MENTION.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MENTION.exec(text)) !== null) {
    const start = match.index + match[1]!.length;
    if (start > last) nodes.push(document.createTextNode(text.slice(last, start)));
    nodes.push(el("span", "cm-at", match[2]!));
    last = start + match[2]!.length;
  }
  if (last < text.length) nodes.push(document.createTextNode(text.slice(last)));
  return nodes;
}

export type TexState = "decide" | "kept" | "undone" | null;

/** The plain data a card is drawn from. Equal data draws an equal card. */
export interface CardModel {
  /** A comment being written (no thread yet), or the thread shown. */
  draft: boolean;
  thread: CommentThread | null;
  /** What a new comment starts with ("@Tex " from ⌘L), or "". */
  prefill: string;
  viewer: string | null;
  /** Whether the viewer can write here at all. */
  editable: boolean;
  /** Whether Tex is in this note (its button and its name in the menu). */
  tex: boolean;
  people: Mentionable[];
  /** The same people, live, and who a tag reaches; left out where a comment tells nobody (a sheet's cell). */
  cast?: MentionCast;
  /** A run going in this thread, or null. */
  run: TexRunLive | null;
  /** Per event of `thread.events`: the Tex message's state, or null. */
  texStates: TexState[];
  /** Per event of `thread.events`: whether the viewer may delete it. */
  deletable: boolean[];
  /** What the thread waits on (`askLine`), or null. A sheet cell's thread asks nobody and leaves it out. */
  ask?: string | null;
  /** Whether the viewer may resolve it (`mayResolve`); left out, they may. */
  mayResolve?: boolean;
  /** Whether to say that a new comment tags nobody. */
  asks?: boolean;
  /** Where the thread is when its words are not beside it: a sheet cell's "In a group · row 2". */
  context?: string;
}

/** What the card asks the editor to do. Each returns an error to show, or null. */
export interface CardActions {
  /** Write the message: a new thread from the draft, or a reply. */
  send(body: string): string | null;
  close(): void;
  resolve(thread: string, resolve: boolean): string | null;
  keep(thread: string): string | null;
  undo(thread: string): string | null;
  remove(thread: string, index: number, event: CommentEvent): string | null;
}

export interface BuiltCard {
  root: HTMLElement;
  input: HTMLInputElement | null;
}

export function buildCard(model: CardModel, actions: CardActions): BuiltCard {
  const root = el("div", model.draft ? "cm-cw cm-cw-draft" : "cm-cw cm-ct");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-label", "Comment");
  const report = (error: string | null) => reportTo(root, error);
  // From one of its keys; the box answers Escape itself, its list first.
  root.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    actions.close();
  });

  root.append(header(model, actions, report));
  const log = el("div", "cm-cwlog");
  if (model.thread) log.append(...threadRows(model, actions, report));
  root.append(log);
  let input: HTMLInputElement | null = null;
  const writable = model.editable && (model.draft || model.thread?.status !== "resolved");
  if (writable) {
    const composed = composer(model, actions, report);
    root.append(composed.menu, composed.box);
    input = composed.input;
  }
  return { root, input };
}

function subtitle(model: CardModel): string {
  const said = invitation(model);
  // A sheet cell's thread names its cell first, as the approved artboard has it ("In a group · row 2").
  return model.context ? [model.context, said].filter(Boolean).join(" · ") : said;
}

function invitation(model: CardModel): string {
  if (model.ask) return model.ask;
  // As in the mock, Tex is in the thread from the moment a message asks it, before it has answered.
  if (model.run !== null || model.thread?.events.some((event) => event.author === TEX_AUTHOR || /(^|\s)@tex\b/i.test(event.text ?? ""))) {
    return "Tex is in this thread";
  }
  if (model.context) return "";
  const parts: string[] = [];
  if (model.tex) parts.push("Tex");
  if (model.people[0]) parts.push(model.people[0].name);
  return parts.length > 0 ? `Type @ to bring in ${parts.join(" or ")}` : "";
}

function header(model: CardModel, actions: CardActions, report: (error: string | null) => void): HTMLElement {
  const head = el("div", "cm-cwh");
  const mark = el("span", "cm-cti");
  mark.append(drawnIcon("chat", "cm-cti-icon"));
  mark.setAttribute("aria-hidden", "true");
  const title = el("div", "cm-cwt");
  title.append(el("b", undefined, "Comment"), el("span", "cm-ctsub", subtitle(model)));
  head.append(mark, title);
  const thread = model.thread;
  if (thread && model.editable) {
    const closed = resolvedBy(thread) !== null;
    if (closed || model.mayResolve !== false) {
      head.append(
        button(closed ? "Reopen" : "Resolve", "cm-btn cm-btn-sec", () => report(actions.resolve(thread.id, !closed))),
      );
    }
  }
  const close = button("", "cm-cwx", () => actions.close());
  close.append(drawnIcon("close", "cm-cwx-icon"));
  close.setAttribute("aria-label", "Close");
  head.append(close);
  return head;
}

/** The thread's comments, Tex's run, and how a resolved thread ended. */
function threadRows(model: CardModel, actions: CardActions, report: (error: string | null) => void): Node[] {
  const thread = model.thread!;
  const rows: Node[] = [];
  thread.events.forEach((event, index) => {
    if (event.kind !== "comment") return;
    if (event.author === TEX_AUTHOR) rows.push(texRow(model, thread, event, index, actions, report));
    else rows.push(personRow(model, thread, event, index, actions));
  });
  if (model.run !== null) rows.push(runRow(model.run, thread.quote));
  const closed = resolvedBy(thread);
  if (closed) rows.push(el("div", "cm-cwresolved", `Resolved by ${authorShown(closed.author)}`));
  return rows;
}

function row(face: HTMLElement, name: string, text: Node[], extra: Node[] = []): HTMLElement {
  const node = el("div", "cm-cmsg");
  const main = el("div", "cm-cmsg-main");
  const who = el("div", "cm-cwho");
  // A delegate's reply names who it stands in for, muted after the bold name: "Billy for Sayo".
  const signed = delegateLabel(name);
  who.append(el("b", undefined, signed.name));
  if (signed.forWhom !== null) who.append(el("span", "cm-cmt-for", `for ${signed.forWhom}`));
  const body = el("div", "cm-cbody");
  body.append(...text);
  main.append(who, body, ...extra);
  node.append(face, main);
  return node;
}

function personRow(model: CardModel, thread: CommentThread, event: CommentEvent, index: number, actions: CardActions): HTMLElement {
  const face = avatar(event.author);
  face.setAttribute("aria-hidden", "true");
  const name = event.author === model.viewer ? "You" : authorShown(event.author);
  const node = row(face, name, bodyNodes(event.text));
  if (model.deletable[index]) {
    const who = node.querySelector(".cm-cwho")!;
    const main = node.querySelector(".cm-cmsg-main")!;
    const ask = button("Delete", "cm-cdel", () => {
      ask.hidden = true;
      const box = el("div", "cm-cconfirm");
      const question = el("span", "cm-cconfirm-q", index === 0 ? "Delete this thread and its replies?" : "Delete this comment?");
      const cancel = () => {
        box.remove();
        ask.hidden = false;
        ask.focus({ preventScroll: true });
      };
      const no = button("Cancel", "cm-btn cm-btn-sec", cancel);
      const yes = button("Delete", "cm-btn cm-btn-danger", () => {
        const error = actions.remove(thread.id, index, event);
        if (error !== null) {
          question.textContent = error;
          question.classList.add("cm-cmt-problem");
        }
      });
      box.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        cancel();
      });
      const acts = el("div", "cm-cconfirm-acts");
      acts.append(no, yes);
      box.append(question, acts);
      main.append(box);
      no.focus({ preventScroll: true });
    });
    ask.setAttribute("aria-label", index === 0 ? "Delete this thread" : "Delete this comment");
    who.append(ask);
  }
  return node;
}

function texRow(
  model: CardModel,
  thread: CommentThread,
  event: CommentEvent,
  index: number,
  actions: CardActions,
  report: (error: string | null) => void,
): HTMLElement {
  const extra: Node[] = [];
  const state = model.texStates[index] ?? null;
  if (state === "decide" && model.editable) {
    const acts = el("div", "cm-cacts");
    acts.append(
      button("Keep", "cm-btn cm-btn-pri", () => report(actions.keep(thread.id))),
      button("Undo", "cm-btn cm-btn-sec", () => report(actions.undo(thread.id))),
    );
    extra.push(acts);
  } else if (state === "kept") {
    extra.push(el("div", "cm-cdone", "Kept"));
  } else if (state === "undone") {
    extra.push(el("div", "cm-cdone", "Undone"));
  }
  return row(texAvatar(), TEX_AUTHOR, bodyNodes(event.text), extra);
}

/**
 * The run's step, naming the words where it says "the selected words": Writing
 * after “honest”, as the artifact draws it. A long quote keeps the generic words.
 */
export function stepLabel(label: string, quote: string): string {
  const words = quote.replace(/\s+/g, " ").trim();
  const base = label || "Working";
  if (words === "" || words.length > 40) return base;
  return base.replace(/the selected words$/, `“${words}”`);
}

/** Tex's working line while a run goes, or the sentence it failed with. */
function runRow(run: TexRunLive, quote: string): HTMLElement {
  if (run.error !== null) return row(texAvatar(), TEX_AUTHOR, [el("span", "cm-cwerr", run.error)]);
  const step = el("span", "cm-cwstep");
  step.append(el("span", "cm-spin"), el("span", "cm-shimmer", `${stepLabel(run.label, quote)}…`));
  return row(texAvatar(), TEX_AUTHOR, [step]);
}

/** The mention menu, the input, the microphone and the round send button. */
function composer(
  model: CardModel,
  actions: CardActions,
  report: (error: string | null) => void,
): { menu: HTMLElement; box: HTMLElement; input: HTMLInputElement } {
  const cast = model.cast ?? mentionCast(null, model.people);
  const mentions = mentionMenu(cast, model.tex, (name) => pick(name));
  const menu = mentions.menu;

  const box = el("div", "cm-cwbox");
  const input = el("input", "cm-cwin");
  input.type = "text";
  input.autocomplete = "off";
  input.placeholder = "Comment, or @Tex to ask Tex";
  input.setAttribute("aria-label", "Comment");
  input.value = model.prefill;
  const send = el("button", "cm-send");
  send.type = "button";
  send.setAttribute("aria-label", "Send");
  send.append(sendIcon());
  send.addEventListener("mousedown", (event) => event.preventDefault());
  const mic = el("button", "cm-mic");
  mic.type = "button";
  mic.setAttribute("aria-label", "Dictate");
  mic.setAttribute("aria-pressed", "false");
  mic.append(drawnIcon("mic", "cm-mic-icon"));
  mic.addEventListener("mousedown", (event) => event.preventDefault());
  const engine = createMessageDictation();
  mic.hidden = !engine.available;
  const refused = refusal(cast, input, model.draft && model.asks === true);
  const field = el("div", "cm-cwfield");
  field.append(refused.mirror, input);
  box.append(field, mic, send);

  const sync = () => {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    mentions.show(mentionQuery(value.slice(0, caret)));
    // A mention of someone who can't open the note keeps Send off until it is taken out (the gateway refuses it too).
    const blocked = refused.check(value, mentions.open);
    send.disabled = !value.trim() || model.run !== null || blocked;
  };
  const pick = (name: string) => {
    const value = input.value;
    const caret = input.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@[\w.-]*$/, `@${name} `);
    input.value = before + value.slice(caret);
    input.focus({ preventScroll: true });
    input.setSelectionRange(before.length, before.length);
    input.dispatchEvent(new Event("input"));
  };
  const submit = () => {
    if (model.run !== null || send.disabled) return;
    const body = input.value.trim();
    if (!body) return;
    input.value = "";
    sync();
    const error = actions.send(body);
    if (error !== null) {
      input.value = body;
      sync();
      report(error);
    }
  };

  /*
    Live dictation (Dev2, 2026-11-21: "live dictation, and then when you pause,
    the ability to like wait and edit or send"). The words arrive in the box as
    they are said; Stop, or a pause the engine ends on, leaves them there to
    edit; Enter sends, and stops the microphone first if it is still open.
  */
  let live = false;
  let sendWhenDone = false;
  let said = "";
  let before = "";
  const shown = (interim: string) => {
    const tail = joinDictated(before + said, interim);
    input.value = before + said + (interim.trim() === "" ? "" : tail);
  };
  const detached = new MutationObserver(() => {
    if (input.isConnected) return;
    detached.disconnect();
    if (live) engine.abandon();
    live = false;
  });
  const stopped = () => {
    detached.disconnect();
    live = false;
    mic.setAttribute("aria-pressed", "false");
    mic.setAttribute("aria-label", "Dictate");
    input.classList.remove("cm-cwin-live");
    if (!input.isConnected) return;
    input.value = before + said;
    sync();
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
    if (sendWhenDone) {
      sendWhenDone = false;
      submit();
    }
  };
  const listen = () => {
    if (live) {
      engine.finalize();
      return;
    }
    live = true;
    detached.observe(document.body, { childList: true, subtree: true });
    said = "";
    before = input.value;
    mic.setAttribute("aria-pressed", "true");
    mic.setAttribute("aria-label", "Stop dictating");
    input.classList.add("cm-cwin-live");
    report(null);
    engine.open({
      interim: (text) => {
        if (!input.isConnected) return engine.abandon();
        shown(text);
        sync();
      },
      final: (text) => {
        said += joinDictated(before + said, text);
        if (input.isConnected) shown("");
      },
      error: (reason) => {
        sendWhenDone = false;
        stopped();
        report(reasonFor(reason, engine.unavailable));
      },
      ended: stopped,
    });
  };
  mic.addEventListener("click", listen);

  input.addEventListener("input", () => {
    // An edit takes ownership of the visible draft, including any preview.
    // A late recognition result must never restore removed text or send it.
    if (live) {
      before = input.value;
      said = "";
      sendWhenDone = false;
      engine.abandon();
      stopped();
    }
    sync();
  });
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape" && !isComposing(event)) {
      event.preventDefault();
      if (live) {
        // Esc while the microphone is open drops what it was hearing, not the comment.
        said = "";
        sendWhenDone = false;
        engine.abandon();
        stopped();
        return;
      }
      if (mentions.open) {
        // The list is what is on top, so it goes first; the comment stays as it was typed.
        mentions.hide();
        refused.check(input.value);
        return;
      }
      actions.close();
    } else if (event.key === "Enter" && !isComposing(event)) {
      event.preventDefault();
      if (live) {
        sendWhenDone = true;
        engine.finalize();
        return;
      }
      // With the menu open, Enter takes its active choice: the first, Tex when it is there.
      const active = mentions.open ? mentions.active() : null;
      if (active !== null) pick(active);
      else submit();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && mentions.open) {
      event.preventDefault();
      mentions.move(event.key === "ArrowDown" ? 1 : -1);
    }
  });
  send.addEventListener("click", () => {
    if (!live) return submit();
    sendWhenDone = true;
    engine.finalize();
  });
  sync();
  return { menu, box: composed(box, refused.line), input };
}

/** The box and the refusal line under it, as one piece the card appends. */
function composed(box: HTMLElement, line: HTMLElement): HTMLElement {
  const wrap = el("div", "cm-cwcompose");
  wrap.append(box, line);
  return wrap;
}
