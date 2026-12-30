/** Types for `linkedHeading.cjs`; see that file for the rules and the reasons. */

export function withoutSortPrefix(name: string): string;
export function nameIsAddress(path: string): boolean;
export function titleFor(text: string): string | null;
export function retitled(from: string, to: string, text: string): string | null;
