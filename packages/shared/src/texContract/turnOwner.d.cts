/** Types for `turnOwner.cjs`; see that file. */

export type TurnStep = "computer" | "other-computer" | "box" | "model";
export type DidKind = "send" | "tool";

export interface TurnDid {
  /** `<turn>:<n>`. */
  key: string;
  kind: DidKind;
  name: string;
  /** False: nobody can take it back, so nothing is retried after it. */
  repeatable: boolean;
}
export interface TurnOwner {
  /** The event the turn answers. */
  turn: string;
  /** From 1. */
  attempt: number;
  step: TurnStep;
  /** Milliseconds since the epoch. */
  leaseUntil: number;
  did: TurnDid[];
}

export declare const TURN_STEPS: readonly TurnStep[];
export declare const DID_KINDS: readonly DidKind[];
export declare function didKey(turn: string, n: number): string;
export declare function isKeyOf(turn: unknown, key: unknown): boolean;
export declare function turnOwnerOf(value: unknown): TurnOwner | null;
export declare function holdsLease(record: unknown, turn: string, attempt: number, now: number): boolean;
