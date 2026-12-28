/** Types for `botEnvironment.cjs`; see that file for the reasons. */

export type Network = "none" | "allowlist" | "full";
export interface BotEnvironment {
  name: string;
  network: Network;
  hosts: string[];
  repos: string[];
  setup: string;
  variables: Record<string, string>;
  /** What people call each shared sign-in, by `<harness>/<slot>`; absent when the note names none. */
  accounts?: Record<string, string>;
}

export declare const NETWORKS: readonly Network[];
export declare const DEFAULT_NETWORK: Network;
export declare const ENVIRONMENTS_FOLDER: string;
export declare const DEFAULT_HEADER: string;
export declare const DEFAULT_SCHEME: string;
export declare const MAX_HOSTS: number;
export declare const MAX_REPOS: number;
export declare function validName(name: unknown): boolean;
export declare function validVariableKey(key: unknown): boolean;
export declare function hostOf(raw: unknown): string | null;
export declare function hostMatches(pattern: string, hostname: string): boolean;
export declare function repoOf(raw: unknown): string | null;
export declare function secretShaped(key: string, value: string): boolean;
export declare function headerOf(raw: unknown): string | null;
export declare function schemeOf(raw: unknown, header: string): string | null;
export declare function headerValueOf(scheme: string, value: string): string;
export declare function environmentPathOf(cardPath: string, name: string): string | null;
/** `{owner, name}` of an environment as a card names it; `owner` is null for the card's own person's. */
export declare function environmentRef(raw: unknown): { owner: string | null; name: string } | null;
/** Whose environment it is, when not the card's own person's; null when it is. */
export declare function environmentOwnerOf(cardPath: string, name: string): string | null;
export declare function cardEnvironment(props: Record<string, unknown> | null | undefined): string | null | { error: "invalid" };
export declare function parseEnvironment(markdown: string, name: string): { environment: BotEnvironment } | { error: string };
