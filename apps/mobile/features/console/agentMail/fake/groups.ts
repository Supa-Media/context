/** A made-up group chat, for the tests and the screenshots page. */

import type { MailParty } from "../data/types";
import type { FakeGroup } from "./api";
import { at, FAKE_THREADS, thread, type FakeThread } from "./mail";
import { ME, PEOPLE } from "./people";

const person = (id: string, name: string, seat: string): MailParty => ({ id, name, seat, kind: "person" });
export const GROUP_PEOPLE = { ...PEOPLE, rowan: person("rowan", "@rowan", "Harbor director"), pike: person("pike", "@pike", "Ferry lead"), della: person("della", "@della", "Dock lead") };
export const GROUP_DIRECTS = ["rowan", "pike", "marlow", "juniper", "quill", "tansy", "della"];

const CHAT = "group-regatta";
export const FAKE_GROUPS: Record<string, FakeGroup> = { [CHAT]: { name: "Regatta week", members: ["marlow", "quill", "pike", ME] } };
const said = (topic: string, lines: Parameters<typeof thread>[3], more: Partial<FakeThread> = {}): FakeThread => {
  const made = thread("everyone", ME, topic, lines, more);
  return { ...made, chat: CHAT, messages: made.messages.map((each) => ({ ...each, to: "everyone" })) };
};
export const GROUP_THREADS: FakeThread[] = [
  said("Start times", [
    [ME, at(12, 58), "What time can we start on Saturday? The ferry, the slip and the log all have to be ready."],
    ["pike", at(13, 4), "The ferry is clear of the harbor mouth by 9:15, so any time after that works for us."],
    ["quill", at(13, 12), "The log opens at 9. I’ll have the entry list printed and at the gate."],
    ["marlow", at(13, 31), "The slip is clear from 9:30. I’d start at 10 and keep half an hour spare."],
    [ME, at(13, 34), "10 it is. Quill, tell the crews please."],
  ]),
  said("Safety boats", [["quill", at(12, 10), "Four are booked, one still to confirm."]], { unread: true }),
  said("Prize table", [["pike", at(16, 40, 1), "I can bring it over on the ferry."]]),
  said("Flags", [["marlow", at(9, 0, 3), "The flags are dry and folded."]], { closed: true, closed_by: ME }),
  ...FAKE_THREADS,
  thread("rowan", ME, "Harbor dues", [["rowan", at(10, 0, 2), "The dues notice goes up on the first."]]),
  thread("pike", ME, "Late ferry on Friday", [["pike", at(9, 45, 1), "The late ferry runs again this Friday."]]),
  thread("della", ME, "Dock lights", [["della", at(8, 20, 1), "Two of the dock lights are out. I have the bulbs."]]),
];
