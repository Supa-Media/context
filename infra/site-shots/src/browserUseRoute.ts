/**
 * POST /browse with `provider: "browser-use"`.
 *
 * The gateway sends this only after a site block, and only when
 * `browsers.browserUseFallback` is on. This Worker does not decide that.
 * It does enforce the caps, and it stops the session itself: closing the
 * CDP socket is not a stop.
 *
 * `profile` is the owner's saved Browser Use profile, made by the control
 * plane, and every browser of that owner opens it: it keeps sign-ins the jar
 * cannot (a Google sign-in bound to the browser's own key). The sealed jar is
 * restored only onto a browser with no profile, a new one (`profileNew`) as
 * its browser starts, or one Browser Use no longer has, which the answer names
 * (`profileGone`) so the gateway asks for a new one. A Browserbase profile id
 * is never sent.
 *
 * Each owner's browser has a generation (`./browserUseLedger.ts`), which "sign
 * Tex out" raises (`/browse/retire`). A call names the one its sign-ins were
 * read under, and runs only in that one.
 *
 * Browserbase's upload and download storage is not used here. A download or
 * upload step runs on the page alone, and fails honestly when that is not enough.
 *
 * The vendor live-view URL is never read and never returned. The person's
 * own view (`./view.ts`) attaches to the CDP url kept in the ledger.
 */

import { parseBrowseRequest, runSteps } from "./browse";
import { contentWaitOf } from "./patience";
import { attachPage, cdpPage, connectCdp } from "./cdp";
import { captureJar, parseJar, restoreCookies, restoreStorage } from "./jar";
import { invisibleCaptcha, captchaKind, settleCaptcha } from "./captcha";
import { pastGooglePasskey } from "./googleChallenge";
import { HOLD_MS, IDLE_MS, touchIdle } from "./idle";
import { LEASE_MS, RUN_LEASE_MS, claimLease, holderOf, releaseLease } from "./lease";
import { OWNER_TAG, PROFILE_ID } from "./owner";
import { onlyLooks, paymentOf, typesCard } from "./payment";
import { proxyConnectFailure } from "./pageLoad";
import { capRefusal, effectiveCaps, hostFromSteps, type BrowseOutcome, type BlockReason } from "./browserUsePolicy";
import { PROFILE_GONE, VENDOR_REASONS, browserUseConfigured, createBrowser, creditBalanceUsd, disableBrowserProxy, sessionSpend, stopBrowser, type BrowserUseKey, type BrowserUseSession } from "./browserUse";
import { ledgerStub, safeRecord, type LedgerEnv, type OwnedSession } from "./browserUseLedger";

/** What `createBrowser` throws that may leave this Worker: its own fixed words, a status and a documented reason code (`VENDOR_REASONS`). */
const CREATE_FAILURE = new RegExp(`^browser-use (?:\\d{3}(?: (?:${VENDOR_REASONS.join("|")}))?|gave no session (?:no_id|cdp_null|cdp_host|cdp_ws|cdp_other)|call refused)$`);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export interface BrowserUseEnv extends BrowserUseKey, LedgerEnv {
  BROWSER_IDLE?: Parameters<typeof touchIdle>[0];
}

export interface DriveResult {
  ran: Array<{ do: string; ok: boolean; reason?: string }>;
  page: { url?: string } | null;
  captcha: "solved" | "unsolved" | null;
  captchaKind: "wall" | "widget" | null;
  invisibleCaptcha: boolean;
  jar: unknown;
}

/** Drive one session over CDP. Tests replace this; production uses `driveOnCdp`. */
export type Drive = (session: BrowserUseSession, body: unknown, fetcher: typeof fetch, options?: DriveOptions) => Promise<DriveResult>;

/** `restoreJar: false` on a browser whose saved profile already holds newer sign-ins than the jar. */
export interface DriveOptions {
  restoreJar?: boolean;
}

async function driveOnCdp(session: BrowserUseSession, body: unknown, fetcher: typeof fetch, options: DriveOptions = {}): Promise<DriveResult> {
  const parsed = parseBrowseRequest({ steps: (body as { steps?: unknown })?.steps });
  if (parsed === null) throw new Error("steps");
  const cdp = await connectCdp(session.cdpUrl, fetcher);
  try {
    const attached = await attachPage(cdp);
    const held = (body as { keep?: unknown })?.keep === true ? parseJar((body as { jar?: unknown })?.jar) : null;
    // Cookies and IndexedDB from the sealed jar, unless the browser's saved
    // profile holds newer ones. A Google sign-in bound to the device that
    // created it will not transfer with the jar; the profile keeps it.
    let restored = true;
    if (held !== null && options.restoreJar !== false) {
      try {
        await restoreCookies(cdp, held);
        await restoreStorage(attached, held);
      } catch {
        restored = false;
      }
    }
    const page = await cdpPage(cdp, attached);
    const handingOver = (body as { handoff?: unknown })?.handoff === true;
    let result = await runSteps(page, parsed.steps, { waitMs: contentWaitOf(body) });
    const captcha = handingOver ? null : await settleCaptcha(attached.evaluate, { solver: attached.solver ?? null });
    if (captcha === "solved") result = { ...result, page: (await runSteps(page, [{ do: "read" }])).page };
    const kind = captcha === "unsolved" ? await captchaKind(attached.evaluate) : null;
    const hidden = handingOver || captcha !== null ? false : await invisibleCaptcha(attached.evaluate);
    const google = handingOver ? null : await pastGooglePasskey(attached);
    if (google !== null && google.pressed.length > 0) {
      const again = parsed.steps.at(-1)?.do === "look" ? "look" : "read";
      result = { ...result, page: (await runSteps(page, [{ do: again }])).page };
    }
    const jar = (body as { keep?: unknown })?.keep === true && restored ? await captureJar(cdp, attached).catch(() => null) : null;
    return { ran: result.ran, page: result.page, captcha, captchaKind: kind, invisibleCaptcha: hidden, jar };
  } finally {
    // The socket closing is not the cloud stop. The caller stops the session.
    cdp.close();
  }
}

function outcomeOf(result: DriveResult): { outcome: BrowseOutcome; reason?: BlockReason } {
  if (result.captcha === "unsolved" && result.captchaKind === "wall") return { outcome: "site_blocked", reason: "interstitial" };
  if (result.captcha === "unsolved") return { outcome: "site_blocked", reason: "captcha" };
  if (result.ran.some((step) => !step.ok)) return { outcome: "error" };
  return { outcome: "ok" };
}

/**
 * Stop the session, charge what it cost, and write the call row. Returns
 * false when the stop itself failed, so the caller keeps the session for
 * the idle alarm to try again. Cost is the browser object's `browserCost`
 * plus `proxyCost`, or the drop in the account balance when those are still
 * zero. When neither can be read, the charge is the minutes open at $0.06
 * an hour plus $0.01, so the cap still binds. A zero that was read stays zero.
 */
export async function endBrowserUseSession(env: BrowserUseEnv, session: OwnedSession, fetcher: typeof fetch = fetch, balanceBefore: number | null = null): Promise<boolean> {
  if (session.charged) return true;
  try {
    await stopBrowser(env, session.id, fetcher);
  } catch {
    console.log(JSON.stringify({ event: "site_shots_browser_use_stop_failed" }));
    return false;
  }
  const elapsed = Math.max(0, Date.now() - session.started);
  const cost = await sessionSpend(env, session.id, balanceBefore, elapsed, fetcher);
  const usd = cost.totalUsd;
  if (cost.estimated) console.log(JSON.stringify({ event: "site_shots_browser_use_cost_estimated", usd }));
  const stub = ledgerStub(env);
  try {
    if (usd > 0) await stub?.addSpend(usd, session.caps);
  } catch {
    console.log(JSON.stringify({ event: "site_shots_browser_use_spend_failed" }));
  }
  await safeRecord(env, {
    kind: "call",
    provider: "browser-use",
    host: session.host,
    outcome: session.outcome,
    ...(session.reason ? { reason: session.reason } : {}),
    durationMs: Math.max(0, Date.now() - session.started),
    ...(cost ? { costUsd: cost.totalUsd, proxyMb: cost.proxyMb, bytes: cost.bytes } : {}),
    ...(session.proxy === "managed" || session.proxy === "direct" ? { proxy: session.proxy } : {}),
  });
  return true;
}

async function releaseOwned(env: BrowserUseEnv, owner: string, fetcher: typeof fetch): Promise<boolean> {
  const stub = ledgerStub(env);
  if (!stub) return true;
  const session = await stub.recall(owner).catch(() => null);
  if (!session) return true;
  const ended = await endBrowserUseSession(env, session, fetcher);
  if (!ended) return false;
  await stub.forget(owner, session.id).catch(() => undefined);
  return true;
}

/** The generation a call names; one that names none is of the first. */
function generationOf(body: unknown): number {
  const generation = (body as { generation?: unknown })?.generation;
  return Number.isSafeInteger(generation) && (generation as number) > 0 ? (generation as number) : 0;
}

/** Said to a call of an earlier generation. Nothing ran, or nothing of what ran is kept or handed back. */
const retiredAnswer = () => json({ retired: true, error: "this browser was signed out" }, 409);

/**
 * "Sign Tex out": the next generation starts first, so it holds whether or not the vendor then stops the browser. `closed`
 * is false when one may still be up; it is never driven again, and the owner's next call stops it before anything else.
 */
async function retireOwned(env: BrowserUseEnv, owner: string, fetcher: typeof fetch): Promise<Response> {
  const next = await ledgerStub(env)?.retire(owner).catch(() => null);
  if (!next) return json({ error: "the generation could not be read" }, 503);
  const stopped = next.starting === null || (await stopBrowser(env, next.starting, fetcher).then(() => true, () => false));
  const closed = (await releaseOwned(env, owner, fetcher).catch(() => false)) && stopped;
  return json({ generation: next.generation, at: next.at, closed });
}

/** Idle and sign-out call this. A missing session is not an error. */
export async function releaseOwnedBrowserUse(env: BrowserUseEnv, owner: string, fetcher: typeof fetch = fetch): Promise<void> {
  await releaseOwned(env, owner, fetcher);
}

/**
 * Whether this session has had a cleared run. A record written before
 * `cleared` existed is judged by its last outcome, which was the only signal.
 */
function hadCleared(session: OwnedSession | null): boolean {
  if (!session) return false;
  if (typeof session.cleared === "boolean") return session.cleared;
  return session.outcome === "ok";
}

/**
 * Whether the owner has a Browser Use browser the person's view would show,
 * from the ledger alone: no vendor call, no connect, no release, no touch.
 */
export async function browserUseRunning(env: BrowserUseEnv, owner: string): Promise<boolean> {
  const session = await ledgerStub(env)?.recall(owner).catch(() => null);
  return !!session && !session.charged && !session.retired && hadCleared(session);
}

/**
 * The CDP url of the owner's Browser Use browser, for the person's own view,
 * when that browser is the one the question moved to. A session that has
 * never cleared is released here, so a missed close does not show the trial.
 * One that has cleared stays, even when the last call failed or met a captcha.
 * The url never leaves this Worker.
 */
export async function browserUseCdp(env: BrowserUseEnv, owner: string, fetcher: typeof fetch = fetch): Promise<string | null> {
  const session = await ledgerStub(env)?.recall(owner).catch(() => null);
  if (!session || session.charged) return null;
  if (session.retired || !hadCleared(session)) {
    await releaseOwned(env, owner, fetcher);
    return null;
  }
  return session.cdpUrl;
}

export async function browseOnBrowserUse(
  env: BrowserUseEnv,
  path: string,
  body: unknown,
  fetcher: typeof fetch = fetch,
  drive: Drive = driveOnCdp,
): Promise<Response> {
  if (!browserUseConfigured(env)) return json({ error: "browser-use is not configured" }, 501);
  const owner = (body as { owner?: unknown })?.owner;
  if (typeof owner !== "string" || !OWNER_TAG.test(owner)) return json({ error: "an owner is required" }, 400);
  if (path === "/browse/close") {
    await releaseOwned(env, owner, fetcher);
    return json({ closed: true });
  }
  if (path === "/browse/retire") return await retireOwned(env, owner, fetcher);
  if (path === "/browse/generation") {
    const now = await ledgerStub(env)?.generation(owner).catch(() => null);
    return now ? json({ generation: now.generation, at: now.at }) : json({ error: "the generation could not be read" }, 503);
  }
  if (path === "/browse/hold") {
    const running = await ledgerStub(env)?.recall(owner).catch(() => null);
    if (!running || running.charged || running.retired) return json({ held: false });
    await touchIdle(env.BROWSER_IDLE, owner, HOLD_MS);
    return json({ held: true });
  }
  // One driver at a time, as on Browserbase (./lease.ts): now that Browser Use can be the main browser, a job and a
  // text can reach the same person's browser at once.
  const holder = holderOf(body);
  if (path === "/browse/release") return json({ released: holder !== null && (await releaseLease(env.BROWSER_IDLE, owner, holder)) });
  if (path !== "/browse") return new Response(null, { status: 404 });
  const parsed = parseBrowseRequest({ steps: (body as { steps?: unknown })?.steps });
  if (parsed === null) return json({ error: "those steps could not be read" }, 400);
  const payment = paymentOf(body);
  if (payment === undefined) return json({ error: "that payment id could not be read" }, 400);
  const run = async () => (await settlePayment(env, owner, payment, parsed.steps, fetcher)) ?? (await runOnBrowserUse(env, owner, body, parsed, fetcher, drive));
  if (holder === null) return await run();
  const claimed = await claimLease(env.BROWSER_IDLE, owner, holder, RUN_LEASE_MS);
  if (claimed.busy) {
    console.log(JSON.stringify({ event: "site_shots_browse_busy", provider: "browser-use" }));
    return json({ busy: true, error: "another question is using this browser", retryMs: claimed.leftMs }, 409);
  }
  // Whose page it is is settled only once this holder has the browser, so nobody's is ended under them.
  try {
    return await run();
  } finally {
    await claimLease(env.BROWSER_IDLE, owner, holder, LEASE_MS);
  }
}

/** Nothing ran. No `session`, so the gateway reads it as a browser it can't use, never as a page. */
const notRun = (error: string) => {
  console.log(JSON.stringify({ event: "site_shots_payment_not_run", error }));
  return json({ provider: "browser-use", error }, 503);
};

/**
 * Makes the owner's browser this call's to drive (`./payment.ts`), or answers why nothing may run: a browser another
 * payment typed a card on is ended, and one about to have a card typed on it is kept for this payment first. Each step
 * is checked, since `releaseOwned` lets an unreadable record or a failed stop pass.
 */
async function settlePayment(env: BrowserUseEnv, owner: string, payment: string | null, steps: Parameters<typeof typesCard>[0], fetcher: typeof fetch): Promise<Response | null> {
  const claims = payment !== null && typesCard(steps);
  const stub = ledgerStub(env);
  if (!stub) return claims ? notRun("no browser record") : null;
  let session: OwnedSession | null;
  try {
    session = await stub.recall(owner);
  } catch {
    return onlyLooks(steps) ? null : notRun("browser record unreadable");
  }
  if (session?.charged) session = null;
  // A browser signed out (retired) is never claimed for a card: it is ended, and the call answers with no page open.
  if (claims && session?.retired) {
    if (!(await endBrowserUseSession(env, session, fetcher))) return notRun("the last page could not be closed");
    try {
      await stub.forget(owner);
    } catch {
      return notRun("the last page could not be closed");
    }
    console.log(JSON.stringify({ event: "site_shots_payment_retired_page_ended" }));
    return notRun("no page open");
  }
  if (session?.payment !== undefined && session.payment !== payment) {
    if (!(await endBrowserUseSession(env, session, fetcher))) return notRun("the last page could not be closed");
    try {
      await stub.forget(owner);
    } catch {
      return notRun("the last page could not be closed");
    }
    console.log(JSON.stringify({ event: "site_shots_payment_page_ended" }));
    session = null;
  }
  if (!claims) return null;
  if (!session) return notRun("no page open");
  const claimed = await stub.claimPayment(owner, session.id, payment).catch(() => false);
  return claimed === true ? null : notRun("browser record not saved");
}

async function runOnBrowserUse(
  env: BrowserUseEnv,
  owner: string,
  body: unknown,
  parsed: NonNullable<ReturnType<typeof parseBrowseRequest>>,
  fetcher: typeof fetch,
  drive: Drive,
): Promise<Response> {
  const caps = effectiveCaps((body as { caps?: unknown })?.caps);
  const started = Date.now();
  const host = hostFromSteps(parsed.steps);
  const stub = ledgerStub(env);
  const generation = generationOf(body);
  const earlier = async () => stub !== null && generation !== (await stub.generation(owner)).generation;
  if (stub) {
    try {
      if (!(await stub.admit(owner, generation))) return retiredAnswer();
      // An earlier generation's browser that is still up is stopped before this one gets its own.
      if ((await stub.recall(owner))?.retired && !(await releaseOwned(env, owner, fetcher))) throw new Error("still up");
    } catch {
      return json({ provider: "browser-use", fallbackRefused: false, error: "the browser could not do that" }, 503);
    }
  }
  let spent = { dayUsd: Number.NaN, monthUsd: Number.NaN };
  if (stub) {
    try {
      spent = await stub.spent();
    } catch {
      spent = { dayUsd: Number.NaN, monthUsd: Number.NaN };
    }
  }
  // Our books first. A day or month already at the cap never asks the vendor.
  const books = capRefusal(spent, caps.minBalanceUsd, false, caps);
  if (books) return json({ fallbackRefused: true, reason: books, provider: "browser-use" });
  let balance: number | null = null;
  let balanceFailed = false;
  try {
    balance = await creditBalanceUsd(env, fetcher);
  } catch {
    balanceFailed = true;
  }
  const reason = capRefusal(spent, balance, balanceFailed, caps);
  if (reason) return json({ fallbackRefused: true, reason, provider: "browser-use" });

  const fresh = (body as { fresh?: unknown })?.fresh === true;
  const asked = (body as { profile?: unknown })?.profile;
  const profile = typeof asked === "string" && PROFILE_ID.test(asked) ? asked : null;
  const profileNew = (body as { profileNew?: unknown })?.profileNew === true;
  let profileGone = false;
  if (fresh) await releaseOwned(env, owner, fetcher).catch(() => undefined);
  const handingOver = (body as { handoff?: unknown })?.handoff === true;
  await touchIdle(env.BROWSER_IDLE, owner, handingOver ? HOLD_MS : IDLE_MS);

  let created: BrowserUseSession | null = null;
  let createdNew = false;
  let remembered = false;
  let settled: OwnedSession | null = null;
  let proxy: "managed" | "direct" = "managed";
  const keep = (body as { keep?: unknown })?.keep !== false;
  try {
    const existing = fresh ? null : await stub?.recall(owner).catch(() => null);
    if (existing?.retired) return retiredAnswer();
    if (existing && !existing.charged) {
      created = { id: existing.id, cdpUrl: existing.cdpUrl };
      if (existing.proxy === "direct") proxy = "direct";
    } else {
      try {
        created = await createBrowser(env, caps.jobMinutes, owner, fetcher, profile);
      } catch (error) {
        if (!(error instanceof Error && error.message === PROFILE_GONE)) throw error;
        // The saved sign-ins are gone at Browser Use: this browser starts from the jar.
        profileGone = true;
        console.log(JSON.stringify({ event: "site_shots_browser_use_profile_gone" }));
        created = await createBrowser(env, caps.jobMinutes, owner, fetcher);
      }
      createdNew = true;
      if (stub && !(await stub.starting(owner, created.id, generation))) return retiredAnswer();
    }
    // A profile in use holds newer sign-ins than the jar, among them ones bound to that browser, which an older copy would break.
    // So a new profile is given the jar only by the call that starts its browser: in one already running, the person may
    // have signed in since (a take-over link, or a job that waited for the browser), and that sign-in is the newer.
    const restoreJar = profile === null || (profileNew && createdNew) || profileGone;
    const deadline = Date.now() + caps.jobMinutes * 60_000;
    const driveWithinCap = async (): Promise<DriveResult> => {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("browser-use job minute cap");
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          drive(created as BrowserUseSession, body, fetcher, { restoreJar }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("browser-use job minute cap")), left);
          }),
        ]);
      } catch (error) {
        if (error instanceof Error && error.message === "browser-use job minute cap") {
          console.log(JSON.stringify({ event: "site_shots_browser_use_job_cap" }));
        }
        throw error;
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    let result = await driveWithinCap();
    // ERR_SOCKS_ / ERR_PROXY_ / ERR_TUNNEL_ means the residential proxy did not
    // connect. `proxyCountryCode: null` on create can leave that proxy in
    // place, so this one retry turns it off on the running browser.
    const proxyDown = proxy === "managed" && result.ran.some((step) => step.do === "goto" && step.ok === false && proxyConnectFailure(step.reason));
    if (proxyDown && (await disableBrowserProxy(env, created.id, fetcher).catch(() => false))) {
      proxy = "direct";
      console.log(JSON.stringify({ event: "site_shots_browser_use_proxy", from: "managed", to: "direct" }));
      result = await driveWithinCap();
    }
    const classified = outcomeOf(result);
    // A trial can reuse a browser an earlier question already cleared. That
    // browser stays showable. The last call's outcome is what the call log
    // records when the session finally stops.
    const reused = existing && !existing.charged ? existing : null;
    const owned: OwnedSession = {
      id: created.id,
      cdpUrl: created.cdpUrl,
      host,
      started,
      outcome: classified.outcome,
      ...(classified.reason ? { reason: classified.reason } : {}),
      proxy,
      cleared: hadCleared(reused) || classified.outcome === "ok",
      charged: false,
      caps,
      generation,
    };
    // Retired while these steps ran: the browser is not kept, and what it holds is not handed back.
    if (keep && stub) {
      remembered = await stub.remember(owner, owned);
      if (!remembered) return retiredAnswer();
    } else {
      settled = owned;
      if (await earlier()) return retiredAnswer();
    }
    const page = result.page;
    return json({
      provider: "browser-use",
      session: created.id,
      ran: result.ran,
      page,
      proxy,
      ms: Date.now() - started,
      ...(result.captcha !== null ? { captcha: result.captcha } : {}),
      ...(result.captchaKind !== null ? { captchaKind: result.captchaKind } : {}),
      ...(result.invisibleCaptcha ? { invisibleCaptcha: true } : {}),
      ...(result.jar ? { jar: result.jar } : {}),
      ...(profileGone ? { profileGone: true } : {}),
    });
  } catch (error) {
    // Stopped under these steps by a sign-out.
    if (await earlier().catch(() => false)) return retiredAnswer();
    // A browser that never started says why, in this Worker's own words (`createBrowser`): the vendor's status and
    // its reason code, so the gateway's log (tex `tex_browser_use_refused`) can tell a spend limit from a busy account.
    const why = !created && error instanceof Error && CREATE_FAILURE.test(error.message) ? error.message : "the browser could not do that";
    return json({ provider: "browser-use", session: created?.id, fallbackRefused: false, error: why }, created ? 502 : 503);
  } finally {
    // A session this call created is stopped unless it was kept for the next
    // step. A reused session stays up for its own idle stop.
    if (created && createdNew && !remembered) {
      const owned: OwnedSession = settled ?? { id: created.id, cdpUrl: created.cdpUrl, host, started, outcome: "error", proxy, charged: false, caps, generation };
      const ended = await endBrowserUseSession(env, owned, fetcher, typeof balance === "number" ? balance : null);
      if (!ended && stub) await stub.keepToStop(owner, owned).catch(() => undefined);
    }
    if (created && createdNew) await stub?.started(owner, created.id).catch(() => undefined);
  }
}
