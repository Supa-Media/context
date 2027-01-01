import { pointerType } from "../../design/tokens/typeScale";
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

  function clock(width: number, color: string) {
    const style: VoltraTextStyle = {
      width, color, fontSize: pointerType.ui, fontVariant: ["tabular-nums"], textAlign: "right",
    };
    return start === null
      ? <Text style={style}>{stillTime(payload.recordedMs)}</Text>
      : <Timer startAtMs={start} direction="up" textStyle="timer" style={style} />;
  }

  function heading(color: string) {
    return <Text numberOfLines={1} style={{ fontFamily: "Georgia-Bold", fontSize: pointerType.lede, color }}>{title}</Text>;
  }

  function controls(color: string, borderColor: string) {
    const label: VoltraTextStyle = {
      color, fontSize: pointerType.ui, textAlign: "center", borderRadius: 10, paddingVertical: 12, paddingHorizontal: 24,
    };
    const outline = { ...label, borderColor, borderWidth: 1 };
    return (
      <HStack spacing={8}>
        {paused ? (
          <Link destination={resumeLink(payload)}>
            <Text style={{ ...label, color: CARD.paper, backgroundColor: CARD.accent }}>Resume</Text>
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
            <Text style={{ color: CARD.ink, fontSize: pointerType.ui }}>{status}</Text>
            <Spacer />
            {clock(80, CARD.ink)}
          </HStack>
          {heading(CARD.ink)}
          {controls(CARD.ink, CARD.edge)}
        </VStack>
      ),
    },
    island: {
      minimal: islandSign(14),
      compact: { leading: islandSign(16), trailing: clock(58, CARD.islandInk) },
      expanded: {
        leading: (
          <HStack spacing={4}>
            {islandSign(18)}
            <Text style={{ color: CARD.islandInk, fontSize: pointerType.ui }}>{status}</Text>
          </HStack>
        ),
        trailing: clock(62, CARD.islandInk),
        center: heading(CARD.islandInk),
        bottom: controls(CARD.islandInk, CARD.islandEdge),
      },
    },
  };
}
