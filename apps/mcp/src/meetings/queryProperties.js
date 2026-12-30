import { parseDuration } from "../../../../packages/meetings/src/note.js";

// An older client can extend the readable clock without updating the
// numeric property. Compare, sort and project the same corrected value.
export function meetingProperties(props) {
  const ms = props?.["duration-ms"];
  if (props?.type !== "meeting" || typeof ms !== "string" || !/^\d{1,12}$/.test(ms)) return props;
  const duration = parseDuration(props.duration, ms);
  return Number.isSafeInteger(duration) && duration > Number(ms)
    ? { ...props, "duration-ms": String(duration) }
    : props;
}
