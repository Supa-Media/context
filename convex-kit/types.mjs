/** The type check of apps/convex. */
import { spawnSync } from "node:child_process";
process.exitCode = spawnSync("npx", ["tsc", "--noEmit", "-p", "."], { cwd: "apps/convex", stdio: "inherit" }).status ?? 1;
