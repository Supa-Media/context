/**
 * Electron's half of "Let Tex use this Mac": the pieces `machineRunner.ts`
 * takes as dependencies, built from the real app. Nothing is decided here.
 *
 * - The runner binary is `Resources/machine-runner/context-machine` in the
 *   packaged app (electron-builder `extraResources`), absent in a build that
 *   does not carry it, which the page then shows as unavailable.
 * - The machine grant is its own `safeStorage` file (`machine.enc`) beside the
 *   console's `connection.enc`, by the same rules.
 * - Keeping awake is `powerSaveBlocker("prevent-app-suspension")`, held only
 *   while the runner is up and the Mac is on power.
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir, hostname, userInfo } from "node:os";
import { join } from "node:path";
import { app, dialog, powerMonitor, powerSaveBlocker, safeStorage, type BrowserWindow } from "electron";
import { runnerBinaryPath, runnerPath } from "../core/machine/runner.ts";
import { encryptedFileStore } from "../core/sync/encryptedFileStore.ts";
import { run } from "../platform/exec.ts";
import { createMachineRunner, type MachineRunner } from "./machineRunner.ts";
import type { MachineRunStatus } from "@context/desktop-bridge";

/**
 * The login shell's PATH, or null: off macOS, or when the shell did not answer.
 *
 * Its own function so a launch can start it first and read the answer where it
 * is needed, instead of every later step waiting behind a shell that sources
 * somebody's whole profile. A constant script, no interpolation. Never rejects.
 */
export function readLoginPath(): Promise<string | null> {
  if (process.platform !== "darwin") return Promise.resolve(null);
  let shell = "/bin/zsh";
  try {
    const own = userInfo().shell;
    if (own && own.startsWith("/")) shell = own;
  } catch {
    // No passwd entry: the macOS default shell.
  }
  return run(shell, ["-lc", 'printf "%s" "$PATH"'], { timeoutMs: 5_000 }).catch(() => null);
}

export async function createAppMachineRunner(deps: {
  /** {@link readLoginPath}, already under way. */
  loginPath: Promise<string | null>;
  consoleToken: () => Promise<string | null>;
  endpoint: () => string | null;
  onChange: (status: MachineRunStatus) => void;
}): Promise<MachineRunner> {
  const dataDir = join(app.getPath("userData"), "machine");
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const candidate = app.isPackaged ? runnerBinaryPath(process.resourcesPath, process.platform) : process.env.CONTEXT_MACHINE_RUNNER ?? null;
  const binary = candidate !== null && existsSync(candidate) ? candidate : null;

  // The Mac's own name ("Ada's MacBook Pro"), read once; the host name until it answers.
  let computerName = hostname().replace(/\.local$/, "");
  if (process.platform === "darwin") {
    void run("/usr/sbin/scutil", ["--get", "ComputerName"]).then(
      (name) => {
        if (name.trim()) computerName = name.trim();
      },
      () => {},
    );
  }

  // The runner finds `claude` and `codex` on PATH, and launchd gave this app none of the person's.
  // The login shell's, read once at launch (`readLoginPath`), with the CLIs' usual homes added.
  // Not awaited here: this runs before the window opens. The runner waits for it before it starts (`ready`).
  let loginPath: string | null = null;
  const ready = deps.loginPath.then((path) => {
    loginPath = path;
  });

  const power = new Set<() => void>();
  powerMonitor.on("on-ac", () => power.forEach((fn) => fn()));
  powerMonitor.on("on-battery", () => power.forEach((fn) => fn()));

  return createMachineRunner({
    binary,
    // Where the runner's own `service install --system` puts it (`service.rs`).
    serviceHere: () => existsSync("/Library/LaunchDaemons/lc.context.machine.system.plist"),
    dataDir,
    consoleToken: deps.consoleToken,
    endpoint: deps.endpoint,
    grantStore: encryptedFileStore(app.getPath("userData"), safeStorage, "machine.enc"),
    computerName: () => computerName,
    exec: (command, args) => run(command, args, { timeoutMs: 20_000 }),
    ready,
    // No shell, and stderr kept off: it can carry a CLI's own output, which is not ours to log.
    spawn: (command, args) =>
      spawn(command, [...args], {
        stdio: ["ignore", "pipe", "ignore"],
        shell: false,
        env: { ...process.env, PATH: runnerPath(loginPath, homedir(), process.env.PATH) },
      }),
    fetch: (...args) => fetch(...args),
    power: {
      onBattery: () => powerMonitor.isOnBatteryPower(),
      onChange: (fn) => power.add(fn),
      holdAwake: () => powerSaveBlocker.start("prevent-app-suspension"),
      release: (id) => powerSaveBlocker.stop(id),
    },
    onChange: deps.onChange,
  });
}

/**
 * The Mac's own folder picker for the folders Tex may work in: folders only,
 * several at once, starting in `~/Code` when there is one. Absolute paths, or
 * null for Cancel. Attached to the console window when there is one, so it
 * opens as that window's sheet.
 */
export async function pickTexFolders(parent: BrowserWindow | null): Promise<string[] | null> {
  const code = join(homedir(), "Code");
  const options: Electron.OpenDialogOptions = {
    title: "Folders Tex can work in",
    message: "Choose the folders Tex may work in. For each job it makes its own copy of a repository there.",
    buttonLabel: "Allow",
    defaultPath: existsSync(code) ? code : homedir(),
    properties: ["openDirectory", "multiSelections", "createDirectory"],
  };
  const picked = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return picked.canceled || picked.filePaths.length === 0 ? null : picked.filePaths;
}
