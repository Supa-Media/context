/**
 * Whether Expo holds an Apple alert key for our iPhone app (`.github/workflows/apple-alert-key.yml`). Without one, Apple
 * refuses every alert we hand to Expo.
 *
 * THIS REPOSITORY IS PUBLIC, AND SO IS EVERY WORKFLOW LOG. It prints one line in fixed words: no app or key id, no
 * bundle name, and none of Expo's own error text. The query asks only whether a key exists, never for the key, and it
 * is a read: nothing here can add, change or remove one.
 */

import { pathToFileURL } from "node:url";

const URL = "https://api.expo.dev/graphql";
export const QUERY = "query($appId: String!) { app { byId(appId: $appId) { iosAppCredentials { appleAppIdentifier { bundleIdentifier } pushKey { id } } } } }";

/** `{ ok, says }` for Expo's answer. `bundle` is the released app's; a key on another of its targets sends nothing. */
export function readAnswer(answer, bundle) {
  const held = answer?.data?.app?.byId?.iosAppCredentials;
  if ((answer?.errors?.length ?? 0) > 0 || !Array.isArray(held)) return { ok: false, says: "Couldn't tell: Expo refused the question." };
  const ours = held.filter((each) => each?.appleAppIdentifier?.bundleIdentifier === bundle);
  if (ours.length === 0) return { ok: false, says: "No: Expo has no Apple credentials for the released app." };
  return ours.some((each) => typeof each.pushKey?.id === "string") ? { ok: true, says: "Yes: Expo has an Apple alert key for the released app." } : { ok: false, says: "No: Expo has the released app's credentials, but no alert key." };
}

export async function check({ token, appId, bundle, fetch: ask = fetch }) {
  if (!token || !appId || !bundle) return { ok: false, says: "Couldn't tell: the Expo token, the app's id or its bundle name is missing." };
  try {
    const response = await ask(URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { appId } }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    return readAnswer(await response.json(), bundle);
  } catch {
    return { ok: false, says: "Couldn't tell: Expo didn't answer." };
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { EXPO_TOKEN: token, EAS_PROJECT_ID: appId, IOS_BUNDLE: bundle } = process.env;
  const { ok, says } = await check({ token, appId, bundle });
  console.log(says);
  if (!ok) process.exitCode = 1;
}
