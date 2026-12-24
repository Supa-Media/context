export const STILL_PATH: string;
export const MAX_STILL_CHARS: number;
export function stillPolicy(allowed: readonly string[]): Promise<string>;
export function stillDocument(allowed: readonly string[]): string;
export function stillResponse(request: Request, allowed: readonly string[]): Promise<Response>;
