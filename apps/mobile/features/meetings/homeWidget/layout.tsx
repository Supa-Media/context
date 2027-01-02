import { radii } from "../../design/tokens/radii";
import { pointerType, touchType } from "../../design/tokens/typeScale";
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
    : known ? "Nothing else today" : "Open Context to see your day";

  function details(accessory: boolean, lines = 2) {
    // The lock screen's own sizes are half as big, so they keep the small type.
    const type = accessory ? { ui: pointerType.ui, title: pointerType.lede } : { ui: touchType.ui, title: touchType.body };
    const ink = accessory ? {} : { color: CARD.ink };
    return (
      <VStack alignment="leading" spacing={4}>
        <Text style={{ ...ink, fontSize: type.ui }}>{summary}</Text>
        {next && (
          <Text numberOfLines={lines} modifiers={[modifiers.privacySensitive()]}
            style={{ ...ink, fontFamily: "Georgia-Bold", fontSize: type.title }}>
            {plainWords(next.title) || "Meeting"}
          </Text>
        )}
      </VStack>
    );
  }

  const button: VoltraTextStyle = {
    borderRadius: radii.control, paddingVertical: 13, width: "100%", textAlign: "center", fontSize: touchType.ui, fontWeight: "600",
  };
  // Where a tap outside a link goes. In every size but the medium one iOS has only this: a link there does nothing.
  const opens = (link: string) => modifiers.widgetURL(link);

  function home(buttons: boolean) {
    return (
      <VStack alignment="leading" spacing={8} style={{ padding: 16 }} modifiers={[modifiers.containerBackground(CARD.paper), opens(DAY_LINK)]}>
        {details(false, buttons ? 1 : 2)}
        <Spacer />
        {buttons && <HStack spacing={8}>
          <Link destination={RECORD_LINK}>
            <Text style={{ ...button, color: CARD.paper, backgroundColor: CARD.accent }}>Record</Text>
          </Link>
          <Link destination={WRITE_LINK}>
            <Text style={{ ...button, color: CARD.ink, borderWidth: 1, borderColor: CARD.edge }}>Write</Text>
          </Link>
        </HStack>}
      </VStack>
    );
  }

  return {
    systemSmall: home(false),
    systemMedium: home(true),
    accessoryRectangular: <VStack alignment="leading" modifiers={[opens(DAY_LINK)]}>{details(true)}</VStack>,
    accessoryCircular: (
      // Spacers on every side: Voltra starts a widget at its top left.
      <VStack modifiers={[opens(RECORD_LINK)]}>
        <Spacer />
        <HStack><Spacer /><Symbol name="mic" size={24} /><Spacer /></HStack>
        <Spacer />
      </VStack>
    ),
  };
}
