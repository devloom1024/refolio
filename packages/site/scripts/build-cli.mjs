import { build } from "vite";
import { chmod, readFile, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteRoot = path.resolve(__dirname, "..");
const outDir = path.resolve(siteRoot, "dist");
const outFile = path.resolve(outDir, "refolio.mjs");

const nodeExternals = [
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`)
];

await build({
  root: siteRoot,
  configFile: false,
  logLevel: "silent",
  resolve: {
    conditions: ["node", "import", "module", "default"],
    mainFields: ["module", "jsnext:main", "jsnext", "main"],
    alias: {
      "@core": path.resolve(siteRoot, "../core/src/core"),
      "@runtime": path.resolve(siteRoot, "../core/src/runtime")
    }
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production")
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: "node20",
    minify: false,
    lib: {
      entry: path.resolve(siteRoot, "src/cli.ts"),
      formats: ["es"],
      fileName: () => "refolio.mjs"
    },
    rollupOptions: {
      external: nodeExternals,
      output: {
        entryFileNames: "refolio.mjs"
      }
    }
  }
});

const raw = await readFile(outFile, "utf8");
const withShebang = raw.startsWith("#!") ? raw : `#!/usr/bin/env node\n${raw}`;
await writeFile(outFile, withShebang, "utf8");
await chmod(outFile, 0o755);
console.log(`Generated ${path.relative(siteRoot, outFile)} (${(withShebang.length / 1024).toFixed(1)} kB)`);
