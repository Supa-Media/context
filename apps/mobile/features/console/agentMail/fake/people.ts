/** Everyone in the made-up mail. Nobody here is real. */

import type { MailParty, PeopleMap } from "../data/types";

export const ME = "ada";
const party = (id: string, name: string, seat: string, kind: MailParty["kind"] = "bot"): MailParty => ({ id, name, seat, kind });

export const PARTIES: MailParty[] = [
  party(ME, "Ada", "Harbor lead", "person"),
  party("marlow", "Marlow", "Shipwright lead"),
  party("juniper", "Juniper", "Harbor assistant"),
  party("quill", "Quill", "Logbook lead"),
  party("tansy", "Tansy", "Crew lead"),
  party("bram", "Bram", "Rigging"),
  party("odette", "Odette", "Sailmaking"),
  party("fennel", "Fennel", "Galley"),
  party("ives", "Ives", "Harbor money"),
  party("wren", "Wren", "Lookout"),
  party("sorrel", "Sorrel", "Night watch"),
];
export const PEOPLE: PeopleMap = Object.fromEntries(PARTIES.map((each) => [each.id, each]));
/** Nobody here by default: a test or a fixture names its own. */
export const BOSSES: readonly string[] = [];
export const PEERS: readonly string[] = [];
export const DIRECTS = ["marlow", "juniper", "quill", "tansy"];

/** A chat's key: its two sides, in one order. */
export const chatOf = (a: string, b: string): string => [a, b].sort().join("--");
export const sidesOf = (chat: string): string[] => chat.split("--");
