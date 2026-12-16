import { expect, test } from "@jest/globals";
import { organizationFolderContext } from "../features/console/files/organizationFolderContext";
import type { FileEntry, FolderListing } from "../features/console/files/types";
import type { ConsoleContext } from "../features/console/types";

const context: ConsoleContext = {
  id: "team-id", slug: "team", displayName: "Team", kind: "shared", role: "member", status: "ok",
};
const folder: FileEntry = {
  path: "organization", name: "organization", kind: "folder", visibility: "team", inherited: "team",
  exception: false, readOnly: false,
};
const root: FolderListing = {
  path: "", entries: [folder], folderDefault: "team", manifestUsable: true, truncated: false,
};
const data = {
  contexts: [context], selectedContextId: context.id, demo: false,
  files: { contextId: context.id, listings: { "": root } },
} satisfies Parameters<typeof organizationFolderContext>[0];

test("the ordinary folder's visible root entry opens the chart", () => {
  expect(organizationFolderContext(data, folder)).toBe(context);
  expect(organizationFolderContext(data, { ...folder, path: "nested/organization" })).toBeUndefined();
  expect(organizationFolderContext(data, { ...folder, kind: "file" })).toBeUndefined();
  expect(organizationFolderContext(data, null)).toBeUndefined();
});

test("a guessed path or previously cached child listing cannot enable a hidden folder's chart", () => {
  const child = { ...root, path: folder.path, entries: [] };
  const files = { ...data.files, listings: { organization: child, "": { ...root, entries: [] } } };
  expect(organizationFolderContext({ ...data, files }, folder)).toBeUndefined();
  expect(organizationFolderContext({ ...data, files: { ...files, listings: { organization: child } } }, folder)).toBeUndefined();
  expect(organizationFolderContext({ ...data, files: { ...data.files, contextId: "stale-workspace" } }, folder)).toBeUndefined();
});

test("demo, personal and visitor browsing do not receive the chart", () => {
  expect(organizationFolderContext({ ...data, demo: true }, folder)).toBeUndefined();
  expect(organizationFolderContext({ ...data, contexts: [{ ...context, kind: "personal" }] }, folder)).toBeUndefined();
  expect(organizationFolderContext({ ...data, contexts: [{ ...context, role: "visitor" }] }, folder)).toBeUndefined();
});
