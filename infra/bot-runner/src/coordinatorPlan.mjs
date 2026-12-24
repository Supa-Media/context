/**
 * Whether a bot's run is a coordinator with threads (SUPA-325): the card says `coordinator: on`, which the gateway sends
 * as `run.coordinator`. Only a unified run on Claude Code or Codex has the loop that reads its wakes, whether that is the
 * card's own harness or the backup it runs on while its own rests.
 * The kill switch is the runner Worker's COORDINATOR variable: on unless it is "0" or "off".
 */
export function coordinatorSwitch(value) {
  return value !== "0" && value !== "off";
}

export function coordinatorOn(value, run, unified) {
  return coordinatorSwitch(value) && run?.coordinator === true && unified === true && ["claude-code", "codex"].includes(run.harness ?? "claude-code");
}

/** How long a bot's runs are ordinary main sessions after a coordinator run that never reached its tools. */
export const COORDINATOR_REST_MS = 3 * 60 * 60 * 1000;
/** Whether a finished run was such a run (`unreached` in coordinatorWake.mjs). */
export const neverReached = (run, result) => run?.coordinator === true && result?.subtype === "error_no_tools";

/** Whether the box has the coordinator's loop. An answer that never came counts as yes: the run itself then says so. */
export async function hasLoop(container) {
  try {
    return (await (await container.exec(["test", "-f", "/usr/local/lib/coordinator.mjs", "-a", "-f", "/usr/local/lib/coordinatorModels.mjs"], { stdout: "ignore", stderr: "ignore" })).exitCode) !== 1;
  } catch {
    return true;
  }
}
