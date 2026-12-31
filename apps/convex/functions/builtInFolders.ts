/**
 * Built-in folders: adding one a workspace does not have yet (an extra from
 * "Add a folder", or a main folder an older workspace lacks; editor, like any
 * new folder; `lib/fileOps/builtInFolders.ts`), and which folder does each job
 * (owner, 2026-10-18; the rule is `folderJobChange.cjs`, run by the workspace object).
 */

import { v } from "convex/values";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { type ActionCtx, action } from "../_generated/server";
import { folderJobs, type FolderJobs, JOB_LABEL } from "@context/shared/src/folderRoles.cjs";
import {
  INBOX_PARTS,
  INBOX_PART_LABEL,
  JOB_GROUP,
  JOB_LINE,
  SHOWN_JOBS,
  canGiveJob,
  canRemoveJob,
  guessFolderJobs,
} from "@context/shared/src/folderJobInfo.cjs";
import { callerId } from "./lib/filesFns/access";
import type { OperationResult } from "./lib/filesFns/operationTypes";
import { type Clearance, clearanceOf } from "./lib/clearance";
import { requireFolderPath } from "./lib/fileOps/paths";
import { toConvexError } from "./lib/filesFns/operationErrors";
import { FileOpError, notFound } from "./lib/fileOps/errors";
import { consoleWorkspaceClient } from "./lib/workspaceObjects/door";
import { onObject } from "./lib/workspaceObjects/home";
import { fileAccessOf } from "./lib/filesFns/fileAccess";

/** Add the folder for `role` ("clients", "teams", "products", or a main role) under its fixed name. */
export const add = action({
  args: { workspaceId: v.id("workspaces"), role: v.string() },
  returns: v.object({ path: v.string(), readme: v.string() }),
  handler: async (ctx, args): Promise<{ path: string; readme: string }> => {
    const actorUserId = await callerId(ctx);
    const { scope, grantedNames } = await fileAccessOf(ctx, {
      actorUserId,
      workspaceId: args.workspaceId,
      minimum: "editor",
    });
    const result = (await ctx.runAction(internal.functions.files.runFileOperation, {
      workspaceId: args.workspaceId,
      scope,
      grantedNames,
      operation: { kind: "addBuiltInFolder", role: args.role },
    })) as Extract<OperationResult, { kind: "folderCreated" }>;
    return { path: result.path, readme: result.readme };
  },
});

type Access = { role: string; scope: "private" | "team"; grantedNames: string[] };
type Survey = { jobs: Record<string, string | null>; folders: { path: string; role?: string }[] };
type JobsView = {
  jobs: { job: string; label: string; group: string; line: string; path: string | null; canChange: boolean; canRemove: boolean }[];
  inboxParts: { name: string; label: string; path: string | null }[];
  guesses: { job: string; path: string; why: string }[];
  missingNeeded: string[];
  folders: string[];
};

/** One job as Settings, the import picker and the folder menu draw it. */
const jobView = v.object({
  job: v.string(),
  label: v.string(),
  group: v.string(),
  line: v.string(),
  path: v.union(v.string(), v.null()),
  canChange: v.boolean(),
  canRemove: v.boolean(),
});

/**
 * Every job: its group, its one line, the folder doing it wherever that is
 * nested, the Inbox's own folders, and guesses for jobs no folder does yet.
 * Any member; a folder the caller cannot see reads as no folder, and only an
 * owner is offered changes (a job decides where everybody's mail lands).
 */
export const jobs = action({
  args: { workspaceId: v.id("workspaces") },
  returns: v.object({
    jobs: v.array(jobView),
    inboxParts: v.array(v.object({ name: v.string(), label: v.string(), path: v.union(v.string(), v.null()) })),
    guesses: v.array(v.object({ job: v.string(), path: v.string(), why: v.string() })),
    missingNeeded: v.array(v.string()),
    /** The folders a job can be given to here, the top three levels: an owner's only. */
    folders: v.array(v.string()),
  }),
  handler: async (ctx, args): Promise<JobsView> => {
    try {
      const actorUserId = await callerId(ctx);
      const access: Access = await fileAccessOf(ctx, {
        actorUserId,
        workspaceId: args.workspaceId,
        minimum: "member",
      });
      const clearance = clearanceOf(access.scope, access.grantedNames ?? []);
      const { folders, jobs: held } = await jobSurvey(ctx, args.workspaceId, clearance, actorUserId);
      const seen = new Set(folders.map((folder) => folder.path));
      const shownJobs: FolderJobs = { jobs: held as FolderJobs["jobs"], roots: [] };
      const owner = access.role === "owner";
      const inbox = shownJobs.jobs.inbox;
      return {
        jobs: SHOWN_JOBS.map((job) => ({
          job,
          label: JOB_LABEL[job],
          group: JOB_GROUP[job],
          line: JOB_LINE[job],
          path: shownJobs.jobs[job],
          canChange: owner && canGiveJob(job),
          canRemove: owner && canRemoveJob(job) && shownJobs.jobs[job] !== null,
        })),
        inboxParts: INBOX_PARTS.map((name) => {
          const path = inbox === null ? null : `${inbox}/${name}`;
          return { name, label: INBOX_PART_LABEL[name], path: path !== null && seen.has(path) ? path : null };
        }),
        guesses: owner ? guessFolderJobs(folders, shownJobs) : [],
        missingNeeded: SHOWN_JOBS.filter((job) => JOB_GROUP[job] === "needed" && shownJobs.jobs[job] === null),
        folders: owner ? folders.map((folder) => folder.path).sort() : [],
      };
    } catch (error) {
      throw toConvexError(error);
    }
  },
});

/** Give `job` to the folder at `path`, or take an optional job away (`path` null). Owner. Nothing moves. */
export const setJob = action({
  args: { workspaceId: v.id("workspaces"), job: v.string(), path: v.union(v.string(), v.null()) },
  returns: v.null(),
  handler: async (ctx, args): Promise<null> => {
    try {
      const path = jobFolderPath(args.path);
      const actorUserId = await callerId(ctx);
      const access: Access = await fileAccessOf(ctx, {
        actorUserId,
        workspaceId: args.workspaceId,
        minimum: "owner",
      });
      await giveJob(ctx, args.workspaceId, clearanceOf(access.scope, access.grantedNames ?? []), args.job, path, actorUserId);
      return null;
    } catch (error) {
      throw toConvexError(error);
    }
  },
});

/** A folder path for a job, or null to take the job away; never the workspace itself. */
export function jobFolderPath(input: string | null): string | null {
  if (input === null) return null;
  const path = requireFolderPath(input);
  if (path === "") throw new FileOpError("PATH_INVALID", "Name a folder, not the whole workspace.");
  return path;
}

/**
 * Give `job` to the folder at `path` (null: take it away) for a caller already
 * cleared as the workspace's owner at `clearance`: the app's `setJob` and an
 * AI client's `layout` with a job (`gatewayRoutes/workspaces.ts`). A folder the
 * caller cannot see is not found. Refusals are `FileOpError`s in words.
 */
export async function giveJob(ctx: ActionCtx, workspaceId: Id<"workspaces">, clearance: Clearance, job: string, path: string | null, userId: Id<"users">): Promise<void> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "folderJob" });
  if (!client) throw retryJob();
  const answer = await client.write.folderJob({ job, path, scope: clearance.scope, groups: [...clearance.names], userId })
    .catch(() => null) as { ok?: boolean; code?: string; message?: string } | null;
  if (answer?.ok === true) return;
  if (answer?.code === "FILE_NOT_FOUND") throw notFound();
  if ((answer?.code === "PATH_INVALID" || answer?.code === "DESTINATION_EXISTS") && answer.message) {
    throw new FileOpError(answer.code, answer.message);
  }
  throw retryJob();
}

const retryJob = () => new FileOpError("CONFLICT", "Folder settings are unavailable. Try again shortly.");

/** The jobs as they stand and the folders guesses are drawn from, holding only what this caller may see: the object filters. */
export async function jobSurvey(ctx: ActionCtx, workspaceId: Id<"workspaces">, clearance: Clearance, userId: Id<"users">): Promise<Survey> {
  const client = consoleWorkspaceClient(ctx, workspaceId, { caller: "folderSurvey" });
  const answer = await client?.facts({ ask: "folderSurvey", scope: clearance.scope, groups: [...clearance.names], audience: "member", userId })
    .catch(() => null) as (Survey & { served?: boolean; behind?: boolean }) | null | undefined;
  if (answer?.served !== true || answer.behind === true || !answer.jobs || !Array.isArray(answer.folders)) {
    // No storage yet: no folder does any job.
    if (!(await onObject(ctx, workspaceId))) return { jobs: folderJobs([]).jobs, folders: [] };
    throw retryJob();
  }
  return answer;
}
