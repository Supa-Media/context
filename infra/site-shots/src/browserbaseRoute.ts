/**
 * POST /browse with `provider: "browserbase"`: the same steps as Cloudflare's
 * browser (./browse.ts), on this person's Browserbase browser.
 *
 *   `{ provider, owner, steps, handoff?, waitMs? }` → `{ session, ran, page }` (`handoff`
 *   says the person is being handed this browser, and asks for nothing)
 *   `/browse/close` `{ provider, owner }` → releases their browser now
 *   `/browse/release` `{ provider, owner, holder }` → lets go of the lease
 *
 * A `holder` on /browse takes the browser for that caller alone (./lease.ts):
 * while another holder has it the answer is 409 `{ busy: true }` and nothing
 * runs. A call with none runs as it always did.
 *
 * With `keep: true` the answer also carries `jar`, the person's sign-ins read
 * back out of the browser, for the gateway to seal in their vault; a `jar`
 * sent in is put into a browser this request had to start (./jar.ts). An
 * answer carries none when a jar sent in could not be put back, so a failed
 * restore never reads as a sign-out.
 *
 * `profile` is the owner's saved Browserbase profile (./browserbase.ts), made
 * by the control plane. A browser this request starts opens it, and is given
 * the jar's cookies only when the profile is new (`profileNew`) or could not
 * be opened: a profile already in use holds newer ones, among them sign-ins
 * bound to that browser, which an older copy would break. A profile
 * Browserbase no longer has is dropped for this browser, which starts from the
 * jar instead, and the answer says `profileGone` so the gateway asks for a
 * new one.
 *
 * Downloads are allowed into Browserbase's storage on every call, and a
 * `download` step takes its file from there (./download.ts). An `upload`
 * step's file goes the other way, into the session's storage, and the browser
 * sets it on the page's box itself (./upload.ts).
 *
 * A captcha left on the page after the steps is given time to clear on its
 * own, Browserbase's solver being on in every browser; the answer's
 * `captcha` says `solved` or `unsolved` (./captcha.ts). `fresh: true` drops
 * the person's running browser and starts another, a new address and
 * fingerprint, which is the gateway's last try before a captcha is handed
 * over (Tex's `gateway/agent/captchaLadder.js`).
 *
 * A run that fails is logged with a digest of the session's own Browserbase
 * log (./sessionLogs.ts), after the answer has gone (`later`): hosts, status
 * codes and counts, never the page, an address's path or what was typed.
 * A document-host 403 is part of that digest. The answer waits for it, at
 * most a second, only when the gateway sends `waitForBlock` (the Browser Use
 * fallback is on). Otherwise the 403 is written to the block log after the
 * answer, so a browse with the flag off is not slower.
 *
 * `owner` is the gateway's tag for the person (./browserbase.ts); the browser
 * is found by it, so a question that comes back after a sign-in carries on in
 * the same browser. Browserbase's own live-view link is never asked for: it
 * is a bearer link to the browser, and a person hands it on by forwarding a
 * text. They take over at `context.lc/tex/<handle>` instead, signed in, which
 * looks through ./view.ts.
 */

import { parseBrowseRequest, runSteps } from "./browse";
import { contentWaitOf, waitLog } from "./patience";
import {
  OWNER_TAG,
  PROFILE_ID,
  browserbaseConfigured,
  createSession,
  findSession,
  releaseSession,
  takeDownload,
  type BrowserbaseEnv,
} from "./browserbase";
import { MAX_DOWNLOAD_BYTES, asFile, type Downloads } from "./download";
import { attachPage, cdpPage, connectCdp } from "./cdp";
import { browserbaseUploads } from "./upload";
import { HOLD_MS, IDLE_MS, touchIdle } from "./idle";
import { LEASE_MS, RUN_LEASE_MS, claimLease, holderOf, releaseLease } from "./lease";
import { captureJar, parseJar, restoreCookies, restoreStorage, type Jar } from "./jar";
import { documentForbidden, reportFailedRun, sessionLogDigest, type FailedRun } from "./sessionLogs";
import { hostFromSteps } from "./browserUsePolicy";
import { safeRecord } from "./browserUseLedger";
import { captchaKind, invisibleCaptcha, settleCaptcha } from "./captcha";
import { pastGooglePasskey } from "./googleChallenge";
import { proxyConnectFailure } from "./pageLoad";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/**
 * A document-host 403 from the session log, written after the answer. The
 * fallback is off, so the gateway does not need the flag on this response.
 * Nothing here throws: a log Browserbase does not return is not a block.
 */
function recordDocumentBlock(env: BrowserbaseEnv, sessionId: string, started: number, fetcher: typeof fetch): Promise<void> {
  return sessionLogDigest(env, sessionId, fetcher).then(async (digest) => {
    const forbidden = documentForbidden(digest);
    if (!forbidden) return;
    await safeRecord(env, {
      kind: "call",
      provider: "browserbase",
      host: forbidden.host,
      outcome: "site_blocked",
      reason: "403",
      durationMs: Math.max(0, Date.now() - started),
    });
  }).catch(() => undefined);
}

/** Runs work after the answer has gone: the Worker's `ctx.waitUntil`. */
export type Later = (work: Promise<unknown>) => void;

export async function browseOnBrowserbase(
  env: BrowserbaseEnv,
  path: string,
  body: unknown,
  fetcher: typeof fetch = fetch,
  later: Later = (work) => void work,
): Promise<Response> {
  if (!browserbaseConfigured(env)) return json({ error: "browserbase is not configured" }, 501);
  const owner = (body as { owner?: unknown })?.owner;
  if (typeof owner !== "string" || !OWNER_TAG.test(owner)) return json({ error: "an owner is required" }, 400);
  if (path === "/browse/close") {
    const running = await findSession(env, owner, fetcher).catch(() => null);
    if (running) await releaseSession(env, running.id, fetcher).catch(() => undefined);
    return json({ closed: true });
  }
  if (path === "/browse/hold") {
    // Tex is waiting on the person: their running browser, if any, stays up
    // fifteen minutes so their reply lands on the same page (./idle.ts).
    const running = await findSession(env, owner, fetcher).catch(() => null);
    if (running === null) return json({ held: false });
    await touchIdle(env.BROWSER_IDLE, owner, HOLD_MS);
    return json({ held: true });
  }
  // One driver at a time (./lease.ts): a caller that names itself takes the
  // browser, or is told it is busy and nothing runs.
  const holder = holderOf(body);
  if (path === "/browse/release") return json({ released: holder !== null && (await releaseLease(env.BROWSER_IDLE, owner, holder)) });
  const parsed = parseBrowseRequest({ steps: (body as { steps?: unknown })?.steps });
  if (parsed === null) return json({ error: "those steps could not be read" }, 400);
  if (holder === null) return await runRetryingProxy(env, owner, body, parsed, fetcher, later);
  const claimed = await claimLease(env.BROWSER_IDLE, owner, holder, RUN_LEASE_MS);
  if (claimed.busy) {
    console.log(JSON.stringify({ event: "site_shots_browse_busy" }));
    return json({ busy: true, error: "another question is using this browser", retryMs: claimed.leftMs }, 409);
  }
  try {
    return await runRetryingProxy(env, owner, body, parsed, fetcher, later);
  } finally {
    // Ninety seconds past this step, so a holder that died or disconnected frees it soon.
    await claimLease(env.BROWSER_IDLE, owner, holder, LEASE_MS);
  }
}

/**
 * The residential proxy sometimes fails to connect at all (`net::ERR_TUNNEL_CONNECTION_FAILED`, 30 of 66 refused
 * browses in the 30 days to 2026-11-29). That is our network, not the site, so the model is never handed it: when the
 * call opened with a `goto` that died that way, the call runs once more on a new browser without the proxy (same
 * profile and jar), and the answer says `proxy: "direct"`. Only an opening `goto`: steps before a later one ran on the
 * old page, which a new browser does not have.
 */
async function runRetryingProxy(
  env: BrowserbaseEnv,
  owner: string,
  body: unknown,
  parsed: NonNullable<ReturnType<typeof parseBrowseRequest>>,
  fetcher: typeof fetch,
  later: Later,
): Promise<Response> {
  const first = await runOnBrowserbase(env, owner, body, parsed, fetcher, later);
  if (first.status !== 200 || env.BROWSERBASE_PROXIES === "off" || parsed.steps[0]?.do !== "goto") return first;
  const answer = (await first.clone().json().catch(() => null)) as { ran?: Array<{ do?: string; ok?: boolean; reason?: unknown }> } | null;
  const opened = answer?.ran?.[0];
  if (opened?.do !== "goto" || opened.ok !== false || !proxyConnectFailure(opened.reason)) return first;
  console.log(JSON.stringify({ event: "site_shots_browserbase_proxy", from: "managed", to: "direct" }));
  return await runOnBrowserbase(env, owner, { ...(body as object), fresh: true }, parsed, fetcher, later, true);
}

async function runOnBrowserbase(
  env: BrowserbaseEnv,
  owner: string,
  body: unknown,
  parsed: NonNullable<ReturnType<typeof parseBrowseRequest>>,
  fetcher: typeof fetch,
  later: Later,
  direct = false,
): Promise<Response> {
  const keep = (body as { keep?: unknown })?.keep === true;
  const startOver = (body as { fresh?: unknown })?.fresh === true;
  const handingOver = (body as { handoff?: unknown })?.handoff === true;
  const held: Jar | null = keep ? parseJar((body as { jar?: unknown })?.jar) : null;
  const asked = (body as { profile?: unknown })?.profile;
  const profile = typeof asked === "string" && PROFILE_ID.test(asked) ? asked : null;
  const profileNew = (body as { profileNew?: unknown })?.profileNew === true;
  let profileGone = false;
  const started = Date.now();
  const steps = parsed.steps.map((s) => s.do);
  const failed = (session: string, stage: FailedRun["stage"], ran?: FailedRun["ran"]) =>
    later(reportFailedRun(env, { session, stage, steps, ...(ran ? { ran } : {}), ms: Date.now() - started }, fetcher).catch(() => undefined));
  // In use: it lives five more minutes from now, or fifteen when it is being
  // handed to the person. Before the lookup, so a release already under way
  // finishes first and this finds no browser, rather than one being released
  // under it (./idle.ts).
  await touchIdle(env.BROWSER_IDLE, owner, handingOver ? HOLD_MS : IDLE_MS);
  let session;
  let fresh = false;
  try {
    session = await findSession(env, owner, fetcher);
    // A fresh browser: the running one is let go first, so the new one is
    // the only one this person has and the next question finds it.
    if (session !== null && startOver) {
      await releaseSession(env, session.id, fetcher).catch(() => undefined);
      session = null;
    }
    if (session === null) {
      try {
        session = await createSession(env, owner, fetcher, profile, direct);
      } catch (error) {
        // Billing and too many browsers refuse any browser alike; anything
        // else with a profile asked for is taken as the profile gone.
        if (profile === null || /^browserbase (402|429|5\d\d)$/.test(error instanceof Error ? error.message : "")) throw error;
        profileGone = true;
        session = await createSession(env, owner, fetcher, null, direct);
      }
      fresh = true;
    }
  } catch (error) {
    const status = /^browserbase (\d{3})$/.exec(error instanceof Error ? error.message : "")?.[1] ?? null;
    // The status only: never the vendor's body, which can name the account.
    console.log(JSON.stringify({ event: "site_shots_browserbase_refused", status }));
    // 402 is billing and 503 is capacity. Neither is a site block. A 403 from
    // this call is Browserbase refusing a tier, which createSession already
    // retried; if it still throws, it is the vendor, not the page.
    const vendor = status === "402" || status === "403" || status === "503";
    await safeRecord(env, {
      kind: "call",
      provider: "browserbase",
      host: hostFromSteps(parsed.steps),
      outcome: vendor ? "vendor_refused" : "error",
      durationMs: Date.now() - started,
    });
    // 402: Browserbase will not start a browser until its bill is paid. The
    // gateway takes Cloudflare's browser for this question rather than failing.
    if (status === "402") return json({ error: "browserbase refused: payment required" }, 402);
    return json({ error: "no browser is free right now; try again in a minute" }, 503);
  }
  let cdp;
  try {
    cdp = await connectCdp(session.connectUrl, fetcher);
  } catch {
    failed(session.id, "connect");
    return json({ session: session.id, error: "that browser has closed" }, 410);
  }
  try {
    const attached = await attachPage(cdp);
    // Whether the jar may be read back out: not after a restore that failed.
    let restored = true;
    if (held !== null) {
      try {
        // A browser already running, or one opened on a profile in use, holds
        // newer cookies than the jar; only a browser starting empty is given them.
        if (fresh && (profile === null || profileNew || profileGone)) await restoreCookies(cdp, held);
        await restoreStorage(attached, held);
      } catch {
        restored = false;
      }
    }
    // Every file the browser downloads goes to Browserbase's storage for this
    // session, where a download step takes it (./download.ts). Only "downloads"
    // syncs there, the vendor's own folder name.
    let begun = 0;
    cdp.on?.("Browser.downloadWillBegin", () => {
      begun += 1;
    });
    await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: "downloads", eventsEnabled: true }).catch(() => undefined);
    const downloads: Downloads = {
      began: () => begun,
      async take(since, waitMs) {
        const got = await takeDownload(env, session.id, since, waitMs, MAX_DOWNLOAD_BYTES, fetcher);
        return got === null || "refused" in got ? got : asFile(got);
      },
    };
    const page = await cdpPage(cdp, attached);
    // A file goes in as the browser's own, through Browserbase's uploads (./upload.ts).
    const uploads = browserbaseUploads(env, session.id, fetcher);
    // A blank page is waited for as long as the gateway says this turn may (./patience.ts).
    let result = await runSteps(page, parsed.steps, { downloads, uploads, waitMs: contentWaitOf(body) });
    // The session log is what shows a document-host 403. The answer waits for
    // it only when the gateway will use it to retry (`waitForBlock`), and then
    // for at most a second. With the fallback off, the log is read after the
    // answer (`later`), so this browse is not slower than it was.
    const waitForBlock = (body as { waitForBlock?: unknown }).waitForBlock === true;
    const logsReady = waitForBlock ? sessionLogDigest(env, session.id, fetcher, 1_000).catch(() => null) : null;
    // Not while the person is being handed the browser: it is theirs then.
    const captcha = handingOver ? null : await settleCaptcha(attached.evaluate, { solver: attached.solver ?? null });
    if (captcha === "solved") result = { ...result, page: (await runSteps(page, [{ do: "read" }])).page };
    // A captcha that shows nothing can still turn a Register press away: the gateway is told it is there.
    const hidden = handingOver || captcha !== null ? false : await invisibleCaptcha(attached.evaluate);
    // Google's passkey step: "Try another way", then the password way (./googleChallenge.ts).
    const google = handingOver ? null : await pastGooglePasskey(attached);
    if (google !== null && google.pressed.length > 0) {
      const again = parsed.steps.at(-1)?.do === "look" ? "look" : "read";
      result = { ...result, page: (await runSteps(page, [{ do: again }])).page };
    }
    const jar = keep && restored ? await captureJar(cdp, attached).catch(() => null) : null;
    const forbidden = logsReady === null ? null : documentForbidden(await logsReady);
    if (!waitForBlock) later(recordDocumentBlock(env, session.id, started, fetcher));
    const kind = captcha === "unsolved" ? await captchaKind(attached.evaluate) : null;
    const ok = result.ran.every((r) => r.ok);
    // Step kinds and timing only, as for Cloudflare's browser.
    console.log(JSON.stringify({ event: "site_shots_browse", provider: "browserbase", steps, ok, ms: Date.now() - started, ...waitLog(result.page) }));
    if (!ok) failed(session.id, "steps", result.ran.map((r) => ({ do: r.do, ok: r.ok, ...(r.reason && !r.ok ? { reason: r.reason.slice(0, 200) } : {}) })));
    return json({
      provider: "browserbase",
      session: session.id,
      ...result,
      ms: Date.now() - started,
      ...(captcha !== null ? { captcha } : {}),
      ...(kind !== null ? { captchaKind: kind } : {}),
      ...(forbidden ? { blocked: forbidden } : {}),
      ...(hidden ? { invisibleCaptcha: true } : {}),
      ...(jar !== null ? { jar } : {}),
      ...(profileGone ? { profileGone: true } : {}),
      ...(direct ? { proxy: "direct" } : {}),
    });
  } catch {
    failed(session.id, "run");
    return json({ session: session.id, error: "the browser could not do that" }, 502);
  } finally {
    cdp.close();
  }
}
