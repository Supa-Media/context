import { organizationVisible } from "../settings/organization/visibility";
import type { ConsoleContext, ConsoleData } from "../types";
import { findEntry } from "./tree";
import type { FileEntry } from "./types";

const ORGANIZATION_FOLDER = "organization";

type OrganizationFolderData = Pick<ConsoleData, "contexts" | "selectedContextId" | "demo" | "visitor"> & {
  files: Pick<ConsoleData["files"], "contextId" | "listings">;
};

export function organizationFolderContext(data: OrganizationFolderData, entry: FileEntry | null): ConsoleContext | undefined {
  if (entry?.kind !== "folder" || entry.path !== ORGANIZATION_FOLDER || data.visitor !== undefined) return undefined;
  const context = data.contexts.find((item) => item.id === data.selectedContextId);
  if (!context || !organizationVisible(context, data.demo) || data.files.contextId !== context.id) return undefined;

  // Only the workspace's filtered root listing can establish that this folder is visible.
  return findEntry(data.files.listings, entry.path)?.kind === "folder" ? context : undefined;
}
