/** Types for `texFolderEdit.cjs`; see that file for the reasons. */
export declare function insideTexFolder(path: unknown, texFolder: string | null | undefined): boolean;
export declare function texEditRefused(path: unknown, texFolder: string | null | undefined, grantees: ReadonlyArray<{ role?: string } | null | undefined> | null | undefined): boolean;
export declare function texTeamRefused(path: unknown, texFolder: string | null | undefined, base: unknown): boolean;
