import { radii } from "../../design/tokens/radii";
import { pointerType, touchType } from "../../design/tokens/typeScale";
import type { MeetingActivityPayload } from "../activityCore";
import type { LiveActivityVariants, VoltraSet, VoltraTextStyle } from "./voltraTypes";
import { CARD, clockStart, controlName, plainWords, resumeLink, stillTime } from "./words";

export function meetingCard(payload: MeetingActivityPayload, Voltra: VoltraSet): LiveActivityVariants {
  const { Button, HStack, Link, Spacer, Symbol, Text, Timer, VStack } = Voltra;
  const paused = payload.phase === "paused";
  const status = paused ? "Paused" : "Recording";
  const title = plainWords(payload.title) || "Meeting";
  const start = clockStart(payload);
  const sign = (color: string, size = 16) => <Symbol name={paused ? "pause.fill" : "mic"} tintColor={color} size={size} />;
  const islandSign = (size: number) => sign(paused ? CARD.islandWaiting : CARD.islandAccent, size);

  function clock(width: number, color: string, fontSize: number = touchType.ui) {
    const style: VoltraTextStyle = {
      width, color, fontSize, fontWeight: "600", fontVariant: ["tabular-nums"], textAlign: "right",
    };
    return start === null
      ? <Text style={style}>{stillTime(payload.recordedMs)}</Text>
      : <Timer startAtMs={start} direction="up" textStyle="timer" style={style} />;
  }

  function heading(color: string) {
    return <Text numberOfLines={1} style={{ fontFamily: "Georgia-Bold", fontSize: touchType.body, color }}>{title}</Text>;
  }

  function controls(color: string, borderColor: string, main: { backgroundColor: string; color: string }) {
    const label: VoltraTextStyle = {
      color, fontSize: touchType.ui, textAlign: "center", borderRadius: radii.control, paddingVertical: 13,
      // Each takes half the row, as the other does.
      width: "100%", fontWeight: "600",
    };
    const outline = { ...label, borderColor, borderWidth: 1 };
    return (
      <HStack spacing={8}>
        {paused ? (
          <Link destination={resumeLink(payload)}>
            <Text style={{ ...label, ...main }}>Resume</Text>
          </Link>
        ) : (
          <Button id={controlName("pause", payload.controlToken)} buttonStyle="plain">
            <Text style={outline}>Pause</Text>
          </Button>
        )}
        <Button id={controlName("end", payload.controlToken)} buttonStyle="plain">
          <Text style={outline}>End</Text>
        </Button>
      </HStack>
    );
  }

  return {
    lockScreen: {
      activityBackgroundTint: CARD.paper,
      content: (
        <VStack alignment="leading" spacing={8} style={{ padding: 16 }}>
          <HStack spacing={8}>
            {sign(paused ? CARD.waiting : CARD.accent)}
            <Text style={{ color: CARD.ink, fontSize: touchType.ui }}>{status}</Text>
            <Spacer />
            {clock(80, CARD.ink)}
          </HStack>
          {heading(CARD.ink)}
          {controls(CARD.ink, CARD.edge, { backgroundColor: CARD.accent, color: CARD.paper })}
        </VStack>
      ),
    },
    island: {
      minimal: islandSign(16),
      compact: { leading: islandSign(16), // The strip beside the camera has no room for the phone size.
        trailing: clock(58, paused ? CARD.islandWaiting : CARD.islandAccent, pointerType.ui) },
      expanded: {
        leading: (
          <HStack spacing={4}>
            {islandSign(16)}
            <Text style={{ color: CARD.islandInk, fontSize: touchType.ui }}>{status}</Text>
          </HStack>
        ),
        trailing: clock(80, CARD.islandInk),
        bottom: (
          <VStack alignment="leading" spacing={8}>
            {heading(CARD.islandInk)}
            {controls(CARD.islandInk, CARD.islandEdge, { backgroundColor: CARD.islandInk, color: CARD.ink })}
          </VStack>
        ),
      },
    },
  };
}
