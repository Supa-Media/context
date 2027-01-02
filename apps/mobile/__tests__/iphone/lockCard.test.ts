/**
 * The recording card's words and drawing, rendered by the very package that will draw it on the iPhone.
 */
import { describe, expect, test } from "@jest/globals";
import type { MeetingActivityPayload } from "../../features/meetings/activityCore";
import { meetingCard } from "../../features/meetings/liveCard/layout";
import { clockStart, controlFrom, controlName, plainWords, resumeLink, stillTime } from "../../features/meetings/liveCard/words";

// eslint-disable-next-line @supa-media/no-ungated-native-import, @typescript-eslint/no-require-imports -- the package itself draws here.
const { Voltra, renderLiveActivityToJson, renderLiveActivityToString } = require("@use-voltra/ios") as typeof import("@use-voltra/ios");

const TOKEN = "ab".repeat(32);
const SINCE = 1_767_000_000_000;
const recording: MeetingActivityPayload = { meetingId: "mtg_0123456789abcdefghjk", controlToken: TOKEN, title: "Design review", phase: "recording", recordedMs: 64_000, recordingSince: SINCE };
const paused: MeetingActivityPayload = { ...recording, phase: "paused", recordingSince: null, recordedMs: 247_000 };
const SURFACES = ["ls", "isl_cmp_l", "isl_cmp_t", "isl_min", "isl_exp_l", "isl_exp_t", "isl_exp_b"] as const;
const drawn = (payload: MeetingActivityPayload) => renderLiveActivityToJson(meetingCard(payload, Voltra)) as unknown as Record<string, unknown>;
const on = (payload: MeetingActivityPayload, surface: string) => JSON.stringify(drawn(payload)[surface]);

describe("the card while recording", () => {
  test("fills the lock screen and every part of the island", () => {
    for (const surface of SURFACES) expect(drawn(recording)[surface]).toBeDefined();
  });

  test("counts up by itself from when a clock that never stopped would have started", () => {
    expect(clockStart(recording)).toBe(SINCE - 64_000);
    for (const surface of ["ls", "isl_cmp_t", "isl_exp_t"]) {
      const text = on(recording, surface);
      expect(text).toContain(String(SINCE - 64_000));
      expect(text).toContain('"up"');
      expect(text).not.toContain(String(SINCE));
    }
  });

  test("offers Pause and End, each holding the one-use key, and no Resume", () => {
    for (const surface of ["ls", "isl_exp_b"]) {
      const text = on(recording, surface);
      expect(text).toContain(`pause:${TOKEN}`);
      expect(text).toContain(`end:${TOKEN}`);
      expect(text).not.toContain("Resume");
    }
    expect(on(recording, "ls")).toContain("Recording");
    for (const surface of ["isl_cmp_l", "isl_cmp_t", "isl_min"]) expect(on(recording, surface)).not.toContain(TOKEN);
  });
});

describe("the card while paused", () => {
  test("stands still, says Paused, and shows the pause sign everywhere a microphone was", () => {
    expect(clockStart(paused)).toBeNull();
    expect(on(paused, "ls")).toContain("Paused");
    for (const surface of ["ls", "isl_cmp_t", "isl_exp_t"]) {
      expect(on(paused, surface)).toContain("4:07");
      expect(on(paused, surface)).not.toContain('"up"');
    }
    for (const surface of ["ls", "isl_cmp_l", "isl_min", "isl_exp_l"]) {
      expect(on(paused, surface)).toContain("pause.fill");
      expect(on(recording, surface)).toContain('"mic"');
    }
  });

  test("Resume is a link that opens the app, never a button: nothing may start the microphone from the lock screen", () => {
    const link = `context://meetings/${paused.meetingId}?activityAction=resume&controlToken=${TOKEN}`;
    expect(resumeLink(paused)).toBe(link);
    for (const surface of ["ls", "isl_exp_b"]) {
      const text = on(paused, surface);
      expect(text).toContain(link);
      expect(text).not.toContain("pause:");
      expect(text).not.toContain("resume:");
      expect(text).toContain(`end:${TOKEN}`);
    }
  });
});

describe("words", () => {
  test("a title is shown as it was typed, never read as Markdown or a link", () => {
    expect(plainWords("Plan *B* _now_ [here](https://x.example) `x` ~a~ <b>")).toBe("Plan \\*B\\* \\_now\\_ \\[here\\](https://x.example) \\`x\\` \\~a\\~ \\<b\\>");
    expect(plainWords("back\\slash")).toBe("back\\\\slash");
    expect(plainWords("two\nlines\u202e\u0007 here")).toBe("two lines here");
    expect(on({ ...recording, title: "*B*" }, "ls")).toContain("\\\\*B\\\\*");
    expect(on({ ...recording, title: "*B*" }, "isl_exp_b")).toContain("\\\\*B\\\\*");
  });

  test("a long title is cut between letters, and no title is Meeting", () => {
    expect([...plainWords("🙂".repeat(300))]).toHaveLength(80);
    expect(plainWords("🙂".repeat(300)).endsWith("🙂…")).toBe(true);
    expect(on({ ...recording, title: "  " }, "ls")).toContain("Meeting");
  });

  test("the whole card stays under what Apple takes, with the longest title there is", () => {
    for (const payload of [recording, paused]) {
      for (const title of ["*".repeat(500), "界".repeat(500), "🙂".repeat(500)]) {
        expect(new TextEncoder().encode(renderLiveActivityToString(meetingCard({ ...payload, title }, Voltra))).length).toBeLessThan(3_600);
      }
    }
  });

  test.each([[0, "0:00"], [-5, "0:00"], [59_999, "0:59"], [247_000, "4:07"], [3_599_000, "59:59"], [3_847_000, "1:04:07"]])("%d ms is %s", (ms, said) => {
    expect(stillTime(ms)).toBe(said);
  });

  test("a button's name gives back what it holds, and nothing else does", () => {
    expect(controlFrom(controlName("pause", TOKEN))).toEqual({ action: "pause", controlToken: TOKEN });
    expect(controlFrom(controlName("end", TOKEN))).toEqual({ action: "end", controlToken: TOKEN });
    for (const wrong of [`resume:${TOKEN}`, `delete:${TOKEN}`, "pause:guess", `pause:${TOKEN}0`, `x pause:${TOKEN}`, "", null, undefined, 4]) expect(controlFrom(wrong)).toBeNull();
  });
});
