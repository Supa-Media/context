/** What a search finds of what the page already holds (`packages/mail/screens/app/data/foundHeld.ts`), matched as the server matches. */

import { expect, test } from "@jest/globals";
import { everyone } from "../../../../packages/mail/screens/app/data/ahead";
import { foundHeld } from "../../../../packages/mail/screens/app/data/foundHeld";
import { nothing, type MailState } from "../../../../packages/mail/screens/app/data/held";
import type { MailApi, MessageRow, OneThread } from "../../../../packages/mail/screens/app/data/types";

const row = (message: string, at: string, text: string, more: Partial<MessageRow> = {}): MessageRow => ({ message, at, from: "wren", to: "me", kind: "note", text, reply_to: null, ...more });
const thread = { thread: "n1:t1", chat: "me--wren", topic: "Harbour lights", with: [], note: "a.md" } as unknown as OneThread;
const holding = (rows: MessageRow[]): MailState => ({ mail: { "n1:t1": { ...nothing<MessageRow>(), thread, fresh: null, rows } } }) as unknown as MailState;
const api = {} as MailApi;
const ids = (state: MailState, q: string) => foundHeld(state, api, q)?.hits.map((each) => each.message) ?? null;

const state = holding([row("m1", "2026-12-22T10:00:00Z", "The **café** opens at nine."), row("m2", "2026-12-22T11:00:00Z", "Nine boats came in."), row("u1", "2026-12-22T12:00:00Z", "Nine more.", { unsent: { id: "u1", problem: null } })]);

test("every word is in the message or its topic, the last one half typed, newest first", () => {
  expect(ids(state, "nin")).toEqual(["m2", "m1"]);
  expect(ids(state, "harbour cafe")).toEqual(["m1"]);
  expect(ids(state, "Harbour BOA")).toEqual(["m2"]);
  // Only the last word may be half typed, as the server has it.
  expect(ids(state, "harb nine")).toBeNull();
  expect(ids(state, "oats")).toBeNull();
});

test("words only the server reads, and no words, find nothing here", () => {
  for (const q of ["from:wren", "nine from:wren", "to:me nine", "", "  ", "?!"]) expect(ids(state, q)).toBeNull();
});

test("people come from the names already read, and a long message is cut around the word", () => {
  const known = {} as MailApi;
  const party = { id: "wren", name: "Wren", seat: "Harbour master" } as never;
  everyone.keep(known, { found: [party], hits: [], next: null, people: {} });
  expect(foundHeld(state, known, "harbour m")!.found).toEqual([party]);
  const long = holding([row("m3", "2026-12-22T10:00:00Z", `${"so ".repeat(200)}the [slipway](x.md) is wet${" so".repeat(200)}`)]);
  const { snippet } = foundHeld(long, api, "slipway")!.hits[0]!;
  expect(snippet).toContain("the slipway is wet");
  expect(snippet.length).toBeLessThanOrEqual(202);
});
