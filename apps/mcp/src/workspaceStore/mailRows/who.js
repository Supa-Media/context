/**
 * Who a name is, for making or changing a group (`ws.mailrows.who`, SUPA-292; `tools/notes/mailGroupMembers.js`): the
 * member a group note keeps for each name the page or a tool gave, and what they are called.
 *
 *   { names, resolved?, called? } → { served, who: [{ asked, member, shown }], group? }
 *
 * A name is a person's `@handle`, a bot's mail name, or a position (`pos-4`), which stands for whoever holds it now.
 * `member` is null for anybody who can't be in a group: a handle of nobody in this workspace, an app, a bot with no
 * card, and a position nobody holds. A bot or a position the asking reader may not see answers as one that is not
 * there. `resolved` are handles the control plane was asked about, `{ handle, userId }`; the gateway alone sends them.
 *
 * `called` is a name a group is about to take, and `group` the one that goes by it now, `{ path, members }`, or null. A
 * group keeps its note when it is renamed, so the note's name can't say. One this reader may not see is not told.
 */

import { userOfHandle } from "../commentReach.js";
import { GROUP_NAME_MAX, groupMember, isPersonMember, sameGroupName } from "../../mail/botGroups.js";
import { mailReader } from "./reader.js";

/** The most names one ask takes: a full group, and as many again taken out of one. */
const MAX_NAMES = 24;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** The group in this reader's sight that goes by `name` now: `{ path, members }`, or null. */
function groupCalled(store, name, judge) {
  for (const row of store.sql.exec("SELECT note_id, grouped FROM ws_mail_notes WHERE grouped IS NOT NULL").toArray()) {
    const group = JSON.parse(row.grouped);
    if (typeof group.name !== "string" || !sameGroupName(group.name, name)) continue;
    const note = store.rows?.byNoteId?.(row.note_id) ?? null;
    if (note !== null && judge.sees(note)) return { path: note.path, members: group.members };
  }
  return null;
}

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
  const called = typeof fields.called === "string" && fields.called.length <= GROUP_NAME_MAX ? { group: groupCalled(store, fields.called, judge) } : {};
  return { served: true, who: fields.names.map((asked) => ({ asked, member: null, shown: null, ...(typeof asked === "string" ? found(asked.trim()) : null) })), ...called };
}
