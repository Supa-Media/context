/**
 * Server health reporting (SUPA-316): the runner-side `status.healthV1` contract.
 *
 * Two independently configurable flags keep it off by default: the workspace object enables the server flag
 * (`CONTEXT_HEALTH_REPORTING === "on"`), and each runner opts in with `healthReports` in its own `local.json`.
 * The server sends `healthStatusV1: true` in a welcome only to an exact runner version on the allowlist below,
 * because an older runner refuses a welcome field it does not know. A new runner sends `healthV1` only when its
 * own flag is on and the current connection's welcome advertised the capability.
 *
 * The consumer view (`healthView`) marks data stale if the server received it more than 90 seconds ago, if the
 * socket is offline, or if a timestamp is invalid or in the future beyond a small clock-skew allowance. Missing,
 * unavailable and zero are distinct: a null reading stays unavailable and is never shown as zero or healthy.
 */

/** Exact runner versions known to parse `welcome.healthStatusV1`: one tested allowlist, fail closed. */
export const HEALTH_RUNNER_VERSIONS = Object.freeze(["0.3.4", "0.4.0", "0.4.1", "0.4.2", "0.4.3"]);
/** A sample received longer ago than this is stale. */
export const HEALTH_STALE_MS = 90_000;
/** Small allowance for clock differences between runner, server and reader. */
export const HEALTH_CLOCK_SKEW_MS = 5 * 60 * 1000;
/** The interval the runner samples at while enabled. */
export const HEALTH_SAMPLE_INTERVAL_MS = 30_000;
/** MiB is 1,048,576 bytes on the wire and in this view. */
export const HEALTH_UNITS = Object.freeze({
  time: "ms",
  percent: "%",
  memory: "MiB",
  disk: "MiB",
  processRss: "MiB",
});

/** Whether `version` is an exact allowlisted runner version that can parse the health welcome field. */
export function healthRunnerAllowed(version) {
  return typeof version === "string" && HEALTH_RUNNER_VERSIONS.includes(version);
}

/** Whether a connection negotiated `healthV1`: both the server flag and an allowlisted runner version are needed. */
export function negotiateHealth({ flagOn, runnerVersion }) {
  return flagOn === true && healthRunnerAllowed(runnerVersion);
}

const integerOrNull = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const percentOrNull = (value) => (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null);

function emptyHealth(state, reason, times = {}) {
  return {
    state,
    stale: state !== "fresh",
    reason,
    sampledAtMs: times.sampledAtMs ?? null,
    receivedAtMs: times.receivedAtMs ?? null,
    sampleIntervalMs: times.sampleIntervalMs ?? null,
    units: { ...HEALTH_UNITS },
    available: false,
    cpu: { available: false, percent: null },
    memory: { available: false, totalMiB: null, availableMiB: null, usedPercent: null },
    rootDisk: { available: false, totalMiB: null, availableMiB: null, usedPercent: null },
    processes: { available: false, items: [] },
  };
}

/**
 * What a bot sees for one computer's health: sample and receive times, units, per-reading availability and
 * freshness. A missing, stale or offline sample exposes no readings as healthy.
 */
export function healthView(health, { online, now }) {
  if (!health || typeof health !== "object") return emptyHealth("missing", "missing");
  const sampledAtMs = integerOrNull(health.sampledAtMs);
  const receivedAtMs = integerOrNull(health.receivedAtMs);
  const sampleIntervalMs =
    Number.isSafeInteger(health.sampleIntervalMs) && health.sampleIntervalMs >= 1000 && health.sampleIntervalMs <= 300_000
      ? health.sampleIntervalMs
      : null;
  const times = { sampledAtMs, receivedAtMs, sampleIntervalMs };
  if (!online) return emptyHealth("offline", "offline", times);
  if (sampledAtMs === null || receivedAtMs === null || sampleIntervalMs === null) {
    return emptyHealth("stale", "invalid_timestamp", { sampleIntervalMs });
  }
  const future = (value) => value > now + HEALTH_CLOCK_SKEW_MS;
  if (future(sampledAtMs) || future(receivedAtMs) || sampledAtMs > receivedAtMs + HEALTH_CLOCK_SKEW_MS) {
    return emptyHealth("stale", "invalid_timestamp", { sampleIntervalMs });
  }
  if (now - receivedAtMs > HEALTH_STALE_MS) return emptyHealth("stale", "stale", times);

  const cpuPercent = percentOrNull(health.cpuPercent);
  const memoryIn = health.memory && typeof health.memory === "object" ? health.memory : {};
  const diskIn = health.rootDisk && typeof health.rootDisk === "object" ? health.rootDisk : {};
  const memory = {
    totalMiB: integerOrNull(memoryIn.totalMiB),
    availableMiB: integerOrNull(memoryIn.availableMiB),
    usedPercent: percentOrNull(memoryIn.usedPercent),
  };
  memory.available = memory.totalMiB !== null || memory.availableMiB !== null || memory.usedPercent !== null;
  const rootDisk = {
    totalMiB: integerOrNull(diskIn.totalMiB),
    availableMiB: integerOrNull(diskIn.availableMiB),
    usedPercent: percentOrNull(diskIn.usedPercent),
  };
  rootDisk.available = rootDisk.totalMiB !== null || rootDisk.availableMiB !== null || rootDisk.usedPercent !== null;
  const list = Array.isArray(health.processes)
    ? health.processes.slice(0, 10).filter((item) => item && typeof item === "object" && Number.isSafeInteger(item.pid) && item.pid > 0 && typeof item.name === "string")
    : null;
  const processes = {
    available: list !== null,
    items:
      list === null
        ? []
        : list.map((item) => ({
            pid: item.pid,
            name: item.name,
            cpuPercent: percentOrNull(item.cpuPercent),
            rssMiB: integerOrNull(item.rssMiB),
          })),
  };
  const anyAvailable = cpuPercent !== null || memory.available || rootDisk.available || processes.available;
  return {
    state: "fresh",
    stale: false,
    reason: null,
    sampledAtMs,
    receivedAtMs,
    sampleIntervalMs,
    units: { ...HEALTH_UNITS },
    available: anyAvailable,
    cpu: { available: cpuPercent !== null, percent: cpuPercent },
    memory,
    rootDisk,
    processes,
  };
}
