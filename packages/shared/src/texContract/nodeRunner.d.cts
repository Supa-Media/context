/** Types for `nodeRunner.cjs`; see that file. */

import type { Engine, EngineChoice } from "./engineChoice.cjs";

export type RunnerPlace = "worker" | "box" | "environment" | "computer";
export type Internet = "full" | "listed" | "none";
export type Payer = "us" | "environment" | "computer";
export type Need = "engine" | "machine" | "internet" | "repo" | "memory" | "conversation";

export type Weight = "light" | "heavy";

export type RunnerHealthState = "fresh" | "stale" | "offline" | "missing";
export interface RunnerHealthReading {
  available: boolean;
  totalMiB: number | null;
  availableMiB: number | null;
  usedPercent: number | null;
}
export interface RunnerHealthProcess {
  pid: number;
  name: string;
  cpuPercent: number | null;
  rssMiB: number | null;
}
export interface RunnerHealth {
  state: RunnerHealthState;
  stale: boolean;
  reason: "stale" | "offline" | "invalid_timestamp" | "missing" | null;
  sampledAtMs: number | null;
  receivedAtMs: number | null;
  sampleIntervalMs: number | null;
  units: { time: "ms"; percent: "%"; memory: "MiB"; disk: "MiB"; processRss: "MiB" };
  available: boolean;
  cpu: { available: boolean; percent: number | null };
  memory: RunnerHealthReading;
  rootDisk: RunnerHealthReading;
  processes: { available: boolean; items: RunnerHealthProcess[] };
}

/** Null is "not known", never "no". */
export interface Runner {
  id: string;
  place: RunnerPlace;
  computer: string | null;
  name: string;
  engines: Engine[];
  machine: boolean;
  internet: Internet | null;
  repos: string[] | null;
  pays: Payer | null;
  memoryMb: number | null;
  resumes: boolean;
  online: boolean;
  room: number | null;
  freeMb: number | null;
  closed: string | null;
  /** Optional: reported by newer computer runners only. */
  load?: number | null;
  freeDiskMb?: number | null;
  health?: RunnerHealth | null;
}
export interface RunnerNeeds {
  machine?: boolean;
  /** `owner/name`; it needs a machine too. */
  repo?: string | null;
  internet?: boolean;
  memoryMb?: number | null;
  /** Heavy when it isn't said. */
  weight?: Weight | null;
  conversation?: { place: RunnerPlace; computer: string | null } | null;
}
export interface RunnerPlaceChoice {
  place: RunnerPlace;
  /** `any` or one computer's id; null anywhere else. */
  computer: string | null;
  engine: Engine;
}
export interface DroppedRunner {
  id: string;
  name: string;
  lacks: (Need | "closed" | "not_chosen")[];
  waits: ("closed" | "offline" | "room" | "refused")[];
  closed: string | null;
}
export interface PickedRunner {
  runner: Runner | null;
  engine: Engine | null;
  wait: boolean;
  dropped: DroppedRunner[];
  missing: Need[];
}

export declare const RUNNER_PLACES: readonly RunnerPlace[];
export declare const RUNNER_ENGINES: readonly Engine[];
export declare const INTERNET: readonly Internet[];
export declare const PAYERS: readonly Payer[];
export declare const NEEDS: readonly Need[];
export declare const LASTING: readonly string[];
export declare const DEFAULT_HELPER_ENGINE: Engine;
export declare const WEIGHT_MB: Readonly<Record<Weight, number>>;
export declare function weightMb(weight?: Weight | null): number;
export declare function runnerId(place: RunnerPlace, computer?: string | null): string;
export declare function runnerOf(value: unknown): Runner | null;
export declare function runnersOf(value: unknown): Runner[];
export declare function runnerOrder(lines?: { choice?: EngineChoice | null; onlyMine?: boolean; helperComputer?: string | null }, options?: { cloud?: "environment" | "box" }): RunnerPlaceChoice[];
export declare function pickRunner(
  needs: RunnerNeeds,
  runners: Runner[],
  order: RunnerPlaceChoice[],
  options?: { held?: Record<string, { threads?: number; pending?: number; pendingMb?: number }>; refused?: string[] },
): PickedRunner;
