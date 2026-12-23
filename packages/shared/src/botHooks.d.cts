/** Types for `botHooks.cjs`; see that file for the reasons. */

export interface HookPayload {
  type: "test" | "mail" | "routine" | "comment" | "wake" | "form";
  workspace: string;
  bot: string;
  from: string;
  area?: string;
  note?: string;
  /** Where the answer goes: the mail note, or a routine's area mail (or the setup check's note). */
  answer_in?: string;
  /** The mail thread the new line is in (`t_8f2`), and its topic; mail only. A `comment` call's comment thread. */
  thread?: string;
  topic?: string;
  /** Mail from a person's own connection: ranks first. */
  urgent?: boolean;
  /** The person `from` names typed this themselves in the Context app; mail only. */
  sender_type?: "human";
  /** A `comment` call's comment key (`<thread>|<author>|<at>`), also its `Idempotency-Key`. */
  comment_id?: string;
  /** A `form` call's form note, its answers sheet, the row ids that arrived (never their values), and how each arrived. */
  form?: string;
  csv?: string;
  rows?: string[];
  kinds?: ("added" | "changed")[];
  batched?: boolean;
  at?: number;
}

export declare const HOOK_TIMEOUT_MS: number;
export declare function makeSigningKey(random: (bytes: Uint8Array) => unknown): string;
export declare function signingKeyShaped(key: unknown): boolean;
export declare function headerLine(raw: unknown): { name: string; value: string } | null;
export declare function hookInstructions(payload: HookPayload): string;
export declare function hookPayload(input: HookPayload): HookPayload & { at: string; instructions: string };
export declare function signHook(key: string, timestamp: string, body: string): Promise<string>;
