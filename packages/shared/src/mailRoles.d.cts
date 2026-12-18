/** Types for `mailRoles.cjs`; see that file for the reasons. */

export declare function roleOf(raw: unknown, options?: { bare?: boolean }): string | null;
export declare function roleArea(areasRoot: string | null | undefined, role: string, aliases?: unknown): string | null;
export declare function holderOfArea(properties: Record<string, unknown> | null | undefined): string | null;
