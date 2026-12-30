import { useEffect, useRef, useState } from "react";
import { TABLET_MAX } from "./shelfScene";

/**
 * People and Tex working in one note, on the homepage: a recording of the real
 * app playing a written scene (its text is in
 * docs/decisions/websites/landing-pages.md). It plays once, when it comes into
 * view, and rests on its last frame; under reduce motion it rests there from
 * the start. The button beside it stops it and plays it again.
 *
 * Safari asks for a video in pieces, which the router answers
 * (`infra/router/src/videoRange.ts`).
 */
const SAYS =
  "A note in Context. Tex comments that the title seems a little unprofessional, you reply that you don't really care, " +
  "and a teammate adds the line clearer skin. Tex says we cannot promise this, and the teammate replies that it's obviously a joke.";

const WIDE = { name: "together", width: 1686, height: 834 };
const NARROW = { name: "together-m", width: 780, height: 1232 };

const matches = (query: string) => typeof window.matchMedia === "function" && window.matchMedia(query).matches;

export function HomeClip() {
  const [narrow, setNarrow] = useState(() => matches(`(max-width:${TABLET_MAX}px)`));
  useEffect(() => {
    const query = window.matchMedia(`(max-width:${TABLET_MAX}px)`);
    const changed = () => setNarrow(query.matches);
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  // Another recording is another player: it starts over rather than carrying the last one's place.
  return <Clip key={narrow ? "narrow" : "wide"} {...(narrow ? NARROW : WIDE)} />;
}

function Clip({ name, width, height }: { name: string; width: number; height: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const [still] = useState(() => matches("(prefers-reduced-motion:reduce)"));
  const [poster, setPoster] = useState(still ? "last" : "first");
  const [state, setState] = useState<"ready" | "playing" | "ended">("ready");

  /** Where it cannot be had, or may not start on its own, show how it ends and leave the button to try again. */
  const gaveUp = () => {
    setPoster("last");
    setState("ready");
  };
  const play = async () => {
    const el = video.current;
    // A clip that failed stays failed until it is asked for again.
    if (el?.error) el.load();
    try {
      await el?.play();
    } catch {
      gaveUp();
    }
  };

  useEffect(() => {
    const el = video.current;
    if (el === null) return;
    const seen =
      still || typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (!entries.some((entry) => entry.isIntersecting)) return;
              seen?.disconnect();
              void play();
            },
            { threshold: 0.55 },
          );
    seen?.observe(el);
    return () => seen?.disconnect();
    // Once for each player: `play` only reads refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const label = state === "playing" ? "Pause" : state === "ended" ? "Play again" : "Play";
  return (
    <>
      <div className="sp-ui">
        <video
          ref={video}
          src={`/static/home/${name}.mp4`}
          poster={`/static/home/${name}-${poster}.webp`}
          width={width}
          height={height}
          muted
          playsInline
          preload="none"
          aria-label={SAYS}
          onPlay={() => setState("playing")}
          onPause={(event) => setState(event.currentTarget.ended ? "ended" : "ready")}
          onEnded={() => setState("ended")}
          onError={gaveUp}
        />
      </div>
      <button
        type="button"
        className="sp-replay"
        aria-label={`${label} the note demo`}
        onClick={() => (state === "playing" ? video.current?.pause() : void play())}
      >
        {label}
      </button>
    </>
  );
}
