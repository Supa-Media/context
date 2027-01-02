import { beforeEach, describe, expect, jest, test } from "@jest/globals";
import { askMailGatewayFor } from "../../../packages/mail/screens/page/useMailNotes";
import { appStamp } from "../features/updates/appVersion";

// SUPA-490: a repeated send could not be tied to an old or a new build, so a send names its build.
let mockStamp: string | null = null;
jest.mock("../features/updates/sendStamp", () => ({ sendStamp: () => mockStamp }));
jest.mock("react-native", () => {
  const real = jest.requireActual<typeof import("react-native")>("react-native");
  return { ...real, Platform: { ...real.Platform, OS: "ios" } };
});
jest.mock("expo-application", () => ({ nativeApplicationVersion: "1.4.0", nativeBuildVersion: "52" }));
jest.mock("expo-updates", () => ({ isEmbeddedLaunch: false, updateId: "1A2B3C4D-0000-4000-8000-000000000000" }));

async function headersOf(body: Record<string, unknown>): Promise<Record<string, string>> {
  let sent: Record<string, string> = {};
  const fetchImpl = (async (_url: string, init: { headers: Record<string, string> }) => {
    sent = init.headers;
    return { status: 200, json: async () => ({}) };
  }) as unknown as typeof fetch;
  await askMailGatewayFor({ url: "https://gateway.example.test/files/mail", token: async () => "token", body, fetchImpl });
  return sent;
}

describe("a mail send names the app that made it", () => {
  beforeEach(() => {
    mockStamp = "ios/1.4.0+52/1a2b3c4d";
  });

  test("on each act that adds a line, and on no read", async () => {
    for (const act of ["start", "reply", "answerAsk"]) expect((await headersOf({ [act]: {} }))["x-context-app"]).toBe(mockStamp);
    for (const body of [{}, { ask: "thread", thread: "n:t_a" }, { seen: "all", at: 1 }]) expect(await headersOf(body)).not.toHaveProperty("x-context-app");
  });

  test("where there is nothing to name, as on the web, the header is left out", async () => {
    mockStamp = null;
    expect(await headersOf({ reply: {} })).not.toHaveProperty("x-context-app");
  });

  test("the phone's stamp is its platform, version, build and downloaded update", () => {
    const phone = require("../features/updates/sendStamp.ts") as typeof import("../features/updates/sendStamp");
    expect(phone.sendStamp()).toBe("ios/1.4.0+52/1a2b3c4d");
  });

  test("the web names nothing", () => {
    const web = jest.requireActual<typeof import("../features/updates/sendStamp.web")>("../features/updates/sendStamp.web.ts");
    expect(web.sendStamp()).toBeNull();
  });

  test("the copy built into the app says so, and an unknown build names nothing", () => {
    const app = { platform: "ios", version: "1.4.0", build: "52", embedded: true, updateId: "1a2b3c4d-0000" };
    expect(appStamp(app)).toBe("ios/1.4.0+52/embedded");
    expect(appStamp({ ...app, build: null })).toBeNull();
    expect(appStamp({ ...app, platform: "web" })).toBeNull();
  });
});
