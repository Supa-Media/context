import { useEffect, useRef, type CSSProperties } from "react";
import { useConvexAuth } from "convex/react";
import { storyColors as C } from "../design/tokens/landingColors";
import { InlineSignUp } from "./InlineSignUp.web";
import { SIGN_UP_CSS } from "./signUpCss";
import { STORY_CSS } from "./storyCss";
import { WIDE, type CardName } from "./storyLayout";
import { playStory } from "./storyStage";

/**
 * Page a, the front door (Dev, 2026-12-27: "lets go with this for now"). One
 * blue page made of the logo's square: scrolling breaks each screen into
 * squares, writes the next part's icon with them, and builds the next screen.
 * Seven parts, each named by what Context does, then the sign-up again, four
 * plain questions and the footer.
 *
 * This is the words and the pieces; `storyStage.ts` places and moves them. The
 * screens are pictures of the real app holding made-up notes.
 */
/** The same words the Worker puts in the homepage's head (`HOME_TITLE`), so a rendered page keeps them. */
export const STORY_TITLE = "Context — shared notes for you, your team and your AI";

const CARDS: readonly (readonly [CardName, string])[] = [
  ["win", "A note called Lisbon trip in the Context app"],
  ["rec", "Context recording a team meeting"],
  ["meet", "The note Context wrote: Team meeting, with three next steps"],
  ["note", "Two people typing in a note about a trip"],
  ["sheet", "A sheet of monthly bills"],
  ["dialog", "Sharing a note with mom, jo and sam"],
  ["comment", "A comment from mom: should I bring a coat?"],
  ["find", "Searching for the word lisbon"],
];

const PARTS = [
  ["Record your meetings.", "Context listens, then writes the notes and the next steps for you."],
  ["Write notes together.", "Everyone can type in the same note at the same time."],
  ["Track things in sheets.", "Bills, budgets, guest lists. It adds up the numbers for you."],
  ["Share with anyone.", "Pick who can look and who can edit. They can leave comments too."],
  ["Find anything.", "One search looks through every note, sheet and meeting."],
] as const;

const VARS = {
  "--blue": C.blue,
  "--white": C.white,
  "--note": C.note,
  "--ink": C.ink,
  "--ink2": C.ink2,
  "--card": C.white,
  "--hair": C.hair,
  "--bad": C.bad,
  colorScheme: "light",
} as CSSProperties;

export function StoryPage() {
  const page = useRef<HTMLDivElement>(null);
  const { isAuthenticated } = useConvexAuth();
  useEffect(() => {
    const title = document.title;
    document.title = STORY_TITLE;
    return () => {
      document.title = title;
    };
  }, []);
  useEffect(() => (page.current === null ? undefined : playStory(page.current)), []);
  // The page is its own scroller, so the space bar and the arrows reach it only once it has the focus.
  useEffect(() => {
    if (document.activeElement === document.body) page.current?.focus({ preventScroll: true });
  }, []);
  return (
    <div className="sp" style={VARS} data-landing="a" ref={page} tabIndex={-1}>
      <style>{SIGN_UP_CSS + STORY_CSS}</style>
      <nav className="sp-nav sp-dark" aria-label="Context">
        <a className="sp-brand" href="/" aria-label="Context">
          Context
          <i aria-hidden />
        </a>
        <a href="/?page=pricing">Pricing</a>
        {isAuthenticated ? <a href="/console">Open Context</a> : <a href="/login">Sign in</a>}
      </nav>
      <main>
        <section className="sp-track" aria-label="What Context does">
          <div className="sp-pin">
            <canvas className="sp-blue" aria-hidden />
            <div className="sp-stage">
              {CARDS.map(([name, alt]) => (
                <div className="sp-card" data-card={name} key={name}>
                  <img alt={alt} />
                </div>
              ))}
              <span className="sp-cursor" style={{ background: C.cursorMom }} aria-hidden>
                <b>mom</b>
              </span>
              <span className="sp-cursor" style={{ background: C.cursorSam }} aria-hidden>
                <b>sam</b>
              </span>
              <div className="sp-text" data-part="0">
                <h1>Your notes, sheets and meetings, in one place you can share.</h1>
                <div className="sp-sign" id="join">
                  <InlineSignUp note="Free, you cheapo." />
                </div>
              </div>
              {PARTS.map(([heading, words], i) => (
                <div className="sp-text" data-part={i + 1} key={heading}>
                  <h2>{heading}</h2>
                  <p>{words}</p>
                </div>
              ))}
              <div className="sp-text" data-part="6">
                <h2>Connect any AI tool.</h2>
                <p>
                  Whichever one you use, you can let it read your notes. <a href="/?page=connect">Connect a tool</a>
                </p>
              </div>
              {WIDE.clusters.map(([, , , name]) => (
                <span className="sp-label" key={name} aria-hidden>
                  {name}
                </span>
              ))}
              <div className="sp-word" aria-hidden>
                Context
                <i />
              </div>
              <div className="sp-end">
                <div className="sp-sign">
                  <InlineSignUp name="end" note="Still free." />
                </div>
              </div>
            </div>
            <canvas className="sp-ink" aria-hidden />
            <canvas className="sp-squares" aria-hidden />
          </div>
        </section>
        <section className="sp-faq" aria-label="Questions">
          <div>
            <h2>What is Context.LC?</h2>
            <p>
              Context.LC is one place for notes, sheets and meetings that you share with other people. Record a meeting,
              write a note, keep a sheet, and pick who sees each one.
            </p>
          </div>
          <div>
            <h2>Do I need AI?</h2>
            <p>
              No. If you do use one, like Claude, ChatGPT, Codex, Grok Build or Gemini CLI, you can let it read your
              notes, so you don't have to explain everything twice. <a href="/?page=connect">Connect a tool</a>
            </p>
          </div>
          <div>
            <h2>Where do my files live?</h2>
            <p>With us, as plain Markdown and CSV. Download the whole thing as folders whenever you want.</p>
          </div>
          <div>
            <h2>Who can see my stuff?</h2>
            <p>You, until you share it. Then whoever you picked, and only what you picked.</p>
          </div>
          <div>
            <h2>Is Context free?</h2>
            <p>Context does not charge for an account. Anyone can sign up with an email or a phone number.</p>
          </div>
        </section>
      </main>
      <footer className="sp-foot">
        <a href="/?page=pricing">Pricing</a>
        <a href="/?page=connect">Connect a tool</a>
        <a href="/guides">Guides</a>
        <a href="/writing">Writing</a>
        <a href="/?page=devlog">Devlog</a>
        <a className="sp-mac" href="/download/mac">
          Download for Mac
        </a>
        <a href="/privacy">Privacy</a>
        <a href="/terms">Terms</a>
        <a href="https://tex.lc">Tex</a>
        <p className="sp-connect">
          An agent connects at <a href="https://mcp.context.lc/mcp">mcp.context.lc/mcp</a> and signs in with OAuth.{" "}
          <a href="/agents">Agents guide</a> <a href="/claude">Claude guide</a> <a href="/llms.txt">llms.txt</a>{" "}
          <a href="/guides/mcp-configuration">Connect every AI tool</a>{" "}
          <a href="/guides/zero-curation">Stop re-explaining your project</a>
        </p>
        <p>The people and notes shown are examples.</p>
      </footer>
    </div>
  );
}
