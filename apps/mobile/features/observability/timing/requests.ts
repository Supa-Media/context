import { getFunctionName } from "convex/server";
import { MAIL_ACT_NAMES, appCallOf } from "@context/shared/src/appCalls.cjs";
import { noteTiming, now, type TimingEnd } from "./queue";

/**
 * Times what the app asks of a server, in the two places every ask goes through, so no screen or data hook says
 * anything about timing: the page's `fetch` for the gateway, and the Convex client for the control plane.
 *
 * Neither changes a call. The caller gets the very promise the call made; the clock is read beside it.
 */

const TIMED = Symbol.for("context.timed");
type Marked = { [TIMED]?: true };

/** The names `body` can add to a route: which act on Agent Mail, or a save of a note open in the editor. */
function named(route: string, body: unknown): string {
  if (typeof body !== "string") return route;
  if (route === "files/mail") {
    // The act is the body's own key, first or straight after the workspace's id; words typed by a person are values.
    const act = /^\{(?:"workspaceId":"[^"\\]*",)?"([A-Za-z]+)":/.exec(body)?.[1];
    return act !== undefined && MAIL_ACT_NAMES.includes(act) ? `${route}:${act}` : route;
  }
  // A quote inside a value is escaped, so this can only be the key.
  if (route === "collaboration" && /[,{]"(?:update|replacement)":/.test(body)) return `${route}:save`;
  return route;
}

/** A request's fixed name, or null when it is not one of the gateway's calls the app makes. */
export function callName(input: unknown, init: { body?: unknown } | undefined, gateway: string): string | null {
  try {
    const address = typeof input === "string" ? input : input instanceof URL ? input.href : (input as { url?: unknown }).url;
    if (typeof address !== "string" || !address.startsWith(`${gateway}/`)) return null;
    const route = appCallOf(new URL(address).pathname);
    return route === null ? null : named(route, init?.body);
  } catch {
    return null;
  }
}

/** From here on, every gateway call is timed from being sent to its answer starting to arrive. */
export function timeRequests(endpoint: string, scope: { fetch?: typeof fetch } = globalThis): void {
  const inner = scope.fetch as (typeof fetch & Marked) | undefined;
  if (typeof inner !== "function" || inner[TIMED]) return;
  let gateway: string;
  try {
    gateway = new URL(endpoint).origin;
  } catch {
    return;
  }
  const timed: typeof fetch & Marked = (input: RequestInfo | URL, init?: RequestInit) => {
    const name = callName(input, init, gateway);
    const answer = inner.call(globalThis, input as RequestInfo, init);
    if (name === null) return answer;
    const at = now();
    const done = (end: TimingEnd) => noteTiming({ kind: "call", name, end }, at);
    answer.then(
      (response) => done(response.status < 400 ? "ok" : "failed"),
      () => done(init?.signal?.aborted ? "stopped" : "failed"),
    );
    return answer;
  };
  timed[TIMED] = true;
  scope.fetch = timed;
}

/** The two calls of the Convex client this times; a subscription has no end, so what it holds up is seen as a wait. */
interface Client {
  mutation: (reference: never, ...rest: never[]) => Promise<unknown>;
  action: (reference: never, ...rest: never[]) => Promise<unknown>;
}

/** From here on, every mutation and action `client` runs is timed, under the function's own name in our code. */
export function timeConvex(client: object | undefined): void {
  const target = client as (Client & Marked) | undefined;
  if (!target || target[TIMED] || typeof target.mutation !== "function" || typeof target.action !== "function") return;
  target[TIMED] = true;
  for (const kind of ["mutation", "action"] as const) {
    const inner = target[kind].bind(target);
    target[kind] = (reference, ...rest) => {
      const at = now();
      const answer = inner(reference, ...rest);
      const done = (end: TimingEnd) => {
        try {
          noteTiming({ kind: "convex", name: getFunctionName(reference), end }, at);
        } catch {
          // A reference with no name is not timed.
        }
      };
      answer.then(() => done("ok"), () => done("failed"));
      return answer;
    };
  }
}
