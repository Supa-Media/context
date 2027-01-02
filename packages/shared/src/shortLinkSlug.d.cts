export const MAX_SHORT_LINK_SLUG: number;
export function shortLinkSlugRejection(slug: string): string | null;
export function isClaimableShortLinkSlug(slug: string): boolean;
export function shortLinkSlugFrom(segment: string): string | null;
