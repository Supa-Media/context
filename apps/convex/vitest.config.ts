import { globSync, readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { defineConfig } from "vitest/config";
import { boxedTestWorkers, refuseWholeSuite } from "../../scripts/test-workers.cjs";

/**
 * A `.wasm` import is a compiled `WebAssembly.Module`, as Wrangler bundles one for the gateway
 * (`apps/mcp/src/search/grepEngine.js`, reached by the tests that import gateway code), and as
 * `apps/mcp/test/tsHook.mjs` loads one for the gateway's own tests.
 */
const compiledWasm = {
  name: "compiled-wasm",
  enforce: "pre" as const,
  load(id: string) {
    if (!id.endsWith(".wasm")) return null;
    const bytes = readFileSync(id).toString("base64");
    return `export default new WebAssembly.Module(Uint8Array.from(atob(${JSON.stringify(bytes)}), (c) => c.charCodeAt(0)));`;
  },
};

/**
 * Most worlds in the tests keep their rows in Convex and have no workspace object, which is where every note's facts
 * are read. These modules are met first by a file of the same name in `__tests__/standIn/`: a workspace whose home is
 * `object` goes on to the real code, any other is answered from its notes' text (`__tests__/factsStandIn.helpers.ts`).
 */
const STOOD_IN = ["nodes/objectFacts", "nodes/objectTreeStore", "websites/siteNotes", "routines/texFacts", "chatHomes/askObject", "noteIds/consoleLayer", "accessHandOff/heldGrants", "workspaceObjects/door", "grants/fromObject"];
const objectStandIn = {
  name: "object-stand-in",
  enforce: "pre" as const,
  async resolveId(this: { resolve(source: string, importer: string | undefined, options: object): Promise<{ id: string } | null> }, source: string, importer: string | undefined) {
    const module = STOOD_IN.find((name) => source.endsWith(name.slice(name.indexOf("/"))) || source.endsWith(`${name}.ts`));
    if (module === undefined || importer === undefined) return null;
    const found = await this.resolve(source, importer, { skipSelf: true });
    return found?.id === `${import.meta.dirname}/functions/lib/${module}.ts` ? `${import.meta.dirname}/__tests__/standIn/${module.slice(module.indexOf("/") + 1)}.helpers.ts` : found;
  },
};

refuseWholeSuite(process.argv.slice(2).filter((arg) => !["run", "watch"].includes(arg)), "pnpm exec vitest run __tests__/<file>");

const TESTS = "__tests__/**/*.test.ts";
const HERE = import.meta.dirname;
/** Recording which files each test uses needs each to load them itself (testImpact.setup.ts). */
const RECORDING = Boolean(process.env.CONVEX_TEST_MAP_RECORD);

/** Files that count waits kept in a module, which another file's stand-in clock leaves set to its own time. */
const COUNTS_WAITS = ["__tests__/personMail.test.ts"];

/**
 * The files that get a freshly loaded backend each: those that swap a module for a stand-in, since a swapped module
 * stays swapped for whatever the worker runs next, and COUNTS_WAITS. Every other file shares one copy per worker,
 * because loading it was most of the suite's time (`__tests__/cleanup.setup.ts` puts back what a file changed).
 */
const fresh = globSync(TESTS, { cwd: HERE }).filter(
  (file) => COUNTS_WAITS.includes(file) || /\bvi\.(mock|doMock|resetModules)\(/.test(readFileSync(`${HERE}/${file}`, "utf8")),
);

/**
 * `convex-test` runs the real functions against an in-memory Convex, so these
 * are integration tests of the authorization rules, not mocks of them. That
 * distinction matters: a mocked `requireWorkspaceAccess` would prove nothing
 * about tenant isolation.
 *
 * `edge-runtime` gives us the same Web Crypto the Convex runtime provides, so
 * the AES-GCM code under test is the code that ships.
 */
export default defineConfig({
  plugins: [compiledWasm, objectStandIn],
  resolve: {
    alias: [
      { find: /^convex-test$/, replacement: `${HERE}/convexTest.testing.ts` },
      { find: /^convex-test-itself$/, replacement: "convex-test" },
    ],
  },
  test: {
    environment: "edge-runtime",
    maxWorkers: boxedTestWorkers(),
    projects: [
      { extends: true, test: { name: "shared", include: [TESTS], exclude: fresh, isolate: RECORDING } },
      { extends: true, test: { name: "fresh", include: fresh } },
    ],
    // A file's first test also pays for loading every function module: past 5s
    // on a loaded runner without anything being wrong.
    testTimeout: 30_000,
    // On pushes to main CI records which files each test used, for the next
    // pull request to pick its tests from (testImpact.setup.ts).
    setupFiles: ["./__tests__/cleanup.setup.ts", ...(RECORDING ? ["./testImpact.setup.ts"] : [])],
    // `@supa-media/convex` ships TypeScript source rather than a build, so it
    // has to be transformed by vite rather than imported natively by node.
    server: { deps: { inline: ["convex-test", "@supa-media/convex"] } },
    env: {
      // Production is free (`lib/premium.ts`, `pricingIsOn`). The suite runs
      // the dormant paid model so it stays proven for when pricing returns;
      // `pricingOff.test.ts` unsets this to prove the free one.
      CONTEXT_PRICING: "on",
      // The CUJ account's address (`lib/testAccount.ts`), a fake: production's
      // real one is a GitHub variable, never written in this public repository.
      TEST_ACCOUNT_EMAIL: "cuj@example.test",
      // A deterministic 32-byte AES-256 key, base64. Obviously fake, and only
      // ever used by the test suite — this repository is public, so a real key
      // must never appear here or anywhere else in source.
      STORAGE_SECRET_ENCRYPTION_KEY:
        "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      // The gateway's half of the two-party secret. Obviously fake, and the
      // suite proves it never reaches a response or an audit row — which is
      // only checkable because the tests know what it is.
      GATEWAY_SECRET: "test-gateway-secret-not-a-real-one",
      // The key sessions and the tickets to a workspace's objects are signed with, made new for every run.
      JWT_PRIVATE_KEY: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
      // The key one-time codes are hashed under (`functions/lib/oneTimeCodes.ts`).
      // Obviously fake. A deployment falls back to its auth signing key; the
      // suite sets this so a test that never mints a session can still issue
      // a code. `oneTimeCodes.test.ts` covers the fallback and the refusal.
      AUTH_CODE_HASH_KEY: "test-code-hash-key-not-a-real-one",
      // The Email Worker's own secret — a *different* value held by a different
      // pair of parties, for the reasons in `lib/gatewayAuth.ts`. Deliberately
      // not a prefix, suffix, or substring of the gateway's, so a test proving
      // "the gateway secret does not open an ingest route" cannot pass by
      // coincidence.
      EMAIL_WORKER_SECRET: "test-email-worker-secret-not-a-real-one",
      // The texting assistant's secret, a third value for a third door.
      AGENT_WORKER_SECRET: "test-agent-worker-secret-not-a-real-one",
      // Where the consent screen lives, and where an invitation link points.
      // `.invalid` is reserved by RFC 2606 and resolves nowhere, so a test that
      // accidentally made a request to it would fail rather than reach
      // something.
      APP_ORIGIN: "https://app.context.invalid",
      // The address invitation mail is sent from. Same convention `auth.ts`
      // uses for sign-in codes; `.invalid` again, so nothing here is a mailbox.
      AUTH_EMAIL_FROM: "invitations@context.invalid",
      // DELIBERATELY EMPTY, and it is the reason the rest of the suite is safe.
      // `sendInvitationEmail` checks this before it reads or writes anything,
      // so with no key every test that invites somebody takes no action at all
      // — no `fetch`, no sign-in code minted, no row touched. The email tests
      // set it themselves, for the length of one test, alongside a stubbed
      // `fetch`. Giving it a value here would point the whole suite at
      // api.resend.com.
      RESEND_API_KEY: "",
    },
  },
});
