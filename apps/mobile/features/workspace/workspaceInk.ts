import { homeColors as C } from "../design/tokens/landingColors";
import { iconInk, texInk } from "../landing/shelfInk";

// Use the landing page's brush and its own figures. The two SVGs only
// contain these drawing constants. Never interpolate names or note data.
const icon = (name: string, x: number, y: number, size: number, fill = "none", width = 6) =>
  `<g transform="translate(${x} ${y}) scale(${size / 100})">${iconInk(name, { ink: "currentColor", fill, ground: "var(--canvas)", width }).markup}</g>`;

export function locationInk() {
  const tex = texInk(4, { eyes: 1, limbs: 1, weight: 1.4 });
  const cloud = `
    ${icon("sun", 148, 10, 125, C.yellow, 5)}
    ${icon("sparkle", 39, 49, 37, "none", 8)}
    ${icon("sparkle", 262, 109, 26, "none", 9)}
    <path d="M94 130 C50 128 53 71 97 73 C99 22 176 20 189 68 C245 53 261 128 212 131 Z" fill="var(--canvas)"/>
    <path d="M94 130 C50 128 53 71 97 73 C99 22 176 20 189 68 C245 53 261 128 212 131 Z" fill="${C.wash}" transform="translate(5 4)"/>
    <path d="M91 130 C52 128 53 70 96 73 C102 25 176 17 190 68 C242 55 264 126 211 131 L118 129 L92 131" stroke="currentColor" stroke-width="7"/>
    <path d="M97 131 C50 130 53 73 98 74 C103 20 176 22 188 69 C244 55 259 129 209 129 L98 129" stroke="currentColor" opacity=".48" stroke-width="3"/>
    <g transform="translate(111 42) scale(.113)">${tex}</g>`;
  const mac = `
    ${icon("mug", 20, 84, 69, C.yellow, 7)}
    ${icon("plant", 227, 62, 88, C.wash, 6.6)}
    <path d="M0 145Q88 142 169 145T341 143" stroke="currentColor" stroke-width="5"/>
    ${icon("laptop", 66, -2, 185, C.wash, 3.8)}
    <g transform="translate(124 39) scale(.098)">${tex}</g>
    ${icon("sparkle", 64, 28, 29, "none", 9)}
    ${icon("sparkle", 209, 12, 31, "none", 9)}`;
  return { cloud, mac };
}
