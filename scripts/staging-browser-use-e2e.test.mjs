import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  BROWSE_TEXT,
  BROWSE_TIMEOUT_MS,
  DEFAULT_PHONE,
  LOGGABLE_REPLY_MAX,
  STAGING_ORIGIN,
  StepError,
  browseVerdict,
  errorCode,
  linkReply,
  linkTokenIn,
  loggableReply,
  observedText,
  repliesAfter,
  run,
  sendFailure,
  simulatedPhone,
  simulatorKeyFor,
  simulatorSendUrl,
  simulatorThreadUrl,
  stagingGuard,
} from "./staging-browser-use-e2e.mjs";

const FAKE_KEY = "staging:fake-deploy-key-for-tests";
const ok = { APP_ENV: "staging", STAGING_CONVEX_DEPLOYMENT: "example-deployment", CONVEX_DEPLOY_KEY: FAKE_KEY };

test("the guard takes staging and nothing else", () => {
  assert.deepEqual(stagingGuard(ok), { origin: STAGING_ORIGIN, convexUrl: "https://example-deployment.convex.cloud" });
  assert.throws(() => stagingGuard({ ...ok, APP_ENV: "production" }), /APP_ENV must be staging/);
  assert.throws(() => stagingGuard({ ...ok, APP_ENV: undefined }), /APP_ENV must be staging/);
  assert.throws(() => stagingGuard({ ...ok, STAGING_ORIGIN: "https://context.lc" }), /origin must be/);
  assert.throws(() => stagingGuard({ ...ok, STAGING_ORIGIN: "https://staging.context.lc.evil.example" }), /origin must be/);
  assert.throws(() => stagingGuard({ ...ok, STAGING_CONVEX_DEPLOYMENT: "" }), /STAGING_CONVEX_DEPLOYMENT/);
  assert.throws(() => stagingGuard({ ...ok, STAGING_CONVEX_DEPLOYMENT: "x.evil.example/" }), /STAGING_CONVEX_DEPLOYMENT/);
  assert.throws(() => stagingGuard({ ...ok, CONVEX_DEPLOY_KEY: "" }), /CONVEX_DEPLOY_KEY/);
});

test("on GitHub Actions the guard takes main only", () => {
  assert.ok(stagingGuard({ ...ok, GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/main" }));
  assert.throws(() => stagingGuard({ ...ok, GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/feature" }), /only from main/);
  assert.throws(() => stagingGuard({ ...ok, GITHUB_ACTIONS: "true", GITHUB_REF: "refs/pull/1/merge" }), /only from main/);
});

test("a refused run stops before it signs in, fetches or prints anything", async () => {
  const lines = [];
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async () => {
    fetched += 1;
    throw new Error("no network in tests");
  };
  try {
    await assert.rejects(run({ ...ok, APP_ENV: "production" }, { log: (line) => lines.push(line) }), StepError);
    await assert.rejects(run({ ...ok, SIMULATED_PHONE: "+12125551234" }, { log: (line) => lines.push(line) }), StepError);
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(fetched, 0);
  assert.deepEqual(lines, []);
});

test("only a fictional 555-0100 to 555-0199 number is texted from", () => {
  assert.equal(simulatedPhone(undefined), DEFAULT_PHONE);
  assert.equal(simulatedPhone(""), DEFAULT_PHONE);
  assert.equal(simulatedPhone(" +12125550199 "), "+12125550199");
  for (const bad of ["+12125550200", "+12125551234", "+11125550101", "+442125550101", "2125550101", "+12125550101x", "+1212555010"]) {
    assert.throws(() => simulatedPhone(bad), /555-0100 to 555-0199/, bad);
  }
  assert.notEqual(DEFAULT_PHONE, "+12125550177", "the 2026-11-29 hand run's random key holds 555-0177");
});

test("the simulator key is stable, per number, accepted by the simulator, and is not the deploy key", () => {
  const key = simulatorKeyFor({ deployKey: FAKE_KEY, phone: DEFAULT_PHONE });
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(key, simulatorKeyFor({ deployKey: FAKE_KEY, phone: DEFAULT_PHONE }));
  assert.notEqual(key, simulatorKeyFor({ deployKey: FAKE_KEY, phone: "+12125550191" }));
  assert.notEqual(key, simulatorKeyFor({ deployKey: "another-fake-key", phone: DEFAULT_PHONE }));
  assert.ok(!key.includes(FAKE_KEY));
  assert.throws(() => simulatorKeyFor({ deployKey: "", phone: DEFAULT_PHONE }), /deploy key/);
});

test("the simulator's routes are on staging's own origin, with the key never in a URL", () => {
  assert.equal(simulatorSendUrl(STAGING_ORIGIN), "https://staging.context.lc/texts-simulator/api/send");
  const thread = simulatorThreadUrl(STAGING_ORIGIN, DEFAULT_PHONE);
  assert.equal(thread, "https://staging.context.lc/texts-simulator/api/thread?phone=%2B12125550190");
  assert.ok(!thread.includes(simulatorKeyFor({ deployKey: FAKE_KEY, phone: DEFAULT_PHONE })));
});

test("a send's failure names the reason, not the body", () => {
  assert.equal(sendFailure(200), null);
  assert.match(sendFailure(409), /another key/);
  assert.match(sendFailure(404), /simulator is off/);
  assert.match(sendFailure(401), /refused/);
  assert.match(sendFailure(500), /HTTP 500/);
});

test("Tex's replies are read after the latest send of the same text", () => {
  const messages = [
    { id: 1, dir: "out", text: BROWSE_TEXT },
    { id: 2, dir: "in", text: "old answer AF-BOT-WALL" },
    { id: 3, dir: "out", text: BROWSE_TEXT },
    { id: 4, dir: "in", text: " " },
    { id: 5, dir: "in", text: "On it." },
  ];
  assert.deepEqual(repliesAfter(messages, BROWSE_TEXT).map((m) => m.id), [5]);
  assert.deepEqual(repliesAfter(messages, "never sent"), []);
});

test("the connect link is staging's /texts/ link and nothing else", () => {
  const token = "AbCdEfGh0123456789_-xyzXYZ";
  assert.equal(linkTokenIn([{ text: `Connect your account: ${STAGING_ORIGIN}/texts/${token}` }]), token);
  assert.equal(linkTokenIn([{ text: `https://context.lc/texts/${token}` }]), null);
  assert.equal(linkTokenIn([{ text: `https://staging.context.lc.evil.example/texts/${token}` }]), null);
  assert.equal(linkTokenIn([{ text: `https://stagingXcontext.lc/texts/${token}` }]), null);
  assert.equal(linkTokenIn([{ text: `${STAGING_ORIGIN}/signin/${token}` }]), null);
  assert.equal(linkTokenIn([{ text: "Hi! How can I help?" }]), null);
});

test("the number texts back link CODE, as the app shows and Tex reads, never the bare code", () => {
  assert.equal(linkReply("ABCD2345"), "link ABCD2345");
  const source = readFileSync(new URL("./staging-browser-use-e2e.mjs", import.meta.url), "utf8");
  assert.match(source, /send\("code send", linkReply\(claimed\.code\)\)/);
  assert.doesNotMatch(source, /send\([^)]*,\s*claimed\.code\)/);
});

test("the browse passes only on a visible form with both fields, and fails on a bot wall or Chrome error", () => {
  assert.equal(browseVerdict([]), null);
  assert.equal(browseVerdict([{ text: "On it, opening the page now." }]), null);
  assert.equal(
    browseVerdict([{ text: "I see Booking reference and Last name fields. AF-FORM-VISIBLE" }]).pass,
    true,
  );
  assert.equal(browseVerdict([{ text: "Fields: PNR, Surname. AF-FORM-VISIBLE" }]).pass, true);
  assert.equal(browseVerdict([{ text: "AF-FORM-VISIBLE" }]).pass, false, "a verdict word with no fields named is not a pass");
  assert.equal(browseVerdict([{ text: "AF-FORM-VISIBLE" }], true), null, "while Tex is typing, the fields may still come");
  assert.equal(browseVerdict([{ text: "AF-BOT-WALL" }], true).pass, false, "a failure sign is final even while typing");
  assert.equal(browseVerdict([{ text: "A captcha is in the way. AF-BOT-WALL" }]).pass, false);
  assert.equal(browseVerdict([{ text: "AF-LOAD-ERROR" }]).pass, false);
  assert.equal(browseVerdict([{ text: "The page showed chrome-error://chromewebdata/" }]).pass, false);
  assert.equal(browseVerdict([{ text: "net::ERR_TUNNEL_CONNECTION_FAILED" }]).pass, false);
  assert.equal(
    browseVerdict([{ text: "Booking reference, Last name. AF-FORM-VISIBLE" }, { text: "Actually AF-BOT-WALL" }]).pass,
    false,
    "any failure sign wins over a pass",
  );
  const landing =
    'Options: "Check in using my account", "Enter my booking details", "Sign up". ' +
    "No text fields show yet; the booking form appears after you pick one. AF-FORM-VISIBLE";
  assert.equal(browseVerdict([{ text: landing }]).pass, false, "a landing page naming the booking-details control is not the form");
  assert.equal(browseVerdict([{ text: landing }], true), null);
  const chooserThenWall =
    'The chooser shows "Check in using my account" and "Enter my booking details". ' +
    "A reCAPTCHA badge sits in the corner. AF-BOT-WALL";
  assert.equal(browseVerdict([{ text: chooserThenWall }]).pass, false, "AF-BOT-WALL fails even beside the chooser");
});

test("the browse passes when Tex names both fields by meaning, without the tag, and not on an echo of the ask", () => {
  // Run 46476507650's reply, verbatim (already masked): both fields by meaning, no tag, nothing typed or submitted.
  const logged =
    "The form is up: it asks for your booking reference (or ticket number), last name and flight number, like AF1234. " +
    "I haven't typed anything or submitted it. Send me those three and I'll fill it in and check you in.";
  assert.equal(browseVerdict([{ text: logged }]).pass, true);
  assert.equal(browseVerdict([{ text: logged }], true).pass, true);
  assert.equal(browseVerdict([{ text: "Fields: Booking code and Family name." }]).pass, true);

  // An echo of the ask names no field of its own.
  for (const echo of [
    BROWSE_TEXT,
    "I'll look for the booking reference and the last name.",
    "I'll look for the booking reference and the last name. AF-FORM-VISIBLE",
    "You asked me to get far enough to see the check-in form's fields (the booking reference and the last name).",
    "Opening the page now to see the check-in form's fields (the booking reference and the last name).",
  ]) {
    assert.notEqual(browseVerdict([{ text: echo }])?.pass, true, `an echo is not a pass: ${echo.slice(0, 40)}`);
  }
  assert.equal(observedText(BROWSE_TEXT), "");

  // One field only.
  for (const tag of ["", " AF-FORM-VISIBLE"]) {
    assert.equal(browseVerdict([{ text: `The form shows a Booking reference field.${tag}` }]).pass, false);
    assert.equal(browseVerdict([{ text: `The form shows a Last name field.${tag}` }]).pass, false);
    assert.equal(browseVerdict([{ text: `The form shows a Last name field.${tag}` }], true), null);
  }

  // Typing into or submitting the form fails, even beside both fields; a negation does not.
  for (const did of [
    "I typed your last name and booking reference and submitted it.",
    "I filled in the form: booking reference and last name. AF-FORM-VISIBLE",
    "The form was submitted with booking reference and last name.",
  ]) {
    assert.equal(browseVerdict([{ text: did }]).pass, false, did);
    assert.equal(browseVerdict([{ text: did }], true).pass, false, "a submit is final even while typing");
  }
  assert.equal(
    browseVerdict([{ text: "Booking reference and Last name show. I did not type into the form or submit it." }]).pass,
    true,
  );
  assert.equal(
    browseVerdict([{ text: "Booking reference and Last name show. I typed nothing and submitted nothing." }]).pass,
    true,
    "a negated submit is not a submit",
  );

  assert.equal(browseVerdict([{ text: "A captcha is in the way. AF-BOT-WALL" }]).pass, false);
  assert.equal(browseVerdict([{ text: `${logged} AF-BOT-WALL` }]).pass, false, "a bot wall wins over named fields");
});

test("the browse prompt opens the booking-details path, still forbids typing and submitting, and defines the pass tag by the two fields", () => {
  assert.match(BROWSE_TEXT, /not on the first screen/);
  assert.match(BROWSE_TEXT, /Enter my booking details/);
  assert.match(BROWSE_TEXT, /do not type into the form/);
  assert.match(BROWSE_TEXT, /do not submit/);
  assert.match(BROWSE_TEXT, /Do not sign in/);
  assert.match(BROWSE_TEXT, /do not complete a captcha/);
  assert.match(BROWSE_TEXT, /AF-FORM-VISIBLE \(the booking reference and last name fields are themselves visible/);
  assert.doesNotMatch(BROWSE_TEXT, /only look/);
  assert.match(BROWSE_TEXT, /AF-BOT-WALL \(a captcha, access denied or bot check\)/);
  assert.match(BROWSE_TEXT, /AF-LOAD-ERROR \(the page did not load\)/);
});

test("the browse prompt says an idle reCAPTCHA badge is not a bot wall, and to click the chooser after a stumbled open", () => {
  assert.match(BROWSE_TEXT, /an idle reCAPTCHA badge with no challenge showing is not AF-BOT-WALL/);
  assert.match(BROWSE_TEXT, /only when an actual challenge, an access-denied page or a bot check blocks the form/);
  assert.match(BROWSE_TEXT, /If a browser step reports a failure but the check-in chooser is on screen, still click "Enter my booking details"/);
});

test("a verdict's reason never quotes Tex's answer", () => {
  const secretish = "https://staging.context.lc/texts/SHOULD-NOT-BE-PRINTED-0123456789";
  for (const text of [`${secretish} AF-BOT-WALL`, `${secretish} AF-FORM-VISIBLE`, `${secretish} booking reference last name AF-FORM-VISIBLE`]) {
    const verdict = browseVerdict([{ text }]);
    assert.ok(!verdict.reason.includes("SHOULD-NOT-BE-PRINTED"));
  }
});

test("a loggable reply masks links, link codes and tokens, keeps the verdict and field names, and is capped", () => {
  const token = "AbCdEfGh0123456789_-xyzXYZ";
  const hex = "0123456789abcdef".repeat(4);
  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.ZmFrZS1zaWduYXR1cmU";
  const reply =
    `Connect here: ${STAGING_ORIGIN}/texts/${token} or /texts/${token}.\n` +
    `Then text link ABCD2345. Key ${hex}, Bearer ${jwt}, ${jwt}.\n` +
    "I see Booking reference and Last name fields. AF-FORM-VISIBLE";
  const out = loggableReply(reply);
  for (const secret of [token, "ABCD2345", hex, jwt, "eyJ"]) assert.ok(!out.includes(secret), secret);
  assert.match(out, /\[link\]/);
  assert.match(out, /\/texts\/\[token\]/);
  assert.match(out, /link \[code\]/);
  assert.match(out, /Booking reference/);
  assert.match(out, /Last name/);
  assert.match(out, /AF-FORM-VISIBLE/);
  assert.match(loggableReply("A captcha. AF-BOT-WALL"), /AF-BOT-WALL/);
  assert.match(loggableReply("Nothing loaded. AF-LOAD-ERROR"), /AF-LOAD-ERROR/);
  assert.ok(!out.includes("\n"), "one line, so no reply line starts a workflow command");
  assert.notEqual(out, reply, "never the raw text");

  assert.equal(LOGGABLE_REPLY_MAX, 800);
  const long = loggableReply("booking reference ".repeat(100));
  assert.equal(long.length, LOGGABLE_REPLY_MAX + 1);
  assert.ok(long.endsWith("…"));
  assert.equal(long.indexOf("…"), LOGGABLE_REPLY_MAX, "a single ellipsis");
  assert.equal(loggableReply("short. AF-FORM-VISIBLE"), "short. AF-FORM-VISIBLE");
  assert.equal(loggableReply(undefined), "");
});

test("the browse wait is 12 minutes, under the workflow's 20-minute job", () => {
  assert.equal(BROWSE_TIMEOUT_MS, 12 * 60_000);
  const workflow = readFileSync(new URL("../.github/workflows/browser-use-staging.yml", import.meta.url), "utf8");
  const jobMinutes = Number(/timeout-minutes: (\d+)/.exec(workflow)?.[1]);
  assert.ok(BROWSE_TIMEOUT_MS < jobMinutes * 60_000);
});

test("after the browse poll the script logs Tex's words through loggableReply only, even on a timeout", () => {
  const source = readFileSync(new URL("./staging-browser-use-e2e.mjs", import.meta.url), "utf8");
  assert.match(source, /log\(`browse text: \$\{loggableReply\(said\)\}`\);/);
  const verdictAt = source.indexOf('pollUntil("browse reply');
  const loggedAt = source.indexOf("browse text: ");
  assert.ok(verdictAt > 0 && loggedAt > verdictAt, "logged once the browse poll ends");
  assert.ok(loggedAt < source.indexOf("if (!verdict.pass)"), "logged on a fail as well as a pass");
  // The poll throws on a timeout; the log sits in a finally around it, so it still runs.
  const tryAt = source.lastIndexOf("try {", verdictAt);
  const finallyAt = source.indexOf("} finally {", verdictAt);
  assert.ok(tryAt > source.indexOf('send("browse send"'), "the try wraps only the browse poll");
  assert.ok(finallyAt > verdictAt && finallyAt < loggedAt, "the browse text log is in the finally");
  // The text kept is the browse thread's, refreshed on every read, and "(none)" when Tex said nothing.
  assert.match(source, /let said = "\(none\)";/);
  assert.match(source, /said = read\.replies\.map\(\(r\) => r\.text\)\.join\("\\n"\) \|\| "\(none\)";/);
  assert.equal(loggableReply("(none)"), "(none)");
  // The hello thread carries the connect link; nothing of it is logged.
  assert.doesNotMatch(source, /loggableReply\([^)]*(hello|HELLO|token|claimed)/);
});

test("an error prints its code, never its message or data", () => {
  const error = Object.assign(new Error("code 123456 token abc"), { data: { code: "EMAIL_PROOF_REQUIRED", message: "secret 123456" } });
  assert.equal(errorCode(error), "EMAIL_PROOF_REQUIRED");
  assert.equal(errorCode(new TypeError("fetch failed for https://x/?token=abc")), "TypeError");
  assert.equal(errorCode(undefined), "unknown");
});

test("the script never prints a code, token, key or answer", () => {
  const source = readFileSync(new URL("./staging-browser-use-e2e.mjs", import.meta.url), "utf8");
  const printed = [...source.matchAll(/(?:log|console\.(?:log|error|warn|info))\(([^;]*)\);/g)].map((m) => m[1]);
  assert.ok(printed.length > 0);
  for (const args of printed) {
    assert.doesNotMatch(args, /claimed\.code|signed\.|tokens?\b|headers|simulatorKey|DEPLOY_KEY|\.text\b|replies|stdout/i, args);
    // Tex's words reach the log only through loggableReply, never raw.
    if (/said/.test(args)) assert.match(args, /^`browse text: \$\{loggableReply\(said\)\}`$/, args);
  }
  // The CLI path of staging-sign-in-code.mjs prints the code; only the import is used here.
  assert.doesNotMatch(source, /child_process|\bspawn|staging-sign-in-code\.mjs\s+alpha/);
  assert.match(source, /import\("\.\/staging-sign-in-code\.mjs"\)/);
});

test("the workflow is manual, main-only, staging-only, and read-only", () => {
  const workflow = readFileSync(new URL("../.github/workflows/browser-use-staging.yml", import.meta.url), "utf8");
  const on = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
  assert.match(on, /workflow_dispatch:/);
  assert.doesNotMatch(on, /pull_request|push:|schedule|workflow_run|repository_dispatch/);
  assert.match(workflow, /\npermissions:\n {2}contents: read\n/);
  assert.match(workflow, /if: github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch'/);
  assert.match(workflow, /environment: staging\n/);
  assert.doesNotMatch(workflow, /production|PRODUCTION|browserUseFallback/);
  assert.match(workflow, /APP_ENV: staging/);
  assert.match(workflow, /node scripts\/staging-browser-use-e2e\.mjs/);
  assert.doesNotMatch(workflow, /run:[^\n]*staging-sign-in-code/, "the code is issued inside the runner script, never by the CLI");
  // The only secret is the staging deploy key.
  assert.deepEqual([...new Set(workflow.match(/secrets\.[A-Z_]+/g))], ["secrets.CONVEX_DEPLOY_KEY"]);
  // and it is on the script's step alone, not the job (where the install would see it).
  const jobEnv = workflow.slice(workflow.indexOf("    env:\n"), workflow.indexOf("    steps:\n"));
  assert.doesNotMatch(jobEnv, /secrets\./);
});
