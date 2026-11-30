/** Types for `capabilities.cjs`; see that file. */

export type CantWhere = "everywhere" | "1:1" | "group" | "guest";
export type WorkaroundKind = "agent_prompt" | "app_path" | "vault_env" | "link" | "words";

export interface TexCant {
  where: CantWhere;
  what: string;
  appRoutes?: readonly string[];
  workaround: { kind: WorkaroundKind; text: string };
}

export interface TexCapability {
  name: string;
  /** `write.x`, `manage.x`, `send.x`, `command.x` or `words.x`. */
  actions: readonly string[];
  appRoutes?: readonly string[];
  /** Kept off the list Tex is told. */
  shelf?: true;
  cant: readonly TexCant[];
}

export declare const CAPABILITIES: readonly TexCapability[];
export declare const CANT_WHERE: Readonly<Record<CantWhere, string>>;
export declare const WORKAROUND_KINDS: readonly WorkaroundKind[];
export declare function coveredActions(): Set<string>;
export declare function coveredAppRoutes(): Map<string, string>;
