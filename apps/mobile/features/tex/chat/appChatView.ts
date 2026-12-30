import type { ChatLine } from "./appChatGateway";
import { isPending, type AnswerChoice, type AskChoice, type LiveRun, type ReactionEmoji, type RowState } from "./appChatGateway";
import { serverRowOf } from "./appChatLines";
import type { PickedFile } from "./appChatFiles";
import type { SeenBody } from "./appChatSeen";

/** What the chat page draws, and what a person can do on it. */
export interface AppChatView {
  /** Whether this console can chat at all. False means nothing is asked. */
  available: boolean;
  /** `idle` until the first read, `listed` once one came back, `failed` when the first read did not. */
  phase: "idle" | "listed" | "failed";
  /** Every line on the page, oldest first: the app chat's rows and the person's own texts still sending. */
  lines: ChatLine[];
  /** True while Tex is working on something: its typing mark is fresh, or a turn is open. */
  busy: boolean;
  /** True while a text of the person's is being sent. The composer waits for it. */
  sending: boolean;
  /** One short sentence for the line above the composer, or `null`. */
  error: string | null;
  /** True while the last read of the chat failed, so nothing here can say whether Tex is still at work. */
  unread: boolean;
  /** The answer the person gave to each approval this session: `approve` or `deny`. */
  answers: Record<string, AskChoice>;
  /**
   * Send words, up to `MAX_ATTACHMENTS` pictures and files together (each picture shrunk on this device to a JPEG under
   * `MAX_PICTURE_BYTES` before it goes; each file up to `MAX_FILE_BYTES`), or both, optionally as a reply to a row.
   */
  send: (
    text: string,
    options?: { pictures?: readonly Blob[]; files?: readonly PickedFile[]; replyTo?: string | null; seen?: SeenBody | null; accepted?: (id: string) => void },
  ) => void;
  /** Save a file on a row to the device, asked for by id and named as the row names it. Nothing is saved where there is no document. */
  downloadFile: (id: string, name: string) => void;
  retry: (localId: string) => void;
  answer: (rowId: string, choice: AskChoice) => void;
  /**
   * The answer to a card (`row.ask.card`): send it, with the words the person changed when they changed them, or hold it
   * back. Shown at once (sending, or held), undone when the route refuses it.
   */
  decide: (rowId: string, choice: AnswerChoice, body?: string) => void;
  /** A tapback on any row; shown at once, undone if the route refuses it. */
  react: (rowId: string, emoji: ReactionEmoji) => void;
  /** New words for one of the person's `editable` rows; shown at once, undone if the route refuses it. */
  edit: (rowId: string, text: string) => void;
  /** Take back one of the person's `editable` rows; shown at once, undone if the route refuses it. */
  unsend: (rowId: string) => void;
  /** An object URL for a picture id, or `null` while it loads (asking for it starts the load) or when it failed. */
  pictureUrl: (id: string) => string | null;
  /** The person is typing: asks the gateway to warm the model's cache, at most once every `WARM_AGAIN_MS`. */
  typing: () => void;
  /** The turn running now; null when none runs. */
  run: LiveRun | null;
  /** When the person opened the turn still waiting for Tex, in epoch milliseconds; null when none is. A tap opens one too. */
  openedAt: number | null;
  /** Stop the turn running now (the stop key, Esc). What Tex already did stays. */
  stop: () => void;
  /** Try again on one of the person's texts that shows failed or stopped. */
  retryRow: (rowId: string) => void;
  /** One short line shown above the composer for a moment, or null. */
  toast: string | null;
}

/** A turn the person opened: Tex's texts before it, when, and the text of theirs it is for (null for a card tap or an edit). */
export interface Waiting {
  texCount: number;
  at: number;
  rowId: string | null;
}

export interface State {
  phase: AppChatView["phase"];
  lines: ChatLine[];
  typing: boolean;
  /** A send or an answer that did not go through. */
  error: string | null;
  /** A read that did not go through. Cleared by the next read that does. */
  loadError: string | null;
  sendsInFlight: number;
  answers: Record<string, AskChoice>;
  /** A turn the person opened (a text or an answer), until Tex's next text or the give-up. */
  waiting: Waiting | null;
  /** The turn running now. */
  run: LiveRun | null;
  /** One short line shown above the composer for a moment (the stop's). */
  toast: string | null;
}

/** After a read that failed, the chat is read again this much later. */
export const RETRY_MS = 10_000;
/** A turn the person opened counts as Tex working for at most this long, if Tex says nothing. */
export const FAST_WINDOW_MS = 120_000;
/** How long the stop's toast shows. */
export const TOAST_MS = 3_000;

export const EMPTY: State = {
  phase: "idle",
  lines: [],
  typing: false,
  error: null,
  loadError: null,
  sendsInFlight: 0,
  answers: {},
  waiting: null,
  run: null,
  toast: null,
};

/** Tex's own texts on the page. A turn is over when this grows. */
export function texCountOf(lines: readonly ChatLine[]): number {
  return lines.filter((line) => !isPending(line) && line.who === "tex").length;
}

/** What a read says about a text of the person's once Tex is done with it, answered or not. */
const DONE: readonly RowState[] = ["answered", "read", "failed", "stopped"];

/**
 * The turn still being waited for after a read, or null once it is over: Tex sent a text, or the text it is for is
 * done (failed, stopped, read, or answered with only a tapback) and nothing runs. Without the second a failed turn went
 * on saying "Tex is working on it" under "Tex didn't answer this" for two minutes. A read that began before the turn
 * (`readFrom`) can still say how the text ended last time, before Try again, so only a new text counts there.
 */
export function waitingAfter(
  waiting: Waiting | null,
  lines: readonly ChatLine[],
  read: { typing: boolean; run: LiveRun | null; readFrom: number },
): Waiting | null {
  if (waiting === null || texCountOf(lines) > waiting.texCount) return null;
  if (waiting.rowId === null || read.typing || read.run !== null || read.readFrom < waiting.at) return waiting;
  const state = serverRowOf(lines, waiting.rowId)?.state;
  return state !== undefined && DONE.includes(state) ? null : waiting;
}

/**
 * The last rows each chat showed, kept for this page's life, keyed by the
 * hook's scope (workspace and route). A chat drawn again (the panel folded and
 * opened, or moved between column and overlay) starts from these instead of an
 * empty log, and the first read brings it up to date (Dev2, 2026-11-21: the
 * panel "takes a while to load ... it should be more immediate"). Texts still
 * sending are not kept: they belong to the mount that sent them.
 */
const remembered = new Map<string, ChatLine[]>();

/** The state a chat starts from: what it last showed in this scope, or nothing. */
export function startingState(scope: string): State {
  const lines = remembered.get(scope);
  return lines === undefined ? EMPTY : { ...EMPTY, phase: "listed", lines };
}

/** Keep what a chat shows now, for the next time it is drawn in this scope. */
export function rememberLines(scope: string, lines: readonly ChatLine[]): void {
  remembered.set(
    scope,
    lines.filter((line) => !isPending(line)),
  );
}

/** Tests only: forget every chat. */
export function forgetRememberedChats(): void {
  remembered.clear();
}
