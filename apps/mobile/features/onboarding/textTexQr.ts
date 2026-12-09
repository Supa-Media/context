/**
 * A QR code as one SVG path: a unit square per dark module, on a grid of
 * `size` modules a side, for `TextTexHandoff` to draw with react-native-svg.
 * `qrcode-generator` (MIT, no dependencies) does the encoding; nothing leaves
 * the device to draw it.
 */

import qrcode from "qrcode-generator";

export function qrPath(text: string): { size: number; d: string } {
  const code = qrcode(0, "M");
  code.addData(text);
  code.make();
  const size = code.getModuleCount();
  let d = "";
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      if (code.isDark(row, col)) d += `M${col} ${row}h1v1h-1z`;
    }
  }
  return { size, d };
}
