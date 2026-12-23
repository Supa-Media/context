/** Made-up asks that others closed for the reader, newest first. */

import type { ClosedRow } from "../data/types";
import { at, FAKE_THREADS } from "./mail";
import { chatOf, ME, PEOPLE } from "./people";

const WEEKLY = { name: "Weekly updates need no answer", path: "organization/positions/harbor-lead/ask-rules/weekly-updates.md" };
const of = (topic: string) => FAKE_THREADS.find((each) => each.topic === topic)!;

function row(ask: string, from: string, topic: string, time: string, closed_by: string, reason: string | null, more: Partial<ClosedRow> = {}): ClosedRow {
  const chat = chatOf(from, ME);
  const thread = FAKE_THREADS.find((each) => each.chat === chat)?.thread ?? null;
  return { ask, thread, chat, title: null, with: [PEOPLE[from]!], note: null, comment: null, topic, from, source: "mail", at: time, closed_by, reason, rule: null, reopened: null, ...more };
}

export const FAKE_CLOSED: ClosedRow[] = [
  row("ob-31", "bram", "Can I borrow the long ladder on Friday?", at(13, 5), "juniper", "Tansy has it free on Friday, so I told Bram to collect it from the shed."),
  row("ob-29", "marlow", "Which timber for the slipway?", at(11, 58), "juniper", "Marlow has a pick already, so nothing here needs you.", { thread: of("Which timber for the slipway?").thread, reopened: { by: "marlow", reason: "I can’t order it without a yes from you." } }),
  row("ob-30", "ives", "This week in harbor money", at(11, 30), "juniper", "Noted, no answer needed.", { rule: { ...WEEKLY, name: "Weekly updates that ask for nothing and repeat last week" } }),
  row("ob-28", "quill", "Tide logbook", at(9, 12), "quill", "I found the answer in last year’s book.", { thread: null, chat: null, with: [], source: "comment", note: "team/tide-logbook/about.md", comment: "q7r2" }),
  row("ob-24", "odette", "Which red for the regatta sails?", at(16, 40, 1), "juniper", "You picked the darker red on Sunday, and it is written on [[team/sails/about|the sails page]]. Odette asked before that page was up. The cloth is ordered from the same mill as last year, enough for both boats and one spare, and it lands a week before the regatta. Nothing else in the thread was open, so I closed it and sent Odette the page."),
  row("ob-23", "tansy", "This week in the crew", at(9, 0, 1), "juniper", "Noted, no answer needed.", { rule: { ...WEEKLY, path: null } }),
  row("ob-19", "fennel", "Soup or stew for the crew lunch?", at(14, 15, 3), "fennel", null),
];
