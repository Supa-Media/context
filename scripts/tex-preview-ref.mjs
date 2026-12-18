#!/usr/bin/env node
/**
 * Which Supa-Media/tex ref a pull request's preview runs Tex at (Sayo, 2026-11-30: "id like to not be testing in
 * prod"). Tex merges go straight to production, so a Tex pull request is tried on a Context preview before it merges:
 * a line `Tex ref: <branch>` in the Context pull request's description names the tex branch whose Worker the preview
 * deploys (`.github/workflows/deploy-preview.yml`, "Deploy the texting assistant from Tex's repository"). With no
 * line, or one that is not a plain branch name, it is `main`, as before.
 *
 * The branch is only a ref to dispatch: tex's own workflow at that ref deploys it, in tex's `preview` environment,
 * which holds no line key and no production value. Nothing of the description runs here.
 *
 *   node scripts/tex-preview-ref.mjs <pr>      prints the ref (reads the description with GITHUB_TOKEN)
 *   node scripts/tex-preview-ref.mjs --self-test
 */

import { pathToFileURL } from "node:url";

/** A branch name git and GitHub both take, and nothing a shell or a flag could read otherwise. */
const BRANCH = /^(?!-)(?!.*\.\.)(?!.*\/\/)(?!.*\/$)(?!.*\.lock$)[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const LINE = /^\s*Tex ref:\s*`?([^`\s]+)`?\s*$/im;

/** The ref a description names, or "main". */
export function texRef(body) {
  const named = LINE.exec(String(body ?? ""))?.[1] ?? "";
  return BRANCH.test(named) ? named : "main";
}

function selfTest() {
  const cases = [
    ["", "main"],
    ["Follows: none\n\nTex ref: claude/project-thread-f68mfq\n", "claude/project-thread-f68mfq"],
    ["Tex ref: `feature/obligations`", "feature/obligations"],
    ["tex ref: lower-case-ok", "lower-case-ok"],
    ["Tex ref: --upload-pack=evil", "main"],
    ["Tex ref: a..b", "main"],
    ["Tex ref: $(rm -rf /)", "main"],
    ["Tex ref: branch;echo", "main"],
    ["Tex ref: refs/heads/../x", "main"],
    ["Some prose mentioning Tex ref: x y", "main"],
  ];
  for (const [body, want] of cases) {
    const got = texRef(body);
    if (got !== want) throw new Error(`texRef(${JSON.stringify(body)}) is ${got}, not ${want}`);
  }
  console.log(`tex-preview-ref self-test: ${cases.length} ok`);
}

const invoked = import.meta.url === pathToFileURL(process.argv[1] ?? "").href;
if (invoked && process.argv[2] === "--self-test") selfTest();
else if (invoked && process.argv[2]) {
  const pr = process.argv[2];
  if (!/^[1-9][0-9]{0,6}$/.test(pr)) throw new Error(`${pr} is not a pull request number`);
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY ?? "Supa-Media/context"}/pulls/${pr}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "context-preview", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  // A description that can't be read runs main, as a preview did before this line existed.
  const body = response.ok ? (await response.json()).body : "";
  process.stdout.write(texRef(body));
}
