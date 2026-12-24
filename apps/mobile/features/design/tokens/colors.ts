/**
 * Design tokens for Context.
 *
 * ## Graphite and Paper
 *
 * The palettes are warm neutrals — Graphite in the dark, Paper in the light —
 * and they replace a ramp of blue-blacks whose every accent was a Tailwind
 * default (`#3B82F6` blue-500, `#34D399` emerald-400, `#FBBF24` amber-400,
 * `#F87171` red-400, `#8B5CF6` violet-500). That is worth naming as the reason
 * rather than as trivia: a palette assembled from a framework's defaults looks
 * like every other application assembled from them, and no amount of layout
 * work recovers from it. The product is plain files somebody owns, so the
 * ground is paper and graphite and the greys carry warmth rather than a cast
 * borrowed from a CSS framework.
 *
 * ## Hue is meaning here, so it is rationed
 *
 * Five hues, each with exactly one job, placed far enough apart on the wheel
 * that no two can be confused at a glance:
 *
 *   - **brand blue** (`accent`, `hint*`, `codeKey`) — here, active, yours. Never a
 *     status. It is the only hue the interface spends on itself.
 *   - **sage** (`ok*`) — synced, saved, bound.
 *   - **amber** (`warn*`, `warm`) — degraded but working.
 *   - **rust** (`crit*`) — conflict, revoked, failed.
 *   - **iris** (`shared*`, `graphColors.shared`) — somebody else's context.
 *
 * `private` — the default state of everything in this product — wears no hue
 * at all, which is why the neutral ramp has to do real work and has four steps
 * in each palette rather than two near-identical ones.
 *
 * Both palettes are a **design**, not an inversion of one another — see
 * `lightColors` for where they deliberately diverge and why. Every colour is
 * painted explicitly so nothing borrows a host background.
 *
 * Neither palette is a module-level global any more. Screens obtain one
 * through `useColors()` / `useThemedStyles()` in `./theme`; non-React code
 * takes a `Colors` as an argument. Importing a palette by name is for the
 * tokens themselves, for tests, and for nothing else — a `StyleSheet.create`
 * that closes over one is a screen that can never change appearance, and that
 * is exactly the bug this file used to guarantee.
 */
export const darkColors = {
  ground: "#100F0E",
  surface: "#191715",
  /**
   * `surface` at zero alpha, for the one thing that needs to fade *to* it.
   *
   * A gradient needs both ends, and "transparent" is not one of them: CSS
   * interpolates an unqualified `transparent` through `rgba(0,0,0,0)`, so a
   * fade from it to a light surface passes through grey and reads as a smudge
   * — the classic dirty-gradient. It is written as the surface's own channels
   * at zero rather than derived, because there is no colour arithmetic in this
   * file and adding some for one token is a worse trade than two literals a
   * test can compare.
   */
  surfaceClear: "rgba(25,23,21,0)",
  surface2: "#201E1B",
  surface3: "#2B2825",

  /**
   * The resting fill of a small control sitting on chrome.
   *
   * The design canvas gives the switcher chip, the search box and the tree's
   * "new note" button the same barely-there wash at rest, and it is the thing
   * that makes the title bar read as a row of controls rather than a row of
   * floating words. It is the ground's own ink at 5% rather than `surface2`,
   * so it works on both `chromeSurface` and `pageSurface` without either
   * having to know what is drawn on it.
   */
  chipFill: "rgba(237,232,224,0.05)",

  /**
   * Chrome's grey, which is one step quieter than a label's.
   *
   * `muted` is what a *name* is drawn in — a folder in the tree, a row in a
   * menu. This is what the furniture around it is drawn in: a chevron, an
   * eyebrow, a status segment, the ✕ on a tab. The canvas uses two greys and
   * collapsing them to one is what made the earlier chrome read as loud.
   */
  chromeMuted: "#8D857B",
  /** Quiet words lying on the window's frame: tabs at rest, the search field, the sidebar's counts. */
  frameMuted: "#8D857B",

  /** A selected row in the file tree, under its accent bar. */
  rowSelected: "#2B2825",

  /**
   * THE APPLICATION, AS DEPICTED INSIDE A PAGE THAT IS NOT IT.
   *
   * Two objects on the landing page are graphite in **both** palettes, and the
   * design canvas is explicit about it: the endpoint bar — the MCP address you
   * copy into a client — and the hero's application window are drawn dark on
   * `Landing-Hero`'s paper board as well as its dark one.
   *
   * They are *depictions of software*, quoted inside a page that is not that
   * software. A terminal is a dark thing; a screenshot of an application is a
   * screenshot, whatever the brochure around it is made of. Re-tinting either
   * to paper gives a slightly different paper, which is not a different kind of
   * thing — and is what makes an embedded window read as a section of the
   * website instead of as the product.
   *
   * Tokens rather than hexes at the call site because
   * `paletteDiscipline.test.ts` is right: a component that names a colour is a
   * component no palette can answer for, and "this one is meant to be fixed" is
   * exactly the claim that needs to live where a reviewer will find it.
   *
   * **Two objects, and the rule is about what a thing *is*.** A third fixed
   * dark box is not covered by "the other two do it"; anything genuinely part
   * of the page inverts. Argued at length in `docs/decisions/app-and-console.md`,
   * "A picture of the application does not invert with the page it sits on".
   */
  appSurface: "#201E1B",
  appInk: "#EDE8E0",
  appAccent: "#8A9BF2",
  appChip: "rgba(237,232,224,0.09)",
  appChipHover: "rgba(237,232,224,0.16)",
  appChrome: "#191715",
  appMuted: "#A79F95",
  appDim: "#8D857B",
  appBody: "#D8D2C9",
  appRowSelected: "#2B2825",
  appTeam: "#B9A3F2",
  appOk: "#82C98E",
  /*
    A window's own controls, which belong to an operating system rather than to
    this product: the three macOS drew, in a picture of a macOS window. They are
    tokens for the same reason the rest are — a component may not name a colour
    — and they are the one group here that is not this palette's at all.
  */
  appLightRed: "#FF5F57",
  appLightAmber: "#FEBC2E",
  appLightGreen: "#28C840",

  /**
   * The `team` marker in the file tree, and only that.
   *
   * Visibility is the one thing a row says about itself that is not about the
   * file, and the canvas gives it its own hue rather than another grey: down a
   * column of muted words, a second muted word is furniture, and this one is a
   * fact about who can read what. It is the same violet the constellation map
   * already uses for a shared edge (`darkGraphColors.shared`), written again
   * rather than imported — the map's palette is keyed by *relationship* and
   * this is keyed by *visibility*, and a shared import would tie two meanings
   * together that are free to move apart.
   */
  markTeam: "#B9A3F2",

  /** Hairline separators. RN has no `currentColor`, so these are literal rgba. */
  line: "rgba(237,232,224,0.07)",
  lineStrong: "rgba(237,232,224,0.14)",

  text: "#EDE8E0",
  text2: "#C3BCB2",
  muted: "#A79F95",
  /** The second hero line, deliberately dimmer than `muted`. */
  heroDim: "#7A736A",

  accent: "#8A9BF2",
  accentDim: "rgba(138,155,242,0.13)",
  accentText: "#8A9BF2",

  ok: "#82C98E",
  okText: "#A6DBAE",
  okWash: "rgba(130,201,142,0.10)",
  okBorder: "rgba(130,201,142,0.22)",

  warn: "#DFAC52",
  warnText: "#E9C47E",
  warnWash: "rgba(223,172,82,0.10)",
  warnBorder: "rgba(223,172,82,0.22)",
  /**
   * Words somebody commented on (\`files/comments/\`): the warn hue as a
   * highlighter, the convention every document editor uses, and a stronger
   * wash for the thread that is open. Deeper than \`warnWash\` because it sits
   * under running text and has to read as a mark, not as a tint.
   */
  commentWash: "rgba(223,172,82,0.20)",
  commentWashActive: "rgba(223,172,82,0.40)",
  /**
   * `==highlighted==` words in a note: a lemon marker pen. Deliberately not
   * the amber of \`commentWash\` — a highlight is the author's own emphasis
   * and a comment is somebody's thread, and one has to be told from the other
   * at a glance (the comment also carries an underline, this does not).
   */
  markWash: "rgba(255,226,64,0.26)",
  /** Paper tape behind a tag or a value (`design/components/sketch`): the warm strip the owner liked on the dark board (2026-11-04). Lighter and less olive on dark cards (Mock Verifier, #665, 2026-12-09). */
  tapeWash: "rgba(232,220,192,0.12)",

  crit: "#F08C7C",
  critText: "#F5B0A4",
  critBorder: "rgba(240,140,124,0.24)",
  critWash: "rgba(240,140,124,0.09)",
  /**
   * The status marks as the approved pages mock draws them (Sayo, Dec 9, artifact "Context pages, drawn to the
   * guide"): the amber of the waiting underline, and the solid swipe behind a blocked or failed status. Status only.
   */
  statusWarn: "#DFAC52",
  critSwipe: "#7A2E24",
  warnSwipe: "rgba(223,172,82,0.32)",

  /**
   * Iris — "somebody else's access" — `graphColors.shared`'s family, as a
   * wash and a label.
   *
   * It is the one hue in the budget that is not warm, and deliberately: a
   * context that is not yours should not sit in the same family as the paper
   * it is drawn on. Tokens rather than the two literals that used to sit in
   * `ContinuityDemo.tsx`, because a hardcoded value legible on one ground is
   * invisible on the other, and a colour with no token is a colour no palette
   * can answer for.
   */
  sharedWash: "rgba(185,163,242,0.13)",
  sharedText: "#CEBCF7",
  /**
   * The edge of that wash, for the one place the wash alone cannot carry it:
   * the pinned context's pill on the phone strip, which takes the lit pill's
   * accent ground on top of `sharedWash` when somebody is standing in it. The
   * border and the label are what go on saying whose context it is.
   *
   * Same alpha relationship the `ok`/`warn`/`crit` families use between their
   * own wash and border, so it sits in the palette rather than beside it.
   */
  sharedBorder: "rgba(185,163,242,0.30)",

  /** Inverse ink, used on the white CTA and on the "You" node in the map. */
  /**
   * The two surfaces the application frame is built from.
   *
   * The rail, the explorer and the editor were all `surface` — one value, three
   * regions — so nothing separated them and a hairline border had to be drawn
   * between each pair. That is the shape the whole redesign argues against: a
   * line doing work that a value should do, three times, down the middle of the
   * screen.
   *
   * They cannot be spelled `surface`/`surface2` at the call site, because those
   * two move in **opposite directions** in the two palettes — `surface2` is a
   * darker tint on paper and a lighter one on graphite — and the rule here is
   * that the two are always different values: on paper the chrome is a beige a
   * step darker than the page (Dev, 2026-12-22, reversing the one flat paper of
   * the Dec 9 mock), and at night the page is the window's darkest ground with
   * the chrome a step lighter (Dev2, Dec 10).
   * Naming the roles rather than the tints keeps one assignment right in both.
   */
  chromeSurface: "#191715",
  pageSurface: "#100F0E",
  /** Every page inside the console: a note, a folder, mail, activity (Dev, 2026-12-22), and the one sign-in (Dev, 2026-12-24). Other screens outside it keep `pageSurface`. */
  noteSheet: "#1C1A17",
  /** Links to notes: regular weight, no underline at rest. */
  noteLink: "#657CE6",
  /** The tile behind Claude Code's mark on a mail face (`console/faces/ClaudeFace.tsx`). */
  claudeTile: "#3A2A23",
  /** Claude Code's own mark, a touch lighter on the dark tile. */
  claudeMark: "#E0825F",
  /** The tile behind Context's own mark, the drawn hash of the app icon, on a mail face (`console/faces/ContextFace.tsx`). */
  contextTile: "#E3D9C6",
  /** Context's mark, a touch brighter on the dark page. */
  contextMark: "#3651DB",
  /** The # mark on an empty page (`features/design/components/EmptyState.tsx`): Tex blue on the dark board. */
  emptyMark: "#3550E0",
  /**
   * The fill of a card or floating control lying on a screen: Home's tiles and
   * lists, the folder card, the search capsule, the round buttons. On a pointer
   * layout it is `pageSurface`, the page lighter than the chrome it lies on.
   * A phone draws this same palette (`phoneColors.ts`).
   */
  cardSurface: "#191715",
  /**
   * A menu that opens over the page with a head of its own (the Areas seat
   * menu): the approved prototype's `.st-menu`, a white card in light and the
   * card shade in dark. Not `cardSurface`, which a phone turns gray.
   */
  menuSurface: "#201E1B",
  /** The top seat of an Areas chart: the prototype's `--rootSurface`, a step off the page. */
  rootSurface: "#2B2825",
  /**
   * The desk a cast's chat scene sets its two apps on: the chat app and
   * Context, each its own window, so neither reads as a panel of the other.
   */
  castDesk: "#0C0B0A",
  /** Behind the apps while a cast on a phone switches between them, like an iPhone's app switcher. */
  castSwitcher: "#1F1D1B",

  ink: "#100F0E",
  white: "#EDE8E0",
  /**
   * The one solid button: its fill, its label and its quiet disabled fill
   * (UI guide, 3-components). Cream with ink on dark, Tex blue with paper on
   * light; never the accent, which is for marks, not fills. Disabled is
   * neutral in both themes, never a pale accent.
   */
  primaryFill: "#EDE8E0",
  primaryLabel: "#1A1714",
  primaryDisabledFill: "#2B2825",
  primaryDisabledLabel: "#7E7A72",

  /** The near-black used for insets: code blocks, the map field, field values. */
  well: "#0A0908",

  /** Warm accent for the first floating tile's mark. */
  warm: "#DFAC52",

  hintWash: "rgba(138,155,242,0.06)",
  hintBorder: "rgba(138,155,242,0.16)",
  hintText: "#B9C3F7",
  hintStrong: "#D6DCFA",
  hereWash: "#2E45BF",
  /** The highlighter behind the pick in a row of words (`SwipeChoice`), and the pick's own ink on it. */
  pickWash: "#2E45BF",
  pickInk: "#FFFDF9",

  /** A switch that is on, and its knob. */
  switchOn: "#3550E0",
  switchKnob: "#FFFDF9",

  /** Syntax tints in the note preview. */
  codeKey: "#A3B0F5",

  /**
   * The marks of the apps a workspace connects as data sources (the data
   * sources boards): plain glyphs, not the companies' logos, each on a tile
   * of its own tint so a formula's chips say at a glance where a number
   * comes from. Context's own is the accent; a source of your own is a chip.
   */
  markGithub: "#EDE8E0",
  markGithubInk: "#1A1714",
  markCloudflare: "rgba(223,140,80,0.16)",
  markCloudflareInk: "#F0B183",
  markStripe: "rgba(160,150,240,0.16)",
  markStripeInk: "#C3BCF7",

  /* ------------------------------------------------------------------ *
   * Floating chrome.
   *
   * On a phone the controls are not a bar with a rule under it — they are
   * objects lying over the note, the way Obsidian mobile draws them. That
   * needs a surface that reads as *above* `surface` without a border to say
   * so, because a border is exactly what a floating object does not have.
   * `surface3` is the hover tint for a row inside a panel and is too close to
   * its own ground to carry an edge on its own; these two are a step further
   * out, and the shadow underneath does the rest.
   * ------------------------------------------------------------------ */
  chrome: "#262421",
  chromePressed: "#322E2A",

  /**
   * The wash over the editor while a panel is out.
   *
   * A token rather than the literal `rgba(0,0,0,.6)` that used to sit in
   * `AppFrame`, because the right answer is not the same in the two worlds. On
   * this ground a scrim has to be heavy: it is dark over dark, and anything
   * lighter fails to separate the panel from the note behind it. In a light
   * world the same value is a blackout — the note goes to near-black behind a
   * white sheet, which is a modal dialog's weight for a file tree you flick in
   * and out of a dozen times an hour. Obsidian barely tints it.
   */
  scrim: "rgba(10,9,8,0.60)",

  /**
   * The avatar for somebody with no name yet — a homepage visitor. A flat,
   * dark head and shoulders on light grey-blue, picked by the owner
   * (2026-09-28) as a picture rather than a theme colour, so both palettes
   * carry the same two values.
   */
  anonymousGround: "#CCD5D7",
  anonymousFigure: "#1F2B37",
} as const;

/**
 * The shape both palettes share.
 *
 * Deliberately `Record<keyof typeof darkColors, string>` rather than
 * `typeof darkColors`: the latter carries the dark literals, so a light
 * palette could only satisfy it by being the dark one. This form still makes
 * a missing key a compile error and an invented key an excess-property error,
 * which is the property that matters — a token that exists in one palette and
 * not the other resolves to `undefined`, and `undefined` in `backgroundColor`
 * is a transparent view rather than a crash.
 */
export type Colors = Readonly<Record<keyof typeof darkColors, string>>;

/**
 * The light palette.
 *
 * Designed against the dark one rather than derived from it. Three notes on
 * where a mechanical inversion would have been wrong:
 *
 * **The elevation stack is re-ranked, on purpose.** In the dark palette
 * `ground < surface < surface2 < surface3` ascend in lightness, because there
 * both *elevation* (a panel lifts off the page) and *interaction* (a row tints
 * under the pointer) move the same way: towards light. In a light world they
 * move in opposite directions — a raised panel goes towards white, a hovered
 * row goes towards grey — so no single lightness ranking can carry both roles.
 * The tokens are therefore placed by the job each one does, which is the
 * relationship worth preserving:
 *
 *   - `ground` is the page.
 *   - `surface` is the panel on it.
 *   - `surface2` is the faint fill: a pointer layout's toolbar, a raised card.
 *   - `surface3` is the stronger tint: a menu row under the pointer, a ghost
 *     button's fill, a neutral pill, a selected row on a phone.
 *   - `well` stays the deepest inset, as it is in the dark palette.
 *
 * **`ground` and `surface` are the same paper tone, and that is the design
 * rather than a value nobody filled in.** This palette used to ground at `#EDEDF2` with
 * `#14141A` ink so that a white panel could lift off the page without a
 * border. On a desktop that is a defensible picture and on a phone it is the
 * single thing that made the app read as grey: the note, the file tree and the
 * chrome are each the widest object on the glass, there is nothing for them to
 * lift *off*, and the grey shows through as a tint over the whole document.
 * Obsidian on iOS — which is the surface this app is measured against, and
 * which most of its users already have open — paints paper white and separates
 * regions with a shadow and a hairline instead. So do we. The hairlines
 * (`line`) and the three shadows are what carry the separation now, which is
 * why neither may be dropped as "invisible": on this ground they are the only
 * edges there are.
 *
 * **`white` and `ink` keep their roles, not their names.** `white` is the
 * primary CTA's fill and `ink` is the label on it; in the dark world that is a
 * near-white button with near-black text. Inverting the world inverts the
 * button, so here `white` is near-black and `ink` is white. The names read as
 * lies in this half of the file and the values are still right — renaming them
 * would touch every call site for no behavioural gain, so the roles are
 * documented instead.
 *
 * **Pressed states darken rather than lighten.** `chromePressed` is lighter
 * than `chrome` in the dark palette and darker than it here. Both mean the
 * same thing — more ink under the thumb — and following the dark direction
 * would have made a pressed control brighter than the white it sits on, which
 * is not a press.
 *
 * Contrast is asserted, not asserted-in-prose: see `__tests__/theme.test.ts`.
 */
export const lightColors: Colors = {
  ground: "#FFFDF9",
  surface: "#FFFDF9",
  /** `surface` at zero alpha. See the dark palette's own note. */
  surfaceClear: "rgba(255,253,249,0)",
  surface2: "#F7F4ED",
  surface3: "#F0ECE3",

  /** See the dark palette: the ground's ink at 5%, so it works on either surface. */
  chipFill: "rgba(26,23,20,0.05)",
  /** See the dark palette's note. Light's `heroDim` happens to be the same grey. */
  chromeMuted: "#7A7264",
  /** Darker than `chromeMuted`, which falls to 4.2:1 on the beige frame. */
  frameMuted: "#6B6457",
  /**
   * Deliberately darker than `surface3`.
   *
   * A selected row has to hold at a glance across a 260pt column of names, and
   * on paper `surface3` at `#F0ECE3` is a tint you have to look for. The canvas
   * draws it two steps down.
   */
  rowSelected: "#E6E1D6",

  /** Identical to the dark palette's, deliberately — see its note. */
  appSurface: "#201E1B",
  appInk: "#EDE8E0",
  appAccent: "#8A9BF2",
  appChip: "rgba(237,232,224,0.09)",
  appChipHover: "rgba(237,232,224,0.16)",
  appChrome: "#191715",
  appMuted: "#A79F95",
  appDim: "#8D857B",
  appBody: "#D8D2C9",
  appRowSelected: "#2B2825",
  appTeam: "#B9A3F2",
  appOk: "#82C98E",
  /*
    A window's own controls, which belong to an operating system rather than to
    this product: the three macOS drew, in a picture of a macOS window. They are
    tokens for the same reason the rest are — a component may not name a colour
    — and they are the one group here that is not this palette's at all.
  */
  appLightRed: "#FF5F57",
  appLightAmber: "#FEBC2E",
  appLightGreen: "#28C840",
  /** See the dark palette's note. */
  markTeam: "#6A46B8",

  /** Hairline separators — black at low alpha, mirroring the dark palette's white. */
  line: "rgba(26,23,20,0.09)",
  lineStrong: "rgba(26,23,20,0.18)",

  /**
   * Ink, and its two quieter voices.
   *
   * A warm near-black rather than a neutral or blue-cast one. The earlier
   * value was `#222222`, chosen to stop a cool cast fighting a grey-blue
   * ground; now that the ground is paper, the ink is warmed to sit in the same
   * family rather than merely stop clashing with it. The difference is small
   * per character and unmissable over a page of prose, which is what this
   * colour is mostly used for.
   */
  text: "#1A1714",
  text2: "#4A443C",
  muted: "#635C52",
  /** The second hero line, deliberately dimmer than `muted`. */
  heroDim: "#7A7264",

  accent: "#2A45CF",
  accentDim: "rgba(42,69,207,0.10)",
  accentText: "#2A45CF",

  ok: "#3E7A4E",
  okText: "#2C5C39",
  okWash: "rgba(62,122,78,0.10)",
  okBorder: "rgba(62,122,78,0.28)",

  warn: "#96600A",
  warnText: "#7A4E08",
  warnWash: "rgba(150,96,10,0.12)",
  warnBorder: "rgba(150,96,10,0.30)",
  /** See the dark palette's note. */
  commentWash: "rgba(222,168,62,0.26)",
  commentWashActive: "rgba(222,168,62,0.50)",
  markWash: "rgba(255,229,0,0.42)",
  /** Paper tape on white: a pale stone, never yellow masking tape (owner, 2026-11-04). */
  tapeWash: "rgba(122,114,100,0.13)",

  crit: "#B23A2B",
  critText: "#962E21",
  critBorder: "rgba(178,58,43,0.28)",
  critWash: "rgba(178,58,43,0.08)",
  statusWarn: "#C27C0E",
  critSwipe: "#F7B3A8",
  warnSwipe: "rgba(222,168,62,0.42)",

  sharedWash: "rgba(106,70,184,0.10)",
  sharedText: "#55329E",
  sharedBorder: "rgba(106,70,184,0.30)",

  /** See the note above: the CTA fill is dark here, and its ink is white. */
  /** Beige, a step darker than the page (Dev, 2026-12-22). Do not flatten it to the page's paper again. */
  chromeSurface: "#F4F1EA",
  pageSurface: "#FFFDF9",
  /** Every page inside the console: a note, a folder, mail, activity (Dev, 2026-12-22), and the one sign-in (Dev, 2026-12-24). Other screens outside it keep `pageSurface`. */
  noteSheet: "#FBF8F1",
  /** Links to notes: regular weight, no underline at rest. */
  noteLink: "#3B5BDB",
  /** The tile behind Claude Code's mark on a mail face (`console/faces/ClaudeFace.tsx`). */
  claudeTile: "#F6E7DF",
  /** Claude Code's own mark. */
  claudeMark: "#D97757",
  /** The tile behind Context's own mark: the app icon's cream (`assets/source/favicon.svg`). */
  contextTile: "#EDE4D3",
  /** Context's mark: the app icon's blue. */
  contextMark: "#2A45CF",
  /** The # mark on an empty page (`features/design/components/EmptyState.tsx`): Tex blue on paper. */
  emptyMark: "#2A45CF",
  cardSurface: "#FFFDF9",
  menuSurface: "#FFFDF9",
  rootSurface: "#F7F4ED",
  castDesk: "#DDD7CC",
  castSwitcher: "#2B2825",

  ink: "#FFFDF9",
  white: "#1A1714",
  /**
   * The one solid button: its fill, its label and its quiet disabled fill
   * (UI guide, 3-components). Cream with ink on dark, Tex blue with paper on
   * light; never the accent, which is for marks, not fills. Disabled is
   * neutral in both themes, never a pale accent.
   */
  primaryFill: "#2A45CF",
  primaryLabel: "#FFFDF9",
  primaryDisabledFill: "#E6E1D7",
  primaryDisabledLabel: "#8C857A",

  /**
   * The recessed grey used for insets: code blocks, the map field, field
   * values — and, in a note, the ground under an inline `code` span, which is
   * where most people will actually see it.
   */
  well: "#EDE9E1",

  /** Warm accent for the first floating tile's mark. */
  warm: "#B5761C",

  hintWash: "rgba(42,69,207,0.06)",
  hintBorder: "rgba(42,69,207,0.22)",
  hintText: "#2A45CF",
  hintStrong: "#18287A",
  hereWash: "#C3CDFA",
  /** See the dark palette's note: yellow on paper (the owner, 2026-12-22). */
  pickWash: "rgba(255,229,0,0.5)",
  pickInk: "#1A1714",

  switchOn: "#2A45CF",
  switchKnob: "#FFFDF9",

  /** Syntax tints in the note preview. */
  codeKey: "#22389F",
  markGithub: "#1A1714",
  markGithubInk: "#FFFDF9",
  markCloudflare: "#F2E3D3",
  markCloudflareInk: "#A4511A",
  markStripe: "#E5E3F7",
  markStripeInk: "#4B42B0",

  /**
   * Floating chrome. A floating object in a light world is white and reads as
   * above the page through its shadow rather than through being brighter than
   * everything under it — there is nothing brighter than white.
   */
  chrome: "#F4F1EA",
  chromePressed: "#E4DFD4",

  /** See the dark palette's note: a tint here, not a blackout. */
  scrim: "rgba(26,23,20,0.22)",

  /** The same picture in both worlds; see the dark palette. */
  anonymousGround: "#CCD5D7",
  anonymousFigure: "#1F2B37",
};

/** Edge/node colours in the constellation map, keyed by relationship. */
export const darkGraphColors = {
  own: "#8A9BF2",
  team: "#A79F95",
  shared: "#B9A3F2",
  client: "#82C98E",
  you: "#EDE8E0",
} as const;

export type GraphKind = keyof typeof darkGraphColors;

export type GraphColors = Readonly<Record<GraphKind, string>>;

/**
 * The same five relationships, at light-mode contrast.
 *
 * `you` follows `white`/`ink`: it is the emphasised node, so it is the one
 * disc drawn in the ground's opposite — near-black here, near-white there.
 */
export const lightGraphColors: GraphColors = {
  own: "#2A45CF",
  team: "#635C52",
  shared: "#6A46B8",
  client: "#3E7A4E",
  you: "#1A1714",
};

/**
 * Categorical chart series, in a fixed order: slot 1 is always the first
 * series, never re-dealt when one drops out. Checked for colour-vision
 * separation against each theme's surface (dataviz validator, 2026-10-10);
 * the light set is under 3:1 against the surface for slots 3 to 5, so a chart
 * using them also shows its numbers as text.
 */
export const lightSeriesColors = ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4"] as const;
export const darkSeriesColors = ["#3987e5", "#d95926", "#199e70", "#c98500", "#d55181"] as const;

/**
 * The live workspace map's own shades (`features/console/map/live/engine`),
 * the ones the app palette has no word for: the paper of a workspace island,
 * a resting note, a link, a folder's bubble and its dashed rim, and `ink`,
 * the dark that reading is drawn in. Reading is deliberately ink and not a
 * hue: brand blue (`accent`) is spent only on live writing, a selected note and a
 * new one, so the eye can find what is changing. Taken from the approved
 * prototype; the rest of the map's colours come from `Colors`.
 *
 * `board` is the surface the map is drawn on (Dev2, 2026-10-11): cream paper
 * in light mode, a blackboard in dark mode, painted in `ground`. Links are
 * pencil or chalk in `edge` and resting notes are drawn dots in `dot`, so both
 * are darker on paper and lighter on the board than a flat map would want
 * (`engine/draw/board.ts`).
 */
export const lightMapColors = {
  board: "paper",
  ground: "#FAF7F0",
  island: "#F7F4ED",
  dot: "#6B645A",
  edge: "#4A453D",
  zone: "#F3EFE7",
  zoneLine: "#DCD5C8",
  ink: "#2E2A25",
  // Each AI tool's colour (`map/live/agentKind.ts`). The texting assistant is
  // the app's accent. The spare three take any tool the map does not know.
  agentClaude: "#d9712e",
  agentCodex: "#7d5fd6",
  agentChatgpt: "#5f9e3c",
  agentContext: "#2A45CF",
  agentBlue: "#3573D1",
  agentPink: "#C2417F",
  agentAmber: "#8E5E1F",
  /** The robot's and the bubble's glyph, read on every tint above. */
  agentGlyph: "#FFFFFF",
} as const;

export type MapColors = Readonly<Record<Exclude<keyof typeof lightMapColors, "board">, string> & { board: "paper" | "chalk" }>;

/**
 * The papers a person can draw the map on from its settings (Dev2,
 * 2026-11-04). Each is a whole set, words included, because a board can be
 * the opposite of the app's theme: brown paper in dark mode still needs dark
 * words. `grid` is the ruled lines of graph paper and blueprint. Plain paper
 * and chalkboard are the two the theme picks by itself (`lightMapColors`,
 * `darkMapColors`); they are repeated here for when they are chosen against it.
 */
export type BoardColors = Readonly<{
  ground: string;
  island: string;
  dot: string;
  edge: string;
  zone: string;
  zoneLine: string;
  ink: string;
  text: string;
  text2: string;
  muted: string;
  dim: string;
  chip: string;
  line: string;
  accent: string;
  grid: string | null;
}>;

export const boardColors: Readonly<Record<"paper" | "graph" | "kraft" | "chalk" | "blueprint", BoardColors>> = {
  paper: { ground: "#FAF7F0", island: "#F7F4ED", dot: "#6B645A", edge: "#4A453D", zone: "#F3EFE7", zoneLine: "#DCD5C8", ink: "#2E2A25", text: "#23211D", text2: "#4A463F", muted: "#6E6A62", dim: "#8C877E", chip: "#FFFFFF", line: "#DCD5C8", accent: "#2A45CF", grid: null },
  graph: { ground: "#F8F7F2", island: "#F2F1EC", dot: "#555862", edge: "#43464F", zone: "#EEEDE7", zoneLine: "#D3D3CF", ink: "#22262F", text: "#202329", text2: "#43474F", muted: "#666A72", dim: "#878A91", chip: "#FFFFFF", line: "#D3D3CF", accent: "#2A45CF", grid: "#6E8FC0" },
  kraft: { ground: "#CFB48C", island: "#C9AD84", dot: "#3B2D1E", edge: "#57432D", zone: "#C4A77E", zoneLine: "#A88C64", ink: "#24190F", text: "#21170D", text2: "#3B2D1E", muted: "#57432D", dim: "#6E5940", chip: "#E4D3B6", line: "#A88C64", accent: "#1F3AB8", grid: null },
  chalk: { ground: "#1E2220", island: "#24221F", dot: "#E4E1D9", edge: "#D9D6CE", zone: "#2B2825", zoneLine: "#504A43", ink: "#D8D2C9", text: "#ECEAE4", text2: "#CFCBC2", muted: "#A39F96", dim: "#7E7A72", chip: "#2B302E", line: "#504A43", accent: "#8A9BF2", grid: null },
  blueprint: { ground: "#1D447F", island: "#234B87", dot: "#E9F0FF", edge: "#CFDDF7", zone: "#26508E", zoneLine: "#4C70A8", ink: "#F2F6FF", text: "#F4F8FF", text2: "#D6E2F7", muted: "#A9BEDF", dim: "#869DC4", chip: "#173A6E", line: "#4C70A8", accent: "#B5C3FF", grid: "#9DBDF0" },
};

export const darkMapColors: MapColors = {
  board: "chalk",
  ground: "#1E2220",
  island: "#24221F",
  dot: "#E4E1D9",
  edge: "#D9D6CE",
  zone: "#2B2825",
  zoneLine: "#504A43",
  ink: "#D8D2C9",
  agentClaude: "#e8894a",
  agentCodex: "#a58be8",
  agentChatgpt: "#8fc46a",
  agentContext: "#8A9BF2",
  agentBlue: "#6FA3F2",
  agentPink: "#F27DB5",
  agentAmber: "#D9A25C",
  agentGlyph: "#1B1815",
};

/**
 * The colours a presence room gives its members, as the gateway assigns them
 * (`PRESENCE_COLORS` in `apps/mcp/src/presence.js`), in that order.
 *
 * The app never chooses one of these for a real member: the room does, and a
 * caret is drawn in whatever colour arrives. They are written down here for
 * the one place the app stands in for the room, the homepage's cast
 * (`features/home/cast`), so a scripted member is drawn in a colour a real
 * one could have. Two of them are hues the palette retired for chrome; as
 * somebody's caret they are the room's colours, not ours.
 */
export const presenceColors = {
  blue: "#3b82f6",
  pink: "#ec4899",
  green: "#10b981",
  amber: "#f59e0b",
  violet: "#8b5cf6",
  red: "#ef4444",
  cyan: "#06b6d4",
  lime: "#84cc16",
} as const;

/**
 * The chat windows a cast scene draws beside the workspace
 * (`features/home/cast/CastChat.tsx`): a stand-in for somebody's assistant, in
 * a look that is no product's in particular, so none of these are ours to
 * choose from the palette. `mark` is the round badge beside its name;
 * `landing` tints a step whose change is landing in the workspace, in the
 * workspace's own accent, so the eye joins the two. `fail` is an assistant
 * giving up, a usage limit or an overload.
 */
export const castChatLooks = {
  warm: {
    ground: "#F6F3EE",
    ink: "#262320",
    muted: "#655F56",
    line: "rgba(38,35,32,0.10)",
    chip: "rgba(38,35,32,0.05)",
    bubble: "#EAE4D9",
    field: "#FFFDF9",
    ok: "#3E7A4E",
    fail: "#B4362C",
    landing: "rgba(42,69,207,0.12)",
  },
  plain: {
    ground: "#FFFDF9",
    ink: "#1F1F1F",
    muted: "#5E5E5E",
    line: "rgba(0,0,0,0.09)",
    chip: "rgba(0,0,0,0.05)",
    bubble: "#EEF1F6",
    field: "#FFFDF9",
    ok: "#3E7A4E",
    fail: "#C0392B",
    landing: "rgba(42,69,207,0.12)",
  },
  dark: {
    ground: "#1B1D22",
    ink: "#ECEDEF",
    muted: "#A2A6AE",
    line: "rgba(255,255,255,0.10)",
    chip: "rgba(255,255,255,0.07)",
    bubble: "#2C3038",
    field: "#23262C",
    ok: "#82C98E",
    fail: "#F2A3A3",
    landing: "rgba(138,155,242,0.16)",
  },
} as const;
export type CastChatLookColors = (typeof castChatLooks)[keyof typeof castChatLooks];

/**
 * The terminals a developer cast draws an assistant in (Dev2, 2026-10-01):
 * dark, monospaced, and no product's in particular, like the chats above.
 * `cool` is a blue-black with a mint accent, `ember` a brown-black with a
 * coral one, so two assistants side by side are told apart at a glance.
 * `add`/`remove` colour a diff's lines, `ok`/`fail` a test run's.
 */
export const castTerminalLooks = {
  cool: {
    ground: "#0E1013",
    raised: "#171A1F",
    ink: "#D7DCE2",
    bright: "#FFFFFF",
    muted: "#8B939E",
    line: "#23272E",
    accent: "#9FE3C0",
    onAccent: "#0E1013",
    ask: "#2F4A3E",
    add: "#9FE3C0",
    remove: "#F2A3A3",
    ok: "#9FE3C0",
    fail: "#F2A3A3",
  },
  ember: {
    ground: "#171412",
    raised: "#211B18",
    ink: "#E7DFD8",
    bright: "#FFFFFF",
    muted: "#9C918A",
    line: "#2E2723",
    accent: "#F0A57E",
    onAccent: "#1C1512",
    ask: "#5A4336",
    add: "#9FE3C0",
    remove: "#F2A3A3",
    ok: "#9FE3C0",
    fail: "#F2A3A3",
  },
} as const;
export type CastTerminalLookColors = (typeof castTerminalLooks)[keyof typeof castTerminalLooks];

/**
 * A phone's keyboard as a cast draws it while somebody types a comment
 * (Dev2, 2026-10-01): the iPhone's own, light and dark, since it is the
 * phone's and not ours.
 */
export const castKeyboardLooks = {
  light: { ground: "#D2D5DB", key: "#FFFFFF", fn: "#ABB0BA", shadow: "#898A8D", ink: "#000000", send: "#0A84FF", sendInk: "#FFFFFF", bar: "#1C1A17" },
  dark: { ground: "#2B2B2E", key: "#6B6B6E", fn: "#474749", shadow: "#1A1A1B", ink: "#FFFFFF", send: "#0A84FF", sendInk: "#FFFFFF", bar: "#F2F2F2" },
} as const;

/**
 * The ground behind the Supa mark, the face everybody has until they choose a
 * picture (Dev2, 2026-09-28: "for the background color, use anything").
 * Which one a person gets is a hash of their handle (`faces/defaultFace.ts`),
 * so it never changes unless they upload a photo or choose a workspace icon.
 * The same in both themes, like a photo would be. Each is `[ground, ink]`:
 * the mark is drawn in near-black on light grounds and in white on dark ones.
 */
export const DEFAULT_FACE_GROUNDS: ReadonlyArray<readonly [string, "dark" | "light"]> = [
  // Twelve hues a step apart round the wheel, at mixed depths, so two people
  // side by side are told apart at a glance (Dev2, 2026-09-28: the first
  // eight were too alike, mostly teal and orange).
  ["#E5484D", "light"], // red
  ["#F76B15", "dark"], // orange
  ["#FFC53D", "dark"], // yellow
  ["#99D52A", "dark"], // lime
  ["#30A46C", "light"], // green
  ["#12A594", "light"], // teal
  ["#7CE2FE", "dark"], // sky
  ["#0588F0", "light"], // blue
  ["#3E63DD", "light"], // indigo
  ["#8E4EC6", "light"], // purple
  ["#D6409F", "light"], // pink
  ["#8D6E63", "light"], // brown
];

/** The white and the pupil of a bot character's eyes, the same in light and dark. */
export const EYE_WHITE = "#FBFAF6";
export const PUPIL = "#1A1714";

/**
 * The inks a bot's character is drawn in (`faces/botCharacter.ts`), each `[light, dark]`: at least 3 to 1 on the page and
 * the frame in light, and 6 to 1 on the page in dark (Seyi, 2026-12-22). Which one a bot gets is a hash of its name, so it is
 * the bot's for good. Tex's blue is not one of them. Order is identity: add at the end, never reorder.
 */
export const BOT_INKS: ReadonlyArray<readonly [light: string, dark: string]> = [
  ["#DB4A36", "#E26E5E"], // tomato
  ["#E06617", "#EA6B19"], // tangerine
  ["#BD7D06", "#C78405"], // marigold
  ["#7F8F22", "#899834"], // moss
  ["#2E9A54", "#41A363"], // leaf
  ["#128F88", "#36A09A"], // teal
  ["#1D8BCB", "#3899D1"], // sky
  ["#8256C8", "#A282D6"], // plum
  ["#BE4DAE", "#CB71BE"], // orchid
  ["#E0517E", "#E4668D"], // rose
  ["#A4683F", "#B68665"], // clay
  ["#787168", "#969089"], // graphite
];

/**
 * The live map's coloured pencils, for "Colour by" in its settings: one set
 * for light boards (paper, graph paper, brown paper) and a lighter one for
 * dark boards (chalkboard, blueprint), so every board keeps its contrast.
 */
export const mapPencils = {
  light: ["#3B5BA9", "#B5473A", "#3D8A5A", "#8A5BA8", "#B9832A", "#2F8A8A"],
  dark: ["#9DB4F2", "#F0A090", "#8FD3A8", "#D2B0F0", "#F0CC80", "#86D8D8"],
} as const;
