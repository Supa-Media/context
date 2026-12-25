/**
 * The paths a pull request may touch without running every check.
 *
 * Each CI job names the folders it reads. A folder no job names used to run
 * nothing: correct for a design note, and a hole for a new app, a new Worker or
 * a root config nobody thought of. So the rule is the other way round. A change
 * is narrowed only when every file in it is under a folder listed here; any
 * other file, or one of the shared files, runs everything.
 *
 * Adding a folder here says "the jobs that need it already watch it". A new
 * folder under apps/, packages/, infra/ or plugins/ is unknown until then.
 */
import { matches } from "./check-ci-path-gates.mjs";

/** Read by, or able to change the result of, more jobs than any list can name. */
export const SHARED = [
  ".npmrc",
  ".github/actions/**",
  "convex.json",
  "package.json",
  "patches/**",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/check-ci-path-gates.mjs",
  "scripts/ci-change-scope.mjs",
  "scripts/ci-job-plan.mjs",
  "scripts/ci-known-paths.mjs",
  "scripts/ci-required-gate.mjs",
  "scripts/import-reach.mjs",
  "scripts/last-green.mjs",
  "scripts/lib/planned-workflows.mjs",
  "scripts/lib/workflow-jobs.mjs",
  "supa.config.ts",
  "tsconfig.json",
  "turbo.json",
];

/** Folders whose jobs name them, or that only the always-run guards read. */
export const KNOWN = [
  "apps/convex/**",
  "apps/desktop/**",
  "apps/machine-runner/**",
  "apps/mcp/**",
  "apps/mobile/**",
  "infra/bot-runner/**",
  "infra/domain-connect/**",
  "infra/egress-service/**",
  "infra/email-worker/**",
  "infra/embed-sandbox/**",
  "infra/router/**",
  "infra/sentry-worker/**",
  "infra/site-shots/**",
  "infra/transcribe-worker/**",
  "infra/workspace-store/**",
  "packages/bench/**",
  "packages/collaboration/**",
  "packages/communications/**",
  "packages/desktop-bridge/**",
  "packages/drawings/**",
  "packages/emulators/**",
  "packages/encryption-decryptor/**",
  "packages/meetings/**",
  "packages/obsidian-runtime/**",
  "packages/sandbox/**",
  "packages/shared/**",
  "plugins/context/**",
  // Tooling: Fast repository guards and Test Desktop Bridge run its tests on
  // every change, and a job that runs one of these scripts names it.
  "scripts/**",
  ".github/scripts/**",
  ".github/workflows/**",
  ".github/CODEOWNERS",
  // Words, pictures and store listings. Nothing builds from them.
  ".agents/**",
  ".claude/**",
  ".claude-plugin/**",
  ".env.example",
  ".gitignore",
  "AGENTS.md",
  "CLAUDE.md",
  "CONTRIBUTING.md",
  "LICENSE",
  "README.md",
  "SECURITY.md",
  "architecture.config.json",
  "artifacts/**",
  "docs/**",
  "glama.json",
  "server.json",
  "shopify.app.toml",
];

const under = (file, patterns) => patterns.some((pattern) => matches(file, pattern));

/** Why this change must run every check, or null when it can be narrowed. */
export function everythingReason(changed) {
  const shared = changed.find((file) => under(file, SHARED));
  if (shared) return `${shared} is shared by every check`;
  const unknown = changed.find((file) => !under(file, KNOWN));
  if (unknown) return `${unknown} is not a path the checks know`;
  return null;
}
