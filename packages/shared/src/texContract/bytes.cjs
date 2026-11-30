"use strict";
/** Base64 without a dependency, chunked so a large image cannot blow the stack. Shared by the gateway (`notes/embeds.js`) and Tex. */
function base64FromBytes(bytes) {
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

module.exports = { base64FromBytes };
