/**
 * That precheck's app typecheck and architecture check are still the ones ci.yml runs on main.
 * Run by `node scripts/precheck.mjs --self-test`.
 */

/** CI's heap for the app typecheck, which runs `pnpm typecheck` in apps/mobile. */
export const TYPECHECK_HEAP = "--max-old-space-size=6144";

function jobSource(yaml, name) {
  const lines = yaml.split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  if (start === -1) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^  [A-Za-z0-9_-]+:$/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join("\n");
}

function stepBlocks(job) {
  const lines = job.split("\n");
  const steps = [];
  let current = null;
  for (const line of lines) {
    if (/^ {6}- /.test(line)) {
      if (current) steps.push(current.join("\n"));
      current = [line];
    } else if (current) current.push(line);
  }
  if (current) steps.push(current.join("\n"));
  return steps;
}

/**
 * `mobile-typecheck` still runs `pnpm typecheck` in `apps/mobile` with a 6 GB
 * heap, and the `ci` job still passes `architecture-check: true` to
 * supa-framework. The architecture command's argv is not in this repository.
 */
export function assertCi(yaml) {
  const job = jobSource(yaml, "mobile-typecheck");
  if (!job) throw new Error("ci.yml has no mobile-typecheck job");
  const step = stepBlocks(job).find((block) => {
    const lines = block.split("\n").map((line) => line.trim());
    return lines.includes("working-directory: apps/mobile") && lines.includes(`NODE_OPTIONS: ${TYPECHECK_HEAP}`) && lines.includes("run: pnpm typecheck");
  });
  if (!step) {
    throw new Error("mobile-typecheck no longer runs pnpm typecheck in apps/mobile with --max-old-space-size=6144");
  }
  const ci = jobSource(yaml, "ci");
  if (!ci || !ci.includes("uses: Supa-Media/supa-framework/.github/workflows/ci.yml@main")) {
    throw new Error("ci.yml no longer calls Supa-Media/supa-framework/.github/workflows/ci.yml");
  }
  if (!/^ {6}architecture-check: true\s*$/m.test(ci)) throw new Error("ci.yml no longer sets architecture-check: true");
}

/** The real ci.yml holds, and each drift is refused. */
export function assertCiDrift(real) {
  const drifted = [
    "jobs:",
    "  mobile-typecheck:",
    "    steps:",
    "      - name: Typecheck the app",
    "        working-directory: apps/web",
    "        env:",
    "          NODE_OPTIONS: --max-old-space-size=4096",
    "        run: pnpm typecheck:watch",
    "  ci:",
    "    uses: Supa-Media/supa-framework/.github/workflows/ci.yml@main",
    "    with:",
    "      architecture-check: false",
  ].join("\n");
  let caught = false;
  try {
    assertCi(drifted);
  } catch (error) {
    caught = error instanceof Error && /mobile-typecheck|architecture-check/.test(error.message);
  }
  if (!caught) throw new Error("a drifted mobile-typecheck passed");
  const architectureOff = [
    "jobs:",
    "  mobile-typecheck:",
    "    steps:",
    "      - name: Typecheck the app",
    "        working-directory: apps/mobile",
    "        env:",
    "          NODE_OPTIONS: --max-old-space-size=6144",
    "        run: pnpm typecheck",
    "  ci:",
    "    uses: Supa-Media/supa-framework/.github/workflows/ci.yml@main",
    "    with:",
    "      architecture-check: false",
  ].join("\n");
  caught = false;
  try {
    assertCi(architectureOff);
  } catch (error) {
    caught = error instanceof Error && /architecture-check/.test(error.message);
  }
  if (!caught) throw new Error("ci.yml with architecture-check turned off passed");
  const sound = [
    "jobs:",
    "  mobile-typecheck:",
    "    steps:",
    "      - name: Typecheck the app",
    "        working-directory: apps/mobile",
    "        env:",
    "          NODE_OPTIONS: --max-old-space-size=6144",
    "        run: pnpm typecheck",
    "  ci:",
    "    uses: Supa-Media/supa-framework/.github/workflows/ci.yml@main",
    "    with:",
    "      architecture-check: true",
  ].join("\n");
  assertCi(sound);
  assertCi(real);
}
