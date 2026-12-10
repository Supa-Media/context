import { StatusWords } from "../design/components/StatusWords";

export const STAGING_DATA_WARNING = "Staging is for testing only. Data may be deleted at any time. Do not store vital information or your only copy here.";

export function StagingPill() {
  if (process.env.EXPO_PUBLIC_SITE_ORIGIN !== "https://staging.context.lc") return null;
  return <StatusWords tone="waiting" variant="pill" style={{ alignSelf: "center" }} testID="staging-pill">Staging</StatusWords>;
}
