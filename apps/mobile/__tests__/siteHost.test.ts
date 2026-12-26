/**
 * Which addresses are a customer's website, and so get the site and never the
 * app. The desktop app's saved copy is served at `app://console`: read as a
 * customer's domain, it asked who owned "console" and drew a blank page, or
 * "Nothing here" once something answered.
 */

import { afterEach, beforeEach, describe, expect, test } from "@jest/globals";
import { Platform } from "react-native";
import { siteHostname } from "../features/site/host";

const realOS = Platform.OS;
const realWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

function at(address: string): string | null {
  const { protocol, hostname } = new URL(address);
  Object.defineProperty(globalThis, "window", { configurable: true, value: { location: { protocol, hostname } } });
  return siteHostname();
}

beforeEach(() => {
  (Platform as { OS: string }).OS = "web";
});

afterEach(() => {
  (Platform as { OS: string }).OS = realOS;
  if (realWindow) Object.defineProperty(globalThis, "window", realWindow);
  else delete (globalThis as { window?: unknown }).window;
});

describe("siteHostname", () => {
  test("the desktop app's saved copy is the app, not a website called console", () => {
    expect(at("app://console/")).toBeNull();
  });

  test("a customer's domain is still a website, one named console included", () => {
    expect(at("https://notes.example.com/")).toBe("notes.example.com");
    expect(at("https://console/")).toBe("console");
  });

  test("our own hosts are the app", () => {
    expect(at("https://context.lc/console")).toBeNull();
    expect(at("http://localhost:8081/")).toBeNull();
  });
});
