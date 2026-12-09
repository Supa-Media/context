/**
 * Forms cut B, condition 2: a website never publishes a form's answers or its
 * playbook.
 *
 * A website publishes everything under its folder that the team can read. A
 * form's `.md` answers (strangers' words) or its playbook (the owner's
 * instructions to whoever handles them) saved there would go live as pages.
 * Each is now a page problem in `buildWebsiteRouteStatuses`, which every
 * serving path re-derives, so neither is served, and the owner is told why.
 *
 * ## Sabotage record
 *
 * Applied as local edits, suite re-run, failing tests counted.
 *
 *   websiteFormPrivateProblems not added to page statuses           2
 *   the playbook rule dropped (answers only)                        2
 *   the answers marker matched only as the whole note (no m flag)   2
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildWebsiteRouteStatuses, websiteFormPrivateProblems } from "@context/shared";
import { api } from "../_generated/api";
import { fixture, publish } from "./website.helpers";

vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => vi.stubEnv("HOME_SITE_HANDLE", "atlas"));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const MARKER = "<!-- context:form responses id=serve layout=sections -->";
const ANSWERS = `${MARKER}\n\n## r1 · link · 2026-12-08T10:00:00Z\n\nName: Sam\n\nPhone: 555-0100\n`;
const PLAYBOOK = "---\nhandler: tex\n---\n\n# When someone signs up\n\nAdd them to Sunday's plan.\n";

describe("page statuses", () => {
  test("a form's answers and its playbook are problems, never live pages", () => {
    const statuses = buildWebsiteRouteStatuses([
      { objectKey: "website/index.md", markdown: "---\ntitle: Home\n---\n\nHome\n" },
      { objectKey: "website/answers.md", markdown: ANSWERS },
      { objectKey: "website/serve.playbook.md", markdown: PLAYBOOK },
      { objectKey: "website/fronted.md", markdown: `---\ntitle: Answers\n---\n\n${ANSWERS}` },
    ]);
    const by = new Map(statuses.map((status) => [status.objectKey, status]));
    expect(by.get("website/index.md")?.status).toBe("live");
    for (const key of ["website/answers.md", "website/serve.playbook.md", "website/fronted.md"]) {
      expect(by.get(key)?.status, key).toBe("problem");
      expect(by.get(key)?.problems.map((problem) => problem.code), key).toContain("form_private");
    }
  });

  test("a page that only mentions the marker inline, or a playbook in its words, stays live", () => {
    const [status] = buildWebsiteRouteStatuses([
      {
        objectKey: "website/how.md",
        markdown: "# How forms work\n\nAnswers start with `<!-- context:form responses id=x layout=table -->` and a playbook.\n",
      },
    ]);
    expect(status?.status).toBe("live");
    expect(websiteFormPrivateProblems("website/how.md", "playbook")).toEqual([]);
  });
});

describe("a site with a form's files in its folder", () => {
  test("serves its pages, and never the answers or the playbook", async () => {
    const f = await fixture();
    f.backend.seed("website/index.md", "---\ntitle: Welcome\n---\n\nSign up below.\n");
    f.backend.seed("website/answers.md", ANSWERS);
    f.backend.seed("website/serve.playbook.md", PLAYBOOK);
    await publish(f);

    const home = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/" });
    expect(home.kind).toBe("page");
    for (const routePath of ["/answers", "/serve.playbook"]) {
      const resolved = await f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath });
      expect(resolved.kind, routePath).not.toBe("page");
      expect(JSON.stringify(resolved), routePath).not.toContain("555-0100");
      expect(JSON.stringify(resolved), routePath).not.toContain("Sunday's plan");
    }
  });
});
