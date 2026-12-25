/** The approved mock's own mail (`13-pins`): bosses, peers and directs, people and bots, a named group, and up to twelve pins. */

import type { MailParty, PeopleMap } from "../data/types";
import { fakeMail, type FakeMail } from "./api";
import { at, FAKE_THREADS, thread, type FakeThread } from "./mail";
import { chatOf, ME, PEOPLE } from "./people";

const side = (id: string, name: string, seat: string, kind: MailParty["kind"]): MailParty => ({ id, name, seat, kind });
const NAMED: PeopleMap = {
  ...PEOPLE,
  juniper: { ...PEOPLE.juniper!, seat: "Your assistant" },
  rowan: side("rowan", "@rowan", "Harbor director", "person"),
  pike: side("pike", "@pike", "Ferry lead", "person"),
  della: side("della", "@della", "Dock lead", "person"),
  isla: side("isla", "Isla", "Fairground lead", "bot"),
  deckhand: side("deckhand", "Deckhand", "", "bot"),
};
const group = (name: string, sides: string[], topics: string[], unread: boolean): FakeThread[] =>
  topics.map((topic, i) => ({ ...thread(sides[i % sides.length]!, ME, topic, [[sides[i % sides.length]!, at(12, 50 - i), `${name}: ${topic.toLowerCase()} is settled.`]], { unread }), chat: [ME, ...sides].join("--") }));
const REGATTA = [ME, "marlow", "quill"].join("--");
const MAST = [ME, "fennel", "tansy"].join("--");
const one = (who: string, topic: string, text: string, hour: number, more: Partial<FakeThread> = {}) => thread(who, ME, topic, [[who, at(hour, 0), text, more.waiting_on === undefined ? {} : { kind: "ask" }]], more);

const THREADS: FakeThread[] = [
  ...FAKE_THREADS.map((each) => (each.chat === chatOf("marlow", ME) || each.chat === chatOf("tansy", ME) ? { ...each, unread: false, waiting_on: null } : each.chat === chatOf("quill", ME) ? { ...each, waiting_on: ME, unread: false } : { ...each, unread: each.unread === true && each.chat === chatOf("bram", ME) })),
  ...group("Regatta week", ["marlow", "quill"], ["Start times", "Who judges", "The prize table"], true),
  ...group("New mast budget", ["fennel", "tansy"], ["Three quotes"], false),
  one("rowan", "Harbor report", "The harbor board liked the report.", 9),
  one("pike", "Ferry times", "The first ferry leaves at 7:10 from Monday.", 8),
  one("isla", "Stalls for the fair", "Forty stalls are booked.", 11, { unread: true }),
  one("juniper", "Visitors on Thursday", "Two visitors, both before lunch.", 12, { unread: true }),
  one("juniper", "The guest list", "The guest list has 60 names.", 11, { unread: true }),
  one("wren", "A second lookout", "Can I ask Sorrel to share the late watch?", 7, { waiting_on: ME }),
  one("sorrel", "Quiet night", "Nothing moved until five.", 6),
  one("della", "Rope on the east dock", "New rope on the east dock from Monday.", 7),
  one("deckhand", "Dock lights", "All the dock lights work.", 6),
];
const PINS = [REGATTA, ...["marlow", "quill", "rowan", "tansy", "isla", "juniper", "pike"].map((id) => chatOf(id, ME)), MAST, ...["bram", "wren", "ives"].map((id) => chatOf(id, ME))];

/** The drawing's two sections of the reader's own. */
export const FILED = { "Design crew": [MAST, chatOf("isla", ME)], Engineering: [chatOf("bram", ME)] };

/** With this many pinned: one is Marlow alone, as the mock has it. */
export const peopleMail = (pins: number, filed: Readonly<Record<string, readonly string[]>> = {}): FakeMail =>
  fakeMail({
    threads: THREADS,
    named: NAMED,
    bosses: ["rowan"],
    peers: ["pike", "isla"],
    directs: ["marlow", "juniper", "quill", "tansy", "della"],
    titles: { [REGATTA]: "Regatta week", [MAST]: "New mast budget" },
    pins: pins === 1 ? PINS.slice(1, 2) : PINS.slice(0, pins),
    filed,
  });
