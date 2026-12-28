/** Made-up mail about a made-up harbor, in the shapes the reads answer. Used by tests and the screenshots page only. */

import type { AskRow, MessageRow } from "../data/types";
import { ME, chatOf } from "./people";

export interface FakeThread {
  thread: string;
  chat: string;
  topic: string;
  waiting_on: string | null;
  due_at?: string | null;
  closed_by?: string | null;
  closed?: boolean;
  unread?: boolean;
  source?: AskRow["source"];
  progress?: true;
  approval?: boolean;
  /** Its last message answers whoever it waits on, who may accept it. */
  answer?: "done" | "cant";
  looked?: AskRow["looked"];
  /** Oldest first. */
  messages: MessageRow[];
}

/** The clock the made-up mail is written against: a Tuesday, 1:40 PM. */
export const FAKE_NOW = new Date(2026, 5, 16, 13, 40).getTime();
export const at = (hour: number, minute: number, daysBack = 0) => new Date(2026, 5, 16 - daysBack, hour, minute).toISOString();

type Line = [from: string, at: string, text: string, more?: Partial<MessageRow>];
let count = 0;
export function thread(a: string, b: string, topic: string, lines: Line[], more: Partial<FakeThread> = {}): FakeThread {
  count += 1;
  const id = `doc-${count}:t_${count}`;
  return {
    thread: id,
    chat: chatOf(a, b),
    topic,
    waiting_on: null,
    ...more,
    messages: lines.map(([from, sent, text, extra]) => ({ message: `doc-${count}:${sent}`, at: sent, from, to: from === a ? b : a, kind: "note", text, reply_to: null, ...extra })),
  };
}

const PLAN = "The new slipway plan is ready to read: [Slipway plan](https://context.lc/note/@harbor/projects/slipway/plan.md).\n\nThree things changed since you last saw it.\n\n- The ramp is **two meters longer**, so the big boats clear the wall at low tide.\n- The winch moves to the north side, out of the wind.\n- Work starts after the regatta, not before.\n\nThe timber is the only part I can't settle alone. Oak lasts longer and costs more. Larch is in the yard today and would let us start a week sooner. I looked at what the last two slipways used, and both were larch with an oak edge, which held up well for nine winters.\n\nMy pick is larch with an oak edge. Can I order it today?";

export const FAKE_THREADS: FakeThread[] = [
  thread("marlow", ME, "Which timber for the slipway?", [
    [ME, at(9, 5), "How is the slipway plan coming along?"],
    ["marlow", at(11, 52), PLAN, { kind: "ask" }],
  ], { waiting_on: ME, due_at: at(12, 0), unread: true, approval: true, looked: { name: "Juniper", why: "it moves the opening day" } }),
  thread("marlow", ME, "Winch parts arrived", [
    ["marlow", at(10, 20), "The winch parts came this morning and all of them fit. Bram starts on it tomorrow."],
    [ME, at(10, 31), "Good. Thank you."],
  ]),
  thread("marlow", ME, "Paint for the east shed", [
    ["marlow", at(15, 10, 1), "Is grey still right for the east shed?", { kind: "ask" }],
    [ME, at(15, 42, 1), "Yes, the same grey as the boathouse.", { kind: "reply", app: "Claude · @ada" }],
    ["marlow", at(15, 50, 1), "Painted. It dries overnight."],
  ]),
  thread("marlow", ME, "Spare anchors", [
    ["marlow", at(9, 0, 3), "We have four spare anchors and room for two. I'd sell the older pair.", { kind: "ask" }],
    [ME, at(9, 20, 3), "Sell them."],
    [ME, at(9, 21, 3), "The older pair goes to the chandler on Saturday. The price is on [[team/anchors/about|the anchors page]].", { kind: "close" }],
  ], { closed: true, closed_by: ME }),
  thread("marlow", ME, "Rope order", [["marlow", at(16, 0, 5), "The rope order is in. It lands Friday."]], { closed: true, closed_by: null }),

  thread("juniper", ME, "Who opens the regatta?", [
    ["juniper", at(13, 1), "The regatta program goes to the printer at four. Should I put you or Tansy down to open it?", { kind: "ask", to_seat: "Harbor lead" }],
  ], { waiting_on: ME, unread: true, looked: null }),
  thread("juniper", ME, "Your week", [["juniper", at(8, 0), "Two visits this week, both on Thursday. Everything else is clear."]]),

  thread("quill", ME, "The logbook’s first page", [
    ["quill", at(12, 10), "I'd open the logbook with the tide table and move the crew list to page two. All right?", { kind: "ask", comment_on: "Logbook outline" }],
  ], { waiting_on: ME, source: "comment" }),
  thread("tansy", ME, "Two new hands start Monday", [
    [ME, at(17, 5, 1), "Do we have enough hands for the regatta?"],
    ["tansy", at(17, 40, 1), "We do now. Two new hands start Monday, and Wren shows them around."],
  ]),

  thread("bram", ME, "Mast check", [["bram", at(13, 12), "The mast check is done. No cracks."]], { unread: true }),
  thread("odette", ME, "Sail colors", [["odette", at(10, 2, 1), "Red sails came out brighter than the sample. I like them."]]),
  thread("fennel", ME, "Lunch for the crew", [["fennel", at(9, 30, 2), "Soup and bread for thirty on regatta day."]]),
  thread("ives", ME, "Harbor money for May", [["ives", at(9, 0, 4), "May came in 4% under what we planned. The [May page](https://context.lc/note/@harbor/areas/money/may.md) has each line."]]),

  thread("marlow", "bram", "Winch bolts", [
    ["marlow", at(9, 40), "Which bolts does the winch need? I order at noon.", { kind: "ask" }],
  ], { waiting_on: "bram", due_at: at(12, 0) }),
  thread("tansy", "wren", "Lookout hours", [
    ["tansy", at(12, 25), "Can you take the early lookout on regatta day?", { kind: "ask" }],
  ], { waiting_on: "wren" }),
  thread("quill", "marlow", "Slipway words", [
    ["quill", at(11, 3), "Does the slipway page say larch or oak?", { kind: "ask" }],
  ], { waiting_on: "marlow" }),
  thread("odette", "fennel", "Table covers", [["odette", at(11, 45), "The spare sailcloth makes good table covers. It is on your shelf."]]),
  thread("ives", "tansy", "Pay day", [["ives", at(10, 15), "Pay day moves to Thursday because of the holiday."]]),
  thread("sorrel", "wren", "Fog last night", [["sorrel", at(6, 30), "Thick fog from two to five. Nothing moved."]]),
  thread("juniper", "quill", "Guest book", [["juniper", at(16, 20, 1), "The guest book needs new pages before the regatta."]]),
];

/** Enough older chats that the lists have a second page. */
export const manyThreads = (howMany: number): FakeThread[] =>
  Array.from({ length: howMany }, (_, i) => thread(`guest${i}`, ME, `Mooring ${i + 1}`, [[`guest${i}`, at(8, i % 60, 6 + Math.floor(i / 10)), `Mooring ${i + 1} is free again.`]]));
