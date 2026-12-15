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
  const base = commit();
  const changed = (path, source) => {
    git("checkout", "--detach", "-q", base);
    if (source === null) rmSync(join(root, path));
    else put(path, source);
    return classifyDurableObjectChanges({ root, base, head: commit() });
  };

  assert.equal(changed("apps/mcp/src/http.js", "export default 2;\n").isolated, false);
  assert.equal(changed("apps/mobile/App.tsx", "export default 2;\n").isolated, false);
  assert.equal(changed("packages/shared/state.json", '{"schema":2}\n').isolated, true);
  assert.equal(changed("packages/shared/state.json", null).isolated, true);
  assert.equal(changed("apps/mcp/tsconfig.json", "{}\n").isolated, true);
  assert.equal(changed("packages/emulators/src/worker.mjs", "export class Emulators {}\n").isolated, true);
  assert.equal(changed("apps/mcp/src/workspaceStore.js", "export const WorkspaceStore = import(path);\n").isolated, true);
  assert.equal(classifyDurableObjectChanges({ root, base, head: "f".repeat(40) }).isolated, true);
});
