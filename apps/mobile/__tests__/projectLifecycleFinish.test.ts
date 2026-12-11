/**
 * The app's half of the auto-done sync (`projects/lifecycleFinish.ts`, rule in `apps/mcp/src/projects/lifecycleFinish.js`):
 * an Approve or Skip that leaves no step open marks the project's front note finished, through the panel's own io;
 * a parked step is open, a Done word is kept, the archive is never touched, and a second completion writes nothing.
 */
import { describe, expect, it } from "@jest/globals";
import { approveStep, skipStep, startLifecycle } from "../features/console/files/folderPage/projects/lifecycle";
import { finishProjectAfter, projectNoteCandidates } from "../features/console/files/folderPage/projects/lifecycleFinish";

const HEAD = "id,step,type,owner,approvers,state,by,at,link,approved,note";
const SHEET = [HEAD, "brief,Write the brief,blocking,Bo,,done,Bo,2026-12-09 9:00 AM ET,,,", "live,Live,blocking,Bo,Ana,active,,,,,", ""].join("\n");
const NOW = new Date("2026-12-09T21:30:00Z");

function io(files: Record<string, string>) {
  const etags = new Map(Object.keys(files).map((path, index) => [path, `e${index}`]));
  const writes: { path: string; text: string; expectedEtag?: string }[] = [];
  return {
    writes,
    files,
    read: async (path: string) => {
      if (!(path in files)) throw new Error("not found");
      return { text: files[path]!, etag: etags.get(path)! };
    },
    write: async (path: string, text: string, expectedEtag?: string) => {
      if (expectedEtag !== undefined && etags.get(path) !== expectedEtag) throw new Error("conflict");
      files[path] = text;
      etags.set(path, `e${writes.length + 100}`);
      writes.push({ path, text, ...(expectedEtag === undefined ? {} : { expectedEtag }) });
    },
  };
}

describe("auto-done sync in the panel", () => {
  it("the approval that closes the last step marks the project finished, once", async () => {
    const host = io({ "projects/alpha/about.md": "---\nid: SUPA-7\nstatus: in progress\n---\n# Alpha\n" });
    const approved = approveStep(SHEET, "live", "Ana", "2026-12-09 4:30 PM ET")!;
    expect(await finishProjectAfter(host, "projects/alpha", "folder", approved, NOW)).toBe("finished");
    expect(host.files["projects/alpha/about.md"]).toBe("---\nid: SUPA-7\nstatus: finished\nfinished: 2026-12-09\n---\n# Alpha\n");
    expect(host.writes[0]!.expectedEtag).toBe("e0");
    // A second completion writes nothing.
    expect(await finishProjectAfter(host, "projects/alpha", "folder", approved, NOW)).toBe("kept");
    expect(host.writes).toHaveLength(1);
  });

  it("a skip that closes the last step finishes a one-note project; an open or parked step leaves it alone", async () => {
    const host = io({ "projects/gamma.md": "---\nstatus: active\n---\n" });
    expect(await finishProjectAfter(host, "projects/gamma.md", "note", SHEET, NOW)).toBeNull();
    const parked = SHEET.replace("live,Live,blocking,Bo,Ana,active", "live,Live,blocking,Bo,Ana,parked");
    expect(await finishProjectAfter(host, "projects/gamma.md", "note", parked, NOW)).toBeNull();
    expect(host.writes).toHaveLength(0);
    const skipped = skipStep(SHEET, "live", "Bo", "shipped by hand", "2026-12-09 4:30 PM ET")!;
    expect(await finishProjectAfter(host, "projects/gamma.md", "note", skipped, NOW)).toBe("finished");
    expect(host.files["projects/gamma.md"]).toContain("status: finished");
  });

  it("Start lifecycle opens a step, so it never finishes a project", async () => {
    const host = io({ "projects/delta/about.md": "---\nstatus: backlog\n---\n" });
    const copy = startLifecycle(SHEET)!;
    expect(await finishProjectAfter(host, "projects/delta", "folder", copy, NOW)).toBeNull();
    expect(host.writes).toHaveLength(0);
  });

  it("keeps a Done word, falls back to the next front note, and never touches the archive", async () => {
    const done = SHEET.replace(",active,", ",done,");
    const shipped = io({ "projects/beta/about.md": "---\nstatus: shipped\n---\n" });
    expect(await finishProjectAfter(shipped, "projects/beta", "folder", done, NOW)).toBe("kept");
    expect(shipped.writes).toHaveLength(0);
    const overview = io({ "projects/eps/overview.md": "# Eps\n" });
    expect(await finishProjectAfter(overview, "projects/eps", "folder", done, NOW)).toBe("finished");
    expect(overview.writes[0]!.path).toBe("projects/eps/overview.md");
    expect(projectNoteCandidates("archive/projects/old", "folder")).toEqual([]);
  });
});
