export interface CommentAsk {
  /** Who was asked, as they are tagged: `ada`, `grok-bot`, `role:pos-3`. */
  to: string;
  /** Who asked: `@ada` for a person, a bot's mail name. */
  by: string;
  at: string;
  /** When it was answered, while that waits to be accepted; null while it is owed. */
  answered: string | null;
}
interface Thread {
  events: readonly { kind: string; author: string; at: string; text: string }[];
}
export declare function commentAsks(
  thread: Thread,
  who?: { nameOf?: (tag: string) => string | null; keyOf?: (author: string) => string | null; alsoAs?: (key: string) => Iterable<string> },
): { asks: CommentAsk[]; opener: string | null; last: { again: string[]; answers: string[]; thanks: boolean } };
export declare function isThanks(text: unknown): boolean;
export declare function resolvedOnlyBy(thread: Thread, author: string): string | null;
export declare function writerOf(author: string): { key: string; answersFor: string[] };
