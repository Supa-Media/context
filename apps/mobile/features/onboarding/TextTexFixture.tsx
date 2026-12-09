import { FIRST_TEXT } from "./textTex";
import { TextTexHandoff } from "./TextTexHandoff";
import { textBackHref } from "../texts/textsLink";

/** A fake 555 line: the fixture never shows a real number. */
const FIXTURE_LINE = "+15555550164";

/**
 * `/e2e-fixture?screen=text-tex&at=phone|mac|mac-qr|other`: the web "Text Tex"
 * handoff on a fake line, for the Mock Verifier's shots at 390 and 1440.
 */
export function TextTexFixture({ at }: { at: string | undefined }) {
  const href = textBackHref(FIXTURE_LINE, FIRST_TEXT)!;
  const device = at === "mac" || at === "mac-qr" ? "mac" : at === "other" ? "other" : "phone";
  return (
    <TextTexHandoff
      device={device}
      href={device === "other" ? null : href}
      qr={href}
      number={FIXTURE_LINE}
      onSkip={() => undefined}
      qrOpenAtStart={at === "mac-qr"}
    />
  );
}
