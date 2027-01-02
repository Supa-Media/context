/**
 * A search through the gateway, in both tool dialects: answered from the workspace's object, with no index laid in
 * the bucket, and a team connection's answer holding no path, no byte and no count of a private note. Which wrong
 * answers an index can leak are in `searchIntegration.test.mjs`.
 */

import { notesOnObjects } from "./objectHomes.mjs";
import worker from "../src/index.js";
import { createControlPlaneStub } from "./controlPlaneStub.mjs";
import {
  SEARCH_RESULT_LIMIT,
  MAIN_OWNER_TOKEN,
  MAIN_TEAM_TOKEN,
  MAIN_TEAM_CHATGPT_TOKEN,
  WIDE_TOKEN,
  PRIVACY_MANIFEST,
  callTool,
  searchText,
  pathsIn,
  seedV2World,
} from "./searchV2IntegrationFixtures.mjs";

export async function runSearchV2IntegrationChecks(check) {
  const controlPlane = createControlPlaneStub();
  const restore = controlPlane.install();
  try {
    const { main, wide, env } = await seedV2World(controlPlane);
    // The census is the tree's names, never the bucket's listing (`search/shards/listing.js`), so the tree serves these buckets.
    controlPlane.serveTreesFrom(env);
    notesOnObjects(controlPlane, env);

    // -- (a) the first search builds `.context/search/v2/` and answers from it --------
    //
    // A multi-folder bucket, because the listing walk is delimited at the root
    // and flat inside each real folder: a fixture with one folder cannot tell
    // that walk from a flat one.
    main.seed("privacy.md", PRIVACY_MANIFEST);
    main.seed("index.md", "# Front page\n\nThe map of everything.\n");
    main.seed(
      "1-projects/atlas/protocol.md",
      "# NARWHAL protocol\n\nThe NARWHAL protocol is how atlas ships.\n"
    );
    main.seed("1-projects/atlas/notes.md", "# Atlas notes\n\nA passing NARWHAL is mentioned here.\n");
    main.seed("1-projects/beta/plan.md", "# Beta plan\n\nBeta is unrelated to atlas.\n");
    main.seed(
      "1-projects/vault/secret.md",
      "# Vault\n\nNARWHAL-PRIVATE-MARKER is filed here and must never leave.\n"
    );
    main.seed("2-areas/handbook.md", "# Handbook\n\nHouse rules for everyone.\n");
    for (const name of ["list", "shelf", "loans"]) main.seed(`3-resources/reading/${name}.md`, `# Reading\n\nBooks about the sea: ${name}.\n`);
    // Plumbing seeded beside the notes rather than assumed absent.
    main.seed("scopes.yml", "legacy: true\n");
    main.seed(".obsidian/app.json", "{}");
    main.seed(".history/index.md.2020-01-01.md", "# Front page\n\nNARWHAL once lived here.\n");
    const secondOwner = await searchText(env, MAIN_OWNER_TOKEN, { query: "narwhal" });
    check(
      "a search answers from the workspace's object, best match first, and lays no index in the bucket",
      pathsIn(secondOwner)[0] === "1-projects/atlas/protocol.md" && secondOwner.includes("1-projects/vault/secret.md") &&
        pathsIn(secondOwner).every((key) => key.endsWith(".md") && !key.split("/").some((segment) => segment.startsWith("."))) &&
        ![...main.objects.keys()].some((key) => key.startsWith(".context/search/"))
    );

    // -- (b) THE PRIVACY LINE,  ---------------------
    //
    // The index was built by an owner-scope search, so it holds the
    // private note's path, title, terms and vocabulary. A team-scope search
    // over the shared term must disclose none of it — not the path, not a
    // snippet, and not a count that counts it.
    const teamSearch = await searchText(env, MAIN_TEAM_TOKEN, { query: "narwhal" });
    check(
      "a team search over an owner-built index surfaces only the team-visible notes",
      typeof teamSearch === "string" &&
        teamSearch.includes("1-projects/atlas/protocol.md") &&
        !teamSearch.includes("1-projects/vault/secret.md") &&
        !teamSearch.includes("vault")
    );
    check(
      "no byte of the private note's text reaches a team connection",
      !teamSearch.includes("NARWHAL-PRIVATE-MARKER") && !teamSearch.includes("must never leave")
    );
    check(
      "and the reported count is the visible count exactly, never the index's count",
      /^2 matching notes$/m.test(teamSearch) &&
        pathsIn(teamSearch).length === 2 &&
        /^3 matching notes$/m.test(secondOwner)
    );
    // One search path: `search_notes` and the ChatGPT-dialect `search` share
    // `searchVisibleNotes`, so a second path cannot disagree about what a query
    // matches or about who may see it.
    const teamDialect = JSON.parse(
      (await callTool(env, MAIN_TEAM_CHATGPT_TOKEN, "search", { query: "narwhal" }))?.content?.[0]?.text
    );
    check(
      "the ChatGPT dialect rides the same path and the same filter",
      Array.isArray(teamDialect.results) &&
        teamDialect.results.map((result) => result.id).sort().join(",") ===
          pathsIn(teamSearch).sort().join(",") &&
        !JSON.stringify(teamDialect).includes("NARWHAL-PRIVATE-MARKER")
    );

    // -- (f) a context with more matches than a result holds ----------------
    wide.seed("privacy.md", PRIVACY_MANIFEST);
    for (let n = 0; n < 60; n += 1) {
      wide.seed(
        `1-projects/bulk/note-${String(n).padStart(3, "0")}.md`,
        `# Bulk note ${n}\n\nEvery bulk note mentions the widget, this one is number ${n}.\n`
      );
    }
    await searchText(env, WIDE_TOKEN, { query: "widget" }); // more notes than one search indexes
    wide.resetCounts();
    const wideSteady = await searchText(env, WIDE_TOKEN, { query: "widget" });
    check(
      "a caught-up one answers at the result limit without reading the bucket",
      pathsIn(wideSteady).length === SEARCH_RESULT_LIMIT &&
        wide.counts.noteGets.length === 0 &&
        wide.counts.put === 0 &&
        !wideSteady.includes("still catching up")
    );
  } finally {
    restore?.();
  }
}
