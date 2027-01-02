import { expect, it } from "@jest/globals";
import * as OrganizationFolderEntry from "../../../../../packages/organization/screens/settings/OrganizationFolderEntry";
import * as OrganizationFolderModule from "../../../../../packages/organization/screens/settings/OrganizationFolder";

it("hands settings the same Organization folder with code splitting off", () => {
  expect(OrganizationFolderEntry.OrganizationFolder).toBe(OrganizationFolderModule.OrganizationFolder);
});
