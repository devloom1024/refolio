import { defineConfig } from "wxt";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  vite: () => ({
    plugins: [tailwindcss()],
    resolve: {
      alias: [
        { find: "@", replacement: new URL("./src", import.meta.url).pathname },
        { find: "@core", replacement: new URL("../packages/core/src/core", import.meta.url).pathname },
        { find: "@runtime", replacement: new URL("../packages/core/src/runtime", import.meta.url).pathname }
      ]
    }
  }),
  hooks: {
    "build:manifestGenerated": (_wxt, manifest) => {
      const pages = new Set<string>(manifest.sandbox?.pages || []);
      pages.add("sandbox.html");
      manifest.sandbox = { pages: Array.from(pages) };
    }
  },
  manifest: {
    name: "Refolio Clipper",
    description: "Capture rich interactive ChatGPT conversations (widgets, charts, SVGs, offline images) into Refolio or export offline HTML, MDX, and Obsidian Markdown.",
    minimum_chrome_version: "116",
    icons: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png"
    },
    permissions: ["sidePanel", "downloads", "tabs", "scripting", "storage"],
    host_permissions: [
      "https://chatgpt.com/*",
      "https://images.openai.com/*",
      "https://*.oaiusercontent.com/*",
      "http://127.0.0.1/*"
    ],
    optional_host_permissions: [
      "https://*/*",
      "http://*/*"
    ],
    action: { default_title: "打开 Refolio Clipper" },
    side_panel: { default_path: "sidepanel.html" }
  }
});
