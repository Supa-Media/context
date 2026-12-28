# Context SDK

Use this workspace package for new user-facing operations in Context. The host supplies the signed-in transport and workspace. The gateway continues to decide access, validate inputs and record the operation. An SDK definition grants no access.

## Edit a property

```ts
import { propertyEdit } from "@context/sdk"

const changes = [["status", "done"]] as const
const draft = propertyEdit.apply(markdown, changes) // check for .error before saving
const tool = propertyEdit.mcp("projects/site/about.md", etag, changes)
```

List cells use the workspace note ID from the selected row. Pass it through every read, retry and conditional save. The path supplies the current location and permissions. A front matter `id` is editable data. A content version can match a different note. If the row lacks an ID or the note moved, refresh the list. MCP clients must pass the complete etag returned by the read, including the workspace and note ID.

Both transports use the workspace Durable Object to check the ID, path and version together at commit. If it cannot serve the edit, the save stops. A conditional bucket write alone cannot make that guarantee. A single retry can preserve unrelated changes to the same collaborative document. Bulk folder commands, task moves, Undo and ordinary offline text edits keep their existing behavior. MCP clients can submit the following to the existing `write` tool after reading the full note.

```json
{
  "action": "save",
  "path": "projects/site/about.md",
  "expected_etag": "<version from read>",
  "args": { "properties": [{ "key": "status", "value": "done" }] }
}
```

MCP can patch 1–32 top-level properties in one request. A list requires a full list replacement, including `[]` to empty one. Cell menus and board drops only change scalar values. Text, flat word lists and null (remove) use the same grammar in both clients. Re-read on conflict. Use Share for visibility and edit the page itself to publish a folder. IDs, automatic timestamps, encryption markers, commented or complex values, three-dot front matter endings, encrypted notes and patches mixed with other edits are refused. Structured edits require storage with conditional writes. Existing whole-note writes still work on older providers.

A property patch changes only the requested fields. The app sends composed Markdown. Both app transports verify it with `propertyEdit.matchesCell(before, after)`, replaying one permitted scalar edit and comparing the complete result. An MCP request uses the supplied patch. A required signature or repair that would change other text stops the save. Edit that note directly.

Selected changes advance the stored version and workspace metadata. They leave Markdown dates, blank project IDs, owners and position numbers alone. Ordinary whole-note saves keep their usual date and numbering rules.

Markdown is authoritative. In a workspace Durable Object, a changed note and its SQLite properties and links commit together. When the tree path arrives after the body, the stored version remains stale until a read can resolve relative links. Saves over 1 MiB clear both cached records for lazy repair. Reads keep the existing visibility checks and size limits. No direct SQL edits, new database or folder migration are required. This does not add a general filtering engine or inherited folder schemas.

## Add an operation

1. Export the descriptor, its TypeScript types and the defined action. Use `defineAction` from `index.js`. The chart in `scripts/sdk.test.mjs` illustrates a route declaration. Its live migration is separate. Keep gateway descriptors loadable without package installation. Give the action a stable ID, input fields, path and MCP family, action and tool. A human-only step needs a handoff and a matching workaround in the [capability contract](../../docs/decisions/texting-assistant/capabilities.md).
2. Wire the authenticated route and MCP handler to the same operation. Import the descriptor in the schema. Regenerate the catalog with `node scripts/tex-tool-catalog.mjs --write`. Call the SDK from the app. For a local draft, share the pure transform as in `propertyEdit.js`.
3. Register the definition and client invocation in `scripts/sdk-guard.mjs`. Remove only the entries migrated from `scripts/sdk-legacy.json`. Shared transports may still serve older operations. Test matching results, denials and compatibility through both real paths.
4. Run `pnpm sdk:report` (or `node scripts/sdk-guard.mjs --json`) and `pnpm check`. The merge check compares the legacy list and changed clients with the Git base.

The report names SDK operations, human handoffs and remaining gateway entries. Legacy entries include routes, tool names, action selectors and write fields. They overlap, so a percentage would mislead. The guard checks registered routes, MCP actions, enumerated action/op selectors and the declared app calls. It flags new direct fetches, data-sync calls, common Convex calls and literal action requests in the app directories. Review custom wrappers, dynamic dispatch and local-only behavior by hand. A matching name alone cannot prove equivalent behavior.
