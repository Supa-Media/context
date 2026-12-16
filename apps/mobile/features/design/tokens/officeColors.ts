/**
 * The office's own drawing (`features/console/office`): the walls, floor,
 * furniture and figures of the isometric office that shows the organization
 * live. It is a picture of a place, not interface, so it keeps one light
 * palette in both schemes, the way `appSurface` keeps a picture of the
 * application dark on a light page. Everything the reader operates or reads
 * on it (names, status marks, load meters, focus) still comes from the
 * palette through `useColors()`.
 *
 * Warmed to Paper (the mockup's saturated floors and wood, taken down to the
 * paper and ink of the UI guide, section 1): the floors are washes of the
 * paper ground, the wood is pale, and the only strong colours are the status
 * meanings, which are not drawn from here. Dark mode for the office is
 * Urkel's call; until then this is the light office in both.
 */
export const officeColors = {
  /** The board the office sits on, behind the room. */
  board: "#F7F4ED",
  wallLeft: "#ECE5D7",
  wallBack: "#E3DBCA",
  wallTop: "#B9AE98",
  window: "#D7E4EA",
  windowFrame: "#E3DBCA",
  /** The board behind the priorities on the back wall: a darker paper, not a blackboard. */
  boardWall: "#CFC5B0",
  plinthLeft: "#CFC4AF",
  plinthRight: "#C2B7A1",
  floor: {
    exec: "#E9E2D3",
    meet: "#E4E1D8",
    brk: "#EDE2CE",
    hall: "#F2EDE3",
    eng: "#E2E5DA",
    product: "#EEE3D8",
    ops: "#E8E5D3",
  },
  /** The faint check every second floor tile carries. */
  tileShade: "rgba(26,23,20,0.035)",
  /** A floor's name, written on the floor. */
  floorWords: "rgba(26,23,20,0.38)",
  glass: "rgba(176,206,220,0.30)",
  glassTop: "#CBD6DA",
  divider: "#DDD4C3",
  deskTop: "#DCC4A0",
  deskLeft: "#C7AB80",
  deskRight: "#B39669",
  /** A desk whose holder is offline: the same desk, in shadow. */
  deskDarkTop: "#6E665B",
  deskDarkLeft: "#5A534A",
  deskDarkRight: "#4C463F",
  screenOn: "#A9CFE3",
  screenOff: "#4A443C",
  screenBody: "#3A3630",
  chair: "#8F8779",
  table: "#B8916C",
  tableSide: "#9E7A57",
  counter: "#E3DCCD",
  counterSide: "#CFC6B4",
  machine: "#4A443C",
  sofa: "#8FA898",
  sofaSide: "#7A9384",
  pot: "#B07E5E",
  leaf: "#7FA478",
  leafLight: "#98BA8F",
  shadow: "rgba(26,23,20,0.16)",
  legs: "#4A443C",
  eye: "#1A1714",
  /** A bot's face plate and its eyes, lit while it is online. */
  botFace: "#2B2825",
  botEyeOn: "#BFE6DA",
  botEyeOff: "#7A7264",
  envelope: "#FFFDF9",
  envelopeLine: "#B9AB8F",
  envelopeEdge: "rgba(26,23,20,0.25)",
  mailPath: "rgba(26,23,20,0.22)",
  /** Muted clothes and bot shells; each holder gets one from its handle, so it keeps one look. */
  shirts: ["#7C8DB5", "#A7836B", "#7E9C86", "#B08A9E", "#8C8C7A", "#6F8FA0"],
  skins: ["#E8C4A2", "#C99A74", "#9C6B4A", "#F1D3B8", "#7A5038"],
  hair: ["#3A2C22", "#5B4030", "#1F1A16", "#8A6A48"],
  shells: ["#9AA7C9", "#B7A48C", "#A3BBA8", "#C2A3B3", "#A9A99A"],
} as const;
