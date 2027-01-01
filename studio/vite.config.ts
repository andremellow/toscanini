import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// `npm run dev` serves the pages with live reload and sends /api to a `toscanini studio` running beside it.
export default defineConfig({
  plugins: [react()],
  // A test reads the styles. Without this they are empty there.
  test: { css: true },
  server: { proxy: { "/api": { target: "http://127.0.0.1:4400", changeOrigin: true, configure: (proxy) => proxy.on("proxyReq", (request) => request.removeHeader("origin")) } } },
});
