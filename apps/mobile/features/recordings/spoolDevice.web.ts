import { currentAccount, homeOf, OtherAccountError } from "../offline/account";
import { currentTypingEpoch } from "../offline/epoch";
import { isRecordingId } from "./clip";
import { createBrowserSpool } from "@context/recordings/browserSpool";

export function createDeviceSpool(factory?: IDBFactory | null) {
  return createBrowserSpool({
    currentAccount, currentTypingEpoch, homeOf, isMeetingId: isRecordingId, OtherAccountError,
    database: "context.lc.meetings.pending",
  }, factory);
}

export const deviceSpool = typeof window === "undefined" ? null : createDeviceSpool();
