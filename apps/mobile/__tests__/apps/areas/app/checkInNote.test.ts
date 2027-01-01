/**
 * @jest-environment jsdom
 */
/** A check-in's own note. */
import { afterEach, describe, expect, test } from "@jest/globals";
import type { Question } from "@context/areas/rules/checkIns.js";
import { CheckInNote } from "@context/areas/screens/app/CheckInNote";
import type { CheckInNoteProps } from "@context/areas/screens/app/contract";
import { all, answer, close, isOff, label, one, press, shared, show, type, words } from "./given";

const STANDING: Question = { name: "standing", ask: "standing", type: "select", required: true, options: ["Good", "Slipping"] };
const AWAY: Question = { name: "away", ask: "How many people are away?", type: "number", required: false };
const LATE: Question = { name: "late", ask: "Did anything run late?", type: "checkbox", required: false };

let refusal: string | null = null;
afterEach(() => {
  close();
  refusal = null;
});

describe("a check-in's note", () => {
  const kept: unknown[] = [];
  const keep = async (what: unknown) => (kept.push(what), refusal);
  afterEach(() => void kept.splice(0));
  const note = (more: Partial<CheckInNoteProps> = {}) =>
    show(CheckInNote, {
      ...shared(), title: "Team check-in", when: { every: "week", on: 1, at: { hour: 9, minute: 0 } }, whenWords: "Every Monday at 9:00 AM", asks: "Lin and Kim", about: "Team energy", paused: false,
      intro: "A short look at how the team is doing.", questions: [STANDING, AWAY, LATE], answers: [answer("kim", 21, "Slipping", "Two away.", [{ ask: AWAY.ask, value: "2" }])],
      onWhen: keep, onPause: keep, onQuestion: keep, onText: () => void kept.push("text"), onBack: () => void kept.push("back"), backTo: "Team energy", ...more,
    });
  const choose = async (id: string) => (await press(one("check-in-when")), await press(one(id)));

  test("reads like a note: the details, its words, its questions and its answers", async () => {
    await note();
    expect(words("check-in-details")).toBe("Every Monday at 9:00 AM · Asks Lin and Kim · About Team energy");
    expect([words("check-in-question-standing"), words("check-in-question-away"), words("check-in-question-late")]).toEqual(["How’s it going? Good or Slipping", "How many people are away? A number", "Did anything run late? Yes or no"]);
    expect(words("check-in-answer-kim-21")).toBe("Dec 21 Kim Slipping 2");
    await note({ answers: [] });
    expect(words("check-in-note")).toContain("Nobody has answered yet.");
  });

  test("words go under the question they answer, when an earlier one was left blank", async () => {
    const line = (name: string, ask: string): Question => ({ name, ask, type: "line", required: false });
    await note({ questions: [STANDING, line("happening", "What’s happening?"), line("blocked", "Who is blocked?")], answers: [{ ...answer("kim", 21, "Good", "Lin"), wordsFrom: "blocked" }] });
    const cells = [...one("check-in-answer-kim-21").querySelectorAll("[role=cell]")].map((each) => each.textContent);
    expect(cells).toEqual(["Dec 21", "Kim", "Good", "", "Lin"]);
  });

  test("how often, the day and the time change where they are read", async () => {
    await note();
    await choose("check-in-on");
    await press(one("check-in-on-option-5"));
    await press(one("check-in-at"));
    await press(one("check-in-at-option-17"));
    await press(one("check-in-every-day"));
    await choose("check-in-every-month");
    await choose("check-in-every-2 weeks");
    const at = { hour: 9, minute: 0 };
    expect(kept).toEqual([{ every: "week", on: 5, at }, { every: "week", on: 1, at: { hour: 17, minute: 0 } }, { every: "day", on: null, at }, { every: "month", on: 1, at }, { every: "2 weeks", on: 1, at }]);
    kept.splice(0);
    await note({ when: { every: "day", on: null, at }, whenWords: "Every day at 9:00 AM" });
    await press(one("check-in-when"));
    expect(all("check-in-on")).toHaveLength(0);
    await press(one("check-in-every-week"));
    expect(kept).toEqual([{ every: "week", on: 1, at }]);
  });

  test("a question is added with its own words", async () => {
    await note();
    await press(one("check-in-add-question"));
    expect(isOff("check-in-ask-save")).toBe(true);
    await type("check-in-ask-words", " Who is away? ");
    await press(one("check-in-ask-save"));
    expect(kept).toEqual([{ ask: "Who is away?", type: "line" }]);
    expect(all("check-in-ask")).toHaveLength(0);
    refusal = "A form takes at most 24 questions.";
    await press(one("check-in-add-question"));
    await type("check-in-ask-words", "How many?");
    await press(one("check-in-ask-number"));
    await press(one("check-in-ask-save"));
    expect(kept[1]).toEqual({ ask: "How many?", type: "number" });
    expect(words("check-in-ask")).toContain("A form takes at most 24 questions.");
  });

  test("pausing, the text, and a reader who can change nothing", async () => {
    await note();
    await press(one("check-in-more"));
    await press(one("check-in-pause"));
    await press(one("check-in-asks"));
    await press(one("check-in-note-back"));
    expect(kept).toEqual([true, "text", "back"]);
    expect(label("check-in-asks")).toBe("Asks Lin and Kim. Change");
    await note({ paused: true, onWhen: null, onPause: null, onQuestion: null });
    expect(words("check-in-details")).toContain("Paused");
    for (const id of ["check-in-when", "check-in-add-question"]) expect(all(id)).toHaveLength(0);
  });
});
