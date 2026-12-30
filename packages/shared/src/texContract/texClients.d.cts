/** Types for `texClients.cjs`; see that file for the reasons. */

export declare const TEXTS_CLIENT_ID: "context_texts";
export declare const TEXTS_GROUP_CLIENT_ID: "context_texts_group";
export declare const TEXTING_TOKEN_MS: number;
export declare const DREAMS_CLIENT_ID: "context_dreams";
export declare const HEARTBEAT_CLIENT_ID: "context_heartbeat";
export declare const HOUSEKEEPING_CLIENT_ID: "context_housekeeping";
export declare const ROUTINES_CLIENT_ID: "context_routines";
export declare const NOTE_RUN_CLIENT_ID: "context_note_run";
export declare const TEX_OWN_CLIENT_IDS: readonly string[];
export declare const MAIL_ROSTER_NAMES: readonly ["tex", "advisor"];
export declare function isTexOwnClient(clientId: unknown): boolean;
