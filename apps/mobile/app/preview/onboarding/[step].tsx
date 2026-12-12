import { useLocalSearchParams, useRouter } from "expo-router";
import { FlowPage } from "../../../features/design/components/FlowPage";
import { TextLink } from "../../../features/design/components/TextLink";
import { plainPreviewTitle, previewFor } from "../../../features/onboarding/redesign/registry";

// one redesigned onboarding step, rendered with mock props. Reachability's
// exemption list carries the same explanation from the routing side.
export default function PreviewStep() {
  const router = useRouter();
  const params = useLocalSearchParams<{ step?: string | string[] }>();
  const key = Array.isArray(params.step) ? params.step[0] : params.step;
  const entry = previewFor(key);
  const links = (
    <TextLink label="All previews" tone="quiet" onPress={() => router.push("/preview/onboarding")} />
  );

  if (entry === undefined) {
    return (
      <FlowPage title="Not a known preview" lede={`No preview matches "${key ?? ""}".`} links={links} />
    );
  }

  const { Component, props, title } = entry;
  return (
    <FlowPage title={plainPreviewTitle(title)} width="wide" links={links}>
      <Component {...props} />
    </FlowPage>
  );
}
