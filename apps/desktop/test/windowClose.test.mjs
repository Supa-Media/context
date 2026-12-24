/**
 * Closing the console window puts it away rather than throwing it away, and
 * the launch does not wait for a login shell.
 *
 * The decision is a pure function and is checked as one. The wiring is
 * Electron's and is read as text, the way `trayOnly.test.mjs` reads
 * `main/index.ts`: what must hold is that the window asks `closeAnswer`, that
 * the updater says the app is going before it quits (Electron closes windows
 * before `before-quit` on an install, so a window that hides would otherwise
 * hold the update back for ever), and that the launch waits for neither shell.
 *
 * Sabotage: answering "hide" while quitting fails the first check; dropping
 * `willInstall` from `services.ts` fails the wiring check; awaiting
 * `deps.loginPath` in `machine.ts` again fails the last one.
 */

import { readFileSync } from "node:fs";
import { closeAnswer } from "../src/core/shell/windowClose.ts";

const read = (path) => readFileSync(new URL(`../src/main/${path}`, import.meta.url), "utf8");

export async function runWindowCloseChecks(check) {
  check("a window closed while the app is quitting closes", closeAnswer({ quitting: true, fullScreen: false }) === "close");
  check("...full screen or not", closeAnswer({ quitting: true, fullScreen: true }) === "close");
  check("a window somebody closes is hidden", closeAnswer({ quitting: false, fullScreen: false }) === "hide");
  check(
    "a full-screen window leaves full screen before it is hidden",
    closeAnswer({ quitting: false, fullScreen: true }) === "leave-full-screen-then-hide",
  );

  const windowIpc = read("windowIpc.ts");
  check(
    "the console window asks before it closes, with what is true at that moment",
    /\.on\("close", \(event\) => \{\s*const answer = closeAnswer\(\{ quitting: isQuitting\(\), fullScreen: closing\.isFullScreen\(\) \}\);\s*if \(answer === "close"\) return;\s*event\.preventDefault\(\);/.test(windowIpc),
  );
  check("the updater is wired to say the app is going", /willInstall: \(\) => markQuitting\(\),/.test(read("services.ts")));

  const startup = read("startup.ts");
  const body = startup.slice(startup.indexOf("export async function prepareLaunch"), startup.indexOf("async function findClaude"));
  check(
    "the launch starts both login shells and waits for neither",
    /const claudeBinary = findClaude\(\);/.test(body) &&
      /const loginPath = readLoginPath\(\);/.test(body) &&
      !/await (claudeBinary|loginPath|findClaude|readLoginPath)/.test(body) &&
      !/await (deps|prepared)\.(loginPath|claudeBinary)/.test(read("machine.ts") + read("services.ts")),
  );
}
