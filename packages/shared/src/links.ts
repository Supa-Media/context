/**
 * Links between notes, and how they survive a move — the app's copy.
 *
 * **The gateway has its own, at `apps/mcp/src/links.js`, and they must agree.**
 *
 * Two copies, and the boundary that forces it is not the one you would guess.
 * The control plane *can* reach into the gateway — `fileOps.ts` already imports
 * `../../../mcp/src/search/*.js` — so a first version of this comment claimed
 * the duplication was structural on that side, and it was wrong. What actually
 * forces it is the other two edges:
 *
 *   - **The gateway cannot import this package.** It is the piece customers
 *     self-host, dependency-free by rule, and
 *     `scripts/check-gateway-imports.mjs` enforces that every specifier in it
 *     is relative.
 *   - **The mobile app cannot import the gateway.** Metro is configured with
 *     `sharedPackages: ["@context/shared"]`, so this package is the sanctioned
 *     way anything reaches the app's bundle, and the console's editor needs
 *     this engine to draw a wikilink as a link.
 *
 * The control plane then takes *this* copy rather than the gateway's, which is
 * a choice and worth saying: it puts the two halves of the app — a rename made
 * through the console, and a link rendered by the console — provably on one
 * engine.
 *
 * The repository's answer to a rule with a copy on each side of a boundary is
 * not a comment asking for care. It is a test that runs both over one corpus
 * and fails when they disagree: `apps/convex/__tests__/linkParity.test.ts`,
 * the same shape as `consoleVisibility.test.ts` pinning the console's tier
 * logic against `scopeForRole`.
 *
 * Everything below is a port, not a redesign. **Read the gateway's file for the
 * reasoning** — why the three target styles are preserved rather than
 * normalised, why a bare link is only rewritten when one note answers to the
 * name, why code is masked first, and why a relative link is recomputed rather
 * than substituted. Repeating it here would give the argument two copies too,
 * and they would drift the way the code would.
 */

/** Where a link sits in a note, and what it points at. */
export interface Link {
  kind: "wiki" | "inline";
  /**
   * Is this an embed (`![[note]]`, `![alt](note.md)`) rather than a plain link?
   *
   * The parser has always known — the `!` is group 1 of the wikilink pattern —
   * and used to throw it away, because a rewrite replaces the target and never
   * the marker. It is kept now because a reader has to distinguish them: an
   * embed is what puts a drawing or an image *inside* the note it is read from,
   * so "what does this note contain" cannot be answered without it.
   */
  embed: boolean;
  /** The raw target as written, alias and label already stripped. */
  target: string;
  /** The span of the target itself, so a rewrite replaces only the path. */
  start: number;
  end: number;
}

/** The three shapes a target can be written in. */
export type LinkStyle = "relative" | "rooted" | "bare";

export interface RewriteOptions {
  /** Where the referring note was when its links were written. */
  fromPath: string;
  /** Where the referring note is now — the same string if it did not move. */
  toPath: string;
  /** Every moved note, old path to new. */
  renames: ReadonlyMap<string, string>;
  /** Basename to every path carrying it, for bare links. See `indexByName`. */
  byName?: ReadonlyMap<string, string[]>;
  /** Every note's name after the move: a link to a note now at the top level is checked against it (`topLevelPath`). */
  names?: ReadonlyMap<string, string[]>;
  /**
   * Set for a move an AI client made. `relative` is what becomes of a relative link: left as written, or rewritten as a
   * path from the root. `names` is every note's name after the move: a link is only written if it opens its note there.
   */
  inbound?: { relative: "keep" | "rooted"; names: ReadonlyMap<string, string[]> };
}

/* ------------------------------- scanning -------------------------------- */

/**
 * The spans of `text` that are code, and therefore not links.
 *
 * Fenced blocks first (``` and ~~~, any length ≥ 3, closed by a fence of the
 * same character and at least the same length, or by the end of the document),
 * then inline spans on the lines that are left. Both are CommonMark's rules
 * reduced to what a Markdown note in a bucket actually uses — this is not a
 * parser, and it does not need to be: over-masking costs one un-rewritten link,
 * and the failure it exists to prevent is corrupting somebody's code sample.
 *
 * Written out rather than left to a regex for the reason the gateway's copy
 * gives at length: the inline span and the membership test were both quadratic
 * in the length of a note, and nothing caps the text that arrives here. This
 * copy runs in the console's editor, in the viewer's own browser, where the
 * cost was a frozen tab. `apps/convex/__tests__/linkParity.test.ts` holds the
 * two copies to one corpus, and `apps/mcp/test/linkScanCost.test.mjs` holds
 * the gateway's to the regexes these replaced.
 */
export function codeRanges(text: string): [number, number][] {
  const ranges: [number, number][] = [];
  let offset = 0;
  let fence: { char: string; length: number; start: number } | null = null;

  for (const line of text.split("\n")) {
    const opener = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
    if (fence === null) {
      if (opener) {
        fence = { char: opener[1][0], length: opener[1].length, start: offset };
      }
    } else if (
      opener &&
      opener[1][0] === fence.char &&
      opener[1].length >= fence.length
    ) {
      ranges.push([fence.start, offset + line.length]);
      fence = null;
    }
    offset += line.length + 1;
  }
  // An unterminated fence runs to the end of the document, which is what every
  // Markdown renderer does with one and what makes a half-written note safe.
  if (fence !== null) ranges.push([fence.start, text.length]);

  // Inline spans, outside the fenced ranges. An opening run of `k` backticks
  // closes at the first position after it carrying `k` or more, and `k` counts
  // down from the whole run's length.
  const runs = backtickRuns(text);
  if (runs.length > 0) {
    const longestAfter: number[] = new Array(runs.length);
    let longest = 0;
    for (let r = runs.length - 1; r >= 0; r -= 1) {
      longest = Math.max(longest, runs[r].length);
      longestAfter[r] = longest;
    }
    // A snapshot, so the spans pushed below cannot move this cursor.
    const fenced = within(ranges.slice());
    let at = 0; // the run holding the position being tried
    let position = runs[0].start;
    while (at < runs.length) {
      if (position >= runs[at].start + runs[at].length) {
        at += 1;
        if (at === runs.length) break;
        position = runs[at].start;
        continue;
      }
      const span = closingSpan(runs, at, position, longestAfter);
      if (span === null) {
        position += 1;
        continue;
      }
      if (!fenced(position)) ranges.push([position, span.end]);
      // Where the regex's lastIndex would land: past the whole match.
      position = span.end;
      while (at < runs.length && position >= runs[at].start + runs[at].length) at += 1;
      if (at === runs.length) break;
      if (position < runs[at].start) position = runs[at].start;
    }
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

interface BacktickRun {
  start: number;
  length: number;
}

/** The maximal runs of backticks in `text`, in order. */
function backtickRuns(text: string): BacktickRun[] {
  const runs: BacktickRun[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== "`") continue;
    const start = i;
    while (i < text.length && text[i] === "`") i += 1;
    runs.push({ start, length: i - start });
    i -= 1;
  }
  return runs;
}

/**
 * The span an inline code opener at `position` closes, or `null`.
 *
 * `at` is the run holding `position`. The opener is the backticks from
 * `position` to the end of that run, and shorter openers are tried after
 * longer ones, which is what `(`+)` backtracking did.
 */
function closingSpan(
  runs: readonly BacktickRun[],
  at: number,
  position: number,
  longestAfter: readonly number[],
): { end: number } | null {
  const available = runs[at].start + runs[at].length - position;
  for (let k = available; k >= 1; k -= 1) {
    const after = position + k;
    // Inside the opener's own run first: what is left of it can close the span.
    const leftHere = runs[at].start + runs[at].length - after;
    if (leftHere >= k) return { end: after + k };
    if (at + 1 < runs.length && longestAfter[at + 1] >= k) {
      for (let r = at + 1; r < runs.length; r += 1) {
        if (runs[r].length >= k) return { end: runs[r].start + k };
      }
    }
  }
  return null;
}

/**
 * `index => is it inside one of `ranges``, for indices asked in increasing
 * order. Ranges are sorted by start but may overlap — an inline span can begin
 * before a fence opener and end after it — so this carries the furthest end
 * seen rather than comparing against one range.
 */
function within(ranges: readonly [number, number][]): (index: number) => boolean {
  let next = 0;
  let furthest = -1;
  return (index: number) => {
    while (next < ranges.length && ranges[next][0] <= index) {
      furthest = Math.max(furthest, ranges[next][1]);
      next += 1;
    }
    return index < furthest;
  };
}

/**
 * Every link in `text`, in document order, with the span of its *target*.
 *
 * The span is the target and not the whole link, so a rewrite replaces a path
 * and leaves the label, the alias, the embed marker and the anchor exactly as
 * the person wrote them.
 */
export function parseLinks(text: string): Link[] {
  const skip = codeRanges(text);
  const found: Link[] = [];

  const wikiInCode = within(skip);
  for (const link of wikilinkMatches(text)) {
    if (wikiInCode(link.index)) continue;
    const inner = link.inner;
    const bar = inner.indexOf("|");
    const target = bar === -1 ? inner : inner.slice(0, bar);
    // `[[` plus the embed marker's width.
    const start = link.index + (link.bang ? 1 : 0) + 2;
    found.push({ kind: "wiki", embed: link.bang, target, start, end: start + target.length });
  }

  const inlineInCode = within(skip);
  for (const link of inlineMatches(text)) {
    if (inlineInCode(link.index)) continue;
    const raw = link.raw;
    const bracketed = raw.startsWith("<") && raw.endsWith(">");
    const target = bracketed ? raw.slice(1, -1) : raw;
    const start = link.index + link.label.length + 3 + (bracketed ? 1 : 0);
    found.push({
      kind: "inline",
      embed: link.index > 0 && text[link.index - 1] === "!",
      target,
      start,
      end: start + target.length,
    });
  }

  return found.sort((a, b) => a.start - b.start);
}

/**
 * The wikilinks in `text`, in order, as `/(!?)\[\[([^\]\n]+)\]\]/g` matched
 * them.
 *
 * `[^\]\n]+` can only end where the first `]` or newline at or after the
 * brackets is, because a shorter run would need `]]` to start before it. So the
 * whole match is decided by that one position, which a cursor walking forward
 * with the candidates finds in one pass over the note — where the regex
 * rescanned to the end of the line from every `[[`, and `[[` repeated is a
 * `[[` at every other character.
 */
function* wikilinkMatches(
  text: string,
): Generator<{ index: number; bang: boolean; inner: string }> {
  let from = 0;
  let stop = 0; // the first `]` or newline at or after `stop`, kept moving
  for (;;) {
    const open = text.indexOf("[[", from);
    if (open === -1) return;
    const inner = open + 2;
    if (stop < inner) stop = inner;
    while (stop < text.length && text[stop] !== "]" && text[stop] !== "\n") stop += 1;
    if (stop > inner && text[stop] === "]" && text[stop + 1] === "]") {
      // `(!?)` takes the `!` only when it has not already been consumed, which
      // is what the regex's lastIndex decided and `open > from` decides here.
      const bang = open > from && text[open - 1] === "!";
      yield { index: bang ? open - 1 : open, bang, inner: text.slice(inner, stop) };
      from = stop + 2;
    } else {
      from = open + 1;
    }
  }
}

/**
 * The inline links in `text`, in order, as
 * `/\[([^\]\n]*)\]\((<[^>\n]*>|[^\s()]*)\s*(?:"[^"\n]*"|'[^'\n]*')?\)/g`
 * matched them.
 *
 * Only the label's `[^\]\n]*` is replaced by a cursor: it is the quadratic
 * half, scanning to the end of the line from every `[`. The tail keeps the
 * pattern it always had, anchored at the `(`, and backtracks no further than
 * the one run it is looking at.
 */
function* inlineMatches(
  text: string,
): Generator<{ index: number; label: string; raw: string }> {
  /*
    The target, an optional title and the closing paren. The target is either
    `<…>` or a run with no whitespace and no closing paren. Deliberately not a
    balanced-paren matcher: a target containing `)` has to be written `<…>` to
    be a link at all in most renderers, and pretending otherwise is how a
    rewriter eats the rest of a paragraph.

    Built per call, so a partly-consumed generator cannot clobber another's
    `lastIndex`.
  */
  const tailAt = /\((<[^>\n]*>|[^\s()]*)\s*(?:"[^"\n]*"|'[^'\n]*')?\)/y;
  let from = 0;
  let stop = 0;
  for (;;) {
    const open = text.indexOf("[", from);
    if (open === -1) return;
    const label = open + 1;
    if (stop < label) stop = label;
    while (stop < text.length && text[stop] !== "]" && text[stop] !== "\n") stop += 1;
    if (text[stop] === "]" && text[stop + 1] === "(") {
      tailAt.lastIndex = stop + 1;
      const tail = tailAt.exec(text);
      if (tail !== null) {
        yield { index: open, label: text.slice(label, stop), raw: tail[1] };
        from = tailAt.lastIndex;
        continue;
      }
    }
    from = open + 1;
  }
}

/* ------------------------------ resolution ------------------------------- */

/** A scheme, a protocol-relative URL, or a mail address: not ours to touch. */
function isExternal(target: string): boolean {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith("//");
}

/**
 * Split a target into the part that names a file and the part that does not.
 *
 * `note#heading`, `note#^block-id`. The anchor is carried through a rewrite
 * untouched: where somebody was pointing *inside* a note is not something a
 * move knows anything about.
 */
function splitAnchor(target: string): { file: string; anchor: string } {
  const hash = target.indexOf("#");
  if (hash === -1) return { file: target, anchor: "" };
  return { file: target.slice(0, hash), anchor: target.slice(hash) };
}

/**
 * The place inside a note a link points at — `heading` from `note#heading` —
 * decoded, or `""` for none. `splitAnchor`'s answer, so what a reader follows
 * and what a rewrite carries are one reading of the target.
 */
export function linkAnchor(target: string): string {
  return safeDecode(splitAnchor(target).anchor.slice(1)).trim();
}

/** `a/b/c.md` → `a/b`; a note at the root → `""`. */
export function dirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/**
 * Apply `.` and `..` to a path, or answer `null` if it escapes the bucket.
 *
 * Escaping is refused rather than clamped. A link that walks above the root
 * does not resolve to anything, and turning it into a root-relative path would
 * invent a target the person never wrote — which, in a module that then goes on
 * to *write files*, is the difference between a broken link and a wrong one.
 */
export function normalizeSegments(segments: readonly string[]): string[] | null {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length === 0) return null;
      out.pop();
      continue;
    }
    out.push(segment);
  }
  return out;
}

/** The three shapes described in the module comment. */
export function styleOf(file: string): LinkStyle {
  if (file.startsWith("./") || file.startsWith("../")) return "relative";
  return file.includes("/") ? "rooted" : "bare";
}

/**
 * The note a link points at, or `null` for anything this module will not touch.
 *
 * `byName` maps a note's basename (without `.md`) to every path carrying it,
 * and is only consulted for a bare target. Several notes carrying the name
 * resolve to the nearest one (`nearestNamed`); a tie is a guess and resolves to
 * nothing. `strict` keeps the older rule, exactly one note or nothing, for
 * rewriting links on a move (see the module comment).
 */
export function resolveLink(
  link: Pick<Link, "kind" | "target">,
  fromPath: string,
  byName?: ReadonlyMap<string, string[]>,
  options: { strict?: boolean } = {},
): string | null {
  const target = link.target.trim();
  if (target === "" || target.startsWith("#") || isExternal(target)) return null;

  const { file } = splitAnchor(target);
  if (file === "") return null;

  const decoded = link.kind === "inline" ? safeDecode(file) : file;
  const style = styleOf(decoded);

  if (style === "bare") {
    const name = decoded.replace(/\.md$/, "");
    const candidates = byName?.get(name) ?? looselyNamed(byName, name);
    if (candidates === undefined || candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0]!;
    return options.strict === true ? null : nearestNamed(candidates, fromPath);
  }

  const base = style === "relative" ? dirOf(fromPath).split("/") : [];
  const segments = normalizeSegments([...base, ...decoded.split("/")]);
  if (segments === null || segments.length === 0) return null;

  const path = segments.join("/");
  /*
    A wikilink omits the extension; an inline link usually carries it. Anything
    already carrying a *different* extension is an attachment — an image, a PDF
    — and is resolved as written rather than having `.md` bolted onto it.
  */
  if (path.endsWith(".md")) return path;
  return /\.[a-z0-9]{1,8}$/i.test(path) ? path : `${path}.md`;
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/* ---------------------------- re-expression ------------------------------ */

/** The path from one folder to another note, as `../../x/y.md`. */
export function relativePath(fromDir: string, toPath: string): string {
  const from = fromDir === "" ? [] : fromDir.split("/");
  const to = toPath.split("/");
  let shared = 0;
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) {
    shared += 1;
  }
  const up = new Array(from.length - shared).fill("..");
  const down = to.slice(shared);
  return [...up, ...down].join("/");
}

/**
 * Write `targetPath` the way the original link was written.
 *
 * Style is preserved, the `.md` is dropped for a wikilink and kept for an
 * inline one, and an inline target that would otherwise need quoting is
 * percent-encoded.
 *
 * `referrerPath` is where the referring note is **now**, which is what a
 * relative link has to be measured from after a folder move.
 */
export function expressLink(
  link: Pick<Link, "kind" | "target">,
  referrerPath: string,
  targetPath: string,
): string {
  const { file: original, anchor } = splitAnchor(link.target.trim());
  const written = link.kind === "inline" ? safeDecode(original) : original;
  const style = styleOf(written);

  let file: string;
  if (style === "bare") {
    file = targetPath.slice(targetPath.lastIndexOf("/") + 1);
  } else if (style === "rooted") {
    // `/index.md` keeps its slash: without it a top-level note's path is a bare name, which another note can carry.
    file = written.startsWith("/") ? `/${targetPath}` : targetPath;
  } else {
    const relative = relativePath(dirOf(referrerPath), targetPath);
    /*
      Two notes in the same folder produce a bare relative path, which would
      read as a *bare* link on the way back in and resolve by name instead of by
      position, and one in a folder beside it (`sub/a.md`) would read as a path
      from the root. `./` is what keeps that round trip honest.
    */
    file = relative.startsWith("../") ? relative : `./${relative}`;
  }

  if (link.kind === "wiki") return `${file.replace(/\.md$/, "")}${anchor}`;
  return `${encodeTarget(file)}${anchor}`;
}

/**
 * Percent-encode the characters that would end an inline link early or be read back as something else.
 *
 * Not `encodeURIComponent`, which would eat the slashes that make it a path.
 * Spaces of any kind, parentheses and angle brackets break the grammar; a `#`
 * in a name would start an anchor, and a `%` would be decoded. `file` is a path, never
 * text already encoded, so nothing is encoded twice.
 */
function encodeTarget(file: string): string {
  // `encodeURIComponent` leaves parentheses as they are.
  return file.replace(/[%#\s()<>]/g, (character: string) => (character === "(" ? "%28" : character === ")" ? "%29" : encodeURIComponent(character)));
}

/* -------------------------------- rewrite -------------------------------- */

/**
 * Rewrite every link in one note so it still points where it pointed.
 *
 * `fromPath` is where the note was when its links were written and `toPath` is
 * where it is now — the same string for a note that did not itself move.
 * **Both are needed even when they are equal**, and when they differ this is
 * the whole job: a note carried along by a folder move keeps every link it had,
 * and every relative one of them now needs a different number of `../`.
 *
 * `renames` maps a moved note's old path to its new one. A link resolving to a
 * path that is not in it is still re-expressed when the *referrer* moved, and
 * otherwise left byte-identical.
 *
 * Returns `null` when nothing changed, so a caller can skip the write rather
 * than stamp a new etag and a `.history/` entry on an unchanged file — and
 * otherwise the new text with the number of targets it moved, because the count
 * is what a move reports back and deriving it by diffing afterwards would be a
 * second, disagreeing implementation of "what changed".
 */
export function rewriteLinks(
  text: string,
  { fromPath, toPath, renames, byName, names, inbound }: RewriteOptions,
): { text: string; changed: number } | null {
  const links = parseLinks(text);
  if (links.length === 0) return null;

  let out = "";
  let cursor = 0;
  let changed = 0;

  for (const link of links) {
    const resolved = resolveLink(link, fromPath, byName, { strict: true });
    if (resolved === null) continue;
    const isRelative = inbound !== undefined && styleOf(splitAnchor(link.target.trim()).file) === "relative";
    if (isRelative && inbound.relative === "keep") continue;
    const destination = renames.get(resolved) ?? resolved;
    // The referrer stayed put and the target stayed put: nothing to say.
    if (destination === resolved && fromPath === toPath) continue;
    /*
      A bare name resolves by name wherever the referrer lives, so a target
      that stayed put needs nothing however far the referrer moved — and
      re-expressing it would rewrite `[[Eve]]` to `[[eve]]`, the file's own
      spelling, which is a change nobody asked for. See `looselyNamed`.
    */
    if (destination === resolved && link.kind === "wiki" && styleOf(splitAnchor(link.target.trim()).file) === "bare") continue;

    // A note at the root has no path to write but its bare name, which says less than the link did.
    if (isRelative && !destination.includes("/")) continue;
    const rooted = { ...link, target: `root/path${splitAnchor(link.target.trim()).anchor}` };
    let replacement = expressLink(isRelative ? rooted : link, toPath, destination);
    if (inbound === undefined && names !== undefined) replacement = topLevelPath(link, replacement, toPath, destination, names) ?? replacement;
    if (replacement === link.target) continue;
    if (inbound !== undefined && !readsBackAs(link.kind, replacement, toPath, destination, inbound.names)) {
      // A bare name another note has too could open that one, so the link says the path from the root instead. Some
      // names cannot be written there either: `Q1: plans/a.md` reads as a web address, and a wikilink has no way to
      // say `#`, `|` or `]`. Then the link keeps its text.
      replacement = expressLink(rooted, toPath, destination);
      if (!readsBackAs(link.kind, replacement, toPath, destination, inbound.names)) continue;
    }

    out += text.slice(cursor, link.start) + replacement;
    cursor = link.end;
    changed += 1;
  }

  return changed === 0 ? null : { text: out + text.slice(cursor), changed };
}

/** Whether `target`, written into the note at `fromPath`, is read back as a link to `path` and could mean no other note. */
function readsBackAs(
  kind: Link["kind"],
  target: string,
  fromPath: string,
  path: string,
  names: ReadonlyMap<string, string[]>,
): boolean {
  const again = parseLinks(kind === "wiki" ? `[[${target}]]` : `[x](${target})`)[0];
  return again !== undefined && again.target === target && resolveLink(again, fromPath, names, { strict: true }) === path;
}

/**
 * How a link written `folder/note` names its note once that is at the top level and the bare name could mean another
 * note. A wikilink says `/note`. An inline link says it from the note it is in, because a website reads `/note.md` as
 * the address of a page. `null` for any other link, and where the bare name can only mean this note.
 */
function topLevelPath(
  link: Link,
  bare: string,
  fromPath: string,
  path: string,
  names: ReadonlyMap<string, string[]>,
): string | null {
  const target = link.target.trim();
  if (path.includes("/") || target.startsWith("/") || styleOf(splitAnchor(target).file) !== "rooted") return null;
  if (readsBackAs(link.kind, bare, fromPath, path, names)) return null;
  const written = expressLink({ ...link, target: `${link.kind === "wiki" ? "/" : "./"}note${splitAnchor(target).anchor}` }, fromPath, path);
  return readsBackAs(link.kind, written, fromPath, path, names) ? written : null;
}

/**
 * The notes a bare name matches when no basename matches it exactly: the same
 * name with case, spaces and underscores set aside, so `[[Eve]]` finds
 * `people/eve.md` and `[[Love Thy Neighbor]]` finds `love-thy-neighbor.md`.
 *
 * Only a fallback. An exact basename always wins, and a loose match still has
 * to be the only one, by the same rule as an exact name: two candidates are a
 * guess, and a guess is not a link. Reported 2026-10-11 as a `[[Eve]]` that was
 * drawn as a link and opened nothing, because the note on disk was `eve.md`.
 */
function looselyNamed(
  byName: ReadonlyMap<string, string[]> | undefined,
  name: string,
): string[] | undefined {
  if (byName === undefined) return undefined;
  const wanted = looseName(name);
  if (wanted === "") return undefined;
  const found: string[] = [];
  for (const [candidate, paths] of byName) {
    if (looseName(candidate) === wanted) found.push(...paths);
  }
  return found.length === 0 ? undefined : found;
}

/**
 * Of several notes carrying one name, the one nearest the note linking: the
 * one in its own folder, else the one whose folder shares the most of its
 * path, and `null` when two are equally near. So `[[task-lyrics]]` in
 * `1-projects/nnenna/overview.md` opens `1-projects/nnenna/task-lyrics.md`
 * even though every project has a `task-lyrics.md`, while two sibling
 * projects' copies seen from `1-projects/` stay a guess (decided by the owner,
 * 2026-10-20). The graph (`namedTarget`) and the search index already read a
 * bare name beside the note first. The twin of `nearestNamed` in
 * `apps/mcp/src/links.js`.
 */
function nearestNamed(candidates: readonly string[], fromPath: string): string | null {
  const from = dirOf(fromPath).split("/").filter((segment) => segment !== "");
  let best: string | null = null;
  let bestScore = -1;
  let tied = false;
  for (const candidate of candidates) {
    const folder = dirOf(candidate).split("/").filter((segment) => segment !== "");
    let shared = 0;
    while (shared < from.length && shared < folder.length && from[shared] === folder[shared]) shared += 1;
    // Sharing the whole of the linking note's folder and no more is its own folder.
    const score = shared === from.length && folder.length === from.length ? Number.MAX_SAFE_INTEGER : shared;
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
      tied = false;
    } else if (score === bestScore) {
      tied = true;
    }
  }
  return tied ? null : best;
}

/** A name with case, spaces, underscores and hyphens set aside: two names equal here are one name to a link. */
export function looseName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s_-]+/g, "-");
}

/**
 * Basename → every path carrying it, for resolving bare links.
 *
 * Built once per operation over the note keys the caller can see, and handed to
 * every `rewriteLinks` call: a name that is ambiguous is ambiguous for the whole
 * bucket, not per note.
 */
export function indexByName(paths: readonly string[]): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const path of paths) {
    const name = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "");
    const existing = byName.get(name);
    if (existing) existing.push(path);
    else byName.set(name, [path]);
  }
  return byName;
}
