import { PR_PATTERN, SUBDOMAIN_PATTERN, deployOnlyConfigProblems, parseJsonc, renderedProblems } from "../config.mjs";

const RESOURCES = [
  ["LIVE_TICKET", "LiveTicket", "v4-live-ticket"],
  ["GMAIL_PUSH_MAILBOX", "GmailPushMailbox", "v13-gmail-push"],
  ["SEARCH_QUALITY_KEY", "SearchQualityKey", "v6-search-quality-key"],
  ["SEARCH_TEST_SET", "SearchTestSet", "v15-search-test-set"],
  ["CREDIT_REST", "CreditRest", "v9-credit-rest"],
  ["PRESENCE_ROOM", "PresenceRoom", "v1-presence"],
];

/**
 * Convert a sanitized gateway config for a fresh preview. The dedicated Workers already
 * deployed with these migrations must keep using their original config.
 */
export function poolConfig(text, pr, subdomain) {
  const { blocks, tenant } = gatewayConfig(text, pr, false);
  if (typeof subdomain !== "string" || !SUBDOMAIN_PATTERN.test(subdomain)) throw new Error("invalid preview subdomain");
  const services = [
    ["PREVIEW_POOL", "PreviewPool", `tenant = "${tenant}"`],
    ["PREVIEW_PRESENCE", "PreviewPresence", `tenant = "${tenant}", subdomain = "${subdomain}"`],
  ];
  const bindings = services.map(([binding, entrypoint, props]) => `[[env.preview.services]]
binding = "${binding}"
service = "context-preview-pool"
entrypoint = "${entrypoint}"
props = { ${props} }
`);
  return `${blocks.join("").trimEnd()}\n\n${bindings.join("\n")}`;
}

function gatewayConfig(text, pr, keepBindings) {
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
    || entries.some((entry) => /\b(?:PREVIEW_POOL|PREVIEW_PRESENCE|context-preview-pool|POOL_CONVERTED)\b/.test(entry)
      || entry === 'tag = "pool-to-local-v1"'))) {
    throw new Error("unexpected preview migrations or preexisting pool binding");
  }

  const removed = new Set();
  for (const [binding, className, tag] of RESOURCES) {
    const expectedBinding = ["[[env.preview.durable_objects.bindings]]", `name = "${binding}"`, `class_name = "${className}"`];
    const expectedMigration = ["[[migrations]]", `tag = "${tag}"`, `new_sqlite_classes = ["${className}"]`];
    const bindingCount = removeExactBlock(blocks, table, removed, expectedBinding, (lines) =>
      lines[0] === expectedBinding[0] && lines.some((line) => line === expectedBinding[1] || line === expectedBinding[2]), keepBindings);
    const migrationCount = removeExactBlock(blocks, table, removed, expectedMigration, (lines) =>
      lines[0] === expectedMigration[0] && lines.some((line) => line === expectedMigration[1] || line.includes(`"${className}"`)));
    if (bindingCount !== 1 || migrationCount !== 1) throw new Error("expected one dedicated binding and migration per pooled resource");
  }

  const kept = blocks.map((block, index) => {
    if (!removed.has(index)) return block;
    return block.split("\n").filter((line) => !line.trim() || line.trimStart().startsWith("#")).join("\n");
  });
  const vars = kept.filter(block => block.startsWith("[env.preview.vars]\n"));
  if (vars.length !== 1) throw new Error("expected exactly one preview variables section");
  const delegateSettings = table(vars[0]).filter(line => /^\s*CONTEXT_DELEGATE_SEAT\s*=/.test(line));
  if (!keepBindings && (delegateSettings.length !== 1 || delegateSettings[0] !== 'CONTEXT_DELEGATE_SEAT = "on"')) {
    throw new Error("pooled presence requires CONTEXT_DELEGATE_SEAT to be on");
  }
  const index = kept.indexOf(vars[0]);
  kept[index] = vars[0].replace("[env.preview.vars]\n", '[env.preview.vars]\nPOOL_AUTH = "v1"\n');
  return { blocks: kept, tenant };
}

function removeExactBlock(blocks, table, removed, expected, matchesResource, keepBlock = false) {
  let count = 0;
  blocks.forEach((block, index) => {
    const lines = table(block);
    if (!matchesResource(lines)) return;
    if (lines.join("\n") !== expected.join("\n")) throw new Error("unexpected dedicated binding or migration shape");
    if (!keepBlock) removed.add(index);
    count += 1;
  });
  return count;
}

// A pooled preview has already passed the original migration tags. When
// switching to branch implementations, create the missing classes once
// after that history. Preserve this migration on later dedicated deployments.
export function provisionLocal(text, pr) {
  const { blocks } = gatewayConfig(text, pr, true);
  const preview = blocks.findIndex((block) => block.startsWith("[env.preview]"));
  const vars = blocks.findIndex((block) => block.startsWith("[env.preview.vars]"));
  if (preview === -1 || vars === -1 || blocks.slice(preview).some((block) => block.startsWith("[[migrations]]"))) {
    throw new Error("Cannot restore dedicated namespaces");
  }
  blocks[vars] = blocks[vars].replace("[env.preview.vars]\n", '[env.preview.vars]\nPOOL_CONVERTED = "v1"\n');
  const classes = JSON.stringify(RESOURCES.map(([, name]) => name));
  blocks.splice(preview, 0, `[[migrations]]\ntag = "pool-to-local-v1"\nnew_sqlite_classes = ${classes}\n\n`);
  return blocks.join("");
}

function emulatorConfig(text, pr) {
  if (deployOnlyConfigProblems(text, { pr }).length) throw new Error("expected a checked emulators preview config");
  const config = parseJsonc(text);
  const preview = config.env.preview;
  const expectedBindings = [{ name: "EMULATORS", class_name: "Emulators" }];
  const expectedMigrations = [{ tag: "v1", new_sqlite_classes: ["Emulators"] }];
  const exactEntry = (actual, expected) => Array.isArray(actual)
    && actual.length === 1
    && actual[0] && typeof actual[0] === "object"
    && Object.keys(actual[0]).length === Object.keys(expected[0]).length
    && Object.entries(expected[0]).every(([key, value]) => JSON.stringify(actual[0][key]) === JSON.stringify(value));
  if (config.name !== "context-emulators"
    || Object.keys(config.env).length !== 1
    || Object.keys(config.durable_objects ?? {}).length !== 1
    || Object.keys(preview.durable_objects ?? {}).length !== 1
    || !exactEntry(config.durable_objects?.bindings, expectedBindings)
    || !exactEntry(preview.durable_objects?.bindings, expectedBindings)
    || !exactEntry(config.migrations, expectedMigrations)
    || "name" in preview || "migrations" in preview || "services" in preview || "services" in config) {
    throw new Error("unexpected emulators binding or migration shape");
  }
  return config;
}

/** Route a fresh shared emulator preview through its PR-scoped pool entrypoint. */
export function emulatorPoolConfig(text, pr, subdomain) {
  const number = String(pr);
  if (!PR_PATTERN.test(number)) throw new Error("invalid preview PR number");
  if (typeof subdomain !== "string" || !SUBDOMAIN_PATTERN.test(subdomain)) throw new Error("invalid preview subdomain");
  const config = emulatorConfig(text, number);
  const tenant = `pr${number}`;
  delete config.durable_objects;
  delete config.env.preview.durable_objects;
  delete config.migrations;
  config.env.preview.services = [{
    binding: "PREVIEW_EMULATOR",
    service: "context-preview-pool",
    entrypoint: "PreviewEmulator",
    props: { tenant, origin: `https://context-emulators-${tenant}.${subdomain}.workers.dev` },
  }];
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** A pooled emulator has applied no migrations, so its original config provisions it locally. */
export function emulatorProvisionLocal(text) {
  emulatorConfig(text, "1");
  return text;
}
