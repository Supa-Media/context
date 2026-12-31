import type { KnownServer } from "./serverDoor";

/**
 * Moving a workspace between Context Cloud and a computer, as its screens see it (SUPA-544). `mac` is that computer:
 * the one this window is on, or a server of the owner's, which is then named.
 *
 * The move itself is `useHostingMove`; the screens draw this and nothing else, so what a person is told and what is
 * happening cannot drift apart.
 */
export type HostingPlace = "cloud" | "mac";

/** Read before anything moves, for the review screen. */
export interface HostingMovePlan {
  from: HostingPlace;
  to: HostingPlace;
  notes: number;
  files: number;
  bytes: number;
  /** Other people who can open it now. */
  people: number;
  /** Why it cannot start, in words for the person; absent when it can. */
  blocked?: string;
}

export type HostingMoveState =
  | { kind: "idle" }
  | { kind: "planning"; to: HostingPlace }
  | { kind: "review"; plan: HostingMovePlan }
  /** `copying` and `checking` count notes and files; nobody's notes are anywhere new until `switching` ends. */
  | { kind: "moving"; to: HostingPlace; step: "copying" | "checking" | "switching"; done: number; total: number; /** Somewhere to put it is still being made, which takes minutes. */ preparing?: true; /** Asked to stop, and waiting for the step under way to end. */ stopping?: true }
  | { kind: "done"; to: HostingPlace }
  /** Nothing changed: the workspace is where it was. `items` names what did not copy, when that is why. */
  | { kind: "failed"; to: HostingPlace; message: string; items?: readonly string[]; /** The step it stopped at, once it had begun. */ at?: { step: "copying" | "checking" | "switching"; done: number; total: number }; /** Nobody has said yet whether it switched, so nobody may say where it is. */ unsure?: true };

export interface HostingMove {
  state: HostingMoveState;
  /** The server the move is to or from. Absent for the computer this window is on. */
  on?: string;
  /** The owner's servers that can keep this workspace, whatever window this is. */
  servers?: readonly KnownServer[];
  /** The same as `plan`, for one of them. */
  planOn?: (to: HostingPlace, server: KnownServer) => void;
  /** Absent where a move cannot be made from here (not the owner, not the Mac app, an older Mac app). */
  plan?: (to: HostingPlace) => void;
  /** Starts the move under review. */
  start: () => void;
  /** Stops a move before it switches; the workspace stays where it was. */
  cancel: () => void;
  retry: () => void;
  /** Leaves the review, the result or the failure. */
  close: () => void;
}
