/**
 * A Lab version's search change, opened as a pull request on Supa-Media/context.
 *
 *     node context/scripts/search-promote-pr.mjs --dir context [--pin <sha>] --name "<version>" --by "<who>" [--id <id>]
 *
 * Search's config lives here (`apps/mcp/src/search/config/searchConfig.json`, its page `docs/architecture/search.md`),
 * and so does this script: search is Context's. The Lab and its promote (`tex-lab-promote.yml`) live in
 * Supa-Media/tex, which checks this repository out (`--dir`), writes the two files in that checkout, and runs this
 * from it. When they differ from the commit checked out (`--pin`, by default the checkout's HEAD), this opens a pull
 * request on Context's main with exactly those files (the config, its page, and Tex's byte-equal copy of the config in
 * `packages/shared/src/texShared/`, which this derives from the config), then turns on its auto-merge, so Context's CI decides.
 * Tex's own files go to tex's promote pull request.
 *
 * It refuses, writing nothing, when either file on Context's main is no longer what it was at the pin: the checkout's
 * copy was made from the pin, so opening it over a newer main would undo that change. Re-pin, re-run the promote.
 *
 * GH_TOKEN (the workflow passes GH_ADMIN_TOKEN) needs contents and pull requests write on Supa-Media/context; a pull
 * request opened with a workflow's own token starts no CI there. The token is only ever sent to api.github.com.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const REPO = "Supa-Media/context";
export const FILES = ["apps/mcp/src/search/config/searchConfig.json", "docs/architecture/search.md", "packages/shared/src/texShared/searchConfig.json"];
/** Tex's copy of the config (`scripts/tex-contract/parity.test.mjs` needs it byte-equal): a promote writes it with the config. */
const COPY = FILES[2];
const API = "https://api.github.com";

const b64 = (text) => Buffer.from(text, "utf8").toString("base64");
const unb64 = (text) => Buffer.from(String(text).replace(/\n/g, ""), "base64").toString("utf8");

/** A GitHub REST caller with the token in a header; throws with the status and GitHub's message on a refusal. */
export function github(token, fetcher = fetch) {
  if (!token) throw new Error("search-promote-pr: GH_TOKEN is not set");
  return async (method, path, body) => {
    const response = await fetcher(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await response.text();
    const json = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(`search-promote-pr: ${method} ${path} answered ${response.status}: ${json?.message ?? text.slice(0, 200)}`);
    return json;
  };
}

/** The pull request's body; Context's CI requires the Follows line. */
export const bodyFor = ({ name, by, pin }) =>
  [
    `Promotes the search steps of the Tex Lab version "${name}", asked for by ${by}.`,
    "",
    `Written by Supa-Media/tex's \`tex-lab-promote\` over Context at \`${pin.slice(0, 12)}\`: only search's config and its page change. It merges on green CI like any other pull request.`,
    "",
    "Follows: none",
  ].join("\n");

/**
 * Opens the pull request, or says why not. `made` maps each of `FILES` to the promoted text, `pinned` to its text at
 * the pin. Returns `{ unchanged: true }`, `{ refused }` or `{ url, number, branch }`.
 */
export async function openSearchPr({ call, made: promoted, pinned, name, by, pin, id = String(Date.now()) }) {
  const made = { ...promoted, [COPY]: promoted[FILES[0]] };
  const changed = FILES.filter((file) => made[file] !== pinned[file]);
  if (changed.length === 0) return { unchanged: true };
  const main = await call("GET", `/repos/${REPO}/git/ref/heads/main`);
  const onMain = {};
  for (const file of changed) {
    const got = await call("GET", `/repos/${REPO}/contents/${file}?ref=${main.object.sha}`);
    if (unb64(got.content) !== pinned[file]) return { refused: `${file} on Context's main changed since the pin ${pin.slice(0, 12)}: re-pin and promote again` };
    onMain[file] = got.sha;
  }
  const branch = `tex-lab/search-${String(id).replace(/[^A-Za-z0-9._-]/g, "-").slice(0, 60)}`;
  await call("POST", `/repos/${REPO}/git/refs`, { ref: `refs/heads/${branch}`, sha: main.object.sha });
  const title = `Promote the Lab version "${name}" to search's config`;
  for (const file of changed) {
    await call("PUT", `/repos/${REPO}/contents/${file}`, { message: title, content: b64(made[file]), sha: onMain[file], branch });
  }
  const pr = await call("POST", `/repos/${REPO}/pulls`, { title, head: branch, base: "main", body: bodyFor({ name, by, pin }) });
  // Auto-merge is GraphQL-only; a refusal (auto-merge off, already clean) leaves the pull request open, which is fine.
  await call("POST", "/graphql", { query: "mutation($id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:$id,mergeMethod:SQUASH}){clientMutationId}}", variables: { id: pr.node_id } }).catch(() => {});
  return { url: pr.html_url, number: pr.number, branch };
}

function flag(args, name) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const dir = flag(args, "--dir") ?? "context";
  const pin = flag(args, "--pin") ?? execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  const made = Object.fromEntries(FILES.slice(0, 2).map((file) => [file, readFileSync(join(dir, file), "utf8")]));
  const pinned = Object.fromEntries(FILES.map((file) => [file, execFileSync("git", ["-C", dir, "show", `${pin}:${file}`], { encoding: "utf8" })]));
  const result = await openSearchPr({ call: github(process.env.GH_TOKEN), made, pinned, name: flag(args, "--name") ?? "unnamed", by: flag(args, "--by") ?? "the Lab", pin, id: flag(args, "--id") });
  if (result.refused) {
    console.error(`search-promote-pr: refused: ${result.refused}`);
    process.exit(1);
  }
  console.log(result.unchanged ? "search-promote-pr: no search change" : `search-promote-pr: opened ${result.url}`);
  if (result.url && process.env.GITHUB_OUTPUT) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(process.env.GITHUB_OUTPUT, `search_pr=${result.url}\n`);
  }
}
