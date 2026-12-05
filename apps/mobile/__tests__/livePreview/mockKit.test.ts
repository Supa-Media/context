import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "@jest/globals";
import { darkColors, darkShadows, lightColors, lightShadows, pointerType, radii, space, touchType } from "../../features/design/tokens";
import { darkPhoneColors, lightPhoneColors } from "../../features/design/tokens/phoneColors";
import { DEFAULT_FACE_GROUNDS } from "../../features/design/tokens/colors";
import { faceIndex } from "../../features/console/faces/defaultFace";
import { FACE_LOGO_DARK, FACE_LOGO_LIGHT } from "../../features/console/faces/faceLogo";

/**
 * THE LIVE-MOCK LOOK KIT IS THE APP'S OWN TOKENS (`scripts/build-mock-kit.mjs`,
 * `infra/embed-sandbox/src/kit.generated.js`; docs/decisions/app-and-console/live-mocks.md, "The look kit").
 *
 * The kit is generated from these modules and committed, because the sandbox Worker has nothing to build it
 * from. This is the check that a token change was followed by a rebuild: every colour of both palettes (and the
 * phone's), every shadow, radius, space and type size is in the kit's stylesheet with the app's value. It reads the
 * generated file as text, so it runs wherever the app's tests run, which is where a token change is tested.
 *
 * Sabotage record (temporary local edits, reverted; the named cases failed):
 * 1. `darkColors.accent` changed without rebuilding the kit: "every colour of the dark palette…" fails.
 * 2. `pointerType.ui` changed without rebuilding: "the type scale…" fails.
 */

const GENERATED = readFileSync(join(__dirname, "../../../../infra/embed-sandbox/src/kit.generated.js"), "utf8");
const JS = JSON.parse(/export const KIT_JS = (".*");\n/.exec(GENERATED)![1]!) as string;
const FACES = JSON.parse(/export const KIT_FACES = (\{.*\});\n/.exec(GENERATED)![1]!) as Record<string, string>;
const CSS = JSON.parse(/export const KIT_CSS = (".*");\n/.exec(GENERATED)![1]!) as string;

const kebab = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/([a-zA-Z])([0-9])/g, "$1-$2").toLowerCase();

/** The custom properties of the first rule whose selector is exactly `selector` (after `from` in the sheet). */
function block(selector: string, from = 0): Map<string, string> {
  const start = CSS.indexOf(`${selector} {\n`, from);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = CSS.slice(start + selector.length + 3, CSS.indexOf("\n}", start));
  return new Map(
    body.split(";\n").filter((rule) => rule.trim() !== "").map((rule) => {
      const colon = rule.indexOf(":");
      return [rule.slice(0, colon).trim(), rule.slice(colon + 1).replace(/;$/, "").trim()] as [string, string];
    }),
  );
}

const PHONE = CSS.indexOf("@media (max-width: 879px) {");

function expectPalette(vars: Map<string, string>, colors: Record<string, string>): void {
  for (const [key, value] of Object.entries(colors)) expect([key, vars.get(`--cx-${kebab(key)}`)?.toLowerCase()]).toEqual([key, value.toLowerCase()]);
}

describe("the look kit", () => {
  test("every colour of the dark palette, and its shadows, is the kit's dark theme", () => {
    const dark = block(':root, [data-theme="dark"]');
    expectPalette(dark, darkColors);
    for (const [key, value] of Object.entries(darkShadows)) expect(dark.get(`--cx-shadow-${kebab(key)}`)?.replace(/\s+/g, "")).toBe(value.replace(/\s+/g, ""));
  });

  test("every colour of the light palette, and its shadows, is the kit's light theme", () => {
    const light = block('[data-theme="light"]');
    expectPalette(light, lightColors);
    for (const [key, value] of Object.entries(lightShadows)) expect(light.get(`--cx-shadow-${kebab(key)}`)?.replace(/\s+/g, "")).toBe(value.replace(/\s+/g, ""));
  });

  test("the type scale, radii and spacing are the app's, with the touch scale and phone palettes under its breakpoint", () => {
    const root = block(":root");
    for (const [key, value] of Object.entries(pointerType)) expect([key, root.get(`--cx-type-${kebab(key)}`)]).toEqual([key, `${value}px`]);
    for (const [key, value] of Object.entries(radii)) expect([key, root.get(`--cx-radius-${kebab(key)}`)]).toEqual([key, `${value}px`]);
    for (const [key, value] of Object.entries(space)) expect([key, root.get(`--cx-space-${kebab(key)}`)]).toEqual([key, `${value}px`]);
    expect(PHONE).toBeGreaterThan(0);
    const touch = block(":root", PHONE);
    for (const [key, value] of Object.entries(touchType)) expect([key, touch.get(`--cx-type-${kebab(key)}`)]).toEqual([key, `${value}px`]);
    const darkPhone = block(':root, [data-theme="dark"]', PHONE);
    const lightPhone = block('[data-theme="light"]', PHONE);
    for (const [key, value] of Object.entries(darkPhoneColors)) if (value !== (darkColors as Record<string, string>)[key]) expect([key, darkPhone.get(`--cx-${kebab(key)}`)?.toLowerCase()]).toEqual([key, value.toLowerCase()]);
    for (const [key, value] of Object.entries(lightPhoneColors)) if (value !== (lightColors as Record<string, string>)[key]) expect([key, lightPhone.get(`--cx-${kebab(key)}`)?.toLowerCase()]).toEqual([key, value.toLowerCase()]);
  });

  test("the fonts are the app's faces, from the sandbox's own paths", () => {
    expect(CSS).toContain('font-family: "Instrument Sans"');
    expect(CSS).toContain('font-family: "JetBrains Mono"');
    expect(CSS).toContain('font-family: "Libron"');
    expect(CSS.match(/url\(([^)]+)\)/g)!.every((url) => url.startsWith('url("/kit/fonts/'))).toBe(true);
  });

  test("a person's face is the app's: the Supa mark in the app's two inks, on the ground the app's hash picks", () => {
    expect(FACES["mark-dark.png"]).toBe(FACE_LOGO_DARK.replace("data:image/png;base64,", ""));
    expect(FACES["mark-light.png"]).toBe(FACE_LOGO_LIGHT.replace("data:image/png;base64,", ""));
    // Run the kit as the sandbox does, and read what it holds.
    const sandbox: { ContextUI?: { faceIndex: (name: string) => number; tokens: { faceGrounds: unknown }; avatars: unknown } } = {};
    const documentStub = { documentElement: { getAttribute: () => null, setAttribute: () => undefined } };
    new Function("window", "document", JS)(Object.assign(sandbox, { addEventListener: () => undefined }), documentStub);
    expect(sandbox.ContextUI!.tokens.faceGrounds).toEqual(DEFAULT_FACE_GROUNDS);
    expect(Array.isArray(sandbox.ContextUI!.avatars)).toBe(true);
    // The kit's own copy of faceIndex, run on handles, answers as the app's does.
    for (const handle of ["@seyi", "seyi", "@Shyoh", "sayo", "jon", "shay", "layomi", "grok-bot", ""]) expect([handle, sandbox.ContextUI!.faceIndex(handle)]).toEqual([handle, faceIndex(handle)]);
  });
});
