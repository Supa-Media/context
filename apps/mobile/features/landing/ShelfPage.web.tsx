import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useConvexAuth } from "convex/react";
import { homeColors as C } from "../design/tokens/landingColors";
import { HomeClip } from "./HomeClip.web";
import { InlineSignUp } from "./InlineSignUp.web";
import { SHELF_CSS } from "./shelfCss";
import { PHONE_MAX, TABLET_MAX, playShelves } from "./shelfScene";
import { SIGN_UP_CSS } from "./signUpCss";

/**
 * Page a, the front door (approved by Dev2, 2026-12-30): "Less chaos." over
 * two shelves of the app's own drawings, then meetings, sheets, and people and
 * AI working in one note. A tangle settles into Tex once a visit; the rest is
 * an ordinary page that scrolls.
 *
 * This is the words and the pictures; `shelfScene.ts` stands the drawings
 * about them. The pictures are the real app.
 */
/** The same words the Worker puts in the homepage's head (`HOME_TITLE`), so a rendered page keeps them. */
export const HOME_PAGE_TITLE = "Context — shared notes for you, your team and your AI";

const VARS = {
  "--blue": C.blue,
  "--paper": C.paper,
  "--white": C.white,
  "--yellow": C.yellow,
  "--ink": C.ink,
  "--ink2": C.ink2,
  "--card": C.white,
  "--hair": C.hair,
  "--bad": C.bad,
  "--lift": C.lift,
  colorScheme: "light",
} as CSSProperties;

const OPENED = "context-home-opened";

/** Whether to play the opening: once a visit, and never for somebody who asked for less motion. */
function opens(): boolean {
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion:reduce)").matches) return false;
  try {
    return window.sessionStorage.getItem(OPENED) === null;
  } catch {
    return true;
  }
}

/** The brush's edge (`chaos/RoughInk.web`'s): displaced a little, then pitted where the brush ran dry. */
function Rough({ id, frequency, scale }: { id: string; frequency: string; scale: string }) {
  return (
    <filter id={id} x="-8%" y="-8%" width="116%" height="116%">
      <feTurbulence type="fractalNoise" baseFrequency={frequency} numOctaves="2" seed="4" result="n" />
      <feDisplacementMap in="SourceGraphic" in2="n" scale={scale} xChannelSelector="R" yChannelSelector="G" result="d" />
      <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="9" result="grain" />
      <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -1.5 1.95" result="holes" />
      <feComposite in="d" in2="holes" operator="in" />
    </filter>
  );
}

export function ShelfPage() {
  const page = useRef<HTMLDivElement>(null);
  const { isAuthenticated } = useConvexAuth();
  const [open] = useState(opens);
  useEffect(() => {
    const title = document.title;
    document.title = HOME_PAGE_TITLE;
    return () => {
      document.title = title;
    };
  }, []);
  useEffect(() => {
    if (page.current === null) return;
    const done = playShelves(page.current, { open });
    try {
      window.sessionStorage.setItem(OPENED, "1");
    } catch {
      // Storage is off: the opening plays again next time.
    }
    return done;
  }, [open]);
  // The page is its own scroller, so the space bar and the arrows reach it only once it has the focus.
  useEffect(() => {
    if (document.activeElement === document.body) page.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="sp" style={VARS} data-landing="a" data-opening={open ? "wait" : "done"} ref={page} tabIndex={-1}>
      <style>{SIGN_UP_CSS + SHELF_CSS}</style>
      <svg className="sp-defs" aria-hidden>
        <Rough id="sp-rough" frequency="0.05" scale="2.4" />
        <Rough id="sp-rough-tex" frequency="0.035" scale="7" />
      </svg>
      <main>
        <section className="sp-scene sp-grain sp-one">
          <nav className="sp-nav sp-come" aria-label="Context">
            <a className="sp-brand" href="/" aria-label="Context">
              Context
              <i aria-hidden />
            </a>
            <a href="/?page=pricing">Pricing</a>
            {isAuthenticated ? <a href="/console">Open Context</a> : <a href="/login">Sign in</a>}
            <a className="sp-mac" href="/download/mac">
              Download for Mac
            </a>
          </nav>
          <div className="sp-say">
            <h1 className="sp-come">Less chaos.</h1>
            <p className="sp-lead sp-come">Your notes, sheets and meetings, in one place you can share.</p>
            <div className="sp-sign" id="join">
              <InlineSignUp note="Free, you cheapo." />
            </div>
          </div>
          <div className="sp-art sp-back" />
          <div className="sp-ui sp-come">
            <picture>
              <source media={`(max-width:${PHONE_MAX}px)`} srcSet="/static/home/note-m.webp" />
              <img src="/static/home/note.webp" alt={NOTE} />
            </picture>
          </div>
          <div className="sp-art sp-front" />
        </section>
        <section className="sp-scene sp-grain sp-torn sp-two">
          <div className="sp-art" />
          <div className="sp-in">
            <div className="sp-txt">
              <h2>Meetings that write themselves up.</h2>
              <p className="sp-lead">You shouldn't need a $20 subscription to record meeting notes, bro.</p>
            </div>
            <div className="sp-ui">
              <img
                src="/static/home/meet.webp"
                width={1170}
                height={1992}
                loading="lazy"
                alt="A finished meeting in Context, with its summary and action items"
              />
            </div>
          </div>
        </section>
        <section className="sp-scene sp-grain sp-torn sp-three">
          <div className="sp-art" />
          <div className="sp-in">
            <div className="sp-txt">
              <h2>Sheets, right beside your notes.</h2>
              <p className="sp-lead">It's really just a notes app, with bells and whistles.</p>
            </div>
            <div className="sp-ui">
              <picture>
                <source media={`(max-width:${TABLET_MAX}px)`} srcSet="/static/home/sheet-m.webp" width={1104} height={1293} />
                <img
                  src="/static/home/sheet.webp"
                  width={1736}
                  height={1034}
                  loading="lazy"
                  alt="A sheet in Context called What we shipped"
                />
              </picture>
            </div>
          </div>
        </section>
        <section className="sp-grain sp-torn sp-four">
          <h2>
            You and your AI, <span>on the same page.</span>
          </h2>
          <p className="sp-lead">Comment, edit, argue. Works with Claude, ChatGPT, whatever you use.</p>
          <HomeClip />
          <div className="sp-sign">
            <InlineSignUp name="end" note="" />
          </div>
          <a className="sp-go" href="/?page=connect">
            Connect a tool
          </a>
          <div className="sp-land">
            <div className="sp-art" />
          </div>
        </section>
      </main>
      <footer className="sp-foot">
        <a href="/guides">Guides</a>
        <a href="/?page=devlog">Devlog</a>
        <a href="https://tex.lc">Tex</a>
        <a className="sp-end" href="/privacy">
          Privacy
        </a>
        <a href="/terms">Terms</a>
      </footer>
    </div>
  );
}

/** The words in the note's picture, for somebody who cannot see it. */
const NOTE =
  "A note in Context called what is this. It says: context is a notes app for you, your team, claude, chatgpt, and the 5 new ai tools " +
  "launching as you read this. .LC means less chaos. It's kind of like obsidian and notion had a baby. The baby can read. " +
  "How it works: write something down, share it with your team, claude, chatgpt, whoever, never repeat yourself again.";
