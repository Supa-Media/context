import type { MeetingActivityController, MeetingActivityPayload } from "../activityCore";
import type { LiveActivityVariants } from "./voltraTypes";
import { controlFrom, meetingLink } from "./words";

export interface CardDoor {
  enabled(): boolean;
  draw(payload: MeetingActivityPayload): LiveActivityVariants;
  start(name: string, card: LiveActivityVariants, link: string): Promise<void>;
  update(name: string, card: LiveActivityVariants): Promise<void>;
  active(name: string): boolean;
  stop(name: string): Promise<void>;
  stopAll(): Promise<void>;
  taps(hear: (tap: { source: string; identifier: string }) => void): () => void;
}

export function liveCard(door: CardDoor): MeetingActivityController {
  let shown: string | null = null;
  let dismissed: string | null = null;
  let wanted: MeetingActivityPayload | null = null;
  // Undefined skips reconciliation. Null clears all cards. An id may keep its card.
  let cleanup: string | null | undefined;
  let busy = false;
  let pending = false;

  function available() {
    try { return door.enabled(); } catch { return false; }
  }

  async function apply() {
    if (cleanup !== undefined) {
      const keep = cleanup;
      if (keep && (keep === shown || door.active(keep))) {
        shown = keep;
        cleanup = undefined;
        if (!wanted) return;
      } else {
        await door.stopAll();
        shown = null;
        if (cleanup === keep) cleanup = undefined;
      }
    }
    if (shown && shown !== wanted?.meetingId) {
      await door.stop(shown);
      shown = null;
    }
    // A stop can outlast several changes. Let the next pass draw the latest.
    if (pending || !wanted || !available()) return;
    const { meetingId } = wanted;
    if (dismissed === meetingId) return;
    if (shown === meetingId) {
      if (!door.active(meetingId)) {
        dismissed = meetingId;
        shown = null;
        return;
      }
      await door.update(meetingId, door.draw(wanted));
    } else {
      await door.start(meetingId, door.draw(wanted), meetingLink(meetingId));
      shown = meetingId;
    }
  }

  async function flush() {
    pending = true;
    if (busy) return;
    busy = true;
    while (pending) {
      pending = false;
      try { await apply(); } catch {
        // Keep recording. Retry only on another request.
      }
    }
    busy = false;
  }

  return {
    available,
    update(payload) {
      if (dismissed !== payload.meetingId) dismissed = null;
      wanted = payload;
      void flush();
    },
    end(id) {
      if (cleanup === id) cleanup = null;
      if (dismissed === id) dismissed = null;
      if (wanted ? wanted.meetingId !== id : shown !== id) return;
      wanted = null;
      void flush();
    },
    reconcile(id) {
      if (dismissed !== id) dismissed = null;
      if (wanted?.meetingId !== id) wanted = null;
      if (id && shown === id && cleanup === undefined) return;
      cleanup = id;
      void flush();
    },
    onControl(listener) {
      try {
        const remove = door.taps(({ source, identifier }) => {
          const control = controlFrom(identifier);
          if (control) listener({ meetingId: source, ...control });
        });
        return () => { try { remove(); } catch { /* Optional bridge. */ } };
      } catch { return () => {}; }
    },
  };
}
