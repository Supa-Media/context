import { parsePolicy } from "../approvals/approvalPolicy.js";
import { POLICIES_ROOT, policyPaths } from "../organization/policyPaths.js";

async function policyAt(store, path) {
  try {
    const note = await store.get(path);
    return parsePolicy(await note?.text());
  } catch {
    return null;
  }
}

function policyLine(policy, source, label) {
  const { decision, botApprovals, eligiblePositions, allowProposerVote, escalateAfterMs } = policy;
  return (
    `- ${decision} — ${label} (${source}): ${botApprovals} bot approval${botApprovals === 1 ? "" : "s"}; ` +
    `eligible positions ${eligiblePositions.join(", ")}; proposer vote ${allowProposerVote ? "allowed" : "excluded"}; ` +
    `escalation after ${escalateAfterMs / 60000} min.`
  );
}

/** Render only already-visible policy notes. A partial view cannot resolve effective authority. */
export async function authorityPreview(store, entries, area, areasRoot) {
  if (store.env?.CONTEXT_AUTHORITY_PREVIEW !== "on" || !area.startsWith(`${areasRoot}/`)) return null;
  const slug = area.slice(areasRoot.length + 1);
  if (!/^[a-z][a-z0-9_-]*$/.test(slug)) return null;
  // The area's folder under `organization/policies/`, then under the old top-level `policies/`: the new home wins.
  const prefixes = policyPaths(`${slug}/`);
  const visibleOverridePaths = new Map();
  let hasDefault = false;
  for (const { key } of entries) {
    if (key === "policies.md") hasDefault = true;
    const prefix = prefixes.find((each) => key.startsWith(each));
    if (prefix === undefined) continue;
    const decision = /^([a-z][a-z0-9_-]*)\.md$/.exec(key.slice(prefix.length))?.[1];
    if (decision && (!visibleOverridePaths.has(decision) || key.startsWith(`${POLICIES_ROOT}/`))) visibleOverridePaths.set(decision, key);
  }

  const lines = await Promise.all([...visibleOverridePaths].sort(([left], [right]) => left.localeCompare(right)).map(async ([decision, path]) => {
    const policy = await policyAt(store, path);
    return policy?.area === slug && policy.decision === decision
      ? policyLine(policy, path, "decision override")
      : `- ${decision} — preview unavailable for ${path}.`;
  }));
  if (hasDefault) {
    const policy = await policyAt(store, "policies.md");
    if (policy?.area === slug && !visibleOverridePaths.has(policy.decision)) lines.push(policyLine(policy, "policies.md", "visible default candidate"));
  }
  if (!lines.length) return null;
  return [
    "## Approval policy preview",
    "Read-only preview of visible policy notes. Use the existing approval process for decisions and actions.",
    ...lines,
  ].join("\n");
}
