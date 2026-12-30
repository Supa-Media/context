import type { FolderJobs } from "./folderRoles.cjs";

export type JobRefusal = { code: "PATH_INVALID" | "FILE_NOT_FOUND" | "DESTINATION_EXISTS"; message: string };
export type JobChange = { clear: string[]; set: string | null };

export function decideJobChange(
  jobs: FolderJobs,
  job: string,
  path: string | null,
  isFolder: (path: string) => boolean,
): JobChange | JobRefusal;
