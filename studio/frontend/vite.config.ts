import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, ".", "");
  const apiPort = env.REFOLIO_PORT || "18475";
  const apiTarget = env.REFOLIO_API_TARGET || `http://127.0.0.1:${apiPort}`;
  const frontendPort = Number(env.REFOLIO_FRONTEND_PORT) || 4175;

  return {
    base: "./",
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: [
        { find: "@", replacement: new URL("./src", import.meta.url).pathname },
        { find: "@core", replacement: new URL("../../packages/core/src/core", import.meta.url).pathname },
        { find: "@runtime", replacement: new URL("../../packages/core/src/runtime", import.meta.url).pathname },
        { find: "@site", replacement: new URL("../../packages/site/src", import.meta.url).pathname }
      ]
    },
    server: {
      host: "127.0.0.1",
      port: frontendPort,
      proxy: {
        "/api": {
          target: apiTarget,
          changeOrigin: false
        },
        "/site": {
          target: apiTarget,
          changeOrigin: false
        }
      }
    }
  };
});
