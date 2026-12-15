/** Types for `mailRoles.cjs`; see that file for the reasons. */

export declare const DAY_ONE_ROLES: Readonly<Record<"product" | "devops-lead" | "ops" | "finance", string>>;
export declare const ROLE_NAMES: readonly ("product" | "devops-lead" | "ops" | "finance" | "cto")[];
export declare function roleOf(raw: unknown, options?: { bare?: boolean }): string | null;
export declare function roleArea(areasRoot: string | null | undefined, role: string): string | null;
export declare function holderOfArea(properties: Record<string, unknown> | null | undefined): string | null;
