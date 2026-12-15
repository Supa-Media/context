import { expect, test } from "@jest/globals";
import { organizationVisible } from "../features/console/settings/organization/visibility";
import { settingsSectionsFor } from "../features/console/settings/sections";

const production = "https://mcp.context.lc/mcp";
const staging = "https://mcp-staging.context.lc/mcp";
const preview = "https://context-mcp-pr801.fake-sub.workers.dev/mcp";
const fixture = "http://localhost:8787/mcp";

test.each([
  [production, "supa", true],
  [production, "lumio", false],
  [production, "another-workspace", false],
  [staging, "lumio", true],
  [staging, "supa", false],
  [preview, "lumio", true],
  [preview, "another-workspace", false],
  [fixture, "supa", false],
  [fixture, "lumio", false],
  ["https://mcp.context.lc.example.org/mcp", "supa", false],
  ["https://context-mcp-pr801.fake-sub.workers.dev.example.org/mcp", "lumio", false],
])("Organization visibility for %s in %s is %s", (endpoint, slug, expected) => {
  const enabled = organizationVisible({ slug, kind: "shared", role: "editor" }, endpoint, false, false);
  expect(settingsSectionsFor("shared", { organization: enabled }).some(({ key }) => key === "organization")).toBe(expected);
});

test("explicit fixture opt-ins still require a shared workspace with member access outside demo", () => {
  const context = { slug: "fixture", kind: "shared", role: "editor" };
  expect(organizationVisible(context, fixture, true, false)).toBe(true);
  expect(organizationVisible(context, fixture, true, true)).toBe(false);
  expect(organizationVisible({ ...context, role: "visitor" }, fixture, true, false)).toBe(false);
  expect(organizationVisible({ ...context, kind: "personal" }, fixture, true, false)).toBe(false);
  expect(organizationVisible(null, production, false, false)).toBe(false);
  expect(organizationVisible({ ...context, slug: "supa", role: "visitor" }, production, false, false)).toBe(false);
  expect(organizationVisible({ ...context, slug: "supa" }, production, false, true)).toBe(false);
});
