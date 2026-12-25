/**
 * THE DICTIONARY IS BUILT ONCE THE NOTE IS ON SCREEN (SUPA-430): building it holds the browser for about a tenth of a
 * second, so it is built a little at a time. With `notes.dictionary-after-note` off it is built as soon as it arrives.
 *
 * SABOTAGE: drop the first `rest()` and the first fails; wait with the flag off too and the second fails; hand every
 * piece the compound rules, or drop the clock, and the last ones fail.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { createSpeller, createSpellerInSteps } from "../features/console/files/spelling/engine";
import { buildDictionaryAfterNote, ensureDictionary, getSpelling, resetSpellingForTests } from "../features/console/files/spelling/store";

interface Built {
  data: object;
  compoundRules: unknown[];
  compoundRuleCodes: object;
}
/** Each dictionary `nspell` makes, to look inside. */
const mockBuilt: Built[] = [];
jest.mock("nspell", () => {
  const real = jest.requireActual<(...files: string[]) => Built>("nspell");
  return (...files: string[]) => {
    const built = real(...files);
    mockBuilt.push(built);
    return built;
  };
});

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

describe("built in steps", () => {
  const files = (name: string): [string, string] => {
    const read = (ext: string) => readFileSync(path.join(__dirname, "..", "node_modules", name, `index.${ext}`), "utf8");
    return [read("aff"), read("dic")];
  };
  /** Every word with its flags, and the compound rules: all that checking a word reads. */
  const inside = ({ data, compoundRules, compoundRuleCodes }: Built) => JSON.stringify([data, compoundRules.map(String), compoundRuleCodes]);

  test.each(["dictionary-en", "dictionary-en-gb"])("%s comes out the same as in one go", async (name) => {
    mockBuilt.length = 0;
    createSpeller(...files(name));
    await createSpellerInSteps(...files(name), async () => undefined);
    const [whole, steps] = mockBuilt.map(inside);
    expect(whole!.length).toBeGreaterThan(1_000_000);
    expect(steps === whole).toBe(true);
  });

  test("it rests before it starts and whenever a step has run its time", async () => {
    let clock = 0;
    let since = 0;
    const steps: number[] = [];
    const time = jest.spyOn(performance, "now").mockImplementation(() => (clock += 1));
    await createSpellerInSteps(...files("dictionary-en"), async () => {
      steps.push(clock - since);
      since = clock;
    });
    time.mockRestore();
    expect(steps[0]).toBe(0);
    expect(steps.length).toBeGreaterThan(10);
    expect(Math.max(...steps)).toBeLessThanOrEqual(10);
  });
});
