/**
 * Pieces of a video, for the app's own clips. Safari asks a server for a video
 * a piece at a time and will not play one from a server that cannot answer,
 * and Workers Static Assets answers every such request with the whole file.
 * The clips are a few hundred kilobytes, so a piece is cut from the whole.
 */
const RANGE = /^bytes=(\d*)-(\d*)$/;

/** `response` from the assets binding, cut to the piece `request` asked for when it is a video. */
export async function withVideoRange(request: Request, response: Response): Promise<Response> {
  if (response.status !== 200 || !(response.headers.get("Content-Type") ?? "").startsWith("video/")) return response;
  const headers = new Headers(response.headers);
  headers.set("Accept-Ranges", "bytes");
  const range = request.method === "GET" ? RANGE.exec((request.headers.get("Range") ?? "").trim()) : null;
  // `If-Range` names the copy the browser already has part of. Another copy is sent whole.
  const held = request.headers.get("If-Range");
  if (range === null || (range[1] === "" && range[2] === "") || (held !== null && held !== headers.get("ETag"))) {
    return new Response(response.body, { status: 200, headers });
  }
  const bytes = await response.arrayBuffer();
  const size = bytes.byteLength;
  const last = range[1] === "";
  const start = last ? Math.max(0, size - Number(range[2])) : Number(range[1]);
  const end = last || range[2] === "" ? size - 1 : Math.min(size - 1, Number(range[2]));
  if (start >= size || end < start) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Cache-Control": "no-store" } });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(end - start + 1));
  return new Response(bytes.slice(start, end + 1), { status: 206, headers });
}
