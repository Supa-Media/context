/**
 * Whether Expo holds an Apple alert key for our iPhone app (`.github/workflows/apple-alert-key.yml`). Without one, Apple
 * refuses every alert we hand to Expo.
 *
 * THIS REPOSITORY IS PUBLIC, AND SO IS EVERY WORKFLOW LOG. It prints one line in fixed words: no id, and none of
 * Expo's own text. The app is named here as `apps/mobile/app.config.js` names it, so the workflow needs no project id,
 * which GitHub would print. The query asks only whether a key exists, never for the key, and it is a read: nothing here
 * can add, change or remove one.
 *
 * Yes and No are each said only for the one answer that means it. Everything else is "Couldn't tell".
 */

import { pathToFileURL } from "node:url";

const URL = "https://api.expo.dev/graphql";
/** `owner` and `slug` in `apps/mobile/app.config.js`, and the released app's bundle there. */
export const APP = "@lilseyi/context";
export const BUNDLE = "lc.context.mobile";
export const QUERY = "query($app: String!) { app { byFullName(fullName: $app) { iosAppCredentials { appleAppIdentifier { bundleIdentifier } pushKey { id } } } } }";

const words = (value) => typeof value === "string" && value.trim() !== "";
const unclear = (why) => ({ ok: false, says: `Couldn't tell: ${why}` });
const ODD = unclear("Expo's answer wasn't one we know.");

/** `{ ok, says }` for Expo's answer. A key on another of the app's targets sends nothing, so only `BUNDLE` counts. */
export function readAnswer(answer) {
  if (answer === null || typeof answer !== "object") return ODD;
  if (answer.errors !== undefined && !(Array.isArray(answer.errors) && answer.errors.length === 0)) return unclear("Expo refused the question.");
  const held = answer.data?.app?.byFullName?.iosAppCredentials;
  if (!Array.isArray(held) || !held.every((each) => words(each?.appleAppIdentifier?.bundleIdentifier))) return ODD;
  const ours = held.filter((each) => each.appleAppIdentifier.bundleIdentifier === BUNDLE);
  if (ours.length === 0) return { ok: false, says: "No: Expo has no Apple credentials for the released app." };
  // Two entries for one app is no answer we know: Expo's own tool reads only the first.
  if (ours.length > 1 || !ours.every((each) => each.pushKey === null || words(each.pushKey?.id))) return ODD;
  return ours[0].pushKey !== null ? { ok: true, says: "Yes: Expo has an Apple alert key for the released app." } : { ok: false, says: "No: Expo has the released app's credentials, but no alert key." };
}

export async function check({ token, fetch: ask = fetch }) {
  if (!token) return unclear("the Expo token is missing.");
  try {
    const response = await ask(URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { app: APP } }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) return unclear("Expo refused the question.");
    return readAnswer(await response.json());
  } catch {
    return unclear("Expo didn't answer.");
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ok, says } = await check({ token: process.env.EXPO_TOKEN });
  console.log(says);
  if (!ok) process.exitCode = 1;
}
