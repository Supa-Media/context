import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * `node --test scripts/machine-runner-install.test.mjs`: which release `apps/machine-runner/install.sh` picks, with a
 * stand-in `curl` that serves a made-up release list and a real archive. A prerelease is how a runner is tried on our
 * own computers first, so installing one unasked would put it on everybody's.
 */

const INSTALLER = fileURLToPath(new URL("../apps/machine-runner/install.sh", import.meta.url));

/** One release in the order GitHub writes its fields, with words in the body that look like fields. */
const release = (tag, { draft = false, prerelease = false } = {}) => ({
  url: "https://example.test/1",
  author: { login: "someone", site_admin: false },
  tag_name: tag,
  target_commitish: "main",
  name: tag,
  draft,
  immutable: false,
  prerelease,
  created_at: "2026-12-25T00:00:00Z",
  assets: [{ name: "a.tar.gz", uploader: { login: "someone" } }],
  body: 'Notes, "tag_name": "machine-runner-v9.9.9", "draft": false, "prerelease": false, {"tag_name": "machine-runner-v9.9.8"}\n"draft": false',
});

function install(releases, args = [], { compact = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "runner-install-"));
  try {
    writeFileSync(join(dir, "releases.json"), compact ? JSON.stringify(releases) : JSON.stringify(releases, null, 2));
    writeFileSync(
      join(dir, "curl"),
      `#!/bin/sh
out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift ;; -*) ;; *) url="$1" ;; esac; shift; done
echo "$url" >> "${dir}/asked"
case "$url" in
  https://api.github.com/*) cat "${dir}/releases.json" ;;
  *.sha256) name="$(basename "$url" .sha256)"; { sha256sum "$name" 2>/dev/null || shasum -a 256 "$name"; } > "$out" ;;
  *.tar.gz) printf '#!/bin/sh\\n' > context-machine; tar -czf "$out" context-machine; rm context-machine ;;
esac
`,
    );
    chmodSync(join(dir, "curl"), 0o755);
    const home = join(dir, "home");
    const env = { PATH: `${dir}:${process.env.PATH}`, HOME: home, CONTEXT_MACHINE_DIR: home };
    const ran = spawnSync("sh", [INSTALLER, ...args], { env, encoding: "utf8" });
    const asked = readFileSync(join(dir, "asked"), "utf8").trim().split("\n");
    const tag = /\/download\/([^/]+)\//.exec(asked.find((url) => url.includes("/download/")) ?? "")?.[1] ?? null;
    return { status: ran.status, stderr: ran.stderr, tag, asked, installed: existsSync(join(home, "bin", "context-machine")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const LIST = [
  release("v0.2.23"),
  release("machine-runner-v0.4.0", { draft: true }),
  release("machine-runner-v0.3.0", { prerelease: true }),
  release("machine-runner-v0.2.9"),
  release("machine-runner-v0.2.0"),
];

for (const compact of [false, true]) {
  test(`the newest ordinary release is installed, past a draft and a prerelease (${compact ? "one line" : "as GitHub sends it"})`, () => {
    const ran = install(LIST, [], { compact });
    assert.equal(ran.status, 0, ran.stderr);
    assert.equal(ran.tag, "machine-runner-v0.2.9");
    assert.equal(ran.installed, true);
  });
}

test("a prerelease installs when it is named, without asking for the list", () => {
  const ran = install(LIST, ["--version", "0.3.0"]);
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(ran.tag, "machine-runner-v0.3.0");
  assert.equal(ran.installed, true);
  assert.equal(ran.asked.some((url) => url.startsWith("https://api.github.com/")), false);
});

test("the same version is picked once its prerelease mark is gone", () => {
  assert.equal(install([release("machine-runner-v0.3.0"), release("machine-runner-v0.2.9")]).tag, "machine-runner-v0.3.0");
});

test("with only prereleases, nothing is installed and it says so", () => {
  const ran = install([release("machine-runner-v0.3.0", { prerelease: true })]);
  assert.notEqual(ran.status, 0);
  assert.match(ran.stderr, /no machine-runner release found/);
  assert.equal(ran.installed, false);
});
