/**
 * What a presence room promises on the wire: how long a socket lives, how
 * often the room sweeps, the two close codes a client acts on, and the shapes
 * of what it answers with.
 */

import { COLLABORATION_PROTOCOL_VERSION } from "../presence.js";

/**
 * How long one authorized socket may stay open.
 *
 * Five minutes is the whole of this feature's revocation story, so it is a
 * number rather than a feeling: short enough that losing access to a note stops
 * showing your caret to the room promptly, long enough that a reconnect costs
 * two control-plane round trips per client per five minutes rather than per
 * minute. A reconnect is invisible — the client keeps its colour across one
 * (see `colorSeed` in `presence.js`) and the roster is rebuilt from sockets.
 */
export const PRESENCE_SOCKET_MAX_MS = 5 * 60_000;

/** How often the room sweeps for dead members and expired sockets. */
export const PRESENCE_SWEEP_MS = 15_000;

/** The close code a client is told to reconnect on, rather than to give up on. */
export const CLOSE_REAUTHORIZE = 4001;
/** The close code for "you are not welcome here", which a client must not retry. */
export const CLOSE_REFUSED = 4003;

/** A small JSON answer, since this object has no access to the worker's. */
export function json(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

/** What a peer is told about another member. Never the heartbeat clock. */
export function publicMember(member) {
  return {
    id: member.id,
    name: member.name,
    color: member.color,
    w: member.w === true,
    a: member.a,
    h: member.h,
  };
}

/**
 * The roster as one socket is shown it: every member who is the same person as
 * that socket carries `me: true`.
 *
 * Per recipient because "is this you" is a different answer for every reader,
 * and a flag rather than the key because a peer must learn nothing about who
 * anybody else is beyond the name the room already shows. A socket with no
 * person behind it (`accountKey` null) is nobody's other window.
 */
export function markSamePerson(members, sockets, accountKey) {
  if (typeof accountKey !== "string" || !accountKey) return members;
  const mine = new Set();
  for (const ws of sockets) {
    const held = ws.deserializeAttachment();
    if (held && held.accountKey === accountKey && typeof held.id === "string") mine.add(held.id);
  }
  return members.map((member) => (mine.has(member.id) ? { ...member, me: true } : member));
}

/** Whether this socket is a live-sync window. */
export function onLiveSync(attachment) {
  return attachment?.collaborationVersion === COLLABORATION_PROTOCOL_VERSION;
}

/**
 * A member as one socket is told about it, for the election that socket runs.
 *
 * A window on the old way of saving picks one writer from the members marked
 * `w`, and the one picked writes for everybody. The room never relays that
 * window's typing to a live-sync one (`broadcast` in `presenceRoom.js`), so a
 * live-sync window can't write those words and is not offered as the writer:
 * picked, it left them on one screen, marked saved and stored nowhere
 * (SUPA-383). What the room accepts is unchanged, since that is read off the
 * socket. A live-sync window is told the plain answer: it holds no election.
 */
export function electable(member, memberIsLive, readerIsLive) {
  return memberIsLive && !readerIsLive ? { ...member, w: false } : member;
}

/** The roster as a socket on the old way of saving is shown it. See `electable`. */
export function rosterForOldWay(members, sockets) {
  const live = new Set();
  for (const ws of sockets) {
    const held = ws.deserializeAttachment();
    if (onLiveSync(held)) live.add(held.id);
  }
  return members.map((member) => electable(member, live.has(member.id), false));
}
