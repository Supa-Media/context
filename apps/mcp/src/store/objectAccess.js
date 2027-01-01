/**
 * A row's tier written in the workspace object (`ws.write.access`, `workspaceStore/accessWrite.js`), for a workspace
 * whose notes live there (home `object`), and nowhere else (`docs/decisions/storage-and-credentials/object-row-writes.md`).
 * Convex's rows say nothing about such a workspace, so a change the object did not make is refused, never written there:
 * it used to be, and was answered as done while nobody's access had changed.
 *
 * Answers, as `setRowTier` (`store/privacyAuthority.js`) reads them:
 * - `{ok: true, version}`: the object's version, which the request holds from here on.
 * - `CONFLICT`, `FORBIDDEN`, `NOT_FOUND`, `INVALID`, `PENDING_FULL`: the object's refusal, passed through with its code.
 *   `CONFLICT` is retried without the version by `setRowTier`. `NO_ROW`, a path with no note of that kind, is `NOT_FOUND`.
 * - `MIRROR_PENDING` (503): a narrowing change is committed in the object, but Convex has not taken it yet. The body
 *   carries no version, so it is not answered as `ok`: it is `{ok: false, code: "MIRROR_PENDING"}` and the caller
 *   retries. A retry of a change already made is answered `ok` at once (the object finds the tier as asked).
 * - Anything else, and an object that cannot be reached or is not ready, throws `StorageUnavailable`: ask again.
 *
 * `canWrite` is the grant's own right, judged before the object is asked: an owner or editor holding `context:write`.
 */

import { HOMES } from "../workspaceStore/api.js";
import { StorageUnavailable } from "./factory.js";

/** The object's refusals, passed through unchanged. */
const REFUSED = new Set(["CONFLICT", "FORBIDDEN", "NOT_FOUND", "INVALID", "PENDING_FULL"]);

const notAnswered = () => new StorageUnavailable("the workspace did not take the change; try again");

/**
 * @param {(change: object) => Promise<object>} controlSetAccess
 * @param {{client: object|null, home?: string|null, role: string, userId?: string|null, clientId?: string|null, canWrite: boolean, workspaceId: string, workspaceKind?: string|null, log?: (event: string, fields: object) => void}} options
 */
export function objectFirstSetAccess(controlSetAccess, { client = null, home = null, role, userId = null, clientId = null, canWrite, workspaceId, workspaceKind = null, log = () => {} }) {
  if (home !== HOMES.OBJECT) return controlSetAccess;
  return async (change) => {
    if (!canWrite) return { ok: false, code: "FORBIDDEN" };
    // A tier only: people are added one by one (`objectFirstAddGrantees`).
    if (change.grantees !== undefined) return { ok: false, code: "INVALID" };
    if (typeof client?.write?.access !== "function") throw notAnswered();
    const actor = { role, ...(userId ? { userId } : {}), ...(clientId ? { clientId } : {}) };
    let answer;
    try {
      answer = await client.write.access({
        path: change.path,
        ...(workspaceKind === "personal" || workspaceKind === "shared" ? { workspaceKind } : {}),
        ...(change.base !== undefined ? { base: change.base } : {}),
        ...(change.tier !== undefined ? { tier: change.tier } : {}),
        ...(change.kind !== undefined ? { kind: change.kind } : {}),
        ...(typeof change.expectedVersion === "number" ? { expectedVersion: change.expectedVersion } : {}),
        ...(typeof change.expectedRow === "string" ? { expectedRow: change.expectedRow } : {}),
        ...(change.saw === "team" ? { saw: "team" } : {}),
        ...(change.newOnly === true ? { newOnly: true } : {}),
        actor,
      });
    } catch (error) {
      // The error's class only: a message can quote a path, and logs never carry note names.
      log("workspace_object_access_failed", { workspaceId, error: error?.name ?? "Error" });
      throw notAnswered();
    }
    if (answer?.ok === true && Number.isFinite(answer.version)) return { ok: true, version: answer.version };
    if (answer?.code === "MIRROR_PENDING") return { ok: false, code: "MIRROR_PENDING" };
    if (answer?.ok === false && REFUSED.has(answer.code)) {
      return { ok: false, code: answer.code, ...(Number.isFinite(answer.version) ? { version: answer.version } : {}) };
    }
    // `TAKEN`, and whatever else a path that had to be free is answered.
    if (change.newOnly === true) return { ok: false, code: answer?.code ?? "FORBIDDEN" };
    if (answer?.code === "NO_ROW") return { ok: false, code: "NOT_FOUND" };
    log("workspace_object_access_undecided", { workspaceId, code: answer?.code ?? null });
    throw notAnswered();
  };
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,63}$/;

/**
 * People added to one row's list by name or address (`addRowPeople`, `set_visibility`'s `people`), written in the
 * workspace object first: `ws.write.access` with `mode: "add"`, emails as grantees and handles resolved from the
 * object's own cache of names (`workspaceStore/handleCache.js`). A handle it has not been told yet comes back as
 * `RESOLVE`; this asks the control plane once (`resolveHandles`, read only) and sends the answer with the write.
 * A handle nobody holds is `GRANTEE_NOT_FOUND` with nothing written, as the control plane answers it.
 *
 * Owner only. Refused and thrown as `objectFirstSetAccess` does; an entry that is not a plain name or address is
 * `INVALID`.
 */
export function objectFirstAddGrantees(controlAddGrantees, controlResolveHandles, { client = null, home = null, role, userId = null, clientId = null, canWrite, workspaceId, workspaceKind = null, log = () => {} }) {
  if (home !== HOMES.OBJECT) return controlAddGrantees;
  return async (change) => {
    const entries = Array.isArray(change.entries) ? change.entries : [];
    if (!canWrite || role !== "owner") return { ok: false, code: "FORBIDDEN" };
    if (entries.length === 0) return { ok: false, code: "INVALID" };
    if (typeof client?.write?.access !== "function" || typeof controlResolveHandles !== "function") throw notAnswered();
    const grantees = [];
    const handles = [];
    for (const entry of entries) {
      const handle = typeof entry?.handle === "string" ? entry.handle : null;
      const email = typeof entry?.email === "string" ? entry.email.trim() : null;
      if ((handle === null) === (email === null) || (entry.role !== "view" && entry.role !== "edit")) return { ok: false, code: "INVALID" };
      if (email !== null) {
        if (!EMAIL.test(email)) return { ok: false, code: "INVALID" };
        grantees.push({ kind: "email", id: email.toLowerCase(), role: entry.role });
      } else {
        handles.push({ handle, role: entry.role });
      }
    }
    // A member's own address names the member, who opens it as themself; anybody else's stays an address, as does one
    // the control plane did not answer for.
    if (grantees.length > 0) {
      const asked = await Promise.resolve(controlResolveHandles([], grantees.map((grantee) => grantee.id))).catch(() => null);
      const members = new Map((asked?.ok === true && Array.isArray(asked.resolved) ? asked.resolved : []).map((entry) => [entry.handle, entry.grantee]));
      for (const grantee of grantees) {
        const member = members.get(grantee.id);
        if (member?.kind === "user") Object.assign(grantee, { kind: "user", id: member.id });
      }
    }
    const actor = { role, ...(userId ? { userId } : {}), ...(clientId ? { clientId } : {}) };
    const ask = (resolved) =>
      client.write.access({
        path: change.path,
        mode: "add",
        ...(workspaceKind === "personal" || workspaceKind === "shared" ? { workspaceKind } : {}),
        ...(grantees.length > 0 ? { grantees } : {}),
        ...(handles.length > 0 ? { handles } : {}),
        ...(resolved ? { resolved } : {}),
        actor,
      });
    try {
      let answer = await ask(null);
      if (answer?.ok === false && answer.code === "RESOLVE" && Array.isArray(answer.handles)) {
        const asked = await controlResolveHandles(answer.handles);
        if (asked?.ok !== true || !Array.isArray(asked.resolved)) throw notAnswered();
        if (asked.resolved.some((entry) => entry.grantee === null)) return { ok: false, code: "GRANTEE_NOT_FOUND" };
        answer = await ask(asked.resolved.map((entry) => ({ handle: entry.handle, kind: entry.grantee.kind, id: entry.grantee.id })));
      }
      if (answer?.ok === true && Number.isFinite(answer.version)) return { ok: true, version: answer.version };
      if (answer?.code === "MIRROR_PENDING") return { ok: false, code: "MIRROR_PENDING" };
      if (answer?.ok === false && (answer.code === "FORBIDDEN" || answer.code === "INVALID")) return { ok: false, code: answer.code };
      if (answer?.code === "NO_ROW" || answer?.code === "NOT_FOUND") return { ok: false, code: "NOT_FOUND" };
      log("workspace_object_people_undecided", { workspaceId, code: answer?.code ?? null });
    } catch (error) {
      // The error's class only: a message can quote a path or a name.
      log("workspace_object_people_failed", { workspaceId, error: error?.name ?? "Error" });
    }
    throw notAnswered();
  };
}
