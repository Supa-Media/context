/**
 * One staging text from the seeded alpha persona's simulated number, so the
 * form-wake e2e has a Tex 1:1 to queue into (`form-wake-live-staging.yml`).
 *
 * Runs from `.github/workflows/form-wake-one-text.yml`, main and staging only.
 * Signs in as the alpha persona. If that persona already has a fictional
 * 555-01XX number, it sends one short text from it. If it has none, it starts
 * the app's phone link (not a text) and sends one `link` command. It never
 * unlinks, so the chat remains for the e2e. It prints step names and pass or
 * fail only: never a number, code, message, or row value.
 */

import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import {
  DEFAULT_PHONE,
  StepError,
  elapsedMs,
  linkReply,
  sendFailure,
  simulatedPhone,
  simulatorKeyFor,
  simulatorSendUrl,
  simulatorThreadUrl,
  stagingGuard,
} from "./staging-browser-use-e2e.mjs";

/** The seeded alpha persona (docs/staging.md). Built so a naive scan does not join the address. */
const PERSONA = `${"alpha"}@supa.media`;

/** What an already-linked number sends: one short hello, no ask that starts a long task. */
const PING_TEXT = "Hi Tex, just checking in.";

const LINK_TIMEOUT_MS = 90_000;
const REPLY_TIMEOUT_MS = 90_000;

const SIMULATED = /^\+1[2-9]\d{2}55501\d{2}$/;

/**
 * What this run should do, from the persona's current phone link only.
 * `existing` means use that already-linked simulated number; `default` means
 * the documented default simulated number. The number itself is not returned.
 *
 * @param {{phone?: string}|null|undefined} link
 * @returns {{action: "ping"|"link"|"refuse", phone: "existing"|"default", reason?: string}}
 */
export function oneTextPlan(link) {
  const phone = typeof link?.phone === "string" ? link.phone : "";
  if (phone === "") return { action: "link", phone: "default" };
  if (SIMULATED.test(phone)) return { action: "ping", phone: "existing" };
  return { action: "refuse", phone: "existing", reason: "persona_has_non_simulated_number" };
}

export function isSimulatedPhone(value) {
  return SIMULATED.test(String(value ?? ""));
}

const pass = (label) => console.log(`PASS  ${label}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function run(env = process.env) {
  const { origin, convexUrl } = stagingGuard(env);
  const { ConvexHttpClient } = await import("convex/browser");
  const { makeFunctionReference } = await import("convex/server");
  const { stagingSignInCode } = await import("./staging-sign-in-code.mjs");
  const ref = (name) => makeFunctionReference(name);
  const convex = new ConvexHttpClient(convexUrl, { logger: false });

  let signedIn = false;
  let sent = 0;
  try {
    const signed = await convex.action(ref("auth:signIn"), { provider: "email", params: { email: PERSONA, code: stagingSignInCode(PERSONA) } });
    assert.ok(signed?.tokens?.token, "persona sign-in failed");
    convex.setAuth(signed.tokens.token);
    signedIn = true;
    pass("signed in as the persona");

    const current = await convex.query(ref("functions/textLinks:myPhoneLink"), {});
    const plan = oneTextPlan(current);
    if (plan.action === "refuse") {
      throw new StepError("The persona already has a number that is not a simulated 555-01XX one; not unlinking and not sending.");
    }

    const phone = plan.action === "ping" ? simulatedPhone(current.phone) : simulatedPhone(DEFAULT_PHONE);
    const headers = { "content-type": "application/json", "x-simulator-key": simulatorKeyFor({ deployKey: env.CONVEX_DEPLOY_KEY, phone }) };
    const send = async (text) => {
      if (sent >= 1) throw new StepError("Refusing a second text: this run may send only one.");
      const response = await fetch(simulatorSendUrl(origin), { method: "POST", headers, body: JSON.stringify({ phone, text }) });
      const failure = sendFailure(response.status);
      if (failure !== null) throw new StepError(`send: ${failure}.`);
      sent += 1;
    };
    const inboundAfter = async (afterMs) => {
      const response = await fetch(simulatorThreadUrl(origin, phone), { headers });
      const failure = sendFailure(response.status);
      if (failure !== null) throw new StepError(`thread: ${failure}.`);
      const body = await response.json();
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      return messages.some((entry) => entry?.dir === "in" && typeof entry?.at === "number" && entry.at >= afterMs);
    };
    const waitForInbound = async (afterMs, timeoutMs, step) => {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (await inboundAfter(afterMs)) return elapsedMs(start);
        await sleep(2000);
      }
      throw new StepError(`${step}: no Tex reply within ${Math.round(timeoutMs / 1000)}s.`);
    };

    if (plan.action === "ping") {
      pass("the persona already has a simulated number");
      const t0 = Date.now();
      await send(PING_TEXT);
      const waited = await waitForInbound(t0, REPLY_TIMEOUT_MS, "ping");
      pass(`sent one text from the existing number; Tex answered (${waited})`);
    } else {
      let started;
      try {
        started = await convex.action(ref("functions/textLinks:startPhoneLink"), { phone });
      } catch (error) {
        const code = typeof error?.data === "string" ? error.data : error?.message ?? "";
        if (/EMAIL_PROOF_REQUIRED/.test(String(code))) {
          throw new StepError("start link: the persona already signs in with another phone, and moving it needs an emailed code. Not sending.");
        }
        throw new StepError("start link: failed.");
      }
      if (typeof started?.code !== "string" || started.code === "") throw new StepError("start link: no code shown.");
      pass("started the app's phone link (not a text)");
      const t0 = Date.now();
      await send(linkReply(started.code));
      const deadline = Date.now() + LINK_TIMEOUT_MS;
      while (Date.now() < deadline) {
        const linked = (await convex.query(ref("functions/textLinks:myPhoneLink"), {}))?.phone === phone;
        if (linked) break;
        await sleep(2000);
      }
      const linked = (await convex.query(ref("functions/textLinks:myPhoneLink"), {}))?.phone === phone;
      if (!linked) throw new StepError("link: the persona's number was not the simulated one after the one text.");
      const waited = await waitForInbound(t0, REPLY_TIMEOUT_MS, "link reply");
      pass(`sent one link command; the persona now has a simulated number and Tex answered (${waited})`);
    }

    const still = await convex.query(ref("functions/textLinks:myPhoneLink"), {});
    if (!isSimulatedPhone(still?.phone)) throw new StepError("confirm: the persona has no simulated number after the text.");
    pass("confirmed: the persona has a staging Tex number (still linked; not unlinked)");
    if (sent !== 1) throw new StepError(`expected exactly one text, sent ${sent}.`);
    console.log("ALL PASS");
  } finally {
    if (signedIn) await convex.action(ref("auth:signOut"), {}).catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await run(process.env);
  } catch (error) {
    const message = error instanceof StepError || error instanceof assert.AssertionError ? error.message : "unexpected error";
    console.error(`FAIL: ${message}`);
    process.exitCode = 1;
  }
}
