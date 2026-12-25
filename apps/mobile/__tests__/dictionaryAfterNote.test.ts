/**
 * THE DICTIONARY IS BUILT ONCE THE NOTE IS ON SCREEN (SUPA-430): building it holds the browser for about a tenth of a
 * second. With `notes.dictionary-after-note` off it is built as soon as it arrives.
 *
 * SABOTAGE: drop the wait in `ensureDictionary` and the first fails; wait with the flag off too and the second fails.
 */
import { afterEach, beforeEach, expect, test } from "@jest/globals";
import { buildDictionaryAfterNote, ensureDictionary, getSpelling, resetSpellingForTests } from "../features/console/files/spelling/store";

const g = globalThis as unknown as Record<string, unknown>;
const saved = g.requestIdleCallback;
let idle: (() => void)[] = [];
beforeEach(() => {
  idle = [];
  g.requestIdleCallback = (task: () => void) => idle.push(task);
  resetSpellingForTests(async () => ({ aff: "SET UTF-8\nTRY abc\n", dic: "1\nhello\n" }));
});
afterEach(() => {
  resetSpellingForTests();
  g.requestIdleCallback = saved;
});
const settle = async () => {
  for (let at = 0; at < 10; at += 1) await Promise.resolve();
};

test("on: it waits for an idle moment, then checks words", async () => {
  buildDictionaryAfterNote(true);
  ensureDictionary();
  await settle();
  expect(getSpelling().status).toBe("loading");
  expect(idle).toHaveLength(1);
  idle[0]!();
  await settle();
  expect(getSpelling().status).toBe("ready");
  expect(getSpelling().speller!.correct("hello")).toBe(true);
});

test("off: at once, as before", async () => {
  ensureDictionary();
  await settle();
  expect(idle).toHaveLength(0);
  expect(getSpelling().status).toBe("ready");
});
