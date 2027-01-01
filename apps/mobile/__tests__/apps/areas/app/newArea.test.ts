/**
 * @jest-environment jsdom
 */
/** Making an area: the first visit, and one more later. */
import { afterEach, describe, expect, test } from "@jest/globals";
import { NewArea } from "@context/areas/screens/app/NewArea";
import type { NewAreaProps } from "@context/areas/screens/app/contract";
import { area, close, isOff, one, press, shared, show, type, valueOf, words } from "./given";

const went: string[] = [];
const go = (word: string) => () => void went.push(word);
afterEach(() => (close(), void went.splice(0)));

describe("making an area", () => {
  const made: string[] = [];
  let answer: string | null = null;
  afterEach(() => ((answer = null), void made.splice(0)));
  const page = (more: Partial<NewAreaProps> = {}) => show(NewArea, { ...shared(), areas: [], first: true, onMake: async (name, good) => (made.push(`${name}|${good}`), answer), onClose: go("close"), ...more });

  test("the first visit says what an area is, and adds one after another", async () => {
    await page();
    expect(words("new-area")).toContain("What do you look after? The things that never finish, like health, money or a team. Once a week we’ll ask how each one is going.");
    expect([isOff("new-area-done"), isOff("new-area-another")]).toEqual([true, true]);
    await type("new-area-name", " Home ");
    await type("new-area-good", "Good means it’s tidy.");
    await press(one("new-area-another"));
    expect(made).toEqual(["Home|Good means it’s tidy."]);
    expect([valueOf("new-area-name"), valueOf("new-area-good")]).toEqual(["", ""]);
    expect(went).toEqual([]);
    await page({ areas: [area("Home", "quiet", { good: "Good means it’s tidy." })] });
    expect(words("new-area-made-areas/home")).toBe("Home Good means it’s tidy.");
    await press(one("new-area-done"));
    expect([made.length, went]).toEqual([1, ["close"]]);
  });

  test("a name that can't be used keeps the words and says why", async () => {
    answer = "There is an area called Home already.";
    await page({ first: false });
    expect(words("new-area")).toContain("Add an area");
    expect(words("new-area")).not.toContain("never finish");
    await type("new-area-name", "Home");
    await press(one("new-area-done"));
    expect(words("new-area")).toContain("There is an area called Home already.");
    expect([valueOf("new-area-name"), went]).toEqual(["Home", []]);
    answer = null;
    await press(one("new-area-done"));
    expect(went).toEqual(["close"]);
  });
});
