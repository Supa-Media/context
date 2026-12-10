import { safeNextRoute } from "../redirect";

/** Where the one sign-in lands with no `next`: the person's Tex page (`/tex` picks `/tex/@handle`). */
export const ONE_SIGN_IN_HOME = "/tex";

/** An explicit `next` is narrowed as today; none at all lands on Tex instead of the console. */
export function oneSignInNext(raw: string | string[] | undefined): string {
  const next = Array.isArray(raw) ? raw[0] : raw;
  if (next === undefined || next.trim() === "") return ONE_SIGN_IN_HOME;
  return safeNextRoute(next);
}

/** `from=tex` is the only value that changes anything (the title, and no "I'm new" on Google). */
export function fromTex(raw: string | string[] | undefined): boolean {
  return (Array.isArray(raw) ? raw[0] : raw) === "tex";
}

export function welcomeTitle(tex: boolean): string {
  return tex ? "Welcome to Tex" : "Welcome to Context";
}
