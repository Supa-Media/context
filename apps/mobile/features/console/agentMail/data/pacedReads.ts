/** Agent Mail's reads for live frames, at a pace: each list at once, then at most one read in a rest. No React. */

/**
 * How long a list read for a live frame rests before another frame may have it read again. Where bots work, mail changes
 * every few seconds, and a page in front read its lists again for each change: 3,704 requests in 137 minutes from one to
 * three pages at a time (production, 2026-12-24). The first change after a rest is still read at once.
 */
export const LIVE_REST_MS = 10_000;

export class PacedReads {
  /** The reads a live frame has started that are not back and rested, and what has come since. */
  private readonly running = new Map<string, "nothing" | "more" | "now">();
  /** The reads resting before their next, each with what ends its rest. */
  private readonly rests = new Map<string, () => void>();
  /** Goes up as the page closes, so a read resting then does not go on in a later opening. */
  private closes = 0;
  private escalation: ReturnType<typeof setTimeout> | null = null;

  // Deadlines change even when the socket is quiet. A new unseen turn
  // can first reach a manager one day after the last read.
  deadline(ms: number | undefined, refresh: () => Promise<void>): void {
    if (this.escalation !== null) clearTimeout(this.escalation);
    const day = 24 * 60 * 60 * 1000;
    this.escalation = setTimeout(() => {
      if (this.away()) this.missed();
      else void refresh();
    }, Math.max(1000, Math.min(ms ?? day, day)));
  }

  /** `away`: nobody can see the page. `missed` is told of a read left for when it is in front again. */
  constructor(
    private readonly away: () => boolean,
    private readonly missed: () => void,
  ) {}

  /**
   * A read a live frame asks for: at once, and once more after it if any more came meanwhile. Messages often arrive
   * together, and one read each would be a dozen of the same list, all but the last thrown away. A list rests before
   * that next read; `now` is a new line in the thread on screen, or the reader's own act, which wait for no rest.
   */
  async read(name: string, read: () => Promise<void>, now = false): Promise<void> {
    if (this.running.has(name)) {
      if (now || this.running.get(name) === "nothing") this.running.set(name, now ? "now" : "more");
      if (now) this.rests.get(name)?.();
      return;
    }
    const { closes } = this;
    do {
      this.running.set(name, "nothing");
      await read();
      if (this.closes !== closes) return;
      if (this.running.get(name) !== "now") await this.rest(name);
      // Closed meanwhile: what runs under this name now is a later opening's.
      if (this.closes !== closes) return;
      // Out of sight meanwhile: read with everything else when the page is in front again.
      if (this.away() && this.running.get(name) !== "nothing") {
        this.missed();
        break;
      }
    } while (this.running.get(name) !== "nothing");
    this.running.delete(name);
  }

  /** The page closed: nothing resting is read again. */
  close(): void {
    this.closes += 1;
    if (this.escalation !== null) clearTimeout(this.escalation);
    for (const end of [...this.rests.values()]) end();
    this.running.clear();
  }

  private rest(name: string): Promise<void> {
    return new Promise((done) => {
      const end = () => {
        clearTimeout(timer);
        this.rests.delete(name);
        done();
      };
      const timer = setTimeout(end, LIVE_REST_MS);
      this.rests.set(name, end);
    });
  }
}
