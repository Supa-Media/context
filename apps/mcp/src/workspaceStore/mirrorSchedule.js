// Start copy sends outside the alarm, but arm a durable recovery alarm first. The outbox itself remains authoritative.
export function mirrorSchedule(store, storage, waitUntil, now = Date.now) {
  let running = null;
  let recoveryAt = null;
  return {
    wake: () => recoveryAt === null ? null : Math.max(recoveryAt, now() + 30_000),
    async soon() {
      const at = now() + 30_000;
      try {
        const set = await storage.getAlarm();
        if (set === null || set > at) await storage.setAlarm(at);
      } catch {
        // The next write or existing alarm can recover the durable outbox.
      }
      if (running) return;
      recoveryAt = at;
      const run = Promise.resolve().then(async () => {
        try {
          const result = await store.flushMirror();
          if (!result.done) await store.retryLater();
          else if (store.mirror.count() === 0 && store.members.pending().length === 0) store.retry.cleared();
        } catch {
          await store.retryLater();
        }
      }).finally(() => {
        running = null;
        recoveryAt = null;
      });
      running = run;
      waitUntil(run);
    },
  };
}

// With background sends disabled, the alarm is still the sender.
export async function armMirrorAlarm(storage) {
  try {
    const set = await storage.getAlarm();
    const at = Date.now();
    if (set === null || set > at) await storage.setAlarm(at);
  } catch {
    // The change is queued. The next write or alarm arms the flush again.
  }
}
