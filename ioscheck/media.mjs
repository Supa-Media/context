// Made-up pictures and a PDF: a plain photo, a phone-shaped screenshot, and a grainy photo that stays over 5 MB as a JPEG.
import { deflateSync, crc32 } from "node:zlib";
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
};
function png(path, w, h, at) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0, i = 0; y < h; y += 1) {
    raw[i++] = 0;
    for (let x = 0; x < w; x += 1) for (const v of at(x, y)) raw[i++] = v;
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  writeFileSync(path, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 1 })), chunk("IEND", Buffer.alloc(0))]));
}
const dir = process.argv[2];
let seed = 1;
const grain = () => (seed = (seed * 48271) % 2147483647) % 256;
png(`${dir}/photo.png`, 1600, 1200, (x, y) => [40, 90 + (y >> 3) % 120, 200 - (x >> 4)]);
png(`${dir}/screenshot.png`, 1179, 2556, (x, y) => ((y >> 6) % 2 ? [245, 235, 210] : [200, 60, 60]));
png(`${dir}/big.png`, 4032, 3024, () => [grain(), grain(), grain()]);
for (const name of ["photo", "big"]) execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "90", `${dir}/${name}.png`, "--out", `${dir}/${name}.jpg`]);
writeFileSync(`${dir}/tide-table.pdf`, "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
writeFileSync(`${dir}/harbour-plans.pdf`, Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(11 * 1024 * 1024, 32)]));
