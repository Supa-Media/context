import type { PickedPhoto } from "./pickPhoto";

/** One picture, from the browser's own chooser. It is asked for in the same turn as the press: Safari opens it for nothing later. */
export function pickPhoto(): Promise<PickedPhoto | null> {
  return new Promise((done) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp,image/gif";
    input.onchange = () => {
      const file = input.files?.[0];
      if (file === undefined) return done(null);
      file.arrayBuffer().then(
        (bytes) => done({ bytes, contentType: file.type }),
        () => done(null),
      );
    };
    input.oncancel = () => done(null);
    input.click();
  });
}
