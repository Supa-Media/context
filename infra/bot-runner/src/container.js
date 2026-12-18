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

/**
 * SUPA-241: box sizes by helper count, from the rule of thumb helpers ≈ (GiB − 1) ÷ 0.5 (to be measured; brief
 * projects/bot-box-scaling/brief.md). The smallest box that holds the limit; standard-1 is today's.
 */
export const BOXES = Object.freeze([
  { instance: "standard-1", helpers: 6 },
  { instance: "standard-2", helpers: 10 },
  { instance: "standard-3", helpers: 14 },
  { instance: "standard-4", helpers: 22 },
]);

/** The box for a helper limit. Anything but flag "1" answers today's INSTANCE, so the flag is the off switch. */
export function boxFor(helperLimit, flag) {
  if (flag !== "1") return INSTANCE;
  const limit = Number.isInteger(helperLimit) && helperLimit > 0 ? helperLimit : 0;
  return (BOXES.find((box) => box.helpers >= limit) ?? BOXES.at(-1)).instance;
}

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
export function freshOptions(container, extra = {}, instance = INSTANCE) {
  const image = imageOf(container);
  return image === null ? { ...extra } : { image, instance, ...extra };
}
