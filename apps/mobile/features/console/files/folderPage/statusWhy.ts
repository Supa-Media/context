/**
 * What a row's status says: why it is where it is, never a bare group word
 * (Sayo, 2026-12-09, the approved pages mock: "Blocked: waiting on Lin",
 * "Waiting on Steve", "On track", "Done"; never a bare "In progress" or
 * "To do"). One function, so every list, card and row says the same words.
 *
 * - Done is "Done".
 * - Not started is "Not started"; a row with no status says "No status".
 * - Blocked or stalled says what it is blocked on: the `blocker`, `blocked`
 *   or `risk` property, else "Blocked: no reason written".
 * - Waiting (or a row the folder's groups do not place) says who it waits
 *   on: the `waiting`/`waiting on` property, else the owner.
 * - At risk says the risk.
 * - Anything else in progress is "On track".
 */

import type { PropertyValue } from "../listBlock/model";
import type { StatusTone } from "./StatusPill";
import type { StatusTone as WordsTone } from "../../../design/components/StatusWords";

export interface StatusWhy {
  readonly tone: WordsTone;
  readonly words: string;
}

type Props = Readonly<Record<string, PropertyValue>>;

const BLOCKED = new Set(["blocked", "stalled", "stuck"]);
const WAITING = new Set(["waiting", "on hold", "paused", "waiting on"]);

function first(properties: Props, ...keys: string[]): string {
  for (const key of keys) {
    const raw = properties[key];
    const values = Array.isArray(raw) ? raw : [raw];
    const said = values
      .map((value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : ""))
      .filter((value) => value !== "")
      .join(", ");
    if (said !== "") return said;
  }
  return "";
}

/** "@ada" reads "Ada"; a plain name stays as written. */
function who(raw: string): string {
  return raw
    .split(",")
    .map((part) => part.trim().replace(/^@/, ""))
    .filter((part) => part !== "")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(", ");
}

/** The why words for one row: its status as written, its group's tone and its properties. */
export function statusWhy(status: string, tone: StatusTone | null, properties: Props): StatusWhy {
  const said = status.trim().toLowerCase();
  if (tone === null || said === "") return { tone: "waiting", words: "No status" };
  if (tone === "done") return { tone: "done", words: "Done" };
  if (BLOCKED.has(said)) {
    const reason = first(properties, "blocker", "blocked", "blocked on", "risk");
    return { tone: "blocked", words: `Blocked: ${reason === "" ? "no reason written" : reason}` };
  }
  if (WAITING.has(said) || tone === "unplaced") {
    const on = who(first(properties, "waiting on", "waiting", "owner"));
    return { tone: "waiting", words: on === "" ? "Waiting: no one named" : `Waiting on ${on}` };
  }
  if (tone === "not-started") return { tone: "quiet", words: "Not started" };
  const risk = first(properties, "risk");
  if (risk !== "") return { tone: "waiting", words: `At risk: ${risk}` };
  return { tone: "track", words: "On track" };
}
