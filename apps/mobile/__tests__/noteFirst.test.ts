/**
 * A NOTE BEING OPENED GOES FIRST (Dev, 2026-12-21: a note opened from a link
 * took about 10 s, its read crowded out by twenty folder and list reads).
 */
import { afterEach, describe, expect, jest, test } from "@jest/globals";
import { NOTE_FIRST_MAX_MS, afterNoteOpens, noteOpening } from "../features/console/files/noteFirst";

const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

describe("noteFirst", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test("with no note opening, nothing waits", async () => {
    let ran = false;
    void afterNoteOpens().then(() => {
      ran = true;
    });
    await flush();
    expect(ran).toBe(true);
  });

  test("a read waits while a note opens, and goes once it has", async () => {
    const opened = noteOpening();
    let ran = false;
    void afterNoteOpens().then(() => {
      ran = true;
    });
    await flush();
    expect(ran).toBe(false);
    opened();
    await flush();
    expect(ran).toBe(true);
  });

  test("two opens: a read waits for both, and ending one twice counts once", async () => {
    const first = noteOpening();
    const second = noteOpening();
    let ran = false;
    void afterNoteOpens().then(() => {
      ran = true;
    });
    first();
    first();
    await flush();
    expect(ran).toBe(false);
    second();
    await flush();
    expect(ran).toBe(true);
  });

  test("a note that never opens holds nothing back past the cap", async () => {
    jest.useFakeTimers();
    const opened = noteOpening();
    let ran = false;
    void afterNoteOpens().then(() => {
      ran = true;
    });
    jest.advanceTimersByTime(NOTE_FIRST_MAX_MS - 1);
    await flush();
    expect(ran).toBe(false);
    jest.advanceTimersByTime(1);
    await flush();
    expect(ran).toBe(true);
    opened();
  });
});
