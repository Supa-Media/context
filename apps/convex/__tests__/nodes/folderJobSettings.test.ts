/**
 * Which folder does each built-in job, chosen by a person or an AI client
 * (owner, 2026-10-18, `docs/decisions/app-and-console/folder-jobs.md`):
 * `decideJobChange`, and the guesses offered after an import
 * (`guessFolderJobs`). Through the app and the object: `arrangeInObject.test.ts`.
 */

import { describe, expect, test } from "vitest";
import { decideJobChange, type JobChange, type JobRefusal } from "@context/shared/src/folderJobChange.cjs";
import { folderJobs } from "@context/shared/src/folderRoles.cjs";
import { guessFolderJobs } from "@context/shared/src/folderJobInfo.cjs";

const isRefusal = (value: JobChange | JobRefusal): value is JobRefusal => "code" in value;
const empty = folderJobs([]);
const folderAt = () => true;

describe("decideJobChange", () => {
  test("refuses Website, an unknown job, taking a needed job away, a nested Archive and an Inbox folder", () => {
    const withInbox = folderJobs([{ path: "Inbox", name: "Inbox", top: true, role: "inbox" }]);
    const refused = (value: ReturnType<typeof decideJobChange>) => (isRefusal(value) ? value.message : "went ahead");
    expect(refused(decideJobChange(empty, "website", "Site", folderAt))).toMatch(/site is published from it/);
    expect(refused(decideJobChange(empty, "recipes", "Food", folderAt))).toMatch(/no "recipes" job.*inbox, projects.*about\.md/);
    expect(refused(decideJobChange(empty, "projects", null, folderAt))).toMatch(/Projects is needed/);
    expect(refused(decideJobChange(empty, "archive", "Life/Old", folderAt))).toMatch(/Archive stays at the top/);
    expect(refused(decideJobChange(withInbox, "clients", "Inbox/email", folderAt))).toMatch(/Inbox's own/);
    expect(refused(decideJobChange(withInbox, "projects", "Inbox", folderAt))).toMatch(/already your Inbox folder/);
    expect(refused(decideJobChange(empty, "projects", "Nope", () => false))).toMatch(/no folder there/);
  });

  test("moves a job: the old folder stops, the new one starts; asking again changes nothing", () => {
    const jobs = folderJobs([{ path: "1-projects", name: "1-projects", top: true }]);
    expect(decideJobChange(jobs, "projects", "Work/Projects", folderAt)).toEqual({ clear: ["1-projects"], set: "Work/Projects" });
    expect(decideJobChange(jobs, "projects", "1-projects", folderAt)).toEqual({ clear: [], set: null });
    expect(decideJobChange(empty, "tex", "Life/Assistant", folderAt)).toEqual({ clear: [], set: "Life/Assistant" });
  });

  test("the Data job is made when used: given to a folder anywhere, never taken away", () => {
    const jobs = folderJobs([{ path: "data", name: "data", top: true }]);
    expect(jobs.jobs.data).toBe("data");
    expect(decideJobChange(jobs, "data", "Work/Numbers", folderAt)).toEqual({ clear: ["data"], set: "Work/Numbers" });
    const refused = decideJobChange(jobs, "data", null, folderAt);
    expect(isRefusal(refused) ? refused.message : "went ahead").toMatch(/Data is needed/);
  });
});

describe("guessFolderJobs", () => {
  test("an imported vault's folders are guessed with a reason, shallowest first", () => {
    const folders = ["00 Inbox", "Work", "Work/Projects", "Reference", "Archives", "Life", "Life/Areas", "Old/Projects"].map((path) => ({ path }));
    const guesses = guessFolderJobs(folders, folderJobs([]));
    expect(guesses).toEqual([
      { job: "inbox", path: "00 Inbox", why: "name says Inbox" },
      { job: "projects", path: "Old/Projects", why: "nested, name says Projects" },
      { job: "areas", path: "Life/Areas", why: "nested, name says Areas" },
      { job: "resources", path: "Reference", why: "another word for Resources" },
      { job: "archive", path: "Archives", why: "another word for Archive" },
    ]);
  });

  test("never guesses a folder a person said does no job, a nested Archive, or one past three levels", () => {
    const folders = [
      { path: "Projects", role: "none" },
      { path: "Life/Archive" },
      { path: "a/b/c/Resources" },
    ];
    expect(guessFolderJobs(folders, folderJobs([]))).toEqual([]);
  });
});

describe("the data folder's own folders", () => {

  test("an import's folder called data is never guessed as the Data folder", () => {
    expect(guessFolderJobs([{ path: "data" }, { path: "Work/Data" }], folderJobs([]))).toEqual([]);
  });
});
