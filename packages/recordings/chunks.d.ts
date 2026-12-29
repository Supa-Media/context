// Electron streams directly to the gateway with only three in-flight slots.
export const ELECTRON_SEGMENT_MS: number;
export const SEGMENT_MS: number
export const MAX_INFLIGHT_CHUNKS: number
export function chunkIdFor(sessionKey: string, index: number): string
export function segmentIdFor(chunkId: string, index: number): string
