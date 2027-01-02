/**
 * Every path this product writes into a workspace before its owner does, so one anybody can guess knowing nothing of the
 * owner. What answers a typed address with nobody signed in says nothing about these: the edge router
 * (`infra/router/src/preview/notes.ts`), and a workspace's own share links (`apps/mcp/src/workspaceStore/shareLinkOpens.js`).
 *
 * `apps/convex/functions/lib/scaffold/mandatedPaths.ts` derives the list from what writes the files, and argues each
 * group; `teamShare/folderLink.test.ts` holds this literal to it.
 */
const PRODUCT_MANDATED_PATHS = [
  "index.md",
  "privacy.md",
  "todo.md",
  // Where `save_context` files a session. `defaultSessionFolder` in the gateway
  // picks `<archive>/chat-history` when the manifest declares an archive folder
  // and `0-inbox/sessions` otherwise, so a workspace whose owner has run the
  // hook once has one of them — a guess per handle on names nobody chose.
  // One entry per archive root THIS PRODUCT ships: the PARA scaffold's and the
  // presets'. An archive a customer named is theirs and is not on this list.
  "4-archive/chat-history",
  "5-archive/chat-history",
  "9-archive/chat-history",
  "0-inbox/sessions",
  // Where `remember` files a fact given no note.
  "0-inbox/memories",
  // Capture folders the gateway derives from a capture's `source`.
  // `writeInboxCapture` files an `external_id` capture under
  // `0-inbox/<safeSlug(source)>/`, and three senders are the product's own:
  // the hook's three client ids, the `POST /inbox` default, and Granola.
  "0-inbox/hook-claude-code",
  "0-inbox/hook-codex",
  "0-inbox/hook-gemini-cli",
  "0-inbox/inbox",
  "0-inbox/granola",
  // `safeSlug` falls back to a literal of ours for a source with no Latin
  // alphanumerics, so that folder name is ours rather than the sender's.
  "0-inbox/capture",
  // The single-tenant calendar cron's one hardcoded path, and its folder.
  "2-areas/calendar",
  "2-areas/calendar/next-14-days.md",
  "0-inbox",
  "1-projects",
  "2-areas",
  "3-resources",
  "4-archive",
  "9-archive",
  "0-inbox/about.md",
  "0-inbox/README.md",
  "1-projects/about.md",
  "1-projects/README.md",
  "2-areas/about.md",
  "2-areas/README.md",
  "3-resources/about.md",
  "3-resources/README.md",
  "4-archive/about.md",
  "4-archive/README.md",
  "9-archive/about.md",
  "9-archive/README.md",
  // The workspace presets. `apps/mobile/features/workspace/presets.ts` ships
  // fixed layouts through the `custom` template path, and `business` is what
  // a shared context gets when nobody chooses — so these are names this product
  // writes, not names an owner picked, and a shared context's scaffold starts
  // them `team` so a card on one really does list its contents.
  "1-clients",
  "1-plan",
  "2-pipeline",
  "2-teams",
  "2-work",
  "3-clients",
  "3-handbook",
  "3-meetings",
  "3-practice",
  "3-team",
  "4-customers",
  "4-handbook",
  "4-practice",
  "4-reference",
  "5-archive",
  "4-clients",
  "5-teams",
  "6-products",
  "1-clients/about.md",
  "1-clients/README.md",
  "1-plan/about.md",
  "1-plan/README.md",
  "2-pipeline/about.md",
  "2-pipeline/README.md",
  "2-teams/about.md",
  "2-teams/README.md",
  "2-work/about.md",
  "2-work/README.md",
  "3-clients/about.md",
  "3-clients/README.md",
  "3-handbook/about.md",
  "3-handbook/README.md",
  "3-meetings/about.md",
  "3-meetings/README.md",
  "3-practice/about.md",
  "3-practice/README.md",
  "3-team/about.md",
  "3-team/README.md",
  "4-customers/about.md",
  "4-customers/README.md",
  "4-handbook/about.md",
  "4-handbook/README.md",
  "4-practice/about.md",
  "4-practice/README.md",
  "4-reference/about.md",
  "4-reference/README.md",
  "5-archive/about.md",
  "5-archive/README.md",
  "4-clients/about.md",
  "4-clients/README.md",
  "5-teams/about.md",
  "5-teams/README.md",
  "6-products/about.md",
  "6-products/README.md",
  // The same folders without a number in front, every workspace's names since
  // 2026-10-21; the numbered names above stay for workspaces that still have them.
  "inbox",
  "inbox/about.md",
  "inbox/README.md",
  "projects",
  "projects/about.md",
  "projects/README.md",
  "areas",
  "areas/about.md",
  "areas/README.md",
  "resources",
  "resources/about.md",
  "resources/README.md",
  "archive",
  "archive/about.md",
  "archive/README.md",
  "clients",
  "clients/about.md",
  "clients/README.md",
  "teams",
  "teams/about.md",
  "teams/README.md",
  "products",
  "products/about.md",
  "products/README.md",
  "archive/chat-history",
  "inbox/sessions",
  "inbox/memories",
  "inbox/hook-claude-code",
  "inbox/hook-codex",
  "inbox/hook-gemini-cli",
  "inbox/inbox",
  "inbox/granola",
  "inbox/capture",
];

const WRITTEN = new Set(PRODUCT_MANDATED_PATHS);
const isProductMandatedPath = (path) => WRITTEN.has(path);

module.exports = { PRODUCT_MANDATED_PATHS, isProductMandatedPath };
