/**
 * The Messages status the page is handed, rebuilt field by field in the
 * preload: what `bridge.ts` does for every payload, kept here because the
 * backup's view is the largest of them.
 *
 * Anything the contract does not name stays in the main process. A shell
 * that grew a field does not get to start shipping it to a page served from
 * the network, and a backup view that carried a word of a text would be
 * exactly that field.
 */

import type {
  ImessageSending,
  ImessageStatus,
  MessagesBackupDownload,
  MessagesBackupFiles,
  MessagesBackupFilesChoice,
  MessagesBackupPhase,
  MessagesBackupView,
  MessagesLivePhase,
  MessagesLiveView,
} from "@context/desktop-bridge";

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function sentence(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function time(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const IMESSAGE_PERMISSIONS: readonly ImessageStatus["permission"][] = ["granted", "denied", "unknown"];

export function imessageStatusFrom(payload: unknown): ImessageStatus {
  const source = record(payload);
  const permission = source.permission;
  return {
    enabled: source.enabled === true,
    permission: IMESSAGE_PERMISSIONS.includes(permission as ImessageStatus["permission"])
      ? (permission as ImessageStatus["permission"])
      : "unknown",
    lastSyncedAt: time(source.lastSyncedAt),
    lastError: sentence(source.lastError),
    ...(source.backup === undefined ? {} : { backup: backupViewFrom(source.backup) }),
    ...(source.sending === undefined ? {} : { sending: sendingFrom(source.sending) }),
    ...(source.live === undefined ? {} : { live: liveViewFrom(source.live) }),
  };
}

const LIVE_PHASES: readonly MessagesLivePhase[] = ["off", "needs_permission", "no_messages", "not_connected", "not_allowed", "offline", "online"];

/** Sent only by the Rust app, which is given this file as its preload. */
function liveViewFrom(payload: unknown): MessagesLiveView {
  const source = record(payload);
  return {
    phase: LIVE_PHASES.includes(source.phase as MessagesLivePhase) ? (source.phase as MessagesLivePhase) : "off",
    account: label(source.account),
    machine: label(source.machine),
  };
}

const BACKUP_PHASES: readonly MessagesBackupPhase[] = [
  "off",
  "needs_permission",
  "no_messages",
  "not_connected",
  "copying",
  "up_to_date",
  "stopped",
];

/** Short labels only: a field that grew past one is not a label, and is dropped. */
function label(value: unknown): string | null {
  const word = sentence(value);
  return word !== null && word.length <= 80 ? word : null;
}

/**
 * The backup's progress, field by field. Anything the contract does not name
 * stays in the main process, for the reason at the top of this file.
 */
function backupViewFrom(payload: unknown): MessagesBackupView {
  const source = record(payload);
  return {
    phase: BACKUP_PHASES.includes(source.phase as MessagesBackupPhase) ? (source.phase as MessagesBackupPhase) : "off",
    copiedRows: count(source.copiedRows),
    totalRows: count(source.totalRows),
    reachedBack: time(source.reachedBack),
    problem: label(source.problem),
    account: label(source.account),
    machine: label(source.machine),
    ...(source.files === undefined ? {} : { files: filesFrom(source.files) }),
  };
}

function filesFrom(payload: unknown): MessagesBackupFiles {
  const source = record(payload);
  return { pictures: source.pictures === true, videos: source.videos === true, bytes: count(source.bytes) };
}

/**
 * A change to "What's copied", both ways across the bridge: only the two
 * switches, and only as booleans. A switch that is not a boolean is left out
 * rather than read as off.
 */
export function filesChoiceFrom(payload: unknown): MessagesBackupFilesChoice {
  const source = record(payload);
  return {
    ...(typeof source.pictures === "boolean" ? { pictures: source.pictures } : {}),
    ...(typeof source.videos === "boolean" ? { videos: source.videos } : {}),
  };
}

/** The codes a download may stop with; anything else the main process says is `unavailable`. */
const DOWNLOAD_PROBLEMS = new Set(["not_connected", "busy", "reconnect", "not_allowed", "not_available", "offline", "unavailable", "cancelled", "too_long", "write_failed"]);

/** What Download messages did, both ways across the bridge: counts and a closed code, nothing else. */
export function downloadFrom(payload: unknown): MessagesBackupDownload {
  const source = record(payload);
  if (source.ok === true) {
    return { ok: true, conversations: count(source.conversations), transcripts: count(source.transcripts), pictures: count(source.pictures), notCopied: count(source.notCopied) };
  }
  return { ok: false, problem: typeof source.problem === "string" && DOWNLOAD_PROBLEMS.has(source.problem) ? source.problem : "unavailable" };
}

/** Whether this Mac may text, and nothing else it was handed. */
function sendingFrom(payload: unknown): ImessageSending {
  const source = (payload ?? {}) as { enabled?: unknown; automation?: unknown };
  const { automation } = source;
  return { enabled: source.enabled === true, automation: automation === "granted" || automation === "denied" ? automation : "unknown" };
}
