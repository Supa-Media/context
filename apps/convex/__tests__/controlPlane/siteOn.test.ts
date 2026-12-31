/**
 * `/gateway/site` `on` — FORMS CUT B2: AN OWNER'S OR EDITOR'S AGENT TURNS THE
 * WEBSITE ON FOR ONE FORM; A MEMBER'S CANNOT, AND NOTHING BESIDE THE FORM
 * GOES LIVE WITH IT.
 *
 * B2 was approved with its review's conditions (Sayo, 2026-12-04)
 * (`projects/forms-and-tables/b-security-review.md`): "Owner or editor only,
 * checked in code, with a test" and "an auto-created site starts with the form
 * page only". What is proved here:
 *
 *  1. A member's, a stranger's and a forged token's call is the bare `null`,
 *     and the site stays off.
 *  2. An editor's agent turns it on: the lifecycle row, the audit line naming
 *     the form, the folder published, and no starter homepage written.
 *  3. A website folder holding anything beside the form is refused with the
 *     reason, and the site stays off.
 *  4. A form page that isn't there is refused; a site already on says so.
 *
 * ## Sabotage record
 *
 *   `recordWebsiteEnabledHandler` back to "owner" for a form → "an editor's agent turns the site on" fails
 *   (a member is stopped first by the grant's editor clearance, as every site action is; the
 *   `authorizeFileAccess` and `recordWebsiteEnabled` checks at `editor` are the second wall behind it)
 *   the `start.others > 0` refusal removed → "a folder holding anything beside the form" fails
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { addMember, createUser, gatewayPost } from "../fixtures.helpers";
import { fixture, readNoteText, writeNote } from "../website.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "./fixtures.helpers";
import { copyTree } from "../fixtures.helpers";

// Each test keys a workspace and runs its tree to the end, which takes longer than the default five seconds.
vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const OWNER = token("on_owner");
const EDITOR = token("on_editor");
const MEMBER = token("on_member");
const STRANGER = token("on_stranger");
const CLIENT = "mcp_client_site_on";
const SCOPES = ["context:read", "context:write"];

const FORM = [
  "# Serve",
  "",
  "```form",
  "id: serve",
  "responses: forms/serve/serve.csv",
  "layout: table",
  "submit: member",
  "fields:",
  "  - { name: name, type: line, max: 120, required: true }",
  "```",
  "",
].join("\n");

async function onFixture() {
  vi.stubEnv("APP_ORIGIN", "https://context.lc");
  const f = await fixture();
  const editor = await createUser(f.t, "on-editor@example.invalid");
  await addMember(f.t, f.workspaceId, editor, "editor", f.owner);
  await copyTree(f.t, f.workspaceId);
  await writeNote(f, "website/serve.md", FORM);
  await registerClient(f.t, CLIENT);
  const grant = (userId: typeof editor, accessToken: string) =>
    seedConnectedClient(f.t, { workspaceId: f.workspaceId, userId, clientId: CLIENT, accessToken, scopes: SCOPES });
  await grant(f.owner, OWNER);
  await grant(editor, EDITOR);
  await grant(f.member, MEMBER);
  await grant(f.stranger, STRANGER);
  return { ...f, editor };
}

type Fixture = Awaited<ReturnType<typeof onFixture>>;
type Answer = { action: "on"; turnedOn: boolean; already?: true; addresses: string[]; settingsUrl: string | null; message?: string } | null;

async function turnOn(f: Fixture, accessToken: string, form?: string): Promise<Answer> {
  const response = await gatewayPost(f.t, "/gateway/site", {
    accessToken,
    expectedWorkspaceId: f.workspaceId,
    action: "on",
    ...(form === undefined ? {} : { path: form }),
  });
  expect(response.status).toBe(200);
  return (await bodyOf(response)).site as Answer;
}

const state = (f: Fixture) =>
  f.t.run(async (ctx) => await ctx.db.query("websiteStates").withIndex("by_workspace", (q) => q.eq("workspaceId", f.workspaceId)).unique());

describe("/gateway/site on", () => {
  test("a member's, a stranger's and a forged token's call is the bare null, and the site stays off", async () => {
    const f = await onFixture();
    for (const accessToken of [MEMBER, STRANGER, token("on_forged")]) {
      expect(await turnOn(f, accessToken, "website/serve.md")).toBeNull();
    }
    expect(await state(f)).toBeNull();
  });

  test("an editor's agent turns the site on for the form, with no starter homepage", async () => {
    const f = await onFixture();
    const answer = await turnOn(f, EDITOR, "website/serve.md");
    expect(answer).toMatchObject({ action: "on", turnedOn: true });
    expect(answer?.addresses).toEqual(["https://context.lc/@atlas"]);
    expect(answer?.settingsUrl).toBe("https://context.lc/console/@atlas?settings=website");

    const row = await state(f);
    expect(row).toMatchObject({ state: "enabled", enabledBy: f.editor });
    const audit = await f.t.run(async (ctx) =>
      (await ctx.db.query("auditEvents").collect()).filter((event) => event.action === "website.enabled"),
    );
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorUserId: f.editor, paths: ["website/serve.md"], details: { source: "agent-form" } });
    // Form-only start: the starter homepage the Settings switch writes is not written here.
    await expect(readNoteText(f, "website/index.md")).rejects.toThrow();

    expect(await turnOn(f, OWNER, "website/serve.md")).toMatchObject({ turnedOn: false, already: true });
  });

  test("a website folder holding anything beside the form is refused, and the site stays off", async () => {
    const f = await onFixture();
    await writeNote(f, "website/about.md", "# About us\n");
    const answer = await turnOn(f, OWNER, "website/serve.md");
    expect(answer).toMatchObject({ turnedOn: false });
    expect(answer?.message).toMatch(/already holds other notes/);
    expect(await state(f)).toBeNull();
  });

  test("a form page that isn't there, or a path outside website/, is refused", async () => {
    const f = await onFixture();
    expect((await turnOn(f, OWNER, "website/nope.md"))?.message).toMatch(/no page at website\/nope\.md/);
    expect((await turnOn(f, OWNER, "forms/serve.md"))?.message).toMatch(/under website\//);
    expect((await turnOn(f, OWNER))?.message).toMatch(/under website\//);
    expect(await state(f)).toBeNull();
  });
});
