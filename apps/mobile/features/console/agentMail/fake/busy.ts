/**
 * Made-up mail in the shape a busy workspace's reads answer (Dec 22, 2026): bots named by their mail ids, notes a dozen
 * of them write in, apps and one-off helpers among the sides, bots writing to each other, and hundreds of closed
 * threads with none open. The tidy mail in `mail.ts` holds none of it, which is how a page that looked right on that
 * one was wrong on the real one.
 */

import type { MailParty, PeopleMap } from "../data/types";
import { at, thread, type FakeThread } from "./mail";
import { ME, PEOPLE } from "./people";

const bot = (id: string, seat = ""): MailParty => ({ id, name: id, seat, kind: "bot" });
const SIDES: MailParty[] = [
  PEOPLE[ME]!,
  bot("tide-keeper", "Tide lead"),
  bot("log-keeper", "Logbook lead"),
  bot("buoy-bot", "Your assistant"),
  bot("ledger", "Harbor money"),
  bot("knot-checker"),
  bot("sail-worker"),
  bot("deckhand"),
  bot("night-owl"),
  bot("chart-reader"),
  bot("claude"),
  bot("chatgpt"),
  bot("staging-via-deckhand-ee06"),
  bot("deckhand-box-runner"),
  bot("Harbor and moorings", "Harbor and moorings"),
];
export const BUSY_PEOPLE: PeopleMap = Object.fromEntries(SIDES.map((each) => [each.id, each]));
export const BUSY_DIRECTS = ["tide-keeper", "log-keeper", "buoy-bot"];
/** The bots with a card, as the workspace's directory holds them. */
export const BUSY_CARDS = [
  ["Tide Keeper", "tide-keeper"],
  ["Log Keeper", "log-keeper"],
  ["Buoy", "buoy-bot"],
  ["Ledger", "ledger"],
  ["Knot Checker", "knot-checker"],
  ["Deckhand", "deckhand"],
  ["Sail Worker", "sail-worker"],
].map(([name, mail]) => ({ name: name!, keys: [name!, mail!] }));

/** One note most of the harbor writes in. */
export const CROWD = [ME, "buoy-bot", "chart-reader", "claude", "deckhand", "deckhand-box-runner", "knot-checker", "ledger", "night-owl", "sail-worker", "staging-via-deckhand-ee06", "tide-keeper"].join("--");
export const CLOSED = 208;
/** A chat kept on a note goes by the note's title. */
export const BUSY_TITLES = { [[ME, "ledger", "tide-keeper"].join("--")]: "Tide gauge" };

const inChat = (sides: string[], topic: string, from: string, when: string, text: string, more: Partial<FakeThread> = {}): FakeThread => {
  const made = thread(from, sides.find((id) => id !== from)!, topic, [[from, when, text, more.waiting_on ? { kind: "ask" } : {}]], more);
  return { ...made, chat: sides.join("--") };
};
const TOPICS = ["Merge the mooring list, checked by Knot Checker before the noon tide", "Yes to a second look at the harbor lights", "Paint order, one line changed", "Which charts does the visiting crew need by Monday morning?", "Stop the early bell on Sundays"];

export const BUSY_THREADS: FakeThread[] = [
  inChat([ME, "claude", "knot-checker", "tide-keeper"], "Rope test before the regatta", "knot-checker", at(12, 40), "Two ropes failed. Can I order four?", { waiting_on: ME, unread: true }),
  inChat([ME, "tide-keeper"], "Low tide on Saturday", "tide-keeper", at(12, 20), "Low tide moves to 2:10. Shall I move the start?", { waiting_on: ME, unread: true }),
  inChat([ME, "log-keeper"], "The logbook’s index", "log-keeper", at(11, 30), "The index is done.", { unread: true }),
  inChat([ME, "buoy-bot"], "Your week", "buoy-bot", at(8, 0), "Two visits this week, both on Thursday."),
  inChat([ME, "buoy-bot", "claude"], "Desk setup", "claude", at(7, 50), "The desk is set up."),
  inChat([ME, "chatgpt", "claude", "ledger"], "May’s numbers", "ledger", at(7, 40), "May came in under plan."),
  inChat([ME, "ledger", "tide-keeper"], "Tide gauge cost", "ledger", at(7, 30), "The new gauge fits the budget."),
  inChat([ME, "claude", "deckhand"], "Dock lights", "deckhand", at(7, 20), "Which bulbs?", { waiting_on: ME }),
  inChat([ME, "night-owl"], "Fog report", "night-owl", at(7, 10), "Thick fog from two to five.", { unread: true }),
  ...Array.from({ length: CLOSED }, (_, i) => inChat(CROWD.split("--"), `${TOPICS[i % TOPICS.length]} (${CLOSED - i})`, "deckhand", at(18 - (i % 12), 59 - (i % 60), 6 + Math.floor(i / 40)), "Done.", { closed: true, unread: i < 11, closed_by: i % 3 === 0 ? "claude" : null })),

  inChat(["deckhand", "knot-checker"], "Second look at the winch", "deckhand", at(12, 50), "Can you check it before three?", { waiting_on: "knot-checker", due_at: at(13, 0) }),
  inChat(["ledger", "tide-keeper"], "Gauge invoice", "ledger", at(12, 5), "Paid this morning."),
  inChat(["deckhand", "staging-via-deckhand-ee06"], "Trial run", "deckhand", at(11, 5), "The trial run is clean."),
  inChat(["chart-reader", "claude", "night-owl", "sail-worker"], "Sails for the night race", "sail-worker", at(10, 45), "Three are ready.", { unread: true }),
  inChat(["log-keeper", "sail-worker"], "Sail log", "log-keeper", at(9, 45), "The sail log has a page of its own now."),
];
