/// <reference types="vite/client" />
/**
 * EVERY OPERATOR-SET VARIABLE THE CONTROL PLANE READS IS ONE THE DEPLOY PUSHES.
 *
 * `.github/workflows/deploy-convex.yml` exists because `convex deploy` does not
 * carry environment variables: a value set by hand in the dashboard survives
 * until somebody forgets it, and a value in the GitHub `production` environment
 * reaches the deployment only if that workflow's loop names it.
 *
 * The loop is a hand-maintained list, and the failure mode is silent in both
 * directions. `AUTH_EMAIL_FROM` was missing from it until 2026-09-05 — the
 * From: address on every sign-in code, out of step with GitHub, with nothing to
 * say so. `FORM_NOTIFY_EMAIL_FROM` was missing from it the day form
 * notifications shipped, which is how this test came to be written: the feature
 * worked, its one operator knob could not be turned, and the suite was green.
 *
 * So: collect the variable names the control plane actually reads, and require
 * each to be either **in the workflow's loop** or **in `SET_ELSEWHERE` below,
 * with a reason**. Adding a `process.env` read to `functions/` now forces that
 * choice at review time rather than at the first support question.
 *
 * It deliberately does not check the reverse direction. The loop may name a
 * variable nothing here reads yet — a feature flag landing ahead of its code is
 * ordinary, and failing on it would push people to leave it out of the loop,
 * which is the bug this file is about.
 *
 * ## There is a second guard, one link further up the chain
 *
 * `scripts/check-secrets-allowlist.mjs` checks that a name a workflow reads as
 * `secrets.NAME` is one the 1Password → GitHub sync actually supplies. That is
 * the hop *into* the GitHub environment; this file is the hop *out of* it, onto
 * the Convex deployment. A name can pass either and fail the other, so adding
 * an operator-set variable means touching `secrets-allowlist.json` as well —
 * the three names added alongside this file were caught by that checker, not
 * by this one.
 */

import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

function repoFile(relative: string): string {
  return fileURLToPath(new URL(`../../../${relative}`, import.meta.url));
}

/**
 * Names the deploy has no business pushing, each with the reason it is exempt.
 *
 * A name reaches this list because something *other than the GitHub production
 * environment* is responsible for it. "We have not got round to it" is not a
 * reason, and a name parked here to quiet the test is the failure this file
 * exists to make loud.
 */
const SET_ELSEWHERE: Record<string, string> = {
  POSTHOG_ERRORS_ENABLED:
    "the way back, set by hand to exactly `false`; error capture is on wherever POSTHOG_PROJECT_TOKEN is set, and a " +
    "deploy must not silently stop it",
  FEEDBACK_DESTINATION:
    "set by hand: `notes` ends the Sentry copy of feedback after the side-by-side run, `sentry` is the way back; " +
    "absent files both (docs/observability.md), and a deploy must not change which",
  APP_ENV: "synced only by scripts/staging-env.mjs; absent production value keeps the staging bypass disabled",
  STAGING_CONVEX_DEPLOYMENT: "synced only by scripts/staging-env.mjs from the staging GitHub environment variable",
  CONVEX_TEST_MAP_RECORD:
    "read only by the test runner (vitest.config.ts, testImpact.setup.ts), which CI points at a " +
    "directory on pushes to main to record the Convex test map; no deployed function reads it",
  CONVEX_CLOUD_URL: "set by Convex itself on every deployment; used to verify the staging selector",
  CONVEX_SITE_URL: "set by Convex itself on every deployment; nothing to push",
  JWKS:
    "the public half of the auth signing key pair, set once with JWT_PRIVATE_KEY when a deployment is " +
    "set up (staging syncs both through scripts/staging-env.mjs); served by lib/httpSecurityHeaders.ts as " +
    "@convex-dev/auth serves it, and a deploy must not be able to swap the key that verifies every session",
  AUTH_CODE_HASH_KEY:
    "optional key for one-time code hashes (`lib/oneTimeCodes.ts`); absent falls back to " +
    "JWT_PRIVATE_KEY, which is set once by hand like JWKS. Set by hand too, never by a deploy: " +
    "changing it invalidates every outstanding code",
  INGESTION_RECEIVER:
    "flipped by hand once, when Email Routing is actually pointed at the Worker — " +
    "a deploy must not be able to turn ingestion live",
  CONTEXT_PRICING:
    "absent is free (owner, 2026-10-20); pricing comes back only when someone sets it to `on` " +
    "by hand, so a deploy must never be able to start charging",
  CONTEXT_TREE_PATHS:
    "the test suite's way to build every workspace's paths from parents (`lib/nodes/paths.ts`); " +
    "a deployment flips workspaces one at a time on their own rows, never all at once from the environment",
  FREE_MANAGED_STORAGE:
    "an emergency brake set by hand to exactly `disabled`; normal production is on when " +
    "the managed account is configured, and a deploy must not silently disable existing signup",
  CONVEX_VECTORIZE_REBUILD:
    "manual recovery only (SUPA-93). Absent stops legacy semantic indexing. A deploy must never enable a paid rebuild.",
  MEANING_SEARCH_ROLLOUT:
    "an emergency brake set by hand to exactly `disabled`; search by meaning reaches every " +
    "workspace by default, and a deploy must not silently stop that rollout",
  FAST_SEARCH_ROLLOUT:
    "an emergency brake set by hand to exactly `disabled`; fast search reaches every " +
    "workspace by default, and a deploy must not silently stop that rollout",
  FEEDBACK_INTAKE:
    "an emergency brake set by hand to exactly `disabled`; intake is on whenever " +
    "FEEDBACK_SENTRY_DSN is set, and a deploy must not silently stop reports",
  OPEN_SIGNUP:
    "a self-host's switch back to open sign-up, set by hand; our deployments are invite-only " +
    "and a deploy must never be able to open them",
  TEX_NAME_FIRST_SETUP:
    "set by hand (`lib/textSetup/nameFirst.ts`); absent, only staging and previews answer that the about-you comes " +
    "before Gmail, so a deploy must not switch what production's ready answer says",
  SPLICED_SCAN_FULL:
    "set by hand only after the splice scan's full scope is signed off (`functions/splicedScan.ts`); absent, " +
    "the scan reads activity files only, so a deploy must never widen it",
  PHONE_CHECK_EXEMPT_EMAILS:
    "test inboxes set by hand on a deployment whose sign-in tests use them; absent exempts " +
    "nobody, which is the safe default",
  TEXTS_LINK_ORIGIN:
    "set only on a preview, by its own Convex env (`packages/sandbox/src/convex-env.mjs`) when dev sign-in " +
    "is on; read only on an isolated preview, so staging and production never push it",
  HOME_SITE_HANDLE:
    "a self-host's own homepage handle; our deployments leave it unset and get the " +
    "default, `context-lc`, which is also the router's default",
};

/** Every `.ts` under a directory, skipping tests and generated code. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "__tests__" || entry === "_generated" || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sources(path));
      continue;
    }
    if (entry.endsWith(".ts")) out.push(path);
  }
  return out;
}

/**
 * The names this file reads out of the environment.
 *
 * Two shapes, because the codebase uses both and a guard that knew only one
 * would be defeated by the other. `process.env.NAME` is the direct read;
 * `const SOMETHING_ENV_VAR = "NAME"` is the indirection `lib/crypto.ts`,
 * `lib/gatewayAuth.ts` and `functions/formNotify.ts` all use so the string
 * appears once.
 */
function envNamesIn(source: string): string[] {
  const names: string[] = [];
  for (const m of source.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) names.push(m[1]);
  for (const m of source.matchAll(/process\.env\[\s*"([A-Z][A-Z0-9_]*)"\s*\]/g)) names.push(m[1]);
  for (const m of source.matchAll(/ENV(?:_VAR)?\s*=\s*"([A-Z][A-Z0-9_]*)"/g)) names.push(m[1]);
  return names;
}

/**
 * The names the workflow's sync step passes to `scripts/convex-env-sync.mjs`.
 *
 * Since 2026-10-07 the step is one batched call rather than a
 * `for var in … ; do` loop of `convex env set`. The file still has such a
 * loop — the shorter one in "Verify the control plane has what it needs" —
 * which is exactly what an older version of this reader silently started
 * matching once the sync loop was gone. The sentinels below are what caught
 * it: they keep this function reading the sync list and not the verify list.
 */
function workflowSyncList(): Set<string> {
  const workflow = readFileSync(repoFile(".github/workflows/deploy-convex.yml"), "utf8");
  // The command and every `\`-continued line after it, up to the first line
  // that does not continue.
  const call = workflow.match(/node scripts\/convex-env-sync\.mjs((?:[^\n]*\\\n)*[^\n]*)/);
  if (call === null) throw new Error("no `node scripts/convex-env-sync.mjs` call in deploy-convex.yml");
  const names = new Set(
    call[1].replace(/\\\s*\n/g, " ").split(/\s+/).filter((n) => n.length > 0),
  );
  // Present in the sync loop and absent from the verify loop, so this says
  // which of the two was read rather than merely that something was.
  for (const sentinel of ["RESEND_API_KEY", "TURNSTILE_SECRET_KEY"]) {
    if (!names.has(sentinel)) {
      throw new Error(`read a list without ${sentinel} — this is not the sync list`);
    }
  }
  return names;
}

describe("the deploy pushes what the control plane reads", () => {
  const read = new Set<string>();
  for (const path of sources(repoFile("apps/convex"))) {
    for (const name of envNamesIn(readFileSync(path, "utf8"))) read.add(name);
  }

  it("finds the reads at all", () => {
    // A regex that matched nothing would make every assertion below vacuous.
    expect(read.has("RESEND_API_KEY")).toBe(true);
    expect(read.has("GATEWAY_SECRET")).toBe(true);
    expect(read.size).toBeGreaterThan(10);
  });

  it("names every one of them in the loop, or exempts it with a reason", () => {
    const synced = workflowSyncList();
    const unaccounted = [...read]
      .filter((name) => !synced.has(name) && SET_ELSEWHERE[name] === undefined)
      .sort();
    expect(unaccounted).toEqual([]);
  });

  it("never enables the retired semantic indexer on deploy", () => {
    expect(workflowSyncList().has("CONVEX_VECTORIZE_REBUILD")).toBe(false);
  });

  it("keeps the exemptions honest", () => {
    // An exemption for a name nothing reads any more is stale documentation
    // about a risk that no longer exists, and hides the next real one.
    const stale = Object.keys(SET_ELSEWHERE).filter((name) => !read.has(name)).sort();
    expect(stale).toEqual([]);
    for (const reason of Object.values(SET_ELSEWHERE)) {
      expect(reason.length).toBeGreaterThan(20);
    }
  });
});

/**
 * AND NOBODY MAY *ENUMERATE* THE ENVIRONMENT, ONLY READ IT BY NAME.
 *
 * Convex's `process.env` answers a named read and lists no keys, so
 * `{ ...process.env }` is an **empty object** there and
 * `Object.keys(process.env)` is an empty array. That is not a theory: a change
 * shipped `twilioSmsKeys({ ...process.env, TWILIO_MESSAGING_SERVICE_SID: id })`,
 * which arrived carrying only the ID, returned `null` for want of the account
 * keys, and sent every sign-in code through Verify instead. The admin panel
 * saved the value and nothing changed. A later change fixed it by naming each key.
 *
 * The guard above could not catch it, and the reason is worth keeping: it
 * collects reads **by name**, and an enumeration names nothing, so it
 * contributed no names and passed. This closes that gap from the other side.
 *
 * It fails closed here and did there — no key, no call — but the next spread
 * might gate a check rather than a credential, and an empty environment would
 * then make the check vacuous rather than refuse.
 */
describe("the control plane reads the environment by name", () => {
  /** Spread, `Object.*` over it, or `for (… in …)`: every way to ask for its keys. */
  const ENUMERATIONS = [
    /\.\.\.\s*process\.env/,
    /Object\s*\.\s*(?:keys|values|entries|assign|getOwnPropertyNames|fromEntries)\s*\(\s*process\.env/,
    /for\s*\(\s*(?:const|let|var)\s+[\w$]+\s+in\s+process\.env/,
    /JSON\s*\.\s*stringify\s*\(\s*process\.env\s*\)/,
  ];

  const offenders: string[] = [];
  for (const path of sources(repoFile("apps/convex"))) {
    const source = readFileSync(path, "utf8");
    if (ENUMERATIONS.some((pattern) => pattern.test(source))) offenders.push(path);
  }

  it("finds an enumeration when there is one", () => {
    // Calibration: a guard whose patterns match nothing proves nothing.
    const samples = [
      "const all = { ...process.env, A: 1 };",
      "Object.keys(process.env).forEach(f);",
      "for (const name in process.env) read(name);",
      "log(JSON.stringify(process.env));",
    ];
    for (const sample of samples) {
      expect(ENUMERATIONS.some((pattern) => pattern.test(sample))).toBe(true);
    }
    // And does not fire on an ordinary named read.
    expect(ENUMERATIONS.some((pattern) => pattern.test('const k = process.env.GATEWAY_SECRET;'))).toBe(false);
  });

  it("nothing under apps/convex enumerates it", () => {
    expect(offenders).toEqual([]);
  });
});
