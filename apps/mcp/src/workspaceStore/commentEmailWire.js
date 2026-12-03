/**
 * The comment email digest, put together for one workspace object (`workspaceStore.js`): its tables
 * (`commentEmail.js`), the sender (`commentEmailRun.js`) handing each email to the control plane, and the alarm's hooks.
 * Nothing here throws into the object's alarm or into a save: a digest that cannot run waits for the next wake.
 */

import { createControlPlane } from "../controlPlane/index.js";
import { commentEmailRows } from "./commentEmail.js";
import { commentEmailWatch } from "./commentEmailRun.js";
import { readEmailLink } from "./commentEmailLinks.js";
import { personSees } from "./commentReach.js";

const originOf = (value) => (typeof value === "string" && value.startsWith("https://") ? value.trim().replace(/\/+$/, "") : null);

/**
 * @param {any} store the object's store (`rows`, `objects`, `members`, `access`, `sql`, `commentPings`)
 * @param {any} env
 * @param {{arm: () => void, waitUntil?: (promise: Promise<unknown>) => void, now?: () => number, send?: Function|null, zoneOf?: Function|null, sees?: Function|null}} deps
 *   `send`, `zoneOf` and `sees` stand in for the control plane and the permission check in tests only.
 */
export function commentEmailFor(store, env, { arm, waitUntil = () => {}, now = Date.now, send = null, zoneOf = null, sees = null }) {
  const rows = commentEmailRows(store.sql, { now });
  const log = (event, fields) => console.log(JSON.stringify({ event, ...fields }));
  const sendMail =
    send ??
    (async (userId, mail) => {
      const workspaceId = store.rows.workspaceId();
      if (workspaceId === null) return null;
      const sent = createControlPlane(env).commentEmail(workspaceId, { userId, ...mail });
      waitUntil(sent.catch(() => null));
      const result = await sent;
      if (result?.ok !== true) log("comment_email_not_sent", { workspaceId, reason: String(result?.reason ?? "unknown").slice(0, 40) });
      return result;
    });
  const watch = commentEmailWatch(store, {
    email: rows,
    pings: store.commentPings,
    sees: sees ?? ((userId, path) => personSees(store, userId, path, now())),
    send: sendMail,
    // The account's own zone (`/gateway/comments/email` with no email), for a person who set none here.
    zoneOf:
      zoneOf ??
      (async (userId) => {
        const workspaceId = store.rows.workspaceId();
        return workspaceId === null ? null : ((await createControlPlane(env).commentEmail(workspaceId, { userId }))?.timeZone ?? null);
      }),
    secret: typeof env?.GATEWAY_SECRET === "string" ? env.GATEWAY_SECRET : "",
    gatewayOrigin: originOf(env?.PUBLIC_ORIGIN),
    appOrigin: originOf(env?.APP_ORIGIN),
    slug: () => {
      const identity = store.members?.getMeta?.("identity");
      return typeof identity?.slug === "string" ? identity.slug : null;
    },
    now,
  });
  return {
    rows,
    /** Re-arm the object's one alarm, after the call that asked has finished (never inside the object's start). */
    arm() {
      queueMicrotask(() => {
        try {
          arm();
        } catch {
          // The next alarm or write arms it again.
        }
      });
    },
    wake() {
      try {
        return watch.wake();
      } catch {
        return null;
      }
    },
    /** Send what is owed now, if anything is; resolves how many emails went. */
    async runDue() {
      try {
        const due = watch.wake();
        return due !== null && due <= now() ? await watch.run() : 0;
      } catch (error) {
        log("comment_email_failed", { reason: String(error?.name ?? "Error").slice(0, 64) });
        return 0;
      }
    },
    /** A one-tap link's payload, when this gateway signed it for this workspace; null otherwise. */
    async verifyLink(token) {
      const payload = await readEmailLink(typeof env?.GATEWAY_SECRET === "string" ? env.GATEWAY_SECRET : "", token);
      return payload !== null && payload.w === store.rows.workspaceId() ? payload : null;
    },
  };
}
