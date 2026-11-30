/**
 * Gmail push's two settings. Neither is a secret: the topic and the service
 * account are names, and both ship unset, so the receiver answers 401 to
 * everything and the cron does nothing until an operator sets them.
 *
 * Unset, or invalid, or no `PUBLIC_ORIGIN` (the audience every push token must
 * name), is `null`: the feature is off, and nothing here says why to a caller.
 */

const TOPIC = /^projects\/[a-z][a-z0-9-]{4,28}[a-z0-9]\/topics\/[A-Za-z][\w.~+%-]{2,254}$/;
const SERVICE_ACCOUNT = /^[a-z][a-z0-9-]{4,28}[a-z0-9]@[a-z][a-z0-9-]{4,28}[a-z0-9]\.iam\.gserviceaccount\.com$/;
export const GMAIL_PUSH_PATH = "/google/push/gmail";

const trimmed = (value) => (typeof value === "string" ? value.trim() : "");

/** `{ topic, serviceAccount, audience }`, or null when push is off. */
export function gmailPushConfig(env) {
  const topic = trimmed(env?.GMAIL_PUSH_TOPIC);
  const serviceAccount = trimmed(env?.GMAIL_PUSH_SERVICE_ACCOUNT);
  const origin = trimmed(env?.PUBLIC_ORIGIN).replace(/\/+$/, "");
  if (!TOPIC.test(topic) || !SERVICE_ACCOUNT.test(serviceAccount) || origin === "") return null;
  return { topic, serviceAccount, audience: `${origin}${GMAIL_PUSH_PATH}` };
}
