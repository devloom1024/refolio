import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { expect, it } from "vitest";

it("loads content styles after Tailwind Preflight and before component styles and utilities", async () => {
  const server = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, watch: null }
  });

  try {
    const stylesheet = await server.transformRequest("/src/styles.css?direct");
    expect(stylesheet).not.toBeNull();

    const layerOrder = [...new Set(
      Array.from(stylesheet!.code.matchAll(/^@layer ([\w, -]+)[;{]/gm), ([, names]) =>
        names!.split(",").map((name) => name.trim())
      ).flat()
    )];
    const expectedOrder = ["theme", "base", "content-preview", "components", "utilities"];
    expect(layerOrder.filter((name) => expectedOrder.includes(name))).toEqual(expectedOrder);
  } finally {
    await server.close();
  }
});
