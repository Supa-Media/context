export type Expectation = "response" | "approval" | "decision" | "work";
export type MessageType = "ask" | "answer" | "update" | "accept";
export const messageTypes: readonly MessageType[];
export type Interaction = Readonly<{
  id: string; stale?: true; inferred?: true; source: string; body: string; type: "ask" | "answer";
  next: "answer" | "accept"; expects: Expectation;
  from: string | null; to: string | null; thread: string | null;
  note: string | null; key: string | null; created_at: string | number | null;
}>;
export function interactionOf(row: object): Interaction;
export function expectedResponse(row: object): Expectation;
type Reply = { thread: string; text: string; key?: string; to?: string; cant?: true; update?: true };
export type Interactions<T> = {
  pending(): T;
  history(thread: string): T;
  ask(start: { text: string; topic: string; key?: string; asks?: readonly string[]; chat?: string; to?: string; group?: unknown }): T;
  answer(input: Reply | { ask: string; text: string }): T;
  update(input: Reply): T;
  accept(input: { thread: string; text?: string }): T;
  close(thread: string): T;
  settle(asks: readonly string[], reason: string, cant?: boolean): T;
};
export const interactionRequest: Interactions<Record<string, unknown>>;
export function createInteractions<T>(send: (body: Record<string, unknown>) => T): Interactions<T>;
export function nextTurn(type: MessageType, parties: { from: string; to: string }): { next: "accept" | "answer"; who: string } | null;
