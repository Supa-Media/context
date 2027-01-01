/**
 * The page that makes one picture smaller for the phone app, by the same tries as `shrinkPicture` in a browser. It
 * loads nothing and reaches nothing: the picture is handed to it, and the smaller one is handed back as base64, or ""
 * when it can't be read.
 */

import { MAX_PICTURE_BYTES } from "../../../../tex/chat/appChatGateway";
import { SHRINK_ATTEMPTS, SHRINK_GROUND, SHRINK_LONG_SIDE } from "../../../../tex/chat/appChatPictures";

export const SHRINK_PAGE = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'"><script>
function shrink(url) {
  var say = function (text) { window.ReactNativeWebView.postMessage(text); };
  var image = new Image();
  image.onerror = function () { say(""); };
  image.onload = function () {
    try {
      var base = Math.min(1, ${SHRINK_LONG_SIDE} / Math.max(image.naturalWidth, image.naturalHeight));
      var tries = ${JSON.stringify(SHRINK_ATTEMPTS)};
      for (var i = 0; i < tries.length; i += 1) {
        var canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.naturalWidth * base * tries[i].scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * base * tries[i].scale));
        var context = canvas.getContext("2d");
        context.fillStyle = ${JSON.stringify(SHRINK_GROUND)};
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        var made = canvas.toDataURL("image/jpeg", tries[i].quality);
        var bytes = made.slice(made.indexOf(",") + 1);
        if (made.indexOf("data:image/jpeg") === 0 && bytes.length * 0.75 <= ${MAX_PICTURE_BYTES}) return say(bytes);
      }
    } catch (error) {}
    say("");
  };
  image.src = url;
}
</script>`;

/** What is run in the page to hand it one picture. */
export const handOver = (type: string, base64: string) => `shrink(${JSON.stringify(`data:${type};base64,${base64}`)});true;`;
