/**
 * The forwarder that relays meeting audio to the transcription service lives in
 * `packages/shared/src/texContract/transcription.cjs`, which Tex's voice messages use too; re-exported here so the
 * meeting route is unchanged.
 */
export { transcriptionForwarder } from "../../../../packages/shared/src/texContract/transcription.cjs";
