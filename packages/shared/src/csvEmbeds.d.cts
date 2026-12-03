export declare const CSV_EMBED_ROWS: number;
export declare const LONG_TABLE_ROWS: number;
export declare function csvEmbedPath(target: unknown, fromPath: unknown): string | null;
export interface CsvPreview {
  columns: string[];
  /** Each column's sheet type (`text`, `number`, `usd`, …), parallel to `columns`. */
  types: string[];
  rows: string[][];
  rowCount: number;
  problem: string | null;
}
export declare function csvPreview(text: unknown, limit?: number): CsvPreview;
