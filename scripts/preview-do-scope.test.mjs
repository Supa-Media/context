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
