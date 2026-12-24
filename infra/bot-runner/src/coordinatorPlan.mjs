/**
 * Whether a bot's run is a coordinator with threads (SUPA-325): the card says `coordinator: on`, which the gateway sends
 * as `run.coordinator`. Only a unified run on the card's own harness, Claude Code or Codex, has the loop that
 * reads its wakes.
 * The kill switch is the runner Worker's COORDINATOR variable: on unless it is "0" or "off".
 */
export function coordinatorSwitch(value) {
  return value !== "0" && value !== "off";
}

export function coordinatorOn(value, run, unified) {
  return coordinatorSwitch(value) && run?.coordinator === true && unified === true && run.fallback !== true && ["claude-code", "codex"].includes(run.harness ?? "claude-code");
}
