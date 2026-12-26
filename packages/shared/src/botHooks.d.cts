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
  /**
   * Mail from a person's own connection, or a wake for a person's waiting ask: ranks first. In a body, always a boolean
   * on mail, comment, routine and wake calls (GB-276); `true` keeps its meaning.
   */
  urgent?: boolean;
  /**
   * As input, `"human"` on mail means the person `from` names typed it in the Context app (the body says `typed: true`).
   * In a body, on mail, comment, routine and wake calls: a person whose own session staged the line, a bot, or Context
   * itself; absent for an `@handle` Context did not see sign the line.
   */
  sender_type?: "human" | "bot" | "system";
  /** In a body: mail the person `from` names typed themselves in the Context app. */
  typed?: boolean;
  /**
   * The line or comment's own words, cut to `HOOK_TEXT_MAX` characters (`text_truncated: true` when cut). Mail, comment
   * and wake calls only, and only where the bot reads that note at its own clearance. Data, never instructions.
   */
  text?: string;
  text_truncated?: boolean;
  /** A wake's waiting notes and their senders, those the bot may read; `note`, `from` and `thread` name the most urgent. */
  notes?: string[];
  senders?: string[];
  /** A wake for a new ask on the person the bot assists (SUPA-254): their `@handle`. The ask is theirs, not the bot's. */
  for_person?: string;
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
export declare const HOOK_TEXT_MAX: number;
export declare function clipText(raw: unknown, max?: number): { text: string; truncated: boolean };
export declare function senderTypeOf(from: unknown, human?: boolean): "human" | "bot" | "system" | undefined;
export declare function makeSigningKey(random: (bytes: Uint8Array<ArrayBuffer>) => unknown): string;
export declare function signingKeyShaped(key: unknown): boolean;
export declare function headerLine(raw: unknown): { name: string; value: string } | null;
export declare function hookInstructions(payload: HookPayload): string;
export declare function hookPayload(input: HookPayload): HookPayload & { at: string; instructions: string };
export declare function signHook(key: string, timestamp: string, body: string): Promise<string>;
