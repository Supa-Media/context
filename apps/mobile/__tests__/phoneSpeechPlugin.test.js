const { describe, expect, test } = require("@jest/globals");
const fs = require("node:fs");
const path = require("node:path");
const { addPod, raiseMinimum, MINIMUM } = require("../plugins/with-phone-speech");

const recordings = path.join(__dirname, "../../../packages/recordings");
const read = (file) => fs.readFileSync(path.join(recordings, file), "utf8");

describe("Parakeet in the iPhone app", () => {
  test("the Podfile names our spec once, however often it is written", () => {
    const once = addPod("target 'Context' do\n  use_expo_modules!\nend\n");
    const named = once.match(/pod 'FluidAudio', :podspec => '\.\.\/([^']+)'/)[1];
    expect(fs.existsSync(path.join(__dirname, "..", named))).toBe(true);
    expect(addPod(once)).toBe(once);
    expect(() => addPod("target 'Context' do\nend\n")).toThrow(/use_expo_modules/);
  });

  test("the app uses it, and only the meeting's own question loads the model", () => {
    expect(fs.readFileSync(path.join(__dirname, "../app.config.js"), "utf8")).toContain('"./plugins/with-phone-speech"');
    expect(read("ios/ContextRecordingsModule.swift")).toContain("if allowed { Parakeet.warm() }");
    expect(read("ios/MeetingSpeech.swift")).toContain("Parakeet.decode(samples");
    expect(read("ios/MeetingSpeech.swift")).not.toContain("Parakeet.warm()");
    // These two fetch again by themselves, over any network, when a file won't load.
    expect(read("ios/Parakeet.swift")).not.toMatch(/AsrModels\.(load|downloadAndLoad|download)\(/);
  });

  test("the app's minimum rises and an extension's own stays", () => {
    const list = {
      app: { buildSettings: { IPHONEOS_DEPLOYMENT_TARGET: "15.1" } },
      messages: { buildSettings: { IPHONEOS_DEPLOYMENT_TARGET: "16.1" } },
      app_comment: "Release",
    };
    raiseMinimum(list);
    expect(list.app.buildSettings.IPHONEOS_DEPLOYMENT_TARGET).toBe(MINIMUM);
    expect(list.messages.buildSettings.IPHONEOS_DEPLOYMENT_TARGET).toBe("16.1");
  });

  test("the phone, its test and the Mac run the same engine, for the same languages", () => {
    const commit = read("mac/Package.swift").match(/revision: "([0-9a-f]{40})"/)[1];
    expect(fs.readFileSync(path.join(__dirname, "../plugins/phone-speech/FluidAudio.podspec"), "utf8")).toContain(commit);
    expect(read("phone/Package.swift")).toContain(commit);
    const languages = /"(bg hr [a-z ]+)"/;
    expect(read("ios/Parakeet.swift").match(languages)[1]).toBe(read("desktop/Voice.swift").match(languages)[1]);
    expect(read("ios/ContextRecordings.podspec")).toContain(`:ios => "${MINIMUM}"`);
  });
});
