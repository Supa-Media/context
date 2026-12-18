/**
 * One row's access as a short fingerprint, so a share dialog's write is judged against the row it read, not against
 * the whole workspace's access version (Steve Jobs, t_c1t8, 2026-12-13: a removal is never lost silently, a stale
 * dialog never re-grants, and a change to another note's row never makes this one CONFLICT).
 *
 * It covers everything a person can change on the row: its own base (`private`, `team`, or none) and every grantee's
 * kind, id and role, sorted, with an email lower-cased. A role change, an added or removed grantee, or a base change
 * all change it. Both places a row's list is written compute it from their own copy of the row and compare it in the
 * same step as the write: the control plane's `setAccessRow` (`apps/convex/functions/lib/nodes/setAccess.ts`) and the
 * workspace object's `ws.write.access` (`apps/mcp/src/workspaceStore/accessWrite.js`). Shares are not the owner's list
 * and are left out, as `listDiffers` leaves them out.
 *
 * FNV-1a, 64 bits, so the same row gives the same fingerprint in a Worker, a Durable Object and a Convex mutation,
 * synchronously (no `crypto.subtle`).
 */
"use strict";

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK = 0xffffffffffffffffn;

/** The canonical text of one row's base and list. */
function accessRowText(base, grantees) {
  const b = base === "private" || base === "team" ? base : "";
  const keys = (Array.isArray(grantees) ? grantees : []).map((grantee) => {
    const kind = String(grantee?.kind ?? "");
    const raw = kind === "members" || kind === "accounts" ? kind : String(grantee?.id ?? "");
    const id = kind === "email" ? raw.trim().toLowerCase() : raw;
    return `${kind}:${id}:${String(grantee?.role ?? "")}`;
  });
  keys.sort();
  return `${b}|${keys.join(",")}`;
}

/** The fingerprint of one row's base and list (`r1:` and 16 hex digits). */
function accessRowFingerprint(base, grantees) {
  let hash = FNV_OFFSET;
  const text = accessRowText(base, grantees);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    hash ^= BigInt(code & 0xff);
    hash = (hash * FNV_PRIME) & MASK;
    hash ^= BigInt(code >> 8);
    hash = (hash * FNV_PRIME) & MASK;
  }
  return `r1:${hash.toString(16).padStart(16, "0")}`;
}

/** Whether a caller's `expectedRow` is a fingerprint this module could have made. */
function isAccessRowFingerprint(value) {
  return typeof value === "string" && /^r1:[0-9a-f]{16}$/.test(value);
}

module.exports = { accessRowText, accessRowFingerprint, isAccessRowFingerprint };
