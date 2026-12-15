import { guidanceQuote } from "./decisionGuidance.js";
import { parsePolicy } from "./approvalPolicy.js";
import { HOMES } from "../workspaceStore/api.js";

const SLUG = /^[a-z][a-z0-9_-]*$/;
const NOTE_KEY = /^notes\/[A-Za-z0-9-]{1,128}\.md$/;
const nonempty = (value) => typeof value === "string" && value.trim() !== "";

async function readRule(client, reader, path) {
  const answer = await client.rows.lookup({ ...reader, paths: [path], withBody: true });
  const row = answer?.rows?.[0];
  if (answer?.behind || answer?.accessVersion == null || answer.rows?.length !== 1 || row?.path !== path)
    throw new Error("Policy unavailable");
  if (row.found === false && row.absent === true && row.texHome === undefined) return null;
  if (
    row.found !== true ||
    !nonempty(row.key) ||
    !NOTE_KEY.test(row.key) ||
    row.key !== row.body?.meta?.key ||
    !nonempty(row.body.meta.etag) ||
    typeof row.body.text !== "string"
  )
    throw new Error("Policy unavailable");
  return row.body;
}

/**
 * Read the canonical policy with the gateway's authenticated workspace member reader.
 * The server binds client and reader to the same workspace. Never take either from a tool call.
 * Omit policyRevision to open a decision, then supply its recorded revision to check it again.
 */
export async function loadDecisionPolicy({ client, reader, area, decision, policyRevision }) {
  if (
    !nonempty(reader?.userId) ||
    !["team", "private"].includes(reader.scope) ||
    (reader.audience !== undefined && reader.audience !== "member") ||
    typeof area !== "string" ||
    !SLUG.test(area) ||
    typeof decision !== "string" ||
    !SLUG.test(decision)
  )
    throw new Error("Invalid policy scope");
  const { userId, scope, groups, workspaceKind } = reader;
  const member = {
    userId,
    scope,
    ...(groups !== undefined ? { groups } : {}),
    ...(workspaceKind !== undefined ? { workspaceKind } : {}),
  };
  let path = `policies/${area}/${decision}.md`;
  let body;
  try {
    if ((await client.state())?.home !== HOMES.OBJECT) throw new Error("Policy unavailable");
    body = await readRule(client, member, path);
    if (body === null) {
      path = "policies.md";
      body = await readRule(client, member, path);
    }
  } catch {
    throw new Error("Policy unavailable");
  }
  if (body === null) throw new Error("Policy unavailable");
  const revision = JSON.stringify([path, body.meta.etag]);
  if (policyRevision !== undefined && policyRevision !== revision) throw new Error("Policy revision is stale");
  try {
    const policy = parsePolicy(body.text);
    if (policy.area !== area || policy.decision !== decision) throw new Error("Policy scope mismatch");
  } catch {
    throw new Error("Invalid policy");
  }
  const guidance = policyGuidance(body.text, path);
  return { path, policyRevision: revision, policyMarkdown: body.text, ...(guidance && { guidance }) };
}

// Project only the explicit guidance section after the caller's access and
// pinned revision checks. It is quoted note content, never an approval rule.
function policyGuidance(markdown, path) {
  const lines = markdown.split(/\r?\n/);
  const start = lines.findIndex((line) => /^## Guidance[ \t]*$/i.test(line));
  if (start < 0) return;
  let end = start + 1;
  while (end < lines.length && !/^#{1,6}(?:[ \t]|$)/.test(lines[end])) end++;
  const text = lines.slice(start + 1, end).join("\n").trim();
  if (!text) return;
  return { path, text: guidanceQuote(text) };
}
