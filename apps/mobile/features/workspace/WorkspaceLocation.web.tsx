import { useMemo, useState } from "react";
import { ScreenScroll } from "../app/Screen";
import { Button } from "../design/components/Button";
import { IllustratedChoice } from "../design/components/IllustratedChoice.web";
import { FormError } from "../design/components/Input";
import { PageTitle } from "../design/components/PageTitle";
import { useColors } from "../design/theme";
import { fonts, leading, pointerType as t, space } from "../design/tokens";
import { homeColors } from "../design/tokens/landingColors";
import { FlowTop } from "../flow/Flow";
import type { LocationProps } from "./locationProps";
import { locationInk } from "./workspaceInk";

const places = [
  { id: "cloud", name: "Cloud", detail: "Access your notes on any device and invite others to work with you." },
  { id: "mac", name: "This Mac", detail: "Store notes on this Mac. Read and edit them offline." },
] as const;

const question = "Where should your notes live?";
const offlineOnly = "Sharing isn’t available yet. Remote access will require this Mac to be awake and online with Context open.";

// Reuse the homepage's torn paper, dry brush and grain inside the desktop shell.
const css = `
.ws-location { margin: clamp(${space.x8}px, 8vh, ${space.x8 * 3}px) auto; max-width: 47rem; width: 90%; position: relative }
.ws-location-ink { position:relative; clip-path:polygon(0 0,100% 0,100% 97%,96% 96%,94% 98%,90% 97%,88% 98%,85% 96%,82% 97%,78% 96%,73% 98%,68% 97%,64% 99%,59% 97%,55% 97%,51% 95%,47% 97%,42% 96%,38% 98%,35% 97%,32% 99%,26% 97%,23% 98%,18% 96%,13% 98%,7% 96%,4% 98%,0 97%) }
.ws-location-ink svg { display:block;width:100% }
.ws-location-grain::after,.ws-location-ink::after {content:"";position:absolute;inset:0;pointer-events:none;background:url(/static/home/grain.webp);opacity:.27;mix-blend-mode:multiply}
.ws-location-ink::after { opacity:.44 }
.ws-location-foot { display:flex; align-items:center; justify-content:space-between; gap:${space.x6}px; flex-wrap:wrap }
.ws-location-foot aside { flex:1 1 18rem; font-size:${t.lede}px; line-height:1.45 }
`;

export function WorkspaceLocation({ onCloud, openLocal, onLeave, deviceSharing }: LocationProps) {
  const [local, setLocal] = useState(false);
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const c = useColors();
  const ink = useMemo(locationInk, []);
  const availability = deviceSharing
    ? "Others can access shared notes only while this Mac is awake, online, and running Context. You can always work offline."
    : offlineOnly;

  async function proceed() {
    if (opening) return;
    if (!local) return onCloud();
    setOpening(true);
    setFailed(false);
    try {
      // No cloud draft crosses the window boundary.
      await openLocal();
    } catch {
      setOpening(false);
      setFailed(true);
      return;
    }
    onLeave();
  }

  return (
    <ScreenScroll style={{ backgroundColor: c.noteSheet }} contentContainerStyle={{ flexGrow: 1 }}>
      <style>{css}</style>
      <div className="ws-location-grain" aria-hidden />
      <FlowTop back={{ label: "Back", onPress: onLeave, disabled: opening }} />
      <section className="ws-location" style={{ fontFamily: fonts.body, color: c.text }}>
        <PageTitle style={{ fontSize: t.display, lineHeight: leading(t.display, 1.12) }}>{question}</PageTitle>
        <IllustratedChoice
          label="Workspace location"
          options={places}
          value={local ? "mac" : "cloud"}
          testID="workspace-location"
          disabled={opening}
          onChange={(id) => {
            setLocal(id === "mac");
            setFailed(false);
          }}
          illustration={(id, selected, filterId) => {
            const canvas = selected ? homeColors.blue : c.noteSheet;
            return (
              <div className="ws-location-ink" style={{ background: canvas, color: selected ? homeColors.paper : c.accent }}>
                <svg aria-hidden="true" viewBox="0 0 320 174">
                  <defs>
                    <filter id={filterId} x="-8%" y="-8%" width="116%" height="116%">
                      <feTurbulence type="fractalNoise" baseFrequency=".072" numOctaves="2" seed="4" result="n" />
                      <feDisplacementMap in="SourceGraphic" in2="n" scale="3" xChannelSelector="R" yChannelSelector="G" result="d" />
                      <feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="1" seed="9" result="grain" />
                      <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.5 1.95" result="holes" />
                      <feComposite in="d" in2="holes" operator="in" />
                    </filter>
                  </defs>
                  <g
                    filter={`url(#${filterId})`}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    dangerouslySetInnerHTML={{ __html: ink[id].replaceAll("var(--canvas)", canvas) }}
                  />
                </svg>
              </div>
            );
          }}
        />
        {failed ? <FormError headline="Couldn’t open local workspaces" next="Try again or restart Context." /> : null}
        <div className="ws-location-foot">
          <aside aria-live="polite" style={{ color: c.muted }}>{local ? availability : null}</aside>
          <Button
            kind="primary"
            size="lg"
            label={opening ? "Opening…" : local ? "Open local workspaces" : "Continue"}
            disabled={opening}
            onPress={() => void proceed()}
            testID={local ? "workspace-local-open" : "workspace-location-continue"}
          />
        </div>
      </section>
    </ScreenScroll>
  );
}
