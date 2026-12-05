/**
 * `texContract/downloads.cjs` keeps a file the browser downloaded, base64 and up to 10 MB.
 *
 * Fails if:
 *  - checking that a file of about 4 MB is base64 can overflow the stack. A whole-string regex
 *    (`/^[A-Za-z0-9+/]+=*$/`) did, on CI's runners: a RangeError, swallowed by Tex's caller, so a downloaded PDF
 *    was never kept (Tex's replay case `pdf-of-pictures`). V8 only overflows there sometimes; with
 *    `--no-regexp-optimization` it does every time, so the check runs in a child process with that flag;
 *  - what counts as base64 changes: letters, digits, `+` and `/`, at least one, then only `=`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { keepDownload } from "../../../packages/shared/src/texContract/downloads.cjs";

const DOWNLOADS = fileURLToPath(new URL("../../../packages/shared/src/texContract/downloads.cjs", import.meta.url));

const memoryStore = () => {
  const objects = new Map();
  return { objects, put: async (key, value) => void objects.set(key, value) };
};

test("a 4 MB download is kept, even where a whole-string regex would overflow the stack", () => {
  const script = `
    const { keepDownload } = require(${JSON.stringify(DOWNLOADS)});
    const data = "QUJD".repeat(1024 * 1024) + "QQ==";
    keepDownload({ put: async () => {} }, { name: "pictures.pdf", type: "application/pdf", data })
      .then((kept) => process.stdout.write(JSON.stringify(kept)))
      .catch((error) => process.stdout.write(JSON.stringify({ threw: String(error) })));
  `;
  const out = JSON.parse(execFileSync(process.execPath, ["--no-regexp-optimization", "-e", script], { encoding: "utf8" }));
  assert.equal(out.threw, undefined, `keepDownload threw: ${out.threw}`);
  assert.match(out.id ?? "", /^download:\d{13}-l-[a-f0-9]{32}$/);
  assert.equal(out.size, 3 * 1024 * 1024 + 1);
});

test("only base64 is kept: letters, digits, + and /, then any =", async () => {
  for (const data of ["QUJD", "QUI=", "QQ==", "a+b/", "A"]) {
    const kept = await keepDownload(memoryStore(), { name: "f", data });
    assert.ok(kept.id, `${data} should be kept`);
  }
  for (const data of ["", "====", "QU=I", "QUJD\n", "QU JD", "QUJD-_", "Ü", "QUJD=a"]) {
    const kept = await keepDownload(memoryStore(), { name: "f", data });
    assert.match(kept.error ?? "", /no file/, `${JSON.stringify(data)} should be refused`);
  }
});
