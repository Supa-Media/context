/**
 * Who a name is, for making or changing a group (`ws.mailrows.who`, SUPA-292; `tools/notes/mailGroupMembers.js`): the
 * member a group note keeps for each name the page or a tool gave, and what they are called.
 *
 *   { names, resolved? } → { served, who: [{ asked, member, shown }] }
 *
 * A name is a person's `@handle`, a bot's mail name, or a position (`pos-4`), which stands for whoever holds it now.
 * `member` is null for anybody who can't be in a group: a handle of nobody in this workspace, an app, a bot with no
 * card, and a position nobody holds. A bot or a position the asking reader may not see answers as one that is not
 * there. `resolved` are handles the control plane was asked about, `{ handle, userId }`; the gateway alone sends them.
 */

import { userOfHandle } from "../commentReach.js";
import { groupMember, isPersonMember } from "../../mail/botGroups.js";
import { mailReader } from "./reader.js";

/** The most names one ask takes: a full group, and as many again taken out of one. */
const MAX_NAMES = 24;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function serveWho(store, fields, judge) {
  if (!judge || !Array.isArray(fields?.names) || fields.names.length > MAX_NAMES) return { served: true, error: "invalid_request" };
  const pings = store.commentPings ?? null;
  for (const each of Array.isArray(fields.resolved) ? fields.resolved.slice(0, MAX_NAMES) : []) {
    if (pings !== null && isPersonMember(each?.handle) && typeof each.userId === "string" && USER_ID.test(each.userId)) pings.learn(each.handle, each.userId);
  }
  const reader = mailReader(store, fields, judge);
  /** A person who is in this workspace now, by their handle and the account it is. */
  const person = (handle, account) => (typeof account === "string" && store.members?.member?.(account) != null ? { member: handle, shown: handle } : null);
  const found = (asked) => {
    const seat = /^(?:role:)?pos-[1-9]\d{0,5}$/.test(asked) ? reader.seatFor(asked.replace(/^role:/, "")) : null;
    if (seat !== null && !judge.sees({ path: seat.path })) return null;
    if (seat?.kind === "human") {
      const handle = reader.describe(seat.id).name;
      return isPersonMember(handle) ? person(handle, seat.actor) : null;
    }
    const member = groupMember(seat === null ? asked : (seat.actor ?? ""));
    if (member === null) return null;
    if (isPersonMember(member)) return pings === null ? null : person(member, userOfHandle(store, pings, member));
    const { kind, name } = reader.describe(member);
    return kind === "bot" && reader.botNamed(member) !== null ? { member, shown: name } : null;
  };
  return { served: true, who: fields.names.map((asked) => ({ asked, member: null, shown: null, ...(typeof asked === "string" ? found(asked.trim()) : null) })) };
}
