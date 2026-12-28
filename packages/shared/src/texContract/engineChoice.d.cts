/** Types for `engineChoice.cjs`; see that file. */

/** Which system runs a bot: the bot runner (today's), or Tex's graph. */
export type BotSystem = "runner" | "tex";
export type Engine = "pi" | "claude-code" | "codex" | "antigravity";
export type EnginePlace = "worker" | "box" | "computer";
export type ChoiceSource = "default" | "person" | "bot";
export type EngineLine = "harness" | "runs_on" | "computer" | "only_my_computers";

export interface EngineChoice {
  engine: Engine;
  place: EnginePlace;
  /** `any` (any computer the same person owns) or one computer's id; null unless `place` is `computer`. */
  computer: string | null;
  /** No cloud box and none of our models as a backup. */
  onlyMine: boolean;
  source: ChoiceSource;
}
export interface EngineLines {
  system: BotSystem;
  /** What the person asked for, also when `choice` is null. */
  onlyMine: boolean;
  /** Null keeps today's path. */
  choice: EngineChoice | null;
  /** The lines that could not be read, or that don't go together. */
  problems: EngineLine[];
  /** Where a bot on our own models may start its helpers: `any`, one computer's id, or null for its box alone. */
  helperComputer: string | null;
}

export declare const SYSTEMS: readonly BotSystem[];
export declare const ENGINES: readonly Engine[];
export declare const PLACES: readonly EnginePlace[];
export declare const CHOICE_SOURCES: readonly ChoiceSource[];
export declare const ANY_COMPUTER: "any";
export declare const DEFAULT_ENGINE_CHOICE: Readonly<EngineChoice>;
export declare function computerOf(value: unknown): string | null;
export declare function systemOf(value: unknown): BotSystem;
export declare function onlyMineOf(value: unknown): boolean | null;
export declare function isEngineChoice(value: unknown): value is EngineChoice;
export declare function engineLinesOf(props: Record<string, unknown> | null | undefined, source: "person" | "bot"): EngineLines;
