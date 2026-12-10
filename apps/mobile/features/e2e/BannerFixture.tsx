import { ScrollView, useWindowDimensions } from "react-native";
import { Banner, type BannerTone } from "../design/components/Banner";
import { Icon } from "../design/components/Icon";
import { Text } from "../design/components/Text";
import { TextLink } from "../design/components/TextLink";
import { useColors } from "../design/theme";
import { SyncedBanner } from "../console/files/sheet/SyncedBanner";
import { SetupDone } from "../console/files/folderPage/areas/SetupStepsCard";

/**
 * The shared Banner and its callers, for before/after review of the banner
 * look (UI/UX guide, section 3, row Banner). Invented neutral copy only; nothing
 * here reads the control plane. `/e2e-fixture?screen=banner`.
 *
 * Every banner takes `compact` from the window width (under 600), so a phone
 * capture shows the phone measure without a second page. The `Phone` section
 * also pins compact on, so one desktop capture shows both measures.
 */
const ICONS: Record<BannerTone, "folder" | "checkCircle" | "clock" | "close"> = {
  neutral: "folder",
  ok: "checkCircle",
  warn: "clock",
  crit: "close",
};

const WORDS: Record<BannerTone, { title: string; body: string }> = {
  neutral: { title: "Example note", body: "An example line that says what this note is and where it lives." },
  ok: { title: "Saved", body: "Example words that say the note is in the workspace." },
  warn: { title: "Waiting on a reply", body: "Example words that say something needs a look." },
  crit: { title: "Could not save", body: "Example words that say what failed and what to try." },
};

export function BannerFixture() {
  const colors = useColors();
  const { width } = useWindowDimensions();
  const compact = width < 600;
  const tones: BannerTone[] = ["neutral", "ok", "warn", "crit"];
  const noop = () => {};
  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.ground }} contentContainerStyle={{ padding: 24, gap: 16, maxWidth: 720 }} testID="banner-fixture">
      <Text variant="eyebrow">Tones</Text>
      {tones.map((tone) => (
        <Banner
          key={tone}
          tone={tone}
          compact={compact}
          testID={`banner-${tone}`}
          icon={({ size, color }) => <Icon name={ICONS[tone]} size={size} color={color} />}
          title={WORDS[tone].title}
        >
          {WORDS[tone].body}
        </Banner>
      ))}
      <Text variant="eyebrow">With an action</Text>
      <Banner
        tone="neutral"
        compact={compact}
        testID="banner-action"
        icon={({ size, color }) => <Icon name="folder" size={size} color={color} />}
        title="Example update"
        action={<TextLink label="Open example" onPress={noop} testID="banner-action-link" />}
      >
        An example line with a link to the page it names.
      </Banner>
      <Text variant="eyebrow">Single line</Text>
      <SyncedBanner name="Example sheet" compact={compact} onOpenSource={noop} />
      <Text variant="eyebrow">Setup done</Text>
      <SetupDone words="Done." />
      <Text variant="eyebrow">Phone</Text>
      {tones.map((tone) => (
        <Banner
          key={`phone-${tone}`}
          tone={tone}
          compact
          testID={`banner-phone-${tone}`}
          icon={({ size, color }) => <Icon name={ICONS[tone]} size={size} color={color} />}
          title={WORDS[tone].title}
          action={tone === "neutral" ? <TextLink label="Open example" onPress={noop} /> : undefined}
        >
          {WORDS[tone].body}
        </Banner>
      ))}
    </ScrollView>
  );
}
