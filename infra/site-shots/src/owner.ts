/**
 * The tags a browser is asked for by. `OWNER_TAG` is the gateway's HMAC of a
 * person or group chat (Tex's `gateway/agent/browserProviders.js`): it names
 * nobody. `PROFILE_ID` is a saved Browser Use profile id, as the control plane
 * hands it on.
 */

export const OWNER_TAG = /^[a-f0-9]{32,64}$/;
export const PROFILE_ID = /^[A-Za-z0-9-]{8,64}$/;
