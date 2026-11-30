/** Types for `texStateFiles.cjs`; see that file. */
export interface TexStateFile {
  /** A note path, or a folder ending in `/`. */
  file: string;
  /** The action that writes it. */
  action: string;
}
export declare const TEX_STATE_FILES: readonly TexStateFile[];
export declare function stateFileOf(path: string): TexStateFile | null;
