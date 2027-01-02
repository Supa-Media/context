#!/usr/bin/env bash
# Takes an app out of a copy of this checkout and builds what is left:  bash apps-kit/without.sh <app> quick|whole
# quick: what still names the app. whole: install, typecheck, gateway bundle and tests, web export and a browser.
set -euo pipefail
app=$1 how=$2
root=$(git rev-parse --show-toplevel) copy=$(mktemp -d) index=$(mktemp -u)
trap 'git -C "$root" worktree remove --force "$copy" >/dev/null 2>&1 || true' EXIT
# A commit nobody's branch points at, with what isn't committed yet in it.
tree=$(export GIT_INDEX_FILE=$index; git read-tree HEAD; git add -A; git write-tree)
commit=$(git -c user.name=Codex -c user.email=codex@example.invalid commit-tree "$tree" -p HEAD -m "A copy without $app")
git worktree add -q --detach "$copy" "$commit"
cd "$copy"
# The script reads the typecheck's own compiler, which the whole run installs again.
node scripts/without-app.mjs "$app"
left=$(git ls-files -- apps packages infra | grep -E '\.[cm]?[jt]sx?$' | grep -v '^apps/mcp/test/' | while read -r file; do if [ -e "$file" ]; then grep -lE "(from|import\(|require\()\s*[\"'][^\"']*(packages/$app/|@context/$app[\"'/])" "$file" || true; fi; done)
[ -z "$left" ] || { echo "These still import $app:"; echo "$left"; exit 1; }
echo "Nothing left imports $app."
[ "$how" = whole ] || exit 0
pnpm install --no-frozen-lockfile --prefer-offline
NODE_OPTIONS=--max-old-space-size=6144 pnpm --filter @context/mobile typecheck
pnpm --dir apps/mcp exec wrangler deploy --dry-run --outdir "$copy/.bundle" --config wrangler.toml
(cd apps/mcp/test && node --test folderNotesRoute.test.mjs noteReadRoute.test.mjs moveWrites.test.mjs mailThreads.test.mjs appSearch.test.mjs orientLatency.test.mjs checkInTimes.test.mjs botTeamRead.test.mjs objectAccessWrite.test.mjs)
pnpm --filter @context/mobile build:e2e-web:warm
if (cd apps/mobile && node -e 'process.exit(require("node:fs").existsSync(require("@playwright/test").chromium.executablePath()) ? 0 : 1)' 2>/dev/null); then
  (cd apps/mobile && CI=true pnpm exec playwright test --config e2e/without-app/playwright.config.ts --reporter=list "$app.spec.ts")
else echo "LEFT OUT: no browser here. GitHub runs that part."; fi
echo "Context builds without $app."
