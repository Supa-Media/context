import { headLink } from "../app/homeScreen";
import { showFavicon } from "../site/siteFavicon";

// An upload can be several megabytes, rectangular, or in a format the
// installer doesn't read. Decode only locally and give each reader a PNG.
export async function noteIconPng(source: string) {
  const image = new Image();
  image.src = source;
  await image.decode();
  const { naturalWidth: width, naturalHeight: height } = image;
  const side = Math.min(width, height);
  const square = (size: number) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const pen = canvas.getContext("2d");
    if (!pen) throw new Error("Cannot draw a note icon");
    pen.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, size, size);
    return canvas.toDataURL("image/png");
  };
  return { tab: square(32), touch: square(180), install: square(192) };
}

export function showNoteIcon(doc: Document, icons: Awaited<ReturnType<typeof noteIconPng>>) {
  const restore = showFavicon(doc, icons.tab);
  const originals = Array.from(doc.head.querySelectorAll('link[rel="apple-touch-icon"], link[rel="apple-touch-icon-precomposed"]'));
  for (const link of originals) link.remove();
  const touch = doc.createElement("link");
  touch.rel = "apple-touch-icon";
  touch.type = "image/png";
  touch.setAttribute("sizes", "180x180");
  touch.href = icons.touch;
  doc.head.appendChild(touch);

  // Some installers read manifest icons. Omit start_url and id so the
  // current document remains the shortcut, even for a legacy query link.
  let release: (() => void) | undefined;
  if (typeof URL.createObjectURL === "function") {
    const manifest = { icons: [{ src: icons.install, sizes: "192x192", type: "image/png" }] };
    const url = URL.createObjectURL(new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" }));
    const remove = headLink(doc, "manifest", url);
    release = () => { remove(); URL.revokeObjectURL(url); };
  }
  return () => {
    release?.();
    touch.remove();
    doc.head.append(...originals);
    restore();
  };
}
