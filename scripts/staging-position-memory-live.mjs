/**
 * Position memory through the app's own doors, live against staging with signed-in people (SUPA-235).
 *
 * Runs from `.github/workflows/position-memory-staging.yml`. PR #1144 made the app's live editor (`/collaboration`),
 * its whole-note save (`/files/write`) and a sheet's `rows` keep the rule `write` keeps: only whoever acts for a
 * position in the org chart now writes its records, and a lesson is signed with who wrote it. Its unit tests use a
 * stub; QA needs the same with real console sessions, which no bot holds. This signs the seeded personas in
 * (`docs/staging.md`, "Seeded personas") with codes issued inside the job and never printed, in Lumio, where Alpha
 * is owner, Beta an editor and Gamma a read-only member:
 *
 *  Alpha (owner) lays out two throwaway positions, `held` (holder: Beta) and `other` (holder: Gamma), each with a
 *  lesson and a handover sheet, all team-visible. Then, as Beta, the editor who acts for `held` and not for `other`:
 *   a. typing in the console's editor (Chromium) on `other`'s lesson is answered 403 POSITION_READ_ONLY and nothing
 *      lands; the same refusal for the editor's protocol (a Yjs update and a whole-text replacement);
 *   b. typing on `held`'s lesson lands, and the lesson is signed `written_by: "<Beta> for <position>"` after commit;
 *   c. the app's whole-note save (`/files/write`): `held`'s lesson saves and is signed, `other`'s is 403
 *      POSITION_READ_ONLY; `other`'s sheet is 403 POSITION_READ_ONLY, `held`'s sheet is handed to the control plane
 *      (409 not_object, as for every sheet) and saved there unsigned;
 *   d. `write rows` on `other`'s existing sheet is refused; on `held`'s it appends, and the sheet stays unsigned.
 *  Gamma, who holds `other` but is a read-only member, is refused by the member's role before any position rule.
 *  A probe also tries the control plane's own `files.writeNote` on `other`'s records as Beta, the door the app falls
 *  back to, and fails the run if it writes.
 *
 * With SCREENSHOTS, each editor check saves a desktop screenshot. Logs carry check names, paths of the throwaway
 * notes, status codes and refusal codes: never a code, token, account id or note text. Everything it makes is
 * archived at the end and every session signed out.
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import { stagingSignInCode } from "./staging-sign-in-code.mjs";
import {
  LESSON_LINE,
  lessonNote,
  POSITION_READ_ONLY,
  positionNote,
  refusalOf,
  runLayout,
  SHEET,
  signatureOf,
  signedBy,
  stagingGateway,
  typedUpdate,
  userIdOfJwt,
} from "./staging-position-memory.mjs";
import { gatewayMover, gatewayNoteReader } from "./gateway-read-note.mjs";

const readGatewayNote = gatewayNoteReader("https://mcp-staging.context.lc");

const MCP = "https://mcp-staging.context.lc/mcp";
const GATEWAY = stagingGateway(MCP);
const APP = "https://staging.context.lc";
const WORKSPACE = "lumio";

const deployment = process.env.STAGING_CONVEX_DEPLOYMENT;
assert.equal(process.env.APP_ENV, "staging", "APP_ENV must be staging");
assert.ok(deployment && /^[a-z0-9-]+$/.test(deployment), "STAGING_CONVEX_DEPLOYMENT is required");
const shots = process.env.SCREENSHOTS === "true" ? process.env.SCREENSHOT_DIR || "position-memory-shots" : null;

const CONVEX_URL = `https://${deployment}.convex.cloud`;
const ref = (name) => makeFunctionReference(name);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const Y = createRequire(new URL("../packages/collaboration/package.json", import.meta.url))("yjs");
const layout = runLayout(randomBytes(4).toString("hex"));
const failures = [];
function check(label, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures.push(label);
}
const json = async (response) => response.json().catch(() => null);

/** One persona signed in to the control plane, with a console grant for Lumio as the app mints one. */
async function signIn(persona) {
  const email = `${persona}@supa.media`;
  const convex = new ConvexHttpClient(CONVEX_URL, { logger: false });
  const signed = await convex.action(ref("auth:signIn"), { provider: "email", params: { email, code: stagingSignInCode(email) } });
  assert.ok(signed?.tokens?.token, `${persona}: sign-in failed`);
  convex.setAuth(signed.tokens.token);
  const mine = await convex.query(ref("functions/workspaces:listMyWorkspaces"), {});
  const lumio = mine.find((entry) => entry.slug === WORKSPACE);
  assert.ok(lumio, `${persona} is not in Lumio; run Seed Staging Personas`);
  const grant = await convex.action(ref("functions/agentGrant:mintConsoleGrant"), { workspaceId: lumio.workspaceId });
  console.log(`      ${persona} signed in, Lumio role ${lumio.role ?? "?"}`);
  return { persona, convex, tokens: signed.tokens, userId: userIdOfJwt(signed.tokens.token), workspaceId: lumio.workspaceId, token: grant.accessToken };
}

/** An MCP tool call with a console grant: `{ok, text}`. */
async function tool(who, name, args) {
  const response = await fetch(MCP, {
    method: "POST",
    headers: { Authorization: `Bearer ${who.token}`, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    signal: AbortSignal.timeout(120_000),
  });
  const body = await json(response);
  const result = body?.result;
  const text = (result?.content ?? []).map((block) => block?.text ?? "").join("\n") || body?.error?.message || "";
  return { ok: response.ok && Boolean(result) && result.isError !== true, text };
}

const collaborate = (who, body) =>
  fetch(`${GATEWAY}/collaboration`, {
    method: "POST",
    headers: { Authorization: `Bearer ${who.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });

async function readLive(who, path) {
  const response = await collaborate(who, { path });
  return { status: response.status, body: await json(response) };
}

const appSave = (who, body) =>
  fetch(`${GATEWAY}/@${WORKSPACE}/files/write`, {
    method: "POST",
    headers: { Authorization: `Bearer ${who.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceId: who.workspaceId, ...body }),
    signal: AbortSignal.timeout(30_000),
  });

async function readNote(who, path) {
  try {
    return await readGatewayNote(who.convex, { workspaceId: who.workspaceId, path });
  } catch (error) {
    if (error?.data?.code === "FILE_NOT_FOUND") return null;
    throw error;
  }
}

/** Polls `read` until `done(value)`, at most `seconds`; the last value either way. */
async function until(read, done, seconds = 30) {
  let value = await read();
  for (let waited = 0; !done(value) && waited < seconds; waited += 3) {
    await pause(3000);
    value = await read();
  }
  return value;
}

/** Types `typed` after `LESSON_LINE` in the console's editor as `who`, and answers the `/collaboration` write it sent. */
async function typeInEditor(browser, who, path, typed, shotName) {
  const namespace = CONVEX_URL.replace(/[^a-zA-Z0-9]/g, "");
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await context.addInitScript(([jwtKey, refreshKey, jwt, refresh]) => {
      if (!localStorage.getItem(jwtKey)) {
        localStorage.setItem(jwtKey, jwt);
        localStorage.setItem(refreshKey, refresh);
      }
    }, [`__convexAuthJWT_${namespace}`, `__convexAuthRefreshToken_${namespace}`, who.tokens.token, who.tokens.refreshToken]);
    const page = await context.newPage();
    const writes = [];
    page.on("response", async (response) => {
      const request = response.request();
      if (request.method() !== "POST" || new URL(response.url()).pathname !== "/collaboration") return;
      const sent = (() => { try { return JSON.parse(request.postData() ?? "{}"); } catch { return {}; } })();
      if (!("update" in sent) && !("replacement" in sent)) return;
      writes.push({ status: response.status(), body: await response.json().catch(() => null) });
    });
    await page.goto(`${APP}/console/${WORKSPACE}/${path}`, { waitUntil: "domcontentloaded" });
    const line = page.locator(`.cm-line:has-text(${JSON.stringify(LESSON_LINE)})`).first();
    await line.waitFor({ timeout: 60_000 });
    await line.click();
    await page.keyboard.press("End");
    await page.keyboard.type(typed, { delay: 40 });
    for (let waited = 0; writes.length === 0 && waited < 30_000; waited += 500) await pause(500);
    await pause(2000);
    if (shots) {
      mkdirSync(shots, { recursive: true });
      await page.screenshot({ path: `${shots}/${shotName}.png` });
    }
    return writes;
  } finally {
    await context.close();
  }
}

async function launchBrowser() {
  const require = createRequire(new URL("../apps/mobile/package.json", import.meta.url));
  const { chromium } = require("@playwright/test");
  // Playwright's own Chromium, or the runner's Chrome when that did not install (as deploy-preview.yml does).
  return chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
}

const people = [];
let alpha = null;
try {
  alpha = await signIn("alpha");
  const beta = await signIn("beta");
  const gamma = await signIn("gamma");
  people.push(alpha, beta, gamma);
  const { held, other, marker } = layout;
  console.log(`      run folders ${held.folder} and ${other.folder}`);

  // -- Alpha, the owner, lays out the two positions and their records.
  const lay = async (path, content) => {
    const saved = await tool(alpha, "write", { path, content });
    assert.ok(saved.ok, `laying out ${path} failed: ${saved.text.slice(0, 200)}`);
  };
  await lay(held.note, positionNote({ title: `QA held ${marker}`, actor: beta.userId }));
  await lay(other.note, positionNote({ title: `QA other ${marker}`, actor: gamma.userId }));
  for (const seat of [held, other]) {
    await lay(seat.lesson, lessonNote());
    await lay(seat.sheet, SHEET);
  }
  // Lumio is shared, so a new note there is team-visible by default (`write` takes no visibility of its own); check
  // that both members read what was laid out before judging any write.
  for (const path of [held.lesson, other.lesson, held.sheet, other.sheet]) {
    for (const who of [beta, gamma]) assert.ok(await readNote(who, path), `${who.persona} cannot read ${path}`);
  }
  check("setup: the owner laid out both positions, lessons and sheets", true);

  // The chart is read from the position notes on the next call; wait until Beta's write to `held` is let through.
  const probe = `${held.folder}/handovers/ready.md`;
  const ready = await until(() => tool(beta, "write", { path: probe, content: "# Ready\n" }), (answer) => answer.ok, 60);
  check("setup: the chart names Beta as held's holder", ready.ok, ready.ok ? "" : ready.text.slice(0, 160));

  // -- Reading is unchanged: a position adds no note reach.
  const otherRead = await readLive(beta, other.lesson);
  check("a. Beta reads other's lesson in the live editor (reading is unchanged)", otherRead.status === 200, `HTTP ${otherRead.status}`);

  // -- a/b in the console's editor, in a browser.
  let browser = null;
  try {
    browser = await launchBrowser();
  } catch (error) {
    check("a/b. a browser started", false, String(error?.message ?? error).slice(0, 160));
  }
  if (browser) {
    try {
      const refused = await typeInEditor(browser, beta, other.lesson, ` ${marker}-refused`, "a-beta-types-in-other");
      const first = refused[0] ? refusalOf(refused[0].status, refused[0].body) : null;
      check("a. typing in other's lesson in the editor is answered 403 POSITION_READ_ONLY", first?.status === 403 && first?.code === POSITION_READ_ONLY, first ? `HTTP ${first.status} ${first.code ?? first.error ?? ""}` : "no write was sent");
      const landed = await typeInEditor(browser, beta, held.lesson, ` ${marker}-held`, "b-beta-types-in-held");
      check("b. typing in held's lesson in the editor lands", landed.length > 0 && landed.every((write) => write.status === 200), landed.map((write) => write.status).join(",") || "no write was sent");
    } catch (error) {
      check("a/b. the editor opened and took typing", false, String(error?.message ?? error).slice(0, 200));
    } finally {
      await browser.close();
    }
  }
  const otherAfterEditor = await readNote(alpha, other.lesson);
  check("a. nothing typed into other's lesson landed", otherAfterEditor !== null && !otherAfterEditor.text.includes(marker));
  const heldSigned = await until(() => readNote(alpha, held.lesson), (note) => note?.text.includes(`${marker}-held`) && signedBy(note.text, beta.userId), 30);
  check("b. held's lesson holds the typing and is signed by Beta for the position", Boolean(heldSigned?.text.includes(`${marker}-held`)) && signedBy(heldSigned?.text, beta.userId), `position ${signatureOf(heldSigned?.text).position ?? "none"}`);

  // -- a/b over the editor's protocol, the same doors with no browser in the way.
  const snapshot = await readLive(beta, other.lesson);
  const update = typedUpdate(Y, snapshot.body.update, LESSON_LINE, ` ${marker}-update`);
  const updateRefused = await collaborate(beta, { path: other.lesson, documentId: snapshot.body.documentId, update });
  const updateAnswer = refusalOf(updateRefused.status, await json(updateRefused));
  check("a. (protocol) Beta's typed update to other's lesson is 403 POSITION_READ_ONLY", updateAnswer.status === 403 && updateAnswer.code === POSITION_READ_ONLY, `HTTP ${updateAnswer.status} ${updateAnswer.code ?? ""}`);
  const replaceRefused = await collaborate(beta, { path: other.lesson, replacement: { expectedEtag: snapshot.body.etag, text: `${snapshot.body.text}\n${marker}-replace\n` } });
  const replaceAnswer = refusalOf(replaceRefused.status, await json(replaceRefused));
  check("a. (protocol) Beta's whole-text replacement of other's lesson is 403 POSITION_READ_ONLY", replaceAnswer.status === 403 && replaceAnswer.code === POSITION_READ_ONLY, `HTTP ${replaceAnswer.status} ${replaceAnswer.code ?? ""}`);
  const heldLive = await readLive(beta, held.lesson);
  const heldUpdate = await collaborate(beta, { path: held.lesson, documentId: heldLive.body.documentId, update: typedUpdate(Y, heldLive.body.update, LESSON_LINE, ` ${marker}-update`) });
  check("b. (protocol) Beta's typed update to held's lesson lands", heldUpdate.status === 200, `HTTP ${heldUpdate.status}`);
  const heldAfterUpdate = await until(() => readNote(alpha, held.lesson), (note) => note?.text.includes(`${marker}-update`) && signedBy(note.text, beta.userId), 30);
  check("b. (protocol) held's lesson is signed by Beta after that commit", Boolean(heldAfterUpdate?.text.includes(`${marker}-update`)) && signedBy(heldAfterUpdate?.text, beta.userId));

  // -- c. The app's whole-note save.
  const saveOver = async (who, path, change) => {
    const current = await readNote(who, path);
    const text = change(current.text);
    let response = await appSave(who, { path, text, expectedEtag: current.etag });
    let body = await json(response);
    // One retry against the version the conflict names, as the app's Keep mine does.
    if (response.status === 409 && typeof body?.currentEtag === "string") {
      response = await appSave(who, { path, text, expectedEtag: body.currentEtag });
      body = await json(response);
    }
    return { status: response.status, body, text };
  };
  const heldSave = await saveOver(beta, held.lesson, (text) => `${text.trimEnd()}\n\nSaved whole ${marker}.\n`);
  check("c. the app's whole-note save of held's lesson by Beta is written", heldSave.status === 200 && heldSave.body?.kind === "written", `HTTP ${heldSave.status} ${heldSave.body?.error ?? ""}`);
  const heldAfterSave = await readNote(alpha, held.lesson);
  check("c. that save is signed by Beta for the position", Boolean(heldAfterSave?.text.includes(`Saved whole ${marker}.`)) && signedBy(heldAfterSave.text, beta.userId));
  const otherSave = await saveOver(beta, other.lesson, (text) => `${text.trimEnd()}\n\nSaved whole ${marker}.\n`);
  check("c. the app's whole-note save of other's lesson by Beta is 403 POSITION_READ_ONLY", otherSave.status === 403 && otherSave.body?.code === POSITION_READ_ONLY, `HTTP ${otherSave.status} ${otherSave.body?.code ?? otherSave.body?.error ?? ""}`);
  const otherSheetSave = await saveOver(beta, other.sheet, (text) => `${text.trimEnd()}\nwhole-${marker}\n`);
  check("c. the app's save of other's sheet by Beta is 403 POSITION_READ_ONLY", otherSheetSave.status === 403 && otherSheetSave.body?.code === POSITION_READ_ONLY, `HTTP ${otherSheetSave.status} ${otherSheetSave.body?.code ?? otherSheetSave.body?.error ?? ""}`);
  const heldSheetSave = await saveOver(beta, held.sheet, (text) => `${text.trimEnd()}\nwhole-${marker}\n`);
  check("c. the app's save of held's sheet by Beta is handed to the control plane (409 not_object)", heldSheetSave.status === 409 && heldSheetSave.body?.error === "not_object", `HTTP ${heldSheetSave.status} ${heldSheetSave.body?.error ?? ""}`);
  const current = await readNote(beta, held.sheet);
  const fallback = await beta.convex
    .action(ref("functions/files:writeNote"), { workspaceId: beta.workspaceId, path: held.sheet, text: `${current.text.trimEnd()}\nwhole-${marker}\n`, expectedEtag: current.etag })
    .then(() => null, (error) => error?.data?.code ?? "error");
  const heldSheetAfter = await readNote(alpha, held.sheet);
  check("c. the control plane saves held's sheet for Beta, unsigned", fallback === null && Boolean(heldSheetAfter?.text.includes(`whole-${marker}`)) && !/^---|written_by/m.test(heldSheetAfter.text), fallback ?? "");

  // The control plane's own save is the app's fallback door: it must not write another position's records either.
  for (const path of [other.lesson, other.sheet]) {
    const before = await readNote(beta, path);
    const text = `${before.text.trimEnd()}\nconvex-${marker}\n`;
    const answer = await beta.convex
      .action(ref("functions/files:writeNote"), { workspaceId: beta.workspaceId, path, text, expectedEtag: before.etag })
      .then(() => "written", (error) => error?.data?.code ?? "error");
    const after = await readNote(alpha, path);
    check(`c. the control plane's writeNote refuses Beta on ${path.endsWith(".csv") ? "other's sheet" : "other's lesson"}`, answer !== "written" && !after.text.includes(`convex-${marker}`), answer);
  }

  // -- d. write rows on an existing sheet.
  const rowsOther = await tool(beta, "write", { action: "rows", args: { path: other.sheet, append: [{ id: `rows-${marker}` }] } });
  check("d. write rows on other's existing sheet by Beta is refused", !rowsOther.ok && /does not act for that position/.test(rowsOther.text), rowsOther.ok ? "it was written" : "");
  const otherSheet = await readNote(alpha, other.sheet);
  check("d. other's sheet is unchanged by that call", !otherSheet.text.includes(`rows-${marker}`));
  const rowsHeld = await tool(beta, "write", { action: "rows", args: { path: held.sheet, append: [{ id: `rows-${marker}` }] } });
  const heldSheet = await readNote(alpha, held.sheet);
  check("d. write rows on held's sheet by Beta appends, unsigned", rowsHeld.ok && heldSheet.text.includes(`rows-${marker}`) && !/^---|written_by/m.test(heldSheet.text), rowsHeld.ok ? "" : rowsHeld.text.slice(0, 160));

  // -- Gamma holds `other` but is a read-only member: the role refuses before any position rule.
  const gammaRead = await readLive(gamma, other.lesson);
  const gammaUpdate = gammaRead.status === 200
    ? await collaborate(gamma, { path: other.lesson, documentId: gammaRead.body.documentId, update: typedUpdate(Y, gammaRead.body.update, LESSON_LINE, ` ${marker}-gamma`) })
    : null;
  check("Gamma (read-only member, holder of other) reads other's lesson", gammaRead.status === 200, `HTTP ${gammaRead.status}`);
  check("Gamma's typed update is refused by the member's role", gammaUpdate?.status === 403, `HTTP ${gammaUpdate?.status ?? "none"}`);
} catch (error) {
  check("the run finished", false, String(error?.message ?? error).slice(0, 300));
} finally {
  if (alpha) {
    for (const seat of [layout.held, layout.other]) {
      await gatewayMover(new URL(MCP).origin)
        .archive(alpha.convex, { workspaceId: alpha.workspaceId, path: seat.folder })
        .then(() => console.log(`      archived ${seat.folder}`))
        .catch((error) => console.log(`      could not archive ${seat.folder}: ${error?.data?.code ?? error?.message ?? "error"}`));
    }
  }
  for (const person of people) await person.convex.action(ref("auth:signOut"), {}).catch(() => {});
}

console.log(failures.length === 0 ? "\nAll position-memory checks passed." : `\n${failures.length} check(s) failed:\n- ${failures.join("\n- ")}`);
process.exit(failures.length === 0 ? 0 : 1);
