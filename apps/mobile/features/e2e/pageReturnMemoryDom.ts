/**
 * DOM and layout helpers for the SUPA-527 page-return fixture harness (fixture-only).
 *
 * Every wait is for a condition — the note or Mail content being drawn, layout height and scroll position holding
 * still, a kept offset landing — never a fixed sleep (code guide T3). The synthetic note is laid out by CodeMirror
 * after its first paint; setting an offset before that settles lets the browser's scroll anchoring move it, which is
 * what made the recorded "before" offsets vary between runs.
 */

import { round1, type SwitchKind, type SwitchSample } from "./pageReturnHarness";

export const SWITCH_TIMEOUT_MS = 10_000;
export const CHECK_TIMEOUT_MS = 8_000;

export const q = <T extends Element = HTMLElement>(selector: string): T | null => document.querySelector<T>(selector);
export const byTestId = (id: string): HTMLElement | null => q<HTMLElement>(`[data-testid="${id}"]`);

export const nextFrame = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => done()));

export async function waitFor(test: () => boolean, timeout: number, what: string): Promise<void> {
  const started = performance.now();
  while (!test()) {
    if (performance.now() - started > timeout) throw new Error(`timed out waiting for ${what}`);
    await nextFrame();
  }
}

export function click(id: string): void {
  const node = byTestId(id);
  if (node === null) throw new Error(`missing fixture control ${id}`);
  node.click();
}

/** The synthetic note's body is drawn by the real web editor (`.cm-content`). */
export const notesContentPresent = (): boolean => {
  const content = q<HTMLElement>(".cm-content");
  return content !== null && (content.textContent ?? "").trim().length > 30;
};

/** Mail's list has drawn its rows. */
export const mailListReady = (): boolean => byTestId("agent-mail-list") !== null && q('[data-testid^="agent-mail-chat-"]') !== null;

/** A Mail chat is open (composer or thread shown). */
export const mailChatReady = (): boolean => byTestId("agent-mail-words") !== null || byTestId("agent-mail-thread") !== null;

/** A frame with nothing drawn in the content region. */
export const stageEmpty = (): boolean => {
  const stage = byTestId("page-return-stage");
  if (stage === null) return true;
  if ((stage.textContent ?? "").trim() !== "") return false;
  return stage.querySelector("textarea, input, .cm-content, [data-testid]") === null;
};

/** Press, then sample animation frames until the destination is on screen. */
export async function measureSwitch(target: "notes" | "mail", kind: SwitchKind, ready: () => boolean, press: () => void): Promise<SwitchSample> {
  const started = performance.now();
  press();
  let frames = 0;
  let blankFrames = 0;
  const landed = await new Promise<number>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`switch to ${target} did not land in ${SWITCH_TIMEOUT_MS}ms`)), SWITCH_TIMEOUT_MS);
    const tick = () => {
      frames += 1;
      if (ready()) {
        clearTimeout(timer);
        resolve(performance.now());
        return;
      }
      if (stageEmpty()) blankFrames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return {
    direction: target === "mail" ? "notes->mail" : "mail->notes",
    kind,
    ms: round1(landed - started),
    frames,
    blankFrames,
  };
}

export function typeInto(field: HTMLElement | null, value: string): void {
  if (field === null) throw new Error("no Mail composer field to type in");
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

export type NoteScroller = { element: HTMLElement; name: string };

/** The scroller the synthetic note actually scrolls in: the phone's page scroller or the web editor's own. */
export function noteScroller(): NoteScroller {
  const candidates: [string, HTMLElement | null][] = [
    ["note-scroll", byTestId("note-scroll")],
    ["cm-scroller", q<HTMLElement>(".cm-scroller")],
  ];
  for (const [name, element] of candidates) {
    if (element !== null && element.scrollHeight - element.clientHeight > 80) return { element, name };
  }
  for (const [name, element] of candidates) if (element !== null) return { element, name };
  throw new Error("no synthetic note scroller found");
}

/** The live note scroller by the name `noteScroller` chose, so a remount after Mail is followed to the new node. */
export const noteScrollerElement = (name: string) => (): HTMLElement | null =>
  name === "note-scroll" ? byTestId("note-scroll") : q<HTMLElement>(".cm-scroller");

const settledKey = (node: HTMLElement): string => `${node.scrollHeight}:${node.clientHeight}:${node.scrollTop}`;
const layoutKey = (node: HTMLElement): string => `${node.scrollHeight}:${node.clientHeight}`;

/** Wait until the element's layout height and scroll position have held still for three frames. */
export async function waitLayoutSettled(element: () => HTMLElement | null, timeout: number, what: string): Promise<HTMLElement> {
  const started = performance.now();
  let key = "";
  let stable = 0;
  for (;;) {
    const node = element();
    if (node !== null) {
      const now = layoutKey(node);
      if (now === key) stable += 1;
      else {
        key = now;
        stable = 0;
      }
      if (stable >= 3) return node;
    }
    if (performance.now() - started > timeout) throw new Error(`timed out waiting for ${what} to settle`);
    await nextFrame();
  }
}

/**
 * Put the scroller at `y` and keep it there until the document has finished settling: if browser scroll anchoring
 * shifts it while CodeMirror measures its lines, apply it again. Returns the settled offset.
 */
export async function scrollToStable(element: HTMLElement, y: number, timeout: number, what: string): Promise<number> {
  const started = performance.now();
  let target = y;
  let applied = false;
  let key = "";
  let stable = 0;
  for (;;) {
    const max = Math.max(0, element.scrollHeight - element.clientHeight);
    target = Math.min(y, Math.max(20, max - 20));
    if (!applied || Math.abs(element.scrollTop - target) > 1) {
      element.scrollTop = target;
      element.dispatchEvent(new Event("scroll", { bubbles: true }));
      applied = true;
      key = "";
      stable = 0;
    }
    const now = settledKey(element);
    if (now === key) stable += 1;
    else {
      key = now;
      stable = 0;
    }
    if (stable >= 3 && Math.abs(element.scrollTop - target) <= 1) return element.scrollTop;
    if (performance.now() - started > timeout) throw new Error(`timed out waiting for ${what} to settle at ${y}`);
    await nextFrame();
  }
}

/**
 * Wait for a kept offset to come back and for the surrounding layout to stop changing; returns the last seen offset
 * when the timeout runs out (the caller compares it and reports the failure).
 */
export async function waitScrollRestored(element: () => HTMLElement | null, expected: number, timeout: number): Promise<number> {
  const started = performance.now();
  let key = "";
  let stable = 0;
  let seen = 0;
  for (;;) {
    const node = element();
    if (node !== null) {
      seen = node.scrollTop;
      const now = settledKey(node);
      if (Math.abs(seen - expected) <= 3 && now === key) stable += 1;
      else if (now !== key) stable = 0;
      key = now;
      if (stable >= 3) return seen;
      if (performance.now() - started > timeout) return seen;
    }
    await nextFrame();
  }
}
