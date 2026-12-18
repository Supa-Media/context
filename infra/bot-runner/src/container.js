/** The bot's user in the image (Dockerfile); `exec` needs both ids, or it runs as root. */
export const BOT_USER = "1000:1000";
export const HOME = "/home/bot";
export const AGY_HOME = "/tmp/agy-private";
export const PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
export const RUN_DIR = "/tmp/botrun";
export const SYSTEM_BUNDLE = "/etc/ssl/certs/ca-certificates.crt";

/** The image's name in `wrangler.jsonc` (`containers[].images`). */
export const IMAGE = "base";
/** The instance size, given at start under the `durable_object` policy (the default policy's `instance_type`). */
export const INSTANCE = "standard-1";

/** The image this object's containers start from, or null under the default scheduling policy. */
export function imageOf(container) {
  let images;
  try {
    images = container?.images;
  } catch {
    return null;
  }
  const image = images?.[IMAGE];
  return typeof image === "string" && image !== "" ? image : null;
}

/** `start()`'s options for a fresh container: the named image and size where the policy has them. */
export function freshOptions(container, extra = {}) {
  const image = imageOf(container);
  return image === null ? { ...extra } : { image, instance: INSTANCE, ...extra };
}
