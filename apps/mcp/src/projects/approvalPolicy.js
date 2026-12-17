const KEYS = new Set([
  "area",
  "decision",
  "bot_approvals",
  "eligible_positions",
  "allow_proposer_vote",
  "escalate_after",
]);
export function parsePolicy(markdown) {
  if (typeof markdown !== "string") throw new TypeError("Policy must be Markdown text");
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) throw new Error("Missing or malformed YAML frontmatter");
  const values = Object.create(null);
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const pair = line.match(/^([a-z_]+):[ \t]*(.*?)[ \t]*$/);
    if (!pair) throw new Error("Malformed policy field");
    const [, key, value] = pair;
    if (!KEYS.has(key) && !(["created", "modified"].includes(key) && /^\d{4}-\d{2}-\d{2}$/.test(value)))
      throw new Error(`Unknown policy key: ${key}`);
    if (Object.hasOwn(values, key)) throw new Error(`Duplicate policy key: ${key}`);
    values[key] = value;
  }
  for (const key of KEYS) if (!Object.hasOwn(values, key)) throw new Error(`Missing policy key: ${key}`);
  if (!/^[a-z][a-z0-9_-]*$/.test(values.area) || !/^[a-z][a-z0-9_-]*$/.test(values.decision))
    throw new Error("Invalid area or decision");
  if (!/^[1-9]\d*$/.test(values.bot_approvals) || !Number.isSafeInteger(Number(values.bot_approvals)))
    throw new Error("Invalid bot approval count");
  const list = values.eligible_positions.match(/^\[([a-z0-9_-]+(?:,\s*[a-z0-9_-]+)*)\]$/);
  if (!list) throw new Error("Invalid eligible positions");
  const eligiblePositions = list[1].split(/,\s*/);
  if (new Set(eligiblePositions).size !== eligiblePositions.length) throw new Error("Duplicate eligible position");
  if (!["true", "false"].includes(values.allow_proposer_vote)) throw new Error("Invalid boolean");
  const duration = values.escalate_after.match(/^(\d+)(m|h|d)$/);
  if (!duration || Number(duration[1]) < 1) throw new Error("Invalid escalation duration");
  const factor = { m: 60000, h: 3600000, d: 86400000 }[duration[2]];
  if (!Number.isSafeInteger(Number(duration[1]) * factor)) throw new Error("Invalid escalation duration");
  return {
    area: values.area,
    decision: values.decision,
    botApprovals: Number(values.bot_approvals),
    eligiblePositions,
    allowProposerVote: values.allow_proposer_vote === "true",
    escalateAfterMs: Number(duration[1]) * factor,
  };
}
