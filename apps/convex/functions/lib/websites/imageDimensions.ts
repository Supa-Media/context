/**
 * A picture's width and height from its header: PNG, GIF, JPEG and WebP.
 *
 * `og:image:width` and `height` have to match the picture, or an unfurler
 * lays the card out for the wrong shape. Null for anything unreadable, and the
 * tags then say no size, which unfurlers handle by measuring it themselves.
 */

const MAX_EDGE = 20_000;

export function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  let found: { width: number; height: number } | null;
  try {
    found = measure(bytes, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  } catch {
    // Cut short: a read past the end.
    return null;
  }
  if (found === null) return null;
  const sane = (edge: number) => edge > 0 && edge <= MAX_EDGE;
  return sane(found.width) && sane(found.height) ? found : null;
}

function measure(bytes: Uint8Array, view: DataView): { width: number; height: number } | null {
  const text = (at: number, length: number) => String.fromCharCode(...bytes.subarray(at, at + length));
  if (view.getUint32(0) === 0x89504e47) return { width: view.getUint32(16), height: view.getUint32(20) };
  if (text(0, 4) === "GIF8") return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  if (view.getUint16(0) === 0xffd8) return jpeg(bytes, view);
  if (text(0, 4) === "RIFF" && text(8, 4) === "WEBP") {
    const chunk = text(12, 4);
    if (chunk === "VP8 ") return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (chunk === "VP8L") {
      const packed = view.getUint32(21, true);
      return { width: (packed & 0x3fff) + 1, height: ((packed >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === "VP8X") {
      const edge = (at: number) => view.getUint16(at, true) + (view.getUint8(at + 2) << 16) + 1;
      return { width: edge(24), height: edge(27) };
    }
  }
  return null;
}

/** Walk the segments to the frame header. */
function jpeg(bytes: Uint8Array, view: DataView): { width: number; height: number } | null {
  let at = 2;
  while (at < bytes.length) {
    if (view.getUint8(at) !== 0xff) return null;
    const marker = view.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // SOF0 to SOF15, less the three in that range that are not frames.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { width: view.getUint16(at + 7), height: view.getUint16(at + 5) };
    }
    if (marker === 0xda || marker === 0xd9) return null;
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}
