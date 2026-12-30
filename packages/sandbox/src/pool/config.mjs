import { OBJECTS_MARKER, OBJECTS_VERSIONS } from "./objects.mjs";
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
  if (renderedProblems(text, "toml", { pr: number, finished: true }).length) throw new Error("expected a sanitized preview gateway config");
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

/** Every class the gateway's own Worker makes, with the migration that made it, in the order of those migrations. */
const OWN_CLASSES = [
  ["PRESENCE_ROOM", "PresenceRoom", "v1-presence"],
  ["TEX_STORE", "TexStore", "v2-tex-store"],
  ["WORKSPACE_STORE", "WorkspaceStore", "v3-workspace-store"],
  ["LIVE_TICKET", "LiveTicket", "v4-live-ticket"],
  ["SEARCH_QUALITY_KEY", "SearchQualityKey", "v6-search-quality-key"],
  ["CREDIT_REST", "CreditRest", "v9-credit-rest"],
  ["DATA_SYNC", "DataSync", "v12-data-sync"],
  ["GMAIL_PUSH_MAILBOX", "GmailPushMailbox", "v13-gmail-push"],
  ["SEARCH_TEST_SET", "SearchTestSet", "v15-search-test-set"],
  ["SEARCH_BENCH", "SearchBench", "v16-search-bench"],
  ["BOT_STORE", "BotStore", "v18-bot-store"],
  ["SEARCH_STORE", "SearchStore", "v19-search-store"],
  ["USAGE_BATCH", "UsageBatch", "v20-usage-batch"],
];
const RESERVED = new RegExp(`\\b(?:${[OBJECTS_MARKER, ...Object.entries(OBJECTS_VERSIONS).flatMap(([version, { className }]) => [className, `preview-objects-${version}`])].join("|")})\\b`);

/**
 * Bind a preview gateway's own classes (`v2` all eleven, `v1` four of them) to the one class its bundle exports, in a
 * namespace of that preview's Worker alone. For a fresh preview, or one already deployed this way: a preview whose
 * classes exist keeps its config, since no migration moves an object from one namespace to another. Runs last, on
 * the config the pool transforms left (`v2` never follows one), and puts its one migration where the first of the
 * classes stood, so a later tag (the pool's `pool-to-local-v1`, or a class main adds) still comes after it.
 */
export function sharedObjectsConfig(text, pr, version) {
  if (!Object.hasOwn(OBJECTS_VERSIONS, version)) throw new Error("unknown shared object layout");
  const { className: sharedClass, kinds } = OBJECTS_VERSIONS[version];
  const number = String(pr);
  if (!PR_PATTERN.test(number)) throw new Error("invalid preview PR number");
  const blocks = text.replace(/\r\n/g, "\n").split(/(?=^\[)/m);
  const table = (block) => block.split("\n").filter((line) => line.trim() && !line.trimStart().startsWith("#"));
  const tables = blocks.map(table);
  const preview = tables.filter(([header]) => header === "[env.preview]");
  if (preview.length !== 1 || !preview[0].includes(`name = "context-mcp-pr${number}"`)) {
    throw new Error("the gateway name must match the preview PR");
  }
  if (tables.some((lines) => lines.some((line) => RESERVED.test(line)))) throw new Error("the preview already names the shared object class");
  if (version === "v2" && tables.some((lines) => lines.some((line) => /\b(?:PREVIEW_POOL|POOL_CONVERTED)\b/.test(line)))) {
    throw new Error("a preview on the shared host keeps its layout");
  }

  const comments = (block) => block.split("\n").filter((line) => !line.trim() || line.trimStart().startsWith("#")).join("\n");
  let placed = false;
  for (const [binding, className, tag] of OWN_CLASSES) {
    if (!Object.hasOwn(kinds, binding)) continue;
    const expectedBinding = ["[[env.preview.durable_objects.bindings]]", `name = "${binding}"`, `class_name = "${className}"`];
    const expectedMigration = ["[[migrations]]", `tag = "${tag}"`, `new_sqlite_classes = ["${className}"]`];
    const named = (lines) => lines.some((line) => line.includes(`"${className}"`) || line === expectedBinding[1] || line === expectedMigration[1]);
    let bindings = 0;
    let migrations = 0;
    tables.forEach((lines, index) => {
      const header = lines[0] ?? "";
      const previewTable = header.startsWith("[env.preview") || header.startsWith("[[env.preview");
      const migration = header.includes("migrations");
      if ((!previewTable && !migration) || !named(lines)) return;
      if (lines.join("\n") === expectedBinding.join("\n")) {
        blocks[index] = blocks[index].replace(expectedBinding[2], `class_name = "${sharedClass}"`);
        bindings += 1;
      } else if (lines.join("\n") === expectedMigration.join("\n")) {
        const kept = comments(blocks[index]);
        blocks[index] = placed ? kept : `[[migrations]]\ntag = "preview-objects-${version}"\nnew_sqlite_classes = ["${sharedClass}"]\n${kept}`;
        placed = true;
        migrations += 1;
      } else {
        throw new Error("unexpected binding or migration shape for a shared object class");
      }
    });
    // Neither: a branch cut before main added the class. One without the other is a shape this does not know.
    if (bindings === 0 && migrations === 0) continue;
    if (bindings !== 1 || migrations !== 1) throw new Error("expected one binding and one migration per shared object class");
  }
  if (!placed) throw new Error("the gateway has none of the shared object classes");

  const marker = "[env.preview.vars]\n";
  const vars = blocks.map((block, index) => (block.startsWith(marker) ? index : -1)).filter((index) => index !== -1);
  if (vars.length !== 1) throw new Error("expected exactly one preview variables section");
  blocks[vars[0]] = blocks[vars[0]].replace(marker, `${marker}${OBJECTS_MARKER} = "${version}"\n`);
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
