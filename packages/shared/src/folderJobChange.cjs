"use strict";
// One rule for the workspace object and the control plane. Neither moves a folder.
const { JOB_LABEL, isRowRole } = require("./folderRoles.cjs");
const { canGiveJob, canRemoveJob, isInboxPart, jobNames, topOnly } = require("./folderJobInfo.cjs");

function label(job) {
  return isRowRole(job) ? JOB_LABEL[job] : job;
}

/** The job `path` does now, if any. */
function jobHeldAt(jobs, path) {
  for (const [job, held] of Object.entries(jobs.jobs)) if (held === path) return job;
  return null;
}

/**
 * What giving `job` to `path` (or, with `path` null, taking `job` away) does:
 * the folders that stop doing it and the one that starts, or why not.
 * `isFolder` answers whether a live folder sits at a path.
 */
function decideJobChange(jobs, job, path, isFolder) {
  if (job === "website") {
    return { code: "PATH_INVALID", message: "Your site is published from its own folder, so the job stays with it. Rename or move that folder instead: its pages go with it." };
  }
  if (!canGiveJob(job) || !isRowRole(job)) {
    return {
      code: "PATH_INVALID",
      message: `There is no "${job}" job. The jobs are ${jobNames()}. A folder of your own kind explains itself in its about.md.`,
    };
  }
  const holder = jobs.jobs[job];
  if (path === null) {
    if (!canRemoveJob(job)) return { code: "PATH_INVALID", message: `${label(job)} is needed. Give it to another folder instead.` };
    return { clear: holder === null ? [] : [holder], set: null };
  }
  if (!isFolder(path)) return { code: "FILE_NOT_FOUND", message: "There is no folder there." };
  if (topOnly(job) && path.includes("/")) return { code: "PATH_INVALID", message: `${label(job)} stays at the top of the workspace.` };
  if (isInboxPart(path, jobs.jobs.inbox)) return { code: "PATH_INVALID", message: "That folder is one of the Inbox's own: Context files into it." };
  const now = jobHeldAt(jobs, path);
  if (now === job) return { clear: [], set: null };
  if (now !== null) {
    return { code: "DESTINATION_EXISTS", message: `That folder is already your ${label(now)} folder. Give that job to another folder first.` };
  }
  return { clear: holder === null ? [] : [holder], set: path };
}

module.exports = { decideJobChange };
