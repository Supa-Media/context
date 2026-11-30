/** Types for `inboxFolders.cjs`. */
export declare const INBOX_FOLDER: "inbox";
export declare const LEGACY_INBOX_FOLDER: "0-inbox";
export declare const CONTACTS_FOLDER: "inbox/contacts";
export declare function asInboxKey<T>(key: T, inbox?: string | null): T;
