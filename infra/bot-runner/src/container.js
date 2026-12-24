import botRunner from "../../../packages/shared/src/botRunner.cjs";

/** The bot's user in the image (Dockerfile); `exec` needs both ids, or it runs as root. */
export const BOT_USER = "1000:1000";
/** Dedicated locked-down user for Antigravity profile files and CLI (Dockerfile); owns AGY_HOME (0700). */
export const AGY_USER = "1001:1001";
export const HOME = "/home/bot";
export const AGY_HOME = "/tmp/agy-private";
export const AGY_LOGIN_DIR = "/tmp/agy-login";
export const AGY_RUN = "/usr/local/bin/agy-run";
export const PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
export const RUN_DIR = "/tmp/botrun";
/** The coordinator's loop in the image (`Dockerfile`, `coordinator.mjs`). */
export const COORDINATOR_SCRIPT = "/usr/local/lib/coordinator.mjs";
export const SYSTEM_BUNDLE = "/etc/ssl/certs/ca-certificates.crt";

/** The image's name in `wrangler.jsonc` (`containers[].images`). */
export const IMAGE = "base";
/** The instance size, given at start under the `durable_object` policy (the default policy's `instance_type`). */
export const INSTANCE = "standard-1";

/**
 * SUPA-241: the box for a helper limit, from the one table and flag the Run panel reads too
 * (`BOXES`, `BOX_SCALING` in packages/shared/src/botRunner.cjs). While the flag is off, today's INSTANCE.
 */
export function boxFor(helperLimit, scaling = botRunner.BOX_SCALING, classes = "1") {
  // SUPA-317: the run's HELPER_CLASSES (`scripts.js` `helperClassesOf`); "0" picks by the flat count of before.
  return botRunner.boxFor(helperLimit, scaling, classes !== "0").instance;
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
