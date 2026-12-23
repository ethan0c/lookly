import { connect } from "node:net";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const port = Number(process.env.LOOKLY_PORT ?? 4747);
const api = `http://127.0.0.1:${port}`;

const listening = () =>
  new Promise<boolean>((resolve) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => (socket.end(), resolve(true)));
    socket.once("error", () => resolve(false));
  });

// `npm run dev` starts Vite and the API together, and tsx watch restarts the API on every edit.
// Hold API requests until the server accepts connections instead of failing them with ECONNREFUSED.
const awaitApi = (): Plugin => ({
  name: "lookly-await-api",
  configureServer(server) {
    server.middlewares.use(async (req, _res, next) => {
      if (!/^\/(api|oauth)(\/|\?|$)/.test(req.url ?? "")) return next();
      for (const end = Date.now() + 30_000; Date.now() < end && !(await listening()); ) await new Promise((r) => setTimeout(r, 150));
      next();
    });
  },
});

export default defineConfig({
  root: "web",
  plugins: [react(), awaitApi()],
  build: { outDir: "dist", emptyOutDir: true },
  server: { host: "127.0.0.1", port: 5173, proxy: { "/api": api, "/oauth": api } },
});
