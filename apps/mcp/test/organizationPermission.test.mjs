import assert from "node:assert/strict";
import { test } from "node:test";
import { PRE_PARSED_RULES, PrivacyOverrides, SEALED } from "../src/privacy/engine.js";
import { organizationPermissions } from "../src/organization/organizationPermission.js";

const session = {
  actorClientId: "context_console", actorUserId: "person", workspaceId: "workspace",
  workspaceKind: "shared", role: "editor", scope: "team", scopes: ["context:read", "context:write"],
};
const store = {
  actor: { userId: "person", workspaceId: "workspace" },
  async get() {
    return { [PRE_PARSED_RULES]: {
      rules: [
        { prefix: "organization/secret", vis: "private" },
        { prefix: "organization/sealed", vis: SEALED },
        { prefix: "organization", vis: "team" },
      ],
      overrides: new PrivacyOverrides([["organization/reserved.md", "private"]]),
    } };
  },
};
const position = (path, encrypted = false) => ({ path, encrypted });

test("organization edit hints honor folder defaults, exact rules, and sealed files", async () => {
  const { noteWritable, canCreate } = await organizationPermissions({ store, session });
  assert.equal(noteWritable(position("organization/lead.md")), true);
  assert.equal(canCreate("organization/new.md"), true);
  assert.equal(noteWritable(position("organization/lead.md", true)), false);
  for (const path of ["organization/secret/lead.md", "organization/sealed/lead.md", "organization/reserved.md"]) {
    assert.equal(noteWritable(position(path)), false, path);
    assert.equal(canCreate(path), false, path);
  }
  const owner = await organizationPermissions({ store, session: { ...session, role: "owner", scope: "private" } });
  assert.equal(owner.noteWritable(position("organization/secret/lead.md")), true);
  assert.equal(owner.canCreate("organization/sealed/new.md"), false);
});

test("organization write hints require a matching shared session with write scope", async () => {
  for (const denied of [
    { scopes: ["context:read"] }, { role: "member" }, { workspaceKind: "personal" },
    { workspaceId: "somewhere-else" }, { actorClientId: "" }, { labSandbox: true },
  ]) {
    const hints = await organizationPermissions({ store, session: { ...session, ...denied } });
    assert.equal(hints.noteWritable(position("organization/lead.md")), false);
    assert.equal(hints.canCreate("organization/new.md"), false);
  }
  const noRules = await organizationPermissions({ store: { ...store, get: async () => null }, session });
  assert.equal(noRules.canCreate("organization/new.md"), false);
});

test("a write-scoped MCP editor can edit the same accessible notes", async () => {
  const grant = { ...session, actorClientId: "codex" };
  const hints = await organizationPermissions({ store, session: grant });
  assert.equal(hints.noteWritable(position("organization/lead.md")), true);
  assert.equal(hints.canCreate("organization/new.md"), true);
  assert.equal(hints.noteWritable(position("organization/secret/lead.md")), false);
});
