/**
 * The staging setup-steps check's own helpers (`staging-about-you-live.mjs`).
 *
 * Sabotage record (temporary local edits, reverted):
 * 1. `setupVerdict` not checking the ready step: "a notes-ready turn that sent Gmail first fails" fails.
 * 2. `setupVerdict` allowing a link in Tex's words: "a link in Tex's own words fails" fails.
 * 3. `setupVerdict` ignoring `saidYes`: "a yes to Gmail that brings no link fails, and one that brings it passes" fails.
 * 4. `stepsFor` keeping other accounts' rows: "steps are this account's, oldest first" fails.
 * 5. `typedYes` counting links on both sides as after: "the typed yes: one link after it ..." fails.
 * 6. `typedYesProblems` passing none: "the typed-yes bar ..." fails.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SCENARIOS, texTextLines, admitOnPreview, admittedRow, connectPathsOf, linkKindsOf, previewChatTarget, scenariosFor, setupVerdict, stepsFor, targetFor, threadShape, typedYes, typedYesProblems, GMAIL_YES } from "./staging-about-you-live.mjs";

const LINK = "https://staging.example/signin/abcdefABCDEF0123";
const ready = { name: "about_you", outcome: "offered", at: 1 };

test("steps are this account's, oldest first", () => {
  const lines = [
    "Fetching rows...",
    JSON.stringify({ userId: "u1", kind: "step", name: "gmail", outcome: "offered", at: 3 }),
    JSON.stringify({ userId: "u2", kind: "step", name: "about_you", outcome: "done", at: 2 }),
    JSON.stringify({ userId: "u1", kind: "connect", name: "gmail", outcome: "started", at: 4 }),
    JSON.stringify({ userId: "u1", kind: "step", name: "about_you", outcome: "offered", at: 1 }),
    "not json {",
  ].join("\n");
  assert.deepEqual(stepsFor(lines, "u1"), [{ name: "about_you", outcome: "offered", at: 1 }, { name: "gmail", outcome: "offered", at: 3 }]);
});

test("Gmail offered with one link sent by code passes, and Tex's marks are reported", () => {
  const verdict = setupVerdict({ texts: ["What do you do?", "Thanks! Connect your Gmail next.", LINK], steps: [ready, { name: "about_you", outcome: "done", at: 2 }, { name: "gmail", outcome: "offered", at: 3 }] });
  assert.deepEqual(verdict.problems, []);
  assert.deepEqual(verdict.marks, ["about_you:offered", "about_you:done", "gmail:offered"]);
  assert.equal(verdict.links, 1);
  assert.equal(verdict.gmailInWords, true);
});

test("Gmail in Tex's words is reported apart from the link itself", () => {
  assert.equal(setupVerdict({ texts: ["What do you do?", LINK], steps: [ready] }).gmailInWords, false);
  assert.equal(setupVerdict({ texts: ["Want to connect your Gmail?"], steps: [ready] }).gmailInWords, true);
});

test("a skip with no Gmail offer and no link passes", () => {
  assert.deepEqual(setupVerdict({ texts: ["Sure, ask me anything."], steps: [ready, { name: "about_you", outcome: "skipped", at: 2 }] }).problems, []);
});

test("a notes-ready turn that sent Gmail first fails", () => {
  const { problems } = setupVerdict({ texts: ["Your notes are set up!", LINK], steps: [{ name: "gmail", outcome: "offered", at: 1 }] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^ready:/);
});

test("a link in Tex's own words fails, and so does a link nobody offered or a second one", () => {
  assert.match(setupVerdict({ texts: [`Connect here: ${LINK}`], steps: [ready, { name: "gmail", outcome: "offered", at: 2 }] }).problems.join(), /own words/);
  assert.match(setupVerdict({ texts: [LINK], steps: [ready] }).problems.join(), /not offered/);
  assert.match(setupVerdict({ texts: [LINK, LINK], steps: [ready, { name: "gmail", outcome: "offered", at: 2 }] }).problems.join(), /2 sign-in links/);
});

test("scenarios are the six kinds, all by default, and an unknown one is refused", () => {
  assert.deepEqual(scenariosFor(""), ["typed", "voice", "skip", "decline", "gmail", "session"]);
  assert.deepEqual(scenariosFor("all"), Object.keys(SCENARIOS));
  assert.deepEqual(scenariosFor("skip"), ["skip"]);
  assert.throws(() => scenariosFor("everything"), /scenario/);
});

test("nothing printed names an account, a key, a link or anybody's words", () => {
  const source = readFileSync(new URL("./staging-about-you-live.mjs", import.meta.url), "utf8");
  const logged = source.match(/log\(`[^`]*`\)|log\("[^"]*"\)/g) ?? [];
  assert.ok(logged.length >= 5);
  for (const line of logged) assert.doesNotMatch(line, /userId|DEPLOY_KEY|\$\{words|\$\{text|\$\{phone|\$\{link\b|messages/);
});

test("a yes to Gmail that brings no link fails, and one that brings it passes", () => {
  const ready = { name: "about_you", outcome: "offered", at: 1 };
  const asked = ["What do you do?", "Got it. Want to connect your Gmail?", "Great."];
  assert.match(setupVerdict({ texts: asked, steps: [ready], saidYes: true }).problems.join(), /said yes to Gmail/);
  const linked = setupVerdict({ texts: [...asked, LINK], steps: [ready, { name: "gmail", outcome: "offered", at: 2 }], saidYes: true });
  assert.deepEqual(linked.problems, []);
  assert.deepEqual(setupVerdict({ texts: asked, steps: [ready] }).problems, [], "without a yes, Tex's choice is reported, never failed");
});

test("links in Tex's own words that are not the sign-in link are counted", () => {
  const ready = { name: "about_you", outcome: "offered", at: 1 };
  assert.equal(setupVerdict({ texts: ["Connect here: https://app.example/connect/gmail", LINK], steps: [ready] }).otherLinks, 1);
  assert.equal(setupVerdict({ texts: ["No links here.", LINK], steps: [ready] }).otherLinks, 0);
});

test("link kinds name the page by its path's shape, never the host", () => {
  assert.deepEqual(linkKindsOf(["Open https://app.example/connect/gmail then", "See https://accounts.google.com/x", LINK, "https://app.example/privacy", "https://app.example/a"]), ["connect", "google", "other", "privacy", "signin"]);
});

test("the gmail scenario needs the mark, exactly one sign-in link from code and no link in Tex's own words", () => {
  const ready = { name: "about_you", outcome: "offered", at: 1 };
  const offered = { name: "gmail", outcome: "offered", at: 2 };
  assert.deepEqual(setupVerdict({ texts: ["Got it. Sending the Gmail link now.", LINK], steps: [ready, offered], expectGmail: true }).problems, []);
  assert.match(setupVerdict({ texts: ["Connect here https://app.example/connect/gmail"], steps: [ready], expectGmail: true }).problems.join(), /never marked.*0 sign-in links.*own texts carried a link/);
  const curated = { name: "curated_list", outcome: "offered", at: 3 };
  assert.match(setupVerdict({ texts: ["Sending the Gmail link now.", LINK], steps: [ready, offered], expectGmail: true, expectCurated: true }).problems.join(), /never offered the list/);
  assert.deepEqual(setupVerdict({ texts: ["Sending the Gmail link now.", LINK], steps: [ready, offered, curated], expectGmail: true, expectCurated: true }).problems, []);
  assert.match(setupVerdict({ texts: ["Also https://app.example/connect/gmail", LINK], steps: [ready, offered], expectGmail: true }).problems.join(), /own texts carried a link/);
  assert.ok(Object.hasOwn(SCENARIOS, "gmail"));
});

test("connect paths drop the host and hide anything that could be a code", () => {
  assert.deepEqual(connectPathsOf(["Tap https://app.example/connect/gmail?ws=abc.", `Or ${LINK}`, "https://app.example/settings/connected/q8Zk2LmN0pQrStUv"]), ["/connect/gmail?…", "/settings/connected/:id"]);
});

test("a picture code sent is not a link in Tex's own words", () => {
  const ready = { name: "about_you", outcome: "offered", at: 1 };
  const offered = { name: "gmail", outcome: "offered", at: 2 };
  for (const picture of ["[picture https://app.example/og/google-connect.png]", "[picture: https://app.example/og/google-connect.png]"]) {
    const verdict = setupVerdict({ texts: ["Sending the Gmail link now.", LINK, picture], steps: [ready, offered], expectGmail: true });
    assert.deepEqual(verdict.problems, []);
    assert.equal(verdict.otherLinks, 0);
  }
  assert.match(setupVerdict({ texts: ["See [picture https://app.example/x.png] and more", LINK], steps: [ready, offered], expectGmail: true }).problems.join(), /own texts carried a link/);
});

test("the thread's shape says who sent what, in order, and never a word, host or code", () => {
  const shape = threadShape([
    { dir: "out", text: "I run a bakery." },
    { dir: "in", text: "Nice. Want to connect your Gmail?" },
    { dir: "in", text: LINK },
    { dir: "in", text: "[picture https://app.example/og/google-connect.png]" },
    { dir: "out", text: "Yes" },
    { dir: "in", text: "Tap https://app.example/add-gmail" },
  ]);
  assert.equal(shape, "you tex code:signin code:picture you tex+connect");
  assert.doesNotMatch(shape, /example|bakery|abcdef/);
});

test("a preview run texts that preview's Worker, with its own simulator key and deployment", () => {
  const env = { APP_ENV: "preview", PREVIEW_NAME: "pr42", PREVIEW_AGENT_ORIGIN: "https://context-agent-pr42.fake-sub.workers.dev/", CONVEX_DEPLOY_KEY: "preview:fake-team:fake-project|fake-secret" };
  const target = targetFor(env);
  assert.deepEqual(target, { origin: "https://context-agent-pr42.fake-sub.workers.dev", preview: "pr42" });
  const chat = previewChatTarget(env, target.preview, "+12125550142");
  assert.deepEqual(chat.dataFlags, ["--preview-name", "pr42"]);
  assert.match(chat.simulatorKey, /^[0-9a-f]{64}$/);
  assert.deepEqual(previewChatTarget(env, null, "+12125550142"), {});
});

test("a preview run refuses another preview's Worker, a non-main ref and a missing key", () => {
  const env = { APP_ENV: "preview", PREVIEW_NAME: "pr42", PREVIEW_AGENT_ORIGIN: "https://context-agent-pr42.fake-sub.workers.dev", CONVEX_DEPLOY_KEY: "preview:fake-team:fake-project|fake-secret" };
  assert.throws(() => targetFor({ ...env, PREVIEW_AGENT_ORIGIN: "https://context-agent-pr43.fake-sub.workers.dev" }), /PREVIEW_AGENT_ORIGIN/);
  assert.throws(() => targetFor({ ...env, PREVIEW_AGENT_ORIGIN: "https://tex.context.lc" }), /PREVIEW_AGENT_ORIGIN/);
  assert.throws(() => targetFor({ ...env, PREVIEW_AGENT_ORIGIN: "https://context-agent-pr42.fake-sub.workers.dev.evil.com" }), /PREVIEW_AGENT_ORIGIN/);
  assert.throws(() => targetFor({ ...env, PREVIEW_NAME: "staging" }), /PREVIEW_NAME/);
  assert.throws(() => targetFor({ ...env, CONVEX_DEPLOY_KEY: "" }), /CONVEX_DEPLOY_KEY/);
  assert.throws(() => targetFor({ ...env, CONVEX_DEPLOY_KEY: undefined }), /CONVEX_DEPLOY_KEY/);
  assert.throws(() => targetFor({ ...env, GITHUB_ACTIONS: "true", GITHUB_REF: "refs/heads/branch" }), /main/);
});

// Torvalds on #1646. Convex ignores the preview name for any other kind of key, so the run would reach that key's deployment.
test("a preview run takes a project's preview deploy key only, and never repeats a refused one", () => {
  const env = { APP_ENV: "preview", PREVIEW_NAME: "pr42", PREVIEW_AGENT_ORIGIN: "https://context-agent-pr42.fake-sub.workers.dev" };
  assert.equal(targetFor({ ...env, CONVEX_DEPLOY_KEY: "preview:fake-team:fake-project|fake-secret" }).preview, "pr42");
  const refused = {
    production: "prod:fake-deployment-123|fake-secret",
    development: "dev:fake-deployment-123|fake-secret",
    "project token": "project:fake-team:fake-project|fake-secret",
    "one preview deployment's own": "preview:fake-deployment-123|fake-secret",
    "admin, no kind": "fake-deployment-123|fake-secret",
    "unknown kind": "custom:fake-team:fake-project|fake-secret",
    "kind not at the start": "prod:preview:fake-project|fake-secret",
    "no secret": "preview:fake-team:fake-project|",
    "no kind or name": "fake-secret",
  };
  for (const [kind, key] of Object.entries(refused)) {
    assert.throws(() => targetFor({ ...env, CONVEX_DEPLOY_KEY: key }), (error) => /must be a preview deploy key/.test(error.message) && !/fake/.test(error.message), kind);
  }
});

test("a preview run admits its fictional number on that preview before it texts, and staging admits nothing", () => {
  const calls = [];
  admitOnPreview({}, "pr42", "+12125550142", (args) => calls.push(args));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 9), ["import", "--table", "waitlist", "--append", "--yes", "--format", "jsonLines", "--preview-name", "pr42"]);
  admitOnPreview({}, null, "+12125550142", (args) => calls.push(args));
  assert.equal(calls.length, 1);
  assert.deepEqual(Object.keys(admittedRow("+12125550142", 5)).sort(), ["admittedAt", "joinedAt", "phone", "source", "status"]);
  assert.equal(admittedRow("+12125550142", 5).status, "admitted");
  assert.throws(() => admittedRow("+14155550000"));
});

// Billy's curated-list check (t_3skj): Tex's texts can be printed for a synthetic run, and only then.
// Sabotage, confirmed: dropping the 555-01XX test fails "a real number is refused"; returning lines with the flag
// left out fails "off by default".
test("Tex's texts print only with PRINT_TEX_TEXTS=1, off by default, and only for a fictional number", () => {
  const texts = ["Here are three picks:\n1. Lark\n2. Fern", "https://staging.context.lc/signin/abc"];
  assert.deepEqual(texTextLines({}, "session", "+12025550142", texts), [], "off by default");
  assert.deepEqual(texTextLines({ PRINT_TEX_TEXTS: "0" }, "session", "+12025550142", texts), []);
  assert.deepEqual(texTextLines({ PRINT_TEX_TEXTS: "1" }, "session", "+12025550142", texts), [
    "session: tex 1: Here are three picks:\n1. Lark\n2. Fern",
    "session: tex 2: (a sign-in link, withheld)",
  ]);
  assert.throws(() => texTextLines({ PRINT_TEX_TEXTS: "1" }, "session", "+12025550199x", texts), /synthetic/);
  assert.throws(() => texTextLines({ PRINT_TEX_TEXTS: "1" }, "session", "+12025551234", texts), /synthetic/, "a real number is refused");
  assert.throws(() => texTextLines({ PRINT_TEX_TEXTS: "yes" }, "session", "+12025550142", texts), /must be 1/);
});

// Bug Basher on #487: the repository is public, so Actions logs are; a printed text must never carry a link's state.
// Sabotage, confirmed: printing `String(text)` in place of `maskedLinks(text)` fails here.
test("a printed text masks every link: no host, id, code or query", () => {
  const [line] = texTextLines({ PRINT_TEX_TEXTS: "1" }, "s", "+12025550142", ["Connect: https://staging.context.lc/connect/gmail?state=abc123. Or https://accounts.google.com/o/oauth2/v2/auth?code=zz9"]);
  assert.equal(line, "s: tex 1: Connect: [link /connect/gmail?…]. Or [link /o/:id/:id/auth?…]");
  assert.doesNotMatch(line, /abc123|zz9|state=|code=|context\.lc|google\.com/);
});

// #490: a never-seen number signs up only on a preview (staging answers the staff persona alone since tex#445), so the
// preview workflow takes the print input too. Sabotage, confirmed: dropping its PRINT_TEX_TEXTS line fails here.
test("both about-you workflows pass print_tex_texts through as PRINT_TEX_TEXTS, off by default", () => {
  for (const name of ["about-you-preview.yml", "about-you-staging.yml"]) {
    const text = readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
    assert.match(text, /print_tex_texts:\n(?:\s+\w+:.*\n)*?\s+default: false\n/, `${name} offers the input, off`);
    assert.match(text, /PRINT_TEX_TEXTS: \$\{\{ inputs\.print_tex_texts && '1' \|\| '' \}\}/, `${name} passes it`);
    assert.match(text, /options: \[[^\]]*\bsession\b[^\]]*\]/, `${name} offers the session scenario`);
  }
});

test("the typed yes: one link after it passes; a link before it, or none after, shows; no yes is null", () => {
  const you = (text) => ({ dir: "out", text });
  const tex = (text) => ({ dir: "in", text });
  const about = you("I run a small bakery.");
  assert.deepEqual(typedYes([about, tex("Want to connect Gmail?"), you(GMAIL_YES), tex("Here it is."), tex(LINK)]), { before: 0, after: 1 });
  assert.deepEqual(typedYes([about, tex(LINK), tex("Connect Gmail?"), you(GMAIL_YES), tex("Done.")]), { before: 1, after: 0 });
  assert.equal(typedYes([about, tex("Connect Gmail?")]), null);
  assert.ok(SCENARIOS.gmail.includes(GMAIL_YES) && SCENARIOS.session.includes(GMAIL_YES), "the Gmail scenarios type the yes");
});

test("the typed-yes bar (option (a)): one link with the offer or after the yes passes; none or two fails", () => {
  assert.deepEqual(typedYesProblems({ before: 0, after: 1 }), []);
  assert.deepEqual(typedYesProblems({ before: 1, after: 0 }), []);
  assert.equal(typedYesProblems({ before: 0, after: 0 }).length, 1);
  assert.equal(typedYesProblems({ before: 1, after: 1 }).length, 1);
});
