export const SHARE_ROUTE: "/s";
export const MAX_SHARE_SLUG: number;
export function shareSlug(title: string | null | undefined): string;
export function shareSegment(token: string, title?: string | null): string;
export function isShareToken(value: string): boolean;
export function shareTokenFromSegment(segment: string): string | null;
