/** Types for `chatLedger.cjs`; see that file. */

export interface ChatLedger {
  append(chat: string, entries: unknown[]): Promise<unknown>;
  read(chat: string, options?: Record<string, unknown>): Promise<any>;
  chats(): Promise<any>;
}
export interface LedgerWriter {
  write(entries: unknown): Promise<void>;
  flush(): Promise<void>;
}
export interface LedgerOwner {
  person?: string;
  chat?: string;
}
export declare const ONE_TO_ONE_CHAT: string;
export declare function ledgerIn(storeOf: (name: string) => any, owner: LedgerOwner | null | undefined): ChatLedger | null;
export declare function ledgerWriter(ledger: ChatLedger | null, chat: string): LedgerWriter | null;
export declare function ledgerPlace(session: any): { owner: LedgerOwner; chat: string } | null;
export declare function storeLedger(store: any, session: any): LedgerWriter | null;
export declare function jobTagged(writer: LedgerWriter | null, job: { id?: unknown; title?: unknown } | null | undefined): LedgerWriter | null;
