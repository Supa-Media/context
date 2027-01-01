/** A parsed formula's tree, as `parse.js` builds it. */
export type FormulaTree =
  | { readonly type: "number"; readonly value: number }
  | { readonly type: "binary"; readonly op: "+" | "-" | "*" | "/"; readonly left: FormulaTree; readonly right: FormulaTree }
  | {
      readonly type: "agg";
      readonly fn: string;
      /** `count(distinct …)`: each filled value once. */
      readonly distinct?: true;
      readonly source: string;
      readonly dataset: string;
      readonly expr: FormulaTree;
      /** An equality on a column, or a comparison of a per-row `expr` with a number (`column` is it read as words). */
      readonly where: readonly { readonly column: string; readonly op: "=" | "!=" | "<" | "<=" | ">" | ">="; readonly value: string | number; readonly expr?: FormulaTree }[];
    }
  | { readonly type: "ref"; readonly source: string; readonly dataset: string; readonly column: string };

export type ParsedFormula = { readonly ok: true; readonly ast: FormulaTree } | { readonly ok: false; readonly message: string };

export interface MetricNote {
  readonly path: string;
  /** The note's file name without `.md`: `revenue-per-ai-dollar`. */
  readonly slug: string;
  /** `metric:`, else the note's first heading, else its file name as words. */
  readonly name: string;
  readonly formula: string;
  /** `day`, `week`, `month` or `N days`; `week` when the note says none. */
  readonly every: string;
  /** A display format (`$0.00`), or "" for the engine's plain number. */
  readonly format: string;
  /** `on:`, the date column that places rows in a period (`merged`), or "" for each sheet's first date column. */
  readonly on: string;
  /**
   * `empty:`, the words a period with no rows at all reads as ("no reports"), or "" for none: a count of nothing
   * that happened is said as such rather than as missing data (Muse, 2026-12-01).
   */
  readonly empty: string;
  /** `hold: last`: a current period with no rows reads as the newest earlier period with a value (the engine's `held`). */
  readonly hold: boolean;
  /** `short:`, the few words it goes by beside its number on the org chart ("Active" for Active humans), or "". */
  readonly short?: string;
  readonly parsed: ParsedFormula;
}

export type SourceKind = "github" | "cloudflare" | "stripe" | "shopify" | "posthog" | "context" | "usage" | "mail" | "push" | "fetch" | "other";
