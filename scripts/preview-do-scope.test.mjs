import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { classifyDurableObjectChanges } from "./preview-do-scope.mjs";

test("only a proven unchanged Durable Object graph may use shared objects", (t) => {
  const root = mkdtempSync(join(tmpdir(), "preview-do-scope-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const put = (path, source) => {
    const file = join(root, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, source);
  };
  const commit = () => {
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  put("apps/mcp/wrangler.toml", 'main = "src/index.js"\n[[migrations]]\nnew_sqlite_classes = ["WorkspaceStore"]\n');
  put("apps/mcp/src/index.js", 'export { WorkspaceStore } from "./workspaceStore.js";\nimport "./http.js";\n');
  put("apps/mcp/src/workspaceStore.js", 'export { WorkspaceStore } from "../../../packages/shared/inner.cjs";\n');
  put("packages/shared/inner.cjs", 'module.exports = require("./state.json");\n');
  put("packages/shared/state.json", "{}\n");
  put("apps/mcp/src/http.js", "export default 1;\n");
  const deployedSha = commit();
  const changed = (path, source) => {
    git("checkout", "--detach", "-q", deployedSha);
    if (source === null) rmSync(join(root, path));
    else put(path, source);
    return classifyDurableObjectChanges({ root, deployedSha, head: commit() });
  };

  assert.equal(changed("apps/mcp/src/http.js", "export default 2;\n").isolated, true);
  assert.equal(changed("apps/mobile/App.tsx", "export default 2;\n").isolated, false);
  assert.equal(changed("packages/shared/state.json", '{"schema":2}\n').isolated, true);
  assert.equal(changed("packages/shared/state.json", null).isolated, true);
  assert.equal(changed("apps/mcp/wrangler.toml", 'main = "src/index.js"\n[[durable_objects.bindings]]\nname = "STORE"\nclass_name = "WorkspaceStore"\n').isolated, true);
  assert.equal(changed("apps/mcp/tsconfig.json", "{}\n").isolated, true);
  assert.equal(changed("packages/emulators/src/worker.mjs", "export class Emulators {}\n").isolated, true);
  assert.equal(changed("apps/mcp/src/workspaceStore.js", "export const WorkspaceStore = import(path);\n").isolated, true);
  assert.equal(classifyDurableObjectChanges({ root, deployedSha, head: "f".repeat(40) }).isolated, true);
  assert.equal(classifyDurableObjectChanges({ root, base: deployedSha, head: deployedSha }).isolated, true);

  git("checkout", "--detach", "-q", deployedSha);
  put("apps/mcp/src/http.js", 'export const load = (path) => import(path);\n');
  const unknown = commit();
  assert.equal(classifyDurableObjectChanges({ root, deployedSha: unknown, head: unknown }).isolated, true);
  put("apps/mobile/App.tsx", "export default 2;\n");
  assert.equal(classifyDurableObjectChanges({ root, deployedSha: unknown, head: commit() }).isolated, true);

  git("checkout", "--detach", "-q", deployedSha);
  put("apps/mcp/src/http.js", 'export const load = () => import(`../../../packages/shared/state.json`);\n');
  const newerMain = commit();
  put("apps/mobile/App.tsx", "export default 2;\n");
  const uiHead = commit();
  assert.equal(classifyDurableObjectChanges({ root, deployedSha: newerMain, head: uiHead }).isolated, false);
  assert.deepEqual(classifyDurableObjectChanges({ root, deployedSha, head: uiHead }).matched, ["apps/mcp/src/http.js"]);
  put("packages/shared/state.json", '{"schema":2}\n');
  assert.deepEqual(classifyDurableObjectChanges({ root, deployedSha: newerMain, head: commit() }).matched, ["packages/shared/state.json"]);
});

test("a field or argument named require does not switch sharing off, and a loader still does", (t) => {
  const root = mkdtempSync(join(tmpdir(), "preview-do-scope-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const commit = (source, extra) => {
    for (const [path, text] of Object.entries({
      "apps/mcp/wrangler.toml": 'main = "src/index.js"\n',
      "apps/mcp/src/index.js": source,
      "apps/mcp/src/state.js": "export default 1;\n",
      ...extra,
    })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
    git("init", "-q");
    git("add", "-A");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-q", "--allow-empty", "-m", "fixture");
    return git("rev-parse", "HEAD");
  };
  const isolated = (source, extra = {}) => {
    const sha = commit(source, extra);
    return classifyDurableObjectChanges({ root, deployedSha: sha, head: sha }).isolated;
  };
  // The loaded file changes between the two commits, so "unchanged" would be wrong.
  const changedHidden = (source) => classifyDurableObjectChanges({
    root,
    deployedSha: commit(source, { "apps/mcp/src/hidden.js": "export const k = 1;\n" }),
    head: commit(source, { "apps/mcp/src/hidden.js": "export const k = 2;\n" }),
  }).isolated;
  // The shapes project_authority's `require` argument takes in the gateway.
  assert.equal(isolated("export const schema = { require: { type: 'array' } };\n"), false);
  assert.equal(isolated("export function f({ require }) { if (!require.length) return; for (const r of require) g(r); }\nfunction g() {}\n"), false);
  assert.equal(isolated("export function f(args) { const { require, id } = args; return { id, require }; }\n"), false);
  assert.equal(isolated("export const f = (args) => args.require;\n"), false);
  // Loaders, and names nothing declares, are still unproven.
  assert.equal(isolated("export const load = require;\n"), true);
  assert.equal(isolated("export const f = (x) => ({ x, require });\n"), true);
  assert.equal(isolated("export const f = (path) => require(path);\n"), true);
  assert.equal(isolated("import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport const f = (path) => require(path);\n"), true);
  assert.equal(isolated("export function f({ require }) { const g = () => { const require = globalThis.load; return require; }; return g; }\n"), true);
  // A loader handed on under another name: as a value, or as a parameter's or a destructuring's default.
  assert.equal(isolated("export const o = { require: require };\n"), true);
  assert.equal(isolated("export const f = (r = require) => (path) => r(path);\n"), true);
  assert.equal(isolated("export const f = ({ r = require }) => (path) => r(path);\n"), true);
  assert.equal(isolated("export const load = globalThis.require;\n"), true);
  // A bundler follows CommonJS's `module.require` like `require`, however it is written.
  const commonjs = (source) => isolated('export { default } from "./load.cjs";\n', { "apps/mcp/src/load.cjs": source });
  assert.equal(commonjs("module.exports = { load: (args) => args.require };\n"), false);
  assert.equal(commonjs('module.exports = module.require("./state.js");\n'), true);
  assert.equal(commonjs('module.exports = (module).require("./state.js");\n'), true);
  assert.equal(commonjs('const load = module.require;\nmodule.exports = load("./state.js");\n'), true);
  assert.equal(commonjs('module.exports = module?.require("./state.js");\n'), true);
  assert.equal(commonjs('module.exports = module["require"]("./state.js");\n'), true);
  assert.equal(commonjs('const name = "require";\nmodule.exports = module[name]("./state.js");\n'), true);
  // TypeScript's casts and `declare` are erased before a bundler looks.
  const typescript = (source) => isolated('export * from "./load.cts";\n', { "apps/mcp/src/load.cts": source });
  assert.equal(typescript("export const f = (args: any) => (args as any).require;\n"), false);
  assert.equal(typescript("export function f(args: any) { const { require }: any = args; return require; }\n"), false);
  for (const cast of ["(module as any)", "module!", "(module satisfies any)", "(<any>module)"]) {
    assert.equal(typescript(`module.exports = ${cast}.require("./state.js");\n`), true, cast);
    assert.equal(typescript(`module.exports = ${cast}["require"]("./state.js");\n`), true, cast);
  }
  assert.equal(typescript('declare const { require }: any;\nexport const load = require;\n'), true);
  assert.equal(typescript('declare var [require]: any;\nexport const load = require;\n'), true);
  // A computed method name runs outside the method's own parameters.
  for (const method of ["[load]({ require }) { return require; }", "set [load]({ require }) { use(require); }"]) {
    const loaded = method.replace("load", 'require("./hidden.js").k');
    for (const [open, close] of [["export const o = {", "};"], ["export class A {", "}"]]) {
      const run = (body) => isolated(`${open} ${body} ${close}\nconst load = "k";\nfunction use() {}\n`, { "apps/mcp/src/hidden.js": "export const k = 1;\n" });
      assert.equal(run(method), false, open + method);
      assert.equal(changedHidden(`${open} ${loaded} ${close}\nfunction use() {}\n`), true, open + loaded);
    }
  }
  // A name declared in one function says nothing about another.
  assert.equal(isolated("export function f({ require }) { return require; }\nexport const g = () => require;\n"), true);
});
