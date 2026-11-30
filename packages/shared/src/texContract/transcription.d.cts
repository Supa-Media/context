/** Types for `transcription.cjs`; see that file. */

export declare function transcriptionForwarder(env: unknown): null | ((input: { audioBase64: string; mimeType: string; durationMs?: number; callerId: unknown }) => Promise<any>);
