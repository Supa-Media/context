import { ConvexError } from "convex/values";
import { postWithGrant } from "../../../offline/folderTransport";
import { GATEWAY_TREE_TIMEOUT_MS } from "../../../offline/gatewayTree";

// Links and folder exports use the same permission-filtered tree as the
// sidebar. Only switch readers before the first page, never mid-list.
export async function visibleNotePaths(options: {
  url: string | null;
  withSheets: boolean;
  token: (refresh: false | { rejected: string }) => Promise<string>;
  fetchImpl?: typeof fetch;
}): Promise<string[] | null> {
  const paths: string[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  const unavailable = () => new ConvexError({ code: "STORAGE_FAILED", message: "Could not list all files. Try again." });
  if (!options.url || typeof (options.fetchImpl ?? globalThis.fetch) !== "function") throw unavailable();
  for (let page = 0; page < 50; page++) {
    const reply = await postWithGrant({
      url: options.url, token: options.token, retainDenial: true,
      timeoutMs: GATEWAY_TREE_TIMEOUT_MS,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
      body: JSON.stringify({ paths: options.withSheets ? "notesAndSheets" : "notes", cursor }),
    });
    const body = reply?.body as { kind?: unknown; paths?: unknown; cursor?: unknown; error?: unknown } | null;
    if (page === 0 && reply?.status === 409 && body?.error === "legacy_tree") return null;
    if (reply?.status === 401 || reply?.status === 403) {
      throw new ConvexError({ code: "FORBIDDEN", message: "You can't list these notes." });
    }
    if (reply?.status !== 200 || body?.kind !== "notePaths" || !Array.isArray(body.paths) ||
        !body.paths.every(path => typeof path === "string" && path !== "")) throw unavailable();
    for (const path of body.paths) paths.push(path);
    if (body.cursor === null) return paths;
    if (!body.cursor || typeof body.cursor !== "string" || seen.has(body.cursor)) throw unavailable();
    cursor = body.cursor;
    seen.add(cursor);
  }
  throw unavailable();
}
