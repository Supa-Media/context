import { PREVIEW_NAME_PATTERN } from "./previewDeployment";

/** Only a named pull request preview may omit timers. Keep all recovery jobs
 * when the environment is incomplete, or in staging and production. */
export function omitPreviewCrons(env: Record<string, string | undefined> = process.env): boolean {
  return env.APP_ENV === "preview" && PREVIEW_NAME_PATTERN.test(env.PREVIEW_NAME ?? "");
}
