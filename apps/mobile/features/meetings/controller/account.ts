/** File waiting edits by account. */
import { currentTypingEpoch } from "../../offline/epoch";
import { maySend } from "../../offline/filed";
import type { KeyValueStore } from "../../offline/memory";
import { OtherAccountError } from "../../offline/account";
import type { MeetingsGateway } from "../gateway";
import { saveMeeting } from "../local";
import { releaseRecordingLease } from "../recordingLease";
import type { MeetingsControllerShape } from "./shape";

/** The same gateway, asked only while the account that owns `store` is the one signed in. */
export function gatewayFor(gateway: MeetingsGateway, store: KeyValueStore): MeetingsGateway {
  return new Proxy(gateway, {
    get(target, name) {
      if (name === "typedWriter" && target.typedWriter) return gatewayFor(target.typedWriter, store);
      const value: unknown = Reflect.get(target, name, target);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) =>
        maySend(store) ? (value as (...args: unknown[]) => unknown).apply(target, args) : Promise.reject(new OtherAccountError());
    },
  });
}

export class AccountMixin {
  leaveAccount(this: MeetingsControllerShape, options: { keep: boolean }): void {
    if (!options.keep) {
      // Keep discarded journals fenced until forgetAllMeetings verifies removal.
      for (const [id, item] of this.pendingRemoval) {
        this.removalIds.set(id, { workspace: item.record.workspaceId, account: item.account });
      }
      this.pendingRemoval.clear();
    }
    const config = this.config;
    if (config === null) return;
    const live = this.snapshot.live;
    if (options.keep) {
      for (const id of [...this.persistTimers.keys()]) {
        const record = this.find(id);
        if (record && !record.discarding && !this.discards.has(id)) void saveMeeting(this.journalStores.get(id) ?? config.store, record, currentTypingEpoch());
      }
    }
    if (live !== null) {
      if (!live.typedOnly) void Promise.resolve(config.recorder.stop()).catch(() => {});
      releaseRecordingLease(live.session.id);
    }
    this.reset();
  }
}
