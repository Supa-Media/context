import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import {
  SOURCES,
  configProblems,
  parseJsonc,
  previewSection,
  renderConfig,
  renderedProblems,
  stripLegacySiteShots,
  stripJsonComments,
  stripTexObjects,
} from "./config.mjs";

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const PR = 42;
const SUB = "example-sub";
const opts = { pr: PR, subdomain: SUB };

const real = (id) => {
  const source = SOURCES.find((entry) => entry.id === id);
  return { ...source, text: read(source.source) };
};

/** A rendered copy of a real config, with its preview section as text for the checks. */
const rendered = (id) => {
  const source = real(id);
  const text = renderConfig(source.id === "mcp" ? stripTexObjects(stripLegacySiteShots(source.text)) : source.text, opts);
  return { ...source, text, section: previewSection(text, source.kind) };
};

/**
 * Adds a forbidden thing to a rendered config. TOML: the preview is the last table, so appended lines land in
 * it. JSONC: the change is made on the parsed object and written back as JSON, which is valid JSONC.
 */
function inject(id, change) {
  const config = rendered(id);
  if (config.kind === "toml") {
    const text = `${config.text}\n${change.toml}\n`;
    return previewSection(text, "toml");
  }
  const root = parseJsonc(config.text);
  change.json(root.env.preview);
  return previewSection(JSON.stringify(root), "jsonc");
}

test("the two committed configs render to a clean preview with no problems", () => {
  for (const source of SOURCES) {
    const { text, section } = rendered(source.id);
    assert.doesNotMatch(text, /__PREVIEW__|__WORKERS_DEV__/, `${source.id} left a placeholder`);
    assert.ok(section.length > 0, `${source.id} has an env.preview section`);
    assert.deepEqual(renderedProblems(text, source.kind, { pr: PR }), [], `${source.id} should be clean`);
  }
});

test("legacy gateway rendering strips the preview screenshot binding and preserves isolated services", () => {
  const { text, section } = rendered("mcp");
  assert.doesNotMatch(section, /SITE_SHOTS|context-site-shots-staging|context-transcribe-staging/);
  assert.match(text, /\[\[env\.staging\.services\]\]\nbinding = "SITE_SHOTS"\nservice = "context-site-shots-staging"/);
  assert.match(section, /binding = "TEXTING"\nservice = "context-agent-pr42"\nentrypoint = "TexRoutines"/);
});

test("the rendered preview names its own pull request and workers.dev host, and never a production name", () => {
  const mcp = rendered("mcp").section;
  assert.match(mcp, /name = "context-mcp-pr42"/);
  assert.match(mcp, /https:\/\/context-router-pr42\.example-sub\.workers\.dev/);
  assert.doesNotMatch(mcp, /context-mcp-staging|context-agent-staging/);
  // The router binds the preview's own Tex Worker, which Supa-Media/tex deploys (deploy-preview.yml), and its own gateway.
  const router = JSON.parse(rendered("router").section);
  assert.deepEqual(router.services.map((s) => s.service), ["context-agent-pr42", "context-agent-pr42", "context-mcp-pr42"]);
});

test("the preview section of each config is the section from its first env.preview line, and nothing after it", () => {
  const mcp = previewSection(read("apps/mcp/wrangler.toml"), "toml");
  assert.match(mcp, /^\[env\.preview\]$/m);
  assert.doesNotMatch(mcp, /\[env\.staging/);
  assert.equal(mcp.split("\n")[0], "[env.preview]");
  assert.equal(previewSection("a = 1\n[env.staging]\nb = 2\n", "toml"), "");
  assert.equal(previewSection('{"env":{"staging":{}}}', "jsonc"), "");
});

test("JSONC stripping keeps slashes inside strings and removes comments outside them", () => {
  const text = '{\n  // a comment with "quotes"\n  "url": "https://example.test/a//b", /* block */ "n": 1,\n}\n';
  assert.deepEqual(parseJsonc(text), { url: "https://example.test/a//b", n: 1 });
  assert.equal(stripJsonComments('"a/*b*/c" // gone').trim(), '"a/*b*/c"');
});

test("a production host in the preview is a problem", () => {
  const leaks = [
    { toml: '[env.preview.leak]\nORIGIN = "https://mcp.context.lc"', json: (p) => { p.vars.ORIGIN = "https://mcp.context.lc"; } },
    { toml: '[env.preview.leak]\nORIGIN = "https://tex.lc"', json: (p) => { p.vars.ORIGIN = "https://tex.lc"; } },
    { toml: '[env.preview.leak]\nORIGIN = "https://tex-staging.context.lc"', json: (p) => { p.vars.ORIGIN = "https://tex-staging.context.lc"; } },
  ];
  for (const leak of leaks) {
    assert.ok(configProblems(inject("mcp", { toml: leak.toml, json: leak.json }), { pr: PR }).length > 0);
    assert.ok(configProblems(inject("router", { toml: leak.toml, json: leak.json }), { pr: PR }).length > 0);
  }
});

test("a service binding to a Worker outside this preview is a problem", () => {
  const change = {
    toml: '[[env.preview.services]]\nbinding = "X"\nservice = "context-mcp"',
    json: (p) => p.services.push({ binding: "X", service: "context-mcp" }),
  };
  assert.ok(configProblems(inject("mcp", change), { pr: PR }).length > 0);
  assert.ok(configProblems(inject("router", change), { pr: PR }).length > 0);
  const staging = {
    toml: '[[env.preview.services]]\nbinding = "X"\nservice = "context-agent-staging"',
    json: (p) => p.services.push({ binding: "X", service: "context-agent-staging" }),
  };
  assert.ok(configProblems(inject("mcp", staging), { pr: PR }).length > 0);
  assert.ok(configProblems(inject("router", staging), { pr: PR }).length > 0);
});

test("a vectorize, d1 or r2 binding in the preview is a problem", () => {
  const vectorize = {
    toml: '[[env.preview.vectorize]]\nbinding = "V"\nindex_name = "pr42-index"',
    json: (p) => { p.vectorize = [{ binding: "V", index_name: "pr42-index" }]; },
  };
  assert.ok(configProblems(inject("mcp", vectorize), { pr: PR }).length > 0);
  assert.ok(configProblems(inject("router", vectorize), { pr: PR }).length > 0);
  const d1 = {
    toml: '[[env.preview.d1_databases]]\nbinding = "D"',
    json: (p) => { p.d1_databases = [{ binding: "D" }]; },
  };
  assert.ok(configProblems(inject("mcp", d1), { pr: PR }).length > 0);
  const r2 = {
    toml: '[[env.preview.r2_buckets]]\nbinding = "R"',
    json: (p) => { p.r2_buckets = [{ binding: "R" }]; },
  };
  assert.ok(configProblems(inject("router", r2), { pr: PR }).length > 0);
});

test("an Analytics Engine dataset without a _preview suffix is a problem", () => {
  const change = {
    toml: '[[env.preview.analytics_engine_datasets]]\nbinding = "Y"\ndataset = "tex_timing"',
    json: (p) => (p.analytics_engine_datasets ??= []).push({ binding: "Y", dataset: "tex_timing" }),
  };
  assert.ok(configProblems(inject("mcp", change), { pr: PR }).length > 0);
  assert.ok(configProblems(inject("router", change), { pr: PR }).length > 0);
  const staging = {
    toml: '[[env.preview.analytics_engine_datasets]]\nbinding = "Y"\ndataset = "tex_timing_staging"',
    json: (p) => (p.analytics_engine_datasets ??= []).push({ binding: "Y", dataset: "tex_timing_staging" }),
  };
  assert.ok(configProblems(inject("mcp", staging), { pr: PR }).length > 0);
});

/** A preview Workflow binding, for the naming guard: no committed preview config binds one. */
const workflow = (name) => ({ name, binding: "GROUP_TURN", class_name: "GroupTurnWorkflow" });

test("a workflow name that does not end with the preview name is a problem", () => {
  const change = { toml: "", json: (p) => { p.workflows = [workflow("group-turn")]; } };
  assert.ok(configProblems(inject("router", change), { pr: PR }).length > 0);
  const other = { toml: "", json: (p) => { p.workflows = [workflow("group-turn-pr7")]; } };
  assert.ok(configProblems(inject("router", other), { pr: PR }).length > 0);
});

test("a Durable Object bound in a Worker that is not the preview's own is a problem", () => {
  const bind = (script) => ({ toml: "", json: (p) => { p.durable_objects = { bindings: [{ name: "X", class_name: "TexChat", script_name: script }] }; } });
  assert.ok(configProblems(inject("router", bind("context-mcp-staging")), { pr: PR }).some((problem) => problem.includes("Durable Object")));
  assert.ok(configProblems(inject("router", bind("context-site-shots-staging")), { pr: PR }).some((problem) => problem.includes("Durable Object")));
  assert.equal(configProblems(inject("router", bind("context-agent-pr42")), { pr: PR }).some((problem) => problem.includes("Durable Object")), false);
  // Nor may the gateway's preview bind one in staging's Tex Worker.
  const tomlStaging = { toml: '[[env.preview.durable_objects.bindings]]\nname = "X"\nclass_name = "TexChat"\nscript_name = "context-agent-staging"' };
  assert.ok(configProblems(inject("mcp", tomlStaging), { pr: PR }).some((problem) => problem.includes("Durable Object")));
});

test("a preview's gateway binds none of Tex's objects, so a preview's Tex may keep them in one namespace", () => {
  const mcp = rendered("mcp");
  assert.doesNotMatch(mcp.section, /"(?:TEX_CHAT|TEX_JOB|TexChat|TexJob)"/);
  for (const name of ["TexChat", "TexJob"]) {
    assert.doesNotMatch(mcp.text, new RegExp(`new_sqlite_classes = \\["${name}"\\]`), `no gateway migration makes ${name}`);
  }
  // Staging and production are as they were.
  for (const script of ["context-agent", "context-agent-staging"]) {
    assert.ok(mcp.text.includes(`name = "TEX_CHAT"\nclass_name = "TexChat"\nscript_name = "${script}"\n`), script);
    assert.ok(mcp.text.includes(`name = "TEX_JOB"\nclass_name = "TexJob"\nscript_name = "${script}"\n`), script);
  }
});

test("a branch that still binds Tex's chat and job objects in its preview is rendered without them, and nothing else moves", () => {
  const committed = real("mcp").text;
  const block = (binding, name, script = "context-agent-__PREVIEW__") => `[[env.preview.durable_objects.bindings]]\nname = "${binding}"\nclass_name = "${name}"\nscript_name = "${script}"\n`;
  const next = '[[env.preview.durable_objects.bindings]]\nname = "SEARCH_QUALITY_KEY"';
  assert.equal(committed.split(next).length, 2);
  const branch = committed.replace(next, `# As main had them.\n${block("TEX_CHAT", "TexChat")}\n${block("TEX_JOB", "TexJob")}\n${next}`);
  assert.equal(stripTexObjects(branch), committed.replace(next, `# As main had them.\n\n\n${next}`));
  assert.equal(stripTexObjects(branch.replace(/\n/g, "\r\n")).includes('"TEX_CHAT"\r\nclass_name = "TexChat"\r\nscript_name = "context-agent-__PREVIEW__"'), false);
  assert.equal(stripTexObjects(committed), committed, "main's own config has none");
  // Another Worker's object, or one with a further key, is left for the checks and Cloudflare to refuse.
  for (const other of [block("TEX_CHAT", "TexChat", "context-agent-staging"), `${block("TEX_CHAT", "TexChat")}environment = "production"\n`]) {
    assert.ok(stripTexObjects(`${committed}\n${other}`).includes(other));
  }
});

test("only a chat's hand-over, refused without it, reads a binding a preview goes without", () => {
  // texStore/handOut.js answers 503 to a hand-over where TEX_CHAT is missing (its own test), so a preview's chats stay
  // in the gateway's store. If another file is listed, the gateway needs them again: see stripTexObjects before binding them on a preview.
  const files = readdirSync(new URL("../../../apps/mcp/src/", import.meta.url), { recursive: true }).filter((file) => /\.(?:m?js|cjs|ts)$/.test(file));
  assert.ok(files.length > 100);
  const readers = files.filter((file) => /\bTEX_(?:CHAT|JOB)\b/.test(read(`apps/mcp/src/${file}`)));
  assert.deepEqual(readers, ["texStore/handOut.js"]);
});

test("a PHOTON binding in the preview is a problem", () => {
  const change = {
    toml: '[[env.preview.services]]\nbinding = "PHOTON"\nservice = "context-agent-pr42"',
    json: (p) => p.services.push({ binding: "PHOTON", service: "context-agent-pr42" }),
  };
  const problems = configProblems(inject("mcp", change), { pr: PR });
  assert.ok(problems.some((problem) => problem.includes("PHOTON")));
  assert.ok(configProblems(inject("router", change), { pr: PR }).some((problem) => problem.includes("PHOTON")));
});

test("a deny-list identifier in the preview is a problem, and the identifier is not printed", () => {
  const change = { toml: '[env.preview.leak]\nNAME = "prod-deployment-xyz"', json: (p) => { p.vars.NAME = "prod-deployment-xyz"; } };
  const section = inject("mcp", change);
  const problems = configProblems(section, { pr: PR, deny: ["prod-deployment-xyz"] });
  assert.ok(problems.length > 0);
  assert.ok(problems.every((problem) => !problem.includes("prod-deployment-xyz")));
  assert.deepEqual(configProblems(section, { pr: PR, deny: [] }).filter((p) => p.includes("PREVIEW_DENY")), []);
});

test("a leftover placeholder is a problem", () => {
  const unrendered = previewSection(read("apps/mcp/wrangler.toml"), "toml");
  assert.ok(configProblems(unrendered, { pr: PR }).some((problem) => problem.includes("placeholder")));
  const leaked = inject("mcp", { toml: '[env.preview.leak]\nNAME = "__WORKERS_DEV__"', json: (p) => { p.vars.NAME = "__WORKERS_DEV__"; } });
  assert.ok(configProblems(leaked, { pr: PR }).length > 0);
});

test("an empty or missing preview section is a problem", () => {
  assert.ok(configProblems("", { pr: PR }).length > 0);
});

test("renderConfig rejects a malformed pull request number or subdomain, without printing the subdomain", () => {
  const text = read("apps/mcp/wrangler.toml");
  for (const pr of [0, "0", "01", "abc", -1, "1.5", 12345678]) {
    assert.throws(() => renderConfig(text, { pr, subdomain: SUB }), /--pr/);
  }
  for (const subdomain of ["Bad_Sub", "-lead", "trail-", "", "a".repeat(64), "has space"]) {
    assert.throws(
      () => renderConfig(text, { pr: PR, subdomain }),
      (error) => {
        assert.match(error.message, /subdomain/);
        if (subdomain !== "") assert.ok(!error.message.includes(subdomain), "the error must not print the subdomain");
        return true;
      },
    );
  }
  assert.doesNotThrow(() => renderConfig(text, { pr: PR, subdomain: "a".repeat(63) }));
});

test("a preview Workflow named for its own pull request is not a problem", () => {
  const section = inject("router", { toml: "", json: (p) => { p.workflows = [workflow(`group-turn-pr${PR}`)]; } });
  assert.equal(configProblems(section, { pr: PR }).some((problem) => problem.includes("workflow name")), false);
});

test("a preview Workflow named as the staging or production Workflow is a problem", () => {
  for (const name of ["group-turn", "job-run", "group-turn-staging", "job-run-staging"]) {
    const section = inject("router", { toml: "", json: (p) => { p.workflows = [workflow(name)]; } });
    assert.ok(
      configProblems(section, { pr: PR }).some((problem) => problem.includes("workflow name")),
      `${name} must be flagged`,
    );
  }
});

test("a branch's config may not make the trusted deploy run a command or upload files from the runner", async () => {
  const { deployKeyProblems, PREVIEW_ASSETS_DIRECTORY } = await import("./config.mjs");
  const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
  // The real configs pass.
  assert.deepEqual(deployKeyProblems(read("apps/mcp/wrangler.toml"), "toml"), []);
  assert.deepEqual(deployKeyProblems(read("infra/router/wrangler.jsonc"), "jsonc"), []);
  assert.deepEqual(deployKeyProblems(read("packages/emulators/wrangler.jsonc"), "jsonc"), []);
  // A build command, a container image or a module path, at any depth.
  for (const text of ["[build]\ncommand = \"curl x\"", "[env.preview.build]\ncommand = \"x\"", "x = { build = { command = \"x\" } }", "[[containers]]\nimage = \"./Dockerfile\"", "base_dir = \"/\"", "[[env.preview.rules]]\nglobs = [\"**\"]", "find_additional_modules = true"]) {
    assert.notDeepEqual(deployKeyProblems(text, "toml"), [], text);
  }
  for (const value of [{ env: { preview: { build: { command: "x" } } } }, { containers: [{ image: "x" }] }, { rules: [{ type: "Data", globs: ["../../../**"] }] }, { rules: [{ type: "Data", globs: ["/etc/*"] }] }, { env: { preview: { assets: { directory: "/" } } } }, { site: { bucket: "/" } }]) {
    assert.notDeepEqual(deployKeyProblems(JSON.stringify(value), "jsonc"), [], JSON.stringify(value));
  }
  assert.deepEqual(deployKeyProblems(JSON.stringify({ assets: { directory: PREVIEW_ASSETS_DIRECTORY }, rules: [{ type: "Data", globs: ["**/*.png"] }] }), "jsonc"), []);
});
