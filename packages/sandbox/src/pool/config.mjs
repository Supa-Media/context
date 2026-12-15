import { PR_PATTERN, renderedProblems } from "../config.mjs";

const RESOURCES = [
  ["LIVE_TICKET", "LiveTicket", "v4-live-ticket"],
  ["GMAIL_PUSH_MAILBOX", "GmailPushMailbox", "v13-gmail-push"],
  ["SEARCH_QUALITY_KEY", "SearchQualityKey", "v6-search-quality-key"],
  ["SEARCH_TEST_SET", "SearchTestSet", "v15-search-test-set"],
];

/**
 * Convert a sanitized gateway config for a fresh preview. The dedicated Workers already
 * deployed with these migrations must keep using their original config.
 */
export function poolConfig(text, pr) {
  const number = String(pr);
  if (!PR_PATTERN.test(number)) throw new Error("invalid preview PR number");
  const tenant = `pr${number}`;
  if (renderedProblems(text, "toml", { pr: number }).length) throw new Error("expected a sanitized preview gateway config");
  const blocks = text.replace(/\r\n/g, "\n").split(/(?=^\[)/m);
  const table = (block) => block.split("\n").filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  const preview = blocks.map(table).filter(([header]) => header === "[env.preview]");
  if (preview.length !== 1 || !preview[0].includes(`name = "context-mcp-${tenant}"`)) {
    throw new Error("the gateway name must match the preview PR");
  }
  if (blocks.map(table).some(([header, ...entries]) => header?.startsWith("[[env.preview.migrations")
    || header?.startsWith("[env.preview.migrations")
    || entries.some((entry) => /\b(?:PREVIEW_POOL|context-preview-pool)\b/.test(entry)))) {
    throw new Error("unexpected preview migrations or preexisting pool binding");
  }

  const removed = new Set();
  for (const [binding, className, tag] of RESOURCES) {
    const expectedBinding = ["[[env.preview.durable_objects.bindings]]", `name = "${binding}"`, `class_name = "${className}"`];
    const expectedMigration = ["[[migrations]]", `tag = "${tag}"`, `new_sqlite_classes = ["${className}"]`];
    const bindingCount = removeExactBlock(blocks, table, removed, expectedBinding, (lines) =>
      lines[0] === expectedBinding[0] && lines.some((line) => line === expectedBinding[1] || line === expectedBinding[2]));
    const migrationCount = removeExactBlock(blocks, table, removed, expectedMigration, (lines) =>
      lines[0] === expectedMigration[0] && lines.some((line) => line === expectedMigration[1] || line.includes(`"${className}"`)));
    if (bindingCount !== 1 || migrationCount !== 1) throw new Error("expected one dedicated binding and migration per pooled resource");
  }

  const kept = blocks.map((block, index) => {
    if (!removed.has(index)) return block;
    return block.split("\n").filter((line) => !line.trim() || line.trimStart().startsWith("#")).join("\n");
  });
  return `${kept.join("").trimEnd()}\n\n[[env.preview.services]]
binding = "PREVIEW_POOL"
service = "context-preview-pool"
entrypoint = "PreviewPool"
props = { tenant = "${tenant}" }
`;
}

function removeExactBlock(blocks, table, removed, expected, matchesResource) {
  let count = 0;
  blocks.forEach((block, index) => {
    const lines = table(block);
    if (!matchesResource(lines)) return;
    if (lines.join("\n") !== expected.join("\n")) throw new Error("unexpected dedicated binding or migration shape");
    removed.add(index);
    count += 1;
  });
  return count;
}

// A pooled preview has already passed the original migration tags. When
// switching to branch implementations, create the four missing classes once
// after that history. Preserve this migration on later dedicated deployments.
export function provisionLocal(text, pr) {
  const pooled = poolConfig(text, pr);
  const history = pooled.split("[[env.preview.services]]\nbinding = \"PREVIEW_POOL\"")[0];
  const bindings = text.match(/^\[\[env\.preview\.durable_objects\.bindings\]\]\r?\nname = "(?:LIVE_TICKET|GMAIL_PUSH_MAILBOX|SEARCH_QUALITY_KEY|SEARCH_TEST_SET)"\r?\nclass_name = "[A-Za-z]+"/gm);
  if (bindings?.length !== 4 || history === pooled) throw new Error("Cannot restore dedicated namespaces");
  return history.replace("[env.preview.vars]", '[env.preview.vars]\nPOOL_CONVERTED = "v1"') +
    bindings.join("\n") + '\n[[migrations]]\ntag = "pool-to-local-v1"\nnew_sqlite_classes = ' +
    JSON.stringify(RESOURCES.map(([, name]) => name)) + "\n";
}
