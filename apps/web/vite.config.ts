import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const webPort = Number(process.env.COUNCIL_WEB_PORT ?? 8900);
export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    {
      name: "offline-shell",
      generateBundle: {
        order: "post",
        handler(_, bundle) {
          const files = [
            "/",
            ...Object.keys(bundle)
              .filter((name) => name.endsWith(".js") || name.endsWith(".css"))
              .map((name) => "/" + name),
          ];
          const html = bundle["index.html"];
          if (!html || html.type !== "asset")
            throw new Error("Missing offline entry document");
          const shell = Buffer.from(html.source).toString("utf8");
          const entry = shell.match(/<script[^>]* src="([^"]+\.js)"/)?.[1];
          if (!entry || !files.includes(entry))
            throw new Error("Missing offline entry script");
          const worker = readFileSync(
            new URL("./public/sw.js", import.meta.url),
            "utf8",
          );
          const version = createHash("sha256")
            .update(JSON.stringify(files))
            .update(shell)
            .update(worker)
            .digest("hex")
            .slice(0, 12);
          const source = worker.replace(
            "council-task-shell-v1",
            "council-task-shell-" + version,
          );
          this.emitFile({
            type: "asset",
            fileName: "sw.js",
            source:
              "const PRECACHE=" +
              JSON.stringify(files) +
              ", ENTRY=" +
              JSON.stringify(entry) +
              ";\n" +
              source,
          });
        },
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: {
      "/v1": {
        target: "http://127.0.0.1:" + (process.env.COUNCIL_API_PORT ?? "8899"),
        configure(proxy) {
          proxy.on("proxyReq", (request) => {
            request.setHeader(
              "authorization",
              `Bearer ${process.env.COUNCIL_DEV_TOKEN ?? ""}`,
            );
          });
        },
      },
    },
  },
  preview: { port: webPort },
  build: { outDir: "dist" },
});
