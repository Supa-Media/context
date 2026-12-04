export declare const TEX_LAB_LEDGER_ACTION: "tex_lab_ledger";
export declare const TEX_LAB_COUNTS_ACTION: "tex_lab_counts";
export declare const LAB_LEDGER_OPS: readonly ["read"];
export type LabLedgerOwner = { person: string } | { chat: string };
export declare function labLedgerOwner(value: unknown): LabLedgerOwner | null;
export declare function labLedgerChatOf(owner: LabLedgerOwner | null | undefined): string | null;
