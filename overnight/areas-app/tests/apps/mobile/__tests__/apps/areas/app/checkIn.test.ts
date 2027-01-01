/**
 * @jest-environment jsdom
 */
/** Checking in, one area at a time, and the check-in's own note. */
import { afterEach, describe, expect, test } from "@jest/globals";
import type { Question } from "@context/areas/rules/checkIns.js";
import { CheckInFlow } from "@context/areas/screens/app/CheckInFlow";
import { CheckInNote } from "@context/areas/screens/app/CheckInNote";
import type { CheckInFlowProps, CheckInItem, CheckInNoteProps } from "@context/areas/screens/app/contract";
import { act } from "react";
import { all, answer, close, drawnIn, isOff, label, one, press, shared, show, type, words } from "./given";

const STANDING: Question = { name: "standing", ask: "standing", type: "select", required: true, options: ["Good", "Slipping"] };
const AWAY: Question = { name: "away", ask: "How many people are away?", type: "number", required: false };
const HAPPENING: Question = { name: "happening", ask: "What’s happening?", type: "text", required: false, max: 600 };
const LATE: Question = { name: "late", ask: "Did anything run late?", type: "checkbox", required: false };
const item = (id: string, name: string, questions: readonly Question[], more: Partial<CheckInItem> = {}): CheckInItem => ({ id, area: { folder: `areas/${id}`, name, good: "" }, questions, last: null, ...more });
const ENERGY = item("energy", "Team energy", [AWAY, STANDING, HAPPENING], { area: { folder: "areas/energy", name: "Team energy", good: "Good means people leave on Friday with something left." }, last: answer("lin", 21, "Good", "Everyone is back.") });

const sent: unknown[] = [];
let refusal: string | null = null;
let closed = 0;
afterEach(() => {
  close();
  sent.splice(0);
  refusal = null;
  closed = 0;
});
const flow = (items: readonly CheckInItem[], more: Partial<CheckInFlowProps> = {}) =>
  show(CheckInFlow, { ...shared(), items, next: "Monday", onAnswer: async (at, values) => (sent.push([at.id, values]), refusal), onClose: () => void (closed += 1), ...more });

describe("checking in", () => {
  test("asks about one area: what good is, what was said last, how it is going first", async () => {
    await flow([ENERGY, item("calls", "Calls", [STANDING])]);
    expect(words("check-in-count")).toBe("1 of 2");
    expect(words("check-in-item-energy")).toMatch(/^How’s Team energy\? Good means people leave on Friday with something left\. Lin Dec 21 Good\. Everyone is back\. Good Slipping How many people are away\? What’s happening\? Next Skip this one$/);
    expect(drawnIn("check-in-last", "face")[0]).toMatchObject({ who: "lin" });
  });

  test("sends only what was answered, trimmed, then the next area starts empty", async () => {
    await flow([ENERGY, item("calls", "Calls", [STANDING, HAPPENING])]);
    await press(one("check-in-standing-Slipping"));
    await type("check-in-away", " 2 ");
    await type("check-in-happening", "   ");
    await press(one("check-in-next"));
    expect(sent).toEqual([["energy", { standing: "Slipping", away: "2" }]]);
    expect(words("check-in-count")).toBe("2 of 2");
    expect(words("check-in-item-calls")).toContain("How’s Calls?");
    expect(drawnIn("check-in", "ring").slice(0, 2).map((ring) => ring.state)).toEqual(["slipping", "quiet"]);
    await press(one("check-in-standing-Good"));
    await press(one("check-in-next"));
    expect(sent[1]).toEqual(["calls", { standing: "Good" }]);
    expect(words("check-in-done")).toBe("That’s everything We’ll ask again Monday. Done");
    await press(one("check-in-finish"));
    expect(closed).toBe(1);
  });

  test("one that must be answered says which, and skipping sends nothing", async () => {
    await flow([ENERGY]);
    await type("check-in-away", "2");
    await press(one("check-in-next"));
    expect(sent).toEqual([]);
    expect(words("check-in-item-energy")).toContain("Answer “How’s it going?” or skip this one.");
    await press(one("check-in-skip"));
    expect(sent).toEqual([]);
    expect(words("check-in-done")).toContain("Skipped for now");
  });

  test("nothing required and nothing said is a skip, not an empty answer", async () => {
    await flow([item("a", "A", [HAPPENING])]);
    await press(one("check-in-next"));
    expect([sent, all("check-in-done").length]).toEqual([[], 1]);
  });

  test("a refusal stays on the area with the answers as they were", async () => {
    refusal = "That answers sheet can’t be read.";
    await flow([item("a", "A", [STANDING, LATE])]);
    await press(one("check-in-standing-Good"));
    await press(one("check-in-late-yes"));
    await press(one("check-in-next"));
    expect(words("check-in-item-a")).toContain("That answers sheet can’t be read.");
    refusal = null;
    await press(one("check-in-next"));
    expect(sent).toEqual([["a", { standing: "Good", late: "yes" }], ["a", { standing: "Good", late: "yes" }]]);
    expect(all("check-in-done")).toHaveLength(1);
  });

  test("two presses on Next send one answer", async () => {
    let done: (value: null) => void = () => undefined;
    await flow([item("a", "A", [STANDING]), item("b", "B", [STANDING])], { onAnswer: (at) => (sent.push(at.id), new Promise((resolve) => void (done = resolve))) });
    await press(one("check-in-standing-Good"));
    await press(one("check-in-next"));
    await press(one("check-in-next"));
    expect(sent).toEqual(["a"]);
    await act(async () => done(null));
    expect(words("check-in-count")).toBe("2 of 2");
  });

  test("with nothing waiting it says so", async () => {
    await flow([], { next: "" });
    expect(words("check-in-done")).toBe("Nothing to answer Done");
    expect(all("check-in-count")).toHaveLength(0);
  });
});

describe("a check-in's note", () => {
  const kept: unknown[] = [];
  const keep = async (what: unknown) => (kept.push(what), refusal);
  afterEach(() => void kept.splice(0));
  const note = (more: Partial<CheckInNoteProps> = {}) =>
    show(CheckInNote, {
      ...shared(), title: "Team check-in", when: { every: "week", on: 1, at: { hour: 9, minute: 0 } }, whenWords: "Every Monday at 9:00 AM", asks: "Lin and Kim", about: "Team energy", paused: false,
      intro: "A short look at how the team is doing.", questions: [STANDING, AWAY, LATE], answers: [answer("kim", 21, "Slipping", "Two away.", [{ ask: AWAY.ask, value: "2" }])],
      onWhen: keep, onPause: keep, onQuestion: keep, onText: () => void kept.push("text"), onBack: () => void kept.push("back"), ...more,
    });
  const choose = async (id: string) => (await press(one("check-in-when")), await press(one(id)));

  test("reads like a note: the details, its words, its questions and its answers", async () => {
    await note();
    expect(words("check-in-details")).toBe("Every Monday at 9:00 AM Asks Lin and Kim About Team energy");
    expect([words("check-in-question-standing"), words("check-in-question-away"), words("check-in-question-late")]).toEqual(["How’s it going? Good or Slipping", "How many people are away? A number", "Did anything run late? Yes or no"]);
    expect(words("check-in-answer-kim-21")).toBe("Kim Slipping · Two away. · How many people are away? 2 · Dec 21");
    await note({ answers: [] });
    expect(words("check-in-note")).toContain("Nobody has answered yet.");
  });

  test("how often, the day and the time change where they are read", async () => {
    await note();
    await choose("check-in-on-Friday");
    await choose("check-in-at-17");
    await choose("check-in-every-day");
    await choose("check-in-every-month");
    await choose("check-in-every-2 weeks");
    const at = { hour: 9, minute: 0 };
    expect(kept).toEqual([{ every: "week", on: 5, at }, { every: "week", on: 1, at: { hour: 17, minute: 0 } }, { every: "day", on: null, at }, { every: "month", on: 1, at }, { every: "2 weeks", on: 1, at }]);
    kept.splice(0);
    await note({ when: { every: "day", on: null, at }, whenWords: "Every day at 9:00 AM" });
    await press(one("check-in-when"));
    expect(all("check-in-on-Friday")).toHaveLength(0);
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
