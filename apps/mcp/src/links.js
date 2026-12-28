/**
 * Links between notes, and how they survive a move.
 *
 * ## The rule this exists for
 *
 * **A reference follows what it points at.** Renaming or moving a note rewrites
 * every link to it, everywhere the caller can see, by default and without being
 * asked. A workspace whose links rot the first time somebody tidies a folder is a
 * workspace people stop tidying; every note in it is also an Obsidian note, where
 * this is the behaviour people already have.
 *
 * Nothing here talks to a store. It is text in, text out, so the interesting
 * part — resolution and re-expression — is testable without a bucket, and the
 * part that writes (`rewriteReferences` in `index.js`) has nothing in it but
 * the walk.
 *
 * ## What counts as a link
 *
 * Two forms, because those are the two a Context bucket actually contains:
 *
 *   - `[[folder/note]]`, `[[note|alias]]`, `[[note#heading]]`, `![[note]]` —
 *     Obsidian's wikilinks, which is what every agent writing into these
 *     buckets emits.
 *   - `[label](folder/note.md)` — CommonMark inline links, which is what
 *     everything else emits.
 *
 * Reference definitions (`[id]: target`) are deliberately not handled. They are
 * absent from these buckets, and a rewriter that half-understands a form is
 * worse than one that leaves it alone: the unhandled half goes stale silently
 * while the handled half looks maintained.
 *
 * **Code is not rewritten.** A fenced block or a code span containing
 * `[[example]]` is documentation *about* a link, and rewriting it corrupts an
 * example — this repository's own notes are full of them. `codeRanges` masks
 * both before anything else runs.
 *
 * ## Three shapes of target, and each is re-expressed as it was written
 *
 *   - **relative** — `../../2-products/x/overview`, resolved against the
 *     referring note's own folder. This is the shape the workspace's notes use,
 *     and the one in the bug report that started this.
 *   - **rooted** — `1-projects/x/overview`, resolved from the bucket root.
 *   - **bare** — `overview`, resolved by name across the bucket.
 *
 * A link written relative stays relative, and a link written rooted stays
 * rooted, because the alternative is a move that silently reformats notes it
 * was not asked to touch — a diff nobody asked for, in a file the customer also
 * opens in Obsidian and syncs to their own machine. **Relative is also the
 * shape that has to be recomputed rather than substituted**: when a folder
 * moves, a link *inside* it that points *outside* it has a different number of
 * `../` from its new home, and a rewriter that only swapped paths would leave
 * every one of them broken while reporting success.
 *
 * ## A bare link is rewritten only when it is unambiguous
 *
 * `[[overview]]` in a bucket with nine `overview.md` files resolves by a rule
 * (Obsidian's shortest-path-wins) that this module does not implement and must
 * not guess at. So a bare link is rewritten only when exactly one note in the
 * bucket carries that name and it is the one that moved. Otherwise it is left
 * exactly as written: a link that still resolves the way it always did beats a
 * link this code decided the meaning of.
 */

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
 * ## Why this is written out rather than left to a regex
 *
 * The inline span used to be `/(`+)(?:[^`]|(?!\1)`)*?\1/g`, and the membership
 * test below used to be `ranges.some`. Both are **quadratic**: an unclosed
 * backtick run makes the regex rescan from every position in it, and `some`
 * walks the whole list once per span. Nothing caps the text that arrives here
 * — reading a note, rewriting links on a move and serving a website page all
 * hand over a whole one, and content reaches a workspace from outside it
 * through ingestion — so 64 KB of backticks was seconds of CPU and 128 KB was
 * tens of seconds. `test/linkScanCost.test.mjs` holds both halves of the fix:
 * the cost bound, and a differential fuzz against the regexes this replaced,
 * because a faster scanner that masks something else would corrupt notes.
 *
 * The rule it implements is the regex's, stated plainly: an opening run of `k`
 * backticks closes at the first position after it carrying `k` or more
 * backticks, and `k` counts down from the whole run's length — the first `k`
 * that can close is the one that does.
 */
export function codeRanges(text) {
  const ranges = [];
  let fence = null; // { char, length, start }

  // Only lines that hold a fence's characters are looked at: a note of 4 MB has a hundred thousand others.
  for (const [offset, line] of linesWithFence(text)) {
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
  }
  // An unterminated fence runs to the end of the document, which is what every
  // Markdown renderer does with one and what makes a half-written note safe.
  if (fence !== null) ranges.push([fence.start, text.length]);

  // Inline spans, outside the fenced ranges.
  const runs = backtickRuns(text);
  if (runs.length > 0) {
    // The longest run at or after each one, so "can a run of k close?" is a
    // comparison rather than a search.
    const longestAfter = new Array(runs.length);
    let longest = 0;
    for (let r = runs.length - 1; r >= 0; r -= 1) {
      longest = Math.max(longest, runs[r].length);
      longestAfter[r] = longest;
    }
    // The fenced ranges as they stand, so the spans pushed below cannot move
    // this cursor. They never contain a later span's start anyway — the spans
    // do not overlap — but a snapshot says so rather than relying on it.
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

/** Every line holding three backticks or tildes in a row, with where it starts. */
function* linesWithFence(text) {
  let ticks = text.indexOf("```");
  let tildes = text.indexOf("~~~");
  while (ticks !== -1 || tildes !== -1) {
    const next = ticks === -1 ? tildes : tildes === -1 ? ticks : Math.min(ticks, tildes);
    const start = text.lastIndexOf("\n", next) + 1;
    const newline = text.indexOf("\n", next);
    const end = newline === -1 ? text.length : newline;
    yield [start, text.slice(start, end)];
    if (ticks !== -1 && ticks < end) ticks = text.indexOf("```", end);
    if (tildes !== -1 && tildes < end) tildes = text.indexOf("~~~", end);
  }
}

/** The maximal runs of backticks in `text`, in order. */
function backtickRuns(text) {
  const runs = [];
  for (let i = text.indexOf("`"); i !== -1; i = text.indexOf("`", i)) {
    const start = i;
    while (i < text.length && text[i] === "`") i += 1;
    runs.push({ start, length: i - start });
  }
  return runs;
}

/**
 * The span an inline code opener at `position` closes, or `null`.
 *
 * `at` is the run holding `position`. The opener is the backticks from
 * `position` to the end of that run, and shorter openers are tried after
 * longer ones, which is what `(`+)` backtracking does.
 */
function closingSpan(runs, at, position, longestAfter) {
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
function within(ranges) {
  let next = 0;
  let furthest = -1;
  return (index) => {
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
 *
 * `embed` is the `!` the parser has always matched and used to discard. A
 * rewrite has no use for it — it replaces the target and never the marker — but
 * a *reader* does: an embed puts a drawing or an image inside the note it is
 * read from, so "what does this note contain" cannot be answered without it.
 * Its twin in `packages/shared/src/links.ts` carries the same field; the parity
 * test compares the parse structurally and would fail on one and not the other.
 */
export function parseLinks(text) {
  const skip = codeRanges(text);
  const found = [];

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

/** True when only parsed link targets changed, with every other byte intact. */
export function onlyLinkTargetsChanged(before, after) {
  if (before === after) return false;
  const stripped = (text) => {
    let result = "";
    let cursor = 0;
    for (const link of parseLinks(text)) {
      result += text.slice(cursor, link.start) + "\u0000";
      cursor = link.end;
    }
    return result + text.slice(cursor);
  };
  return stripped(before) === stripped(after);
}

/**
 * The wikilinks in `text`, in order, as `/(!?)\[\[([^\]\n]+)\]\]/g`
 * matched them.
 *
 * `[^\]\n]+` can only end where the first `]` or newline at or after the
 * brackets is, because a shorter run would need `]]` to start before it. So the
 * whole match is decided by that one position, which a cursor walking forward
 * with the candidates finds in one pass over the note — where the regex rescanned
 * to the end of the line from every `[[`, and `[[` repeated is a `[[` at every
 * other character. See `codeRanges` above for why that mattered.
 */
function* wikilinkMatches(text) {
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
function* inlineMatches(text) {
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
function isExternal(target) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target) || target.startsWith("//");
}

/**
 * Split a target into the part that names a file and the part that does not.
 *
 * `note#heading`, `note#^block-id`. The anchor is carried through a rewrite
 * untouched: where somebody was pointing *inside* a note is not something a
 * move knows anything about.
 */
function splitAnchor(target) {
  const hash = target.indexOf("#");
  if (hash === -1) return { file: target, anchor: "" };
  return { file: target.slice(0, hash), anchor: target.slice(hash) };
}

/** `a/b/c.md` → `a/b`; a note at the root → `""`. */
export function dirOf(path) {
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
export function normalizeSegments(segments) {
  const out = [];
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
export function styleOf(file) {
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
export function resolveLink(link, fromPath, byName, options = {}) {
  const target = linkTargetOf(link, fromPath);
  if (target === null) return null;
  if (target.kind === "path") return target.path;
  let candidates = byName?.get(target.name) ?? looselyNamed(byName, target.name);
  // An old page name (`lunch.page`, `lunch.page.md`) whose page became a note: when the archived copy is hidden
  // from this reader, no candidate answers the page name; look for the note the page became instead.
  if ((candidates === undefined || candidates === null || candidates.length === 0) && /\.page$/i.test(target.name)) {
    const plain = target.name.replace(/\.page$/i, "");
    candidates = byName?.get(plain) ?? looselyNamed(byName, plain);
  }
  if (candidates === undefined || candidates === null || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  return options.strict === true ? null : nearestNamed(candidates, fromPath);
}

/**
 * Of several notes carrying one name, the one nearest the note linking: the
 * one in its own folder, else the one whose folder shares the most of its
 * path, and `null` when two are equally near (decided by the owner,
 * 2026-10-20). The twin of `nearestNamed` in `packages/shared/src/links.ts`.
 */
function nearestNamed(candidates, fromPath) {
  const from = dirOf(fromPath).split("/").filter((segment) => segment !== "");
  let best = null;
  let bestScore = -1;
  let tied = false;
  for (const candidate of candidates) {
    const folder = dirOf(candidate).split("/").filter((segment) => segment !== "");
    let shared = 0;
    while (shared < from.length && shared < folder.length && from[shared] === folder[shared]) shared += 1;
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

/**
 * The notes a bare name matches when no basename matches it exactly: the same
 * name with case, spaces and underscores set aside, so `[[Eve]]` finds
 * `people/eve.md`. Only a fallback, and still only when one note answers. The
 * twin of `looselyNamed` in `packages/shared/src/links.ts`; `linkParity.test.ts`
 * holds the two together.
 */
function looselyNamed(byName, name) {
  if (byName === undefined || byName === null) return undefined;
  const wanted = looseName(name);
  if (wanted === "") return undefined;
  const found = [];
  for (const [candidate, paths] of byName) {
    if (looseName(candidate) === wanted) found.push(...paths);
  }
  return found.length === 0 ? undefined : found;
}

function looseName(name) {
  return name.trim().toLowerCase().replace(/[\s_-]+/g, "-");
}

/**
 * What a link names before anything is looked up: a path (`kind: "path"`),
 * or for a bare target only a name (`kind: "name"`, without `.md`), because a
 * name means a note only once the whole bucket says which one carries it.
 * `null` for anything this module will not touch.
 *
 * `resolveLink` is this plus the name lookup. The Convex tree's link facts
 * store exactly this (`linkRowsOf`, `tree/links.js`), so "which notes point
 * at X" is answered by the same parse a rewrite runs.
 */
export function linkTargetOf(link, fromPath) {
  const target = link.target.trim();
  if (target === "" || target.startsWith("#") || isExternal(target)) return null;

  const { file } = splitAnchor(target);
  if (file === "") return null;

  const decoded = link.kind === "inline" ? safeDecode(file) : file;
  const style = styleOf(decoded);

  if (style === "bare") return { kind: "name", name: decoded.replace(/\.md$/, "") };

  const base = style === "relative" ? dirOf(fromPath).split("/") : [];
  const segments = normalizeSegments([...base, ...decoded.split("/")]);
  if (segments === null || segments.length === 0) return null;

  const path = segments.join("/");
  /*
    A wikilink omits the extension; an inline link usually carries it. Anything
    already carrying a *different* extension is an attachment — an image, a PDF
    — and is resolved as written rather than having `.md` bolted onto it.
  */
  if (path.endsWith(".md")) return { kind: "path", path };
  return { kind: "path", path: /\.[a-z0-9]{1,8}$/i.test(path) ? path : `${path}.md` };
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/* ---------------------------- re-expression ------------------------------ */

/** The path from one folder to another note, as `../../x/y.md`. */
export function relativePath(fromDir, toPath) {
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
export function expressLink(link, referrerPath, targetPath) {
  const { file: original, anchor } = splitAnchor(link.target.trim());
  const written = link.kind === "inline" ? safeDecode(original) : original;
  const style = styleOf(written);

  let file;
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
function encodeTarget(file) {
  // `encodeURIComponent` leaves parentheses as they are.
  return file.replace(/[%#\s()<>]/g, (character) => (character === "(" ? "%28" : character === ")" ? "%29" : encodeURIComponent(character)));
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
 * path that is not in it is still re-expressed when the *referrer* moved.
 * An owner sweep may also pass `forwardTarget` to follow an earlier move from
 * the forwarding ledger, including a move whose link sweep was deferred.
 *
 * `allowTarget` decides whether a link MAY be pointed at its new destination.
 * A rewrite happens inside somebody else's note, which keeps its own
 * visibility, so following a move into a narrower place would write that
 * place's path where a wider audience reads it. A refused target leaves the
 * link on the path it already named: broken for everybody rather than
 * readable by the wrong people. Callers that rewrite notes they do not own
 * the audience of must pass it.
 *
 * `names` is every note's name after the move, for a link to a note now at
 * the top level (`topLevelPath`).
 *
 * Returns `null` when nothing changed, so a caller can skip the write rather
 * than stamp a new etag and a `.history/` entry on an unchanged file — and
 * otherwise the new text with the number of targets it moved, because the count
 * is what a move reports back and deriving it by diffing afterwards would be a
 * second, disagreeing implementation of "what changed".
 *
 * @param {string} text
 * @param {{ fromPath: string, toPath: string, renames: ReadonlyMap<string, string>, byName?: ReadonlyMap<string, string[]>, names?: ReadonlyMap<string, string[]>, forwardTarget?: any, allowTarget?: any }} options
 */
export function rewriteLinks(text, { fromPath, toPath, renames, byName, names = undefined, forwardTarget = undefined, allowTarget = undefined }) {
  const links = parseLinks(text);
  if (links.length === 0) return null;

  let out = "";
  let cursor = 0;
  let changed = 0;

  for (const link of links) {
    const resolved = resolveLink(link, fromPath, byName, { strict: true });
    if (resolved === null) continue;
    const moved = renames.get(resolved) ?? resolved;
    const followed = forwardTarget?.(moved) ?? moved;
    // Asked only where the link would actually move, so a referrer that merely
    // changed depth still re-expresses a target it was always allowed to name.
    const destination = followed !== resolved && allowTarget && !allowTarget(followed) ? resolved : followed;
    // The referrer stayed put and the target stayed put: nothing to say.
    if (destination === resolved && fromPath === toPath) continue;
    // A bare name resolves wherever the referrer lives: a target that stayed
    // put needs nothing, and re-expressing `[[Eve]]` would respell it `[[eve]]`.
    if (destination === resolved && link.kind === "wiki" && styleOf(splitAnchor(link.target.trim()).file) === "bare") continue;

    let replacement = expressLink(link, toPath, destination);
    if (names !== undefined) replacement = topLevelPath(link, replacement, toPath, destination, names) ?? replacement;
    if (replacement === link.target) continue;

    out += text.slice(cursor, link.start) + replacement;
    cursor = link.end;
    changed += 1;
  }

  return changed === 0 ? null : { text: out + text.slice(cursor), changed };
}

/** Whether `target`, written into the note at `fromPath`, is read back as a link to `path` and could mean no other note. */
function readsBackAs(kind, target, fromPath, path, names) {
  const again = parseLinks(kind === "wiki" ? `[[${target}]]` : `[x](${target})`)[0];
  return again !== undefined && again.target === target && resolveLink(again, fromPath, names, { strict: true }) === path;
}

/**
 * How a link written `folder/note` names its note once that is at the top level and the bare name could mean another
 * note. A wikilink says `/note`. An inline link says it from the note it is in, because a website reads `/note.md` as
 * the address of a page. `null` for any other link, and where the bare name can only mean this note.
 */
function topLevelPath(link, bare, fromPath, path, names) {
  const target = link.target.trim();
  if (path.includes("/") || target.startsWith("/") || styleOf(splitAnchor(target).file) !== "rooted") return null;
  if (readsBackAs(link.kind, bare, fromPath, path, names)) return null;
  const written = expressLink({ ...link, target: `${link.kind === "wiki" ? "/" : "./"}note${splitAnchor(target).anchor}` }, fromPath, path);
  return readsBackAs(link.kind, written, fromPath, path, names) ? written : null;
}

/**
 * The page path an archived conversion copy at `path` stands for, or `null`.
 *
 * `convert_pages` keeps each page's original at `<archive>/pages/<same path>` (`tools/convertPages.js`, `COPIES`). A
 * copy is a backup, not the note an old link meant: a bare `[[lunch.page]]` must find the page, or the note it
 * became, and never its copy under the archive. So `indexByName` keys a copy by the original page's path: a bare
 * link resolves to that old path, which the forwarding ledger sends on to the note, and a move's link repair
 * resolves a moved page to itself instead of finding two notes with its name.
 *
 * `archives` are the workspace's archive folder paths when the caller knows them; otherwise a top-level `archive` or
 * `<n>-archive` folder is recognized.
 */
export function pageCopyOriginal(path, archives = []) {
  for (const root of archives) {
    const prefix = `${root.replace(/\/+$/, "")}/pages/`;
    if (!path.startsWith(prefix)) continue;
    const original = path.slice(prefix.length);
    return /\.page\.md$/i.test(original) ? original : null;
  }
  const parts = path.split("/");
  if (parts.length < 3 || parts[1] !== "pages" || !/^(?:\d+-)?archive$/i.test(parts[0])) return null;
  const original = parts.slice(2).join("/");
  return /\.page\.md$/i.test(original) ? original : null;
}

/**
 * Basename → every path carrying it, for resolving bare links.
 *
 * Built once per operation over the note keys the caller can see, and handed to
 * every `rewriteLinks` call: a name that is ambiguous is ambiguous for the whole
 * bucket, not per note. An archived conversion copy is indexed under the page
 * path it keeps (`pageCopyOriginal`), never under the copy's own path.
 */
export function indexByName(paths, archives = []) {
  const byName = new Map();
  for (const path of paths) {
    const live = pageCopyOriginal(path, archives) ?? path;
    const name = live.slice(live.lastIndexOf("/") + 1).replace(/\.md$/, "");
    const existing = byName.get(name);
    if (existing) {
      if (!existing.includes(live)) existing.push(live);
    } else byName.set(name, [live]);
  }
  return byName;
}
