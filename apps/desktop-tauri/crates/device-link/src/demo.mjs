// Interactive companion to the ignored loopback test. Only a disposable
// workspace and synthetic identities. Never bundled into the desktop app.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const mobile = fileURLToPath(new URL("../../../../mobile/", import.meta.url));
const mods = mobile + "node_modules/";
async function bundle() {
  const result = await build({
    stdin: {
      loader: "jsx",
      resolveDir: mobile,
      contents: `
      import {createRoot} from "react-dom/client";
      import {SafeAreaProvider} from "react-native-safe-area-context";
      import {ThemeProvider} from "./features/design/theme";
      import {DeviceNotes} from "./features/console/shared/DeviceNotes";
      const send=window.fetch.bind(window);
      window.fetch=(input,options)=>{
        const url=new URL(input);
        if(url.origin!=="https://fixture.invalid")throw new Error("Unexpected destination");
        return send(location.pathname+url.pathname,options);
      };
      createRoot(document.getElementById("root")).render(<SafeAreaProvider>
        <ThemeProvider scheme="light"><DeviceNotes endpoint="https://fixture.invalid/mcp"
         workspaces={[{id:"ws_team",slug:"team",displayName:"Test workspace"}]}
         onBack={()=>location.reload()} /></ThemeProvider></SafeAreaProvider>);
    `,
    },
    banner: { js: "globalThis.process={env:{NODE_ENV:'production'}};" },
    jsx: "automatic",
    bundle: true,
    minify: true,
    write: false,
    alias: {
      "react-native": mods + "react-native-web",
      react: mods + "react",
      "react-dom": mods + "react-dom",
    },
    nodePaths: [mods],
    resolveExtensions: [
      ".web.tsx",
      ".web.ts",
      ".web.js",
      ".tsx",
      ".ts",
      ".js",
      ".json",
    ],
    define: {
      "process.env.NODE_ENV": '"production"',
      __DEV__: "false",
      global: "globalThis",
    },
    loader: { ".png": "dataurl", ".svg": "dataurl", ".js": "jsx" },
    plugins: [
      {
        name: "fixture",
        setup(b) {
          b.onResolve(
            { filter: /^(expo-router|.*\/agent\/useConsoleGrant)$/ },
            () => ({ path: "account", namespace: "fixture" }),
          );
          b.onLoad({ filter: /.*/, namespace: "fixture" }, () => ({
            resolveDir: mobile,
            contents: `
        export {useEffect as useFocusEffect} from "react";
        const mint=Object.assign(async()=>({accessToken:"fixture"}),{socketScope:{}});
        export const useConsoleGrant=()=>mint;
      `,
          }));
        },
      },
    ],
  });
  return result.outputFiles[0].contents;
}

export async function demo(world) {
  const app = await bundle();
  const base = "/" + randomUUID();
  let origin;
  const server = createServer(async (req, res) => {
    const end = (status, data = "", type = "text/plain") => {
      res.writeHead(status, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: 'self'; frame-ancestors 'none'",
      });
      res.end(data);
    };
    if (
      "http://" + req.headers.host !== origin ||
      (req.headers.origin && req.headers.origin !== origin)
    )
      return end(403);
    try {
      const path = req.url;
      if (req.method === "GET") {
        if (path === "/favicon.ico") return end(204);
        if (path === base)
          return end(
            200,
            `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Context · Disposable test</title><link rel="stylesheet" href="/libron.css"><link rel="stylesheet" href="/context-fonts.css"><style>html,body,#root{height:100%;margin:0;display:flex;flex-direction:column}</style><div id="root"></div><script src="${base}/app.js"></script>`,
            "text/html",
          );
        if (path === base + "/app.js") return end(200, app, "text/javascript");
        if (/^\/[\w.-]+\.(woff2|css)$/.test(path))
          return end(
            200,
            await readFile(mobile + "public" + path),
            path.endsWith(".css") ? "text/css" : "font/woff2",
          );
      }
      if (
        req.method !== "POST" ||
        !req.headers["content-type"]?.startsWith("application/json")
      )
        return end(404);
      const operation =
        path === base + "/mcp/device"
          ? "rpc"
          : ["list", "read", "write"].find(
              (op) => path === base + "/device-workspace/" + op,
            );
      if (!operation) return end(404);
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 100000) return end(413);
        parts.push(chunk);
      }
      const response = await world.request(operation, {
        body: JSON.parse(Buffer.concat(parts)),
      });
      end(
        response.status,
        await response.text(),
        response.headers.get("Content-Type") || "application/json",
      );
    } catch {
      end(400);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origin = "http://127.0.0.1:" + server.address().port;
  console.error(
    "Disposable workspace. Use only sample text. Closes automatically after 10 minutes.",
  );
  console.error("Browser", origin + base);
  console.error("MCP", origin + base + "/mcp/device");
  await new Promise((resolve) => setTimeout(resolve, 600000));
  server.close();
  server.closeAllConnections();
}
