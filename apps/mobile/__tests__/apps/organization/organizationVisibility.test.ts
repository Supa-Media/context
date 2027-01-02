import { expect, test } from "@jest/globals";
import { organizationVisible } from "../../../../../packages/organization/screens/settings/visibility";
import { settingsSectionsFor } from "../../../features/console/settings/sections";

const cases: ["shared" | "personal", string, boolean, boolean][] = [
  ["shared", "owner", false, true],
  ["shared", "editor", false, true],
  ["shared", "member", false, true],
  ["shared", "visitor", false, false],
  ["shared", "unrecognized", false, false],
  ["shared", "owner", true, false],
  ["personal", "owner", false, false],
];

test.each(cases)("Organization visibility for %s %s (demo %s) is %s", (kind, role, demo, expected) => {
  const enabled = organizationVisible({ kind, role }, demo);
  expect(settingsSectionsFor(kind, { organization: enabled }).some(({ key }) => key === "organization")).toBe(expected);
});

test("Organization stays hidden without a selected workspace", () => {
  expect(organizationVisible(null, false)).toBe(false);
});
