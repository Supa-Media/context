import { pointerType } from "../../design/tokens/typeScale";
import type { VoltraSet, VoltraTextStyle, WidgetVariants } from "../liveCard/voltraTypes";
import { CARD, plainWords } from "../liveCard/words";
import type { WidgetMoment } from "./plan";

export const RECORD_LINK = "context://meetings?quickAction=meeting";
export const WRITE_LINK = "context://console?quickAction=note";
export const DAY_LINK = "context://meetings";

export function widgetCard({ next, known }: WidgetMoment, Voltra: VoltraSet): WidgetVariants {
  const { HStack, Link, Spacer, Symbol, Text, VStack, modifiers } = Voltra;
  const summary = next
    ? `Next, ${new Date(next.startsAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
    : known ? "Nothing else today" : "Context";

  function details(accessory: boolean) {
    const ink = accessory ? {} : { color: CARD.ink };
    return (
      <VStack alignment="leading" spacing={4}>
        <Text style={{ ...ink, fontSize: pointerType.ui }}>{summary}</Text>
        {next && (
          <Text numberOfLines={2} modifiers={[modifiers.privacySensitive()]}
            style={{ ...ink, fontFamily: "Georgia-Bold", fontSize: pointerType.lede }}>
            {plainWords(next.title) || "Meeting"}
          </Text>
        )}
      </VStack>
    );
  }

  function home(small: boolean) {
    const button: VoltraTextStyle = {
      borderRadius: 10, paddingVertical: 12, paddingHorizontal: small ? 8 : 24,
      textAlign: "center", fontSize: pointerType.ui,
    };
    return (
      <VStack alignment="leading" spacing={8} modifiers={[modifiers.containerBackground(CARD.paper)]}>
        <Link destination={DAY_LINK}>{details(false)}</Link>
        <Spacer />
        <HStack spacing={8}>
          <Link destination={RECORD_LINK}>
            <Text style={{ ...button, color: CARD.paper, backgroundColor: CARD.accent }}>Record</Text>
          </Link>
          <Link destination={WRITE_LINK}>
            <Text style={{ ...button, color: CARD.ink, borderWidth: 1, borderColor: CARD.edge }}>Write</Text>
          </Link>
        </HStack>
      </VStack>
    );
  }

  return {
    systemSmall: home(true),
    systemMedium: home(false),
    accessoryRectangular: details(true),
    accessoryCircular: <Link destination={RECORD_LINK}><Symbol name="mic" size={24} /></Link>,
  };
}
