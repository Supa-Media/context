/** Types for `turnSession.cjs`; see that file. */

export interface TurnFacts {
  session: Record<string, unknown>;
  searchSettings: Record<string, unknown> | null;
  textsCleared: boolean;
  readsAsChat: boolean;
}

export interface TurnSession {
  session: Record<string, unknown> & { workspaceId: string; actorClientId: string; grantedGroups: Set<string> };
  searchSettings: Record<string, unknown> | null;
  textsCleared: boolean;
  readsAsChat: boolean;
}

export declare const SESSION_FIELDS: readonly string[];
export declare function turnSessionFacts(session: unknown, facts?: { searchSettings?: unknown; textsCleared?: boolean; readsAsChat?: boolean }): TurnFacts;
export declare function turnSessionOf(facts: unknown, token: unknown): TurnSession | null;
