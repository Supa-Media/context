/** A workspace with two public forms, its storage and the human check stood in, for the collect link tests. */

import { vi } from "vitest";
import { api } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { PRIVACY_KEY } from "../functions/lib/privacy";
import { encryptSecret, requireKeyset } from "../functions/lib/crypto";
import { MANAGED_BUCKET_PREFIX } from "../functions/lib/managedStorage";
import { TURNSTILE_SECRET_ENV_VAR } from "../functions/lib/turnstile";
import { memoryS3, type MemoryS3 } from "./storeStub.helpers";
import { FAKE_STORAGE, asUser, copyTree, createUser, createWorkspace } from "./fixtures.helpers";
import { setupTest, type TestConvex } from "./fixtures.helpers";
import { renderPrivacyManifest } from "./seededRules.helpers";
import { readNoteAs } from "./readNoteAs.helpers";
import { setTier } from "./rowAccess.helpers";

export const FORM_NOTE = "1-projects/intake/overview.md";
export const RESPONSES = "1-projects/intake/overview-responses.md";
export const LINKED = "1-projects/intake/rates.md";

export const FORM_BODY = [
  "# New project intake",
  "",
  "What I need before a first call. See [the rates](rates.md).",
  "",
  "```form",
  "id: intake",
  `responses: ${RESPONSES}`,
  "layout: table",
  "submit: member",
  "edit_own: true",
  "votes: off",
  "fields:",
  "  - { name: who, type: line, max: 120, required: true }",
  "  - { name: brief, type: text, max: 2000 }",
  "```",
  "",
].join("\n");

export const EDITOR_ONLY_NOTE = "1-projects/intake/staff.md";
export const EDITOR_ONLY_BODY = [
  "# Staff only",
  "",
  "```form",
  "id: staff",
  "responses: 1-projects/intake/staff-responses.md",
  "layout: table",
  "submit: editor",
  "votes: off",
  "fields:",
  "  - { name: note, type: line, max: 80 }",
  "```",
  "",
].join("\n");

/*
  THE SAME FORM IN THE OTHER LAYOUT.

  Every fixture in this file is `layout: table`, which is the dimension it held
  constant while it varied who the caller is. A stamp that is not a handle is
  written into a table cell and into a section *header*, and only one of those
  two is a line the parser has to read back field by field.
*/
export const SECTIONS_NOTE = "1-projects/intake/brief.md";
export const SECTIONS_RESPONSES = "1-projects/intake/brief-responses.md";

export const SECTIONS_BODY = [
  "# Tell me about the work",
  "",
  "```form",
  "id: brief",
  `responses: ${SECTIONS_RESPONSES}`,
  "layout: sections",
  "submit: member",
  "edit_own: true",
  "votes: off",
  "fields:",
  "  - { name: who, type: line, max: 120, required: true }",
  "  - { name: brief, type: text, max: 2000 }",
  "```",
  "",
].join("\n");

export interface Fixture {
  t: TestConvex;
  owner: Id<"users">;
  member: Id<"users">;
  workspaceId: Id<"workspaces">;
  backend: MemoryS3;
  /** What the stubbed Turnstile endpoint answers next. */
  challenge: { verdict: "pass" | "fail" | "down"; calls: number };
}

/**
 * The S3 stub, with Cloudflare's verify endpoint answered beside it.
 *
 * One `fetch` stub for both, because the action reaches for the global and a
 * second stub would replace the first. The verdict is a knob rather than a
 * fixed answer: the three outcomes this route must refuse on are the point.
 */
export function stubFetch(backend: MemoryS3, challenge: Fixture["challenge"]) {
  const s3 = backend.fetchImpl;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("https://challenges.cloudflare.com/")) {
      challenge.calls += 1;
      if (challenge.verdict === "down") throw new Error("network");
      return new Response(JSON.stringify({ success: challenge.verdict === "pass", hostname: new URL(process.env.APP_ORIGIN ?? "https://context.lc").hostname, action: "collect" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return await (s3 as (i: RequestInfo | URL, x?: RequestInit) => Promise<Response>)(input, init);
  };
}

export async function fixture(options: { managed?: boolean } = {}): Promise<Fixture> {
  const t = setupTest();
  const owner = await createUser(t, "owner@example.invalid");
  const member = await createUser(t, "member@example.invalid");

  const workspaceId = await createWorkspace(t, owner, "nora");
  // A personal context, so the member has a username to be recorded under —
  // without one `formActor` refuses before any of this file's rules run.
  await createWorkspace(t, member, "dan");
  await t.run(async (ctx) => {
    await ctx.db.insert("workspaceMembers", {
      workspaceId,
      userId: member,
      role: "member" as const,
      joinedAt: Date.now(),
    });
  });

  const bucket = options.managed
    ? `${MANAGED_BUCKET_PREFIX}${String(workspaceId)}`
    : FAKE_STORAGE.bucket;
  const backend = memoryS3(bucket);
  backend.seed(PRIVACY_KEY, renderPrivacyManifest("para"));
  backend.seed("index.md", "# Context\n");
  // `FORM_NOTE` is deliberately NOT seeded: the author's own `writeNote` is
  // what creates the empty answers file, and seeding it into the bucket would
  // skip the step the feature depends on.
  backend.seed(EDITOR_ONLY_NOTE, EDITOR_ONLY_BODY);
  backend.seed(LINKED, "# Rates\n\nThe numbers.\n");

  const challenge: Fixture["challenge"] = { verdict: "pass", calls: 0 };
  vi.stubGlobal("fetch", stubFetch(backend, challenge));

  const encryptedSecretAccessKey = await encryptSecret(
    FAKE_STORAGE.secretAccessKey,
    requireKeyset(),
    { workspaceId },
  );
  await t.run((ctx) =>
    ctx.db.insert("storageBindings", {
      workspaceId,
      provider: FAKE_STORAGE.provider,
      endpoint: FAKE_STORAGE.endpoint,
      region: FAKE_STORAGE.region,
      bucket,
      accessKeyId: FAKE_STORAGE.accessKeyId,
      encryptedSecretAccessKey,
      capabilities: { conditionalWrite: true },
      status: "connected" as const,
      lastVerifiedAt: Date.now(),
      boundBy: owner,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    }),
  );

  process.env[TURNSTILE_SECRET_ENV_VAR] = "test-secret-not-a-real-key";
  // Key the seeded notes first: every write below then goes through the keyed app, as in production.
  await copyTree(t, workspaceId);
  await setTier(t, { workspaceId, path: "1-projects", visibility: "team" });
  // The author's own save is what creates the empty answers file.
  await asUser(t, owner).action(api.functions.files.writeNote, {
    workspaceId,
    path: FORM_NOTE,
    text: FORM_BODY,
  });
  await asUser(t, owner).action(api.functions.files.writeNote, {
    workspaceId,
    path: SECTIONS_NOTE,
    text: SECTIONS_BODY,
  });
  return { t, owner, member, workspaceId, backend, challenge };
}

/** Mint a link over `path`, in `mode`. */
export async function link(
  f: Fixture,
  mode: "read" | "collect",
  path: string = FORM_NOTE,
): Promise<{ token: string; shareId: Id<"noteShares"> }> {
  const { token } = await asUser(f.t, f.owner).action(api.functions.shares.createLinkShare, {
    workspaceId: f.workspaceId,
    path,
    mode,
  });
  const rows = await asUser(f.t, f.owner).query(api.functions.shares.listShares, {
    workspaceId: f.workspaceId,
  });
  const row = rows.find((candidate) => candidate.token === token);
  return { token, shareId: row!.shareId };
}

/** Answer the form as a stranger with no session at all. */
export function answer(
  f: Fixture,
  token: string,
  values: { field: string; value: string }[] = [{ field: "who", value: "Jordan" }],
) {
  return f.t.action(api.functions.collect.submitThroughLink, {
    token,
    values,
    challenge: "widget-token",
  });
}

/** What the answers file holds now. */
export async function responsesFile(f: Fixture): Promise<string> {
  const file = await readNoteAs(asUser(f.t, f.owner), { workspaceId: f.workspaceId, path: RESPONSES });
  return (file as { text: string }).text;
}

/** The same, for the `sections` form. */
export async function sectionsResponsesFile(f: Fixture): Promise<string> {
  const file = await readNoteAs(asUser(f.t, f.owner), {
    workspaceId: f.workspaceId,
    path: SECTIONS_RESPONSES,
  });
  return (file as { text: string }).text;
}
