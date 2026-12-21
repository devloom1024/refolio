#!/usr/bin/env node
/**
 * One-command development launcher for Refolio Studio (Web & Desktop).
 *
 * Usage:
 *   node scripts/dev-studio.mjs web [options]
 *   node scripts/dev-studio.mjs desktop [options]
 *
 * Options:
 *   --port <port>           Preferred Go local API port (default: 18475, auto-fallbacks 18475-18479)
 *   --frontend-port <port>  Vite dev server port (default: 4175)
 *   --data <dir>            Custom data directory passed to Go backend (-data)
 *   --help, -h              Show usage help
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const studioDir = path.join(rootDir, "studio");

const DEFAULT_API_PORT = 18475;
const DEFAULT_FRONTEND_PORT = 4175;
const SERVER_READY_TIMEOUT_MS = 60_000;
const VITE_READY_TIMEOUT_MS = 30_000;

function printHelp() {
  console.log(`Refolio Studio dev launcher

Usage:
  npm run dev:web [-- --port 18475 --frontend-port 4175 --data ~/.refolio]
  npm run dev:desktop [-- --port 18475 --frontend-port 4175 --data ~/.refolio]

Modes:
  web       Start Go local API server + Vite frontend HMR (open http://127.0.0.1:4175)
  desktop   Start Vite frontend HMR + Wails v3 desktop app connected to Vite

Options:
  --port <port>           Preferred Go local API port (default: ${DEFAULT_API_PORT})
  --frontend-port <port>  Vite dev server port (default: ${DEFAULT_FRONTEND_PORT})
  --data <dir>            Data directory for SQLite DB & blobs
  --help, -h              Show this message`);
}

function parsePort(value, flagName) {
  const num = Number(value);
  if (!Number.isInteger(num) || num < 1 || num > 65535) {
    console.error(`Invalid ${flagName}: "${value}" (expected integer 1-65535)`);
    process.exit(1);
  }
  return num;
}

function parseArgs(argv) {
  let mode = "web";
  let apiPort = process.env.REFOLIO_PORT ? parsePort(process.env.REFOLIO_PORT, "REFOLIO_PORT") : undefined;
  let frontendPort = process.env.REFOLIO_FRONTEND_PORT
    ? parsePort(process.env.REFOLIO_FRONTEND_PORT, "REFOLIO_FRONTEND_PORT")
    : DEFAULT_FRONTEND_PORT;
  let dataDir = process.env.REFOLIO_DATA_DIR || undefined;

  let i = 0;
  if (argv[0] && !argv[0].startsWith("-")) {
    mode = argv[0];
    i = 1;
  }

  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (arg === "--port" && argv[i + 1]) {
      apiPort = parsePort(argv[++i], "--port");
    } else if (arg.startsWith("--port=")) {
      apiPort = parsePort(arg.slice("--port=".length), "--port");
    } else if (arg === "--frontend-port" && argv[i + 1]) {
      frontendPort = parsePort(argv[++i], "--frontend-port");
    } else if (arg.startsWith("--frontend-port=")) {
      frontendPort = parsePort(arg.slice("--frontend-port=".length), "--frontend-port");
    } else if (arg === "--data" && argv[i + 1]) {
      dataDir = argv[++i];
    } else if (arg.startsWith("--data=")) {
      dataDir = arg.slice("--data=".length);
    } else {
      console.error(`Unknown argument: ${arg}`);
      printHelp();
      process.exit(1);
    }
  }

  if (mode !== "web" && mode !== "desktop") {
    console.error(`Unknown mode: "${mode}". Expected "web" or "desktop".`);
    printHelp();
    process.exit(1);
  }

  return { mode, apiPort, frontendPort, dataDir };
}

function createPrefixedWriter(label, colorCode, stream, onLine) {
  const useColor = Boolean(stream.isTTY);
  const prefix = useColor ? `\x1b[${colorCode}m[${label}]\x1b[0m ` : `[${label}] `;
  let buffer = "";

  return {
    write(chunk) {
      buffer += chunk.toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        stream.write(`${prefix}${line}\n`);
        if (onLine) onLine(line);
      }
    },
    flush() {
      if (buffer.length > 0) {
        stream.write(`${prefix}${buffer}\n`);
        if (onLine) onLine(buffer);
        buffer = "";
      }
    }
  };
}

function spawnManaged(cmd, cmdArgs, options) {
  const { label, colorCode, cwd, env, onLine, isShuttingDown } = options;
  const isWin = process.platform === "win32";
  const child = spawn(cmd, cmdArgs, {
    cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
    // Use a separate process group on POSIX so stopping `go run` / `npm` also stops child binaries.
    detached: !isWin
  });

  const outWriter = createPrefixedWriter(label, colorCode, process.stdout, onLine);
  const errWriter = createPrefixedWriter(label, colorCode, process.stderr, onLine);

  child.stdout?.on("data", (chunk) => {
    if (!isShuttingDown?.()) outWriter.write(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    if (!isShuttingDown?.()) errWriter.write(chunk);
  });
  child.on("close", () => {
    if (!isShuttingDown?.()) {
      outWriter.flush();
      errWriter.flush();
    }
  });

  return child;
}

function spawnNpm(npmArgs, options) {
  if (process.platform === "win32") {
    return spawnManaged(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm", ...npmArgs], options);
  }
  return spawnManaged("npm", npmArgs, options);
}

function terminateProcessTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) {
    return;
  }

  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore already-exited process
      }
    }
    return;
  }

  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      // Ignore already-exited process
    }
  }

  const forceTimer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null && child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore
        }
      }
    }
  }, 3000);
  forceTimer.unref();
}

function httpProbe(urlStr) {
  return new Promise((resolve) => {
    const req = http.get(urlStr, { timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode !== undefined && res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function waitForHttpReady(urlStr, child, timeoutMs, abortSignal) {
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      child.off("exit", onExit);
      abortSignal?.removeEventListener("abort", onAbort);
      if (err) reject(err);
      else resolve();
    };

    const onExit = (code, signal) => {
      finish(new Error(`Process exited before ${urlStr} became ready (code=${code}, signal=${signal})`));
    };
    const onAbort = () => finish(new Error("Startup aborted"));

    child.once("exit", onExit);
    abortSignal?.addEventListener("abort", onAbort, { once: true });

    async function poll() {
      while (!settled && Date.now() < deadline) {
        if (await httpProbe(urlStr)) {
          finish(null);
          return;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
      if (!settled) {
        finish(new Error(`Timed out waiting for ${urlStr} after ${timeoutMs}ms`));
      }
    }

    void poll();
  });
}

function ensureRuntimeHint() {
  const generatedRuntime = path.join(rootDir, "packages", "core", "src", "core", "generated-html-runtime.ts");
  if (!fs.existsSync(generatedRuntime)) {
    console.warn(
      "[dev] Note: packages/core runtime bundle not found yet. If export preview fails, run `npm run build:runtime` once."
    );
  }
}

async function main() {
  const { mode, apiPort, frontendPort, dataDir } = parseArgs(process.argv.slice(2));
  ensureRuntimeHint();

  const children = [];
  const abortController = new AbortController();
  let shuttingDown = false;

  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    abortController.abort();
    for (const child of children) {
      terminateProcessTree(child);
    }
    setTimeout(() => process.exit(exitCode), 150).unref();
  };

  process.on("SIGINT", () => {
    console.log("\n[dev] Stopping Refolio dev processes...");
    shutdown(0);
  });
  process.on("SIGTERM", () => {
    shutdown(0);
  });

  const frontendUrl = `http://127.0.0.1:${frontendPort}`;
  const goFlags = [];
  if (apiPort !== undefined) {
    goFlags.push("-port", String(apiPort));
  }
  if (dataDir) {
    goFlags.push("-data", dataDir);
  }

  try {
    if (mode === "web") {
      console.log("[dev] Starting Refolio Web Studio (Go local server + Vite HMR)...");

      let resolveListeningUrl;
      let rejectListeningUrl;
      const serverListeningPromise = new Promise((resolve, reject) => {
        resolveListeningUrl = resolve;
        rejectListeningUrl = reject;
      });

      const serverChild = spawnManaged("go", ["run", "./cmd/server", ...goFlags], {
        label: "server",
        colorCode: "36",
        cwd: studioDir,
        env: { ...process.env },
        isShuttingDown: () => shuttingDown,
        onLine: (line) => {
          const match = line.match(/listening on (https?:\/\/\S+)/i);
          if (match) {
            resolveListeningUrl(match[1]);
          }
        }
      });
      children.push(serverChild);

      serverChild.once("exit", (code, signal) => {
        rejectListeningUrl(new Error(`Go server exited early (code=${code}, signal=${signal})`));
        if (!shuttingDown) {
          console.error(`[dev] Go server exited (code=${code}, signal=${signal}); stopping Vite.`);
          shutdown(code ?? 1);
        }
      });

      const fallbackApiUrl = `http://127.0.0.1:${apiPort ?? DEFAULT_API_PORT}`;
      const apiBaseUrl = await Promise.race([
        serverListeningPromise,
        new Promise((_, reject) => {
          const timer = setTimeout(
            () => reject(new Error(`Timed out waiting for Go server to start (${SERVER_READY_TIMEOUT_MS}ms)`)),
            SERVER_READY_TIMEOUT_MS
          );
          timer.unref();
        })
      ]).catch((err) => {
        if (shuttingDown) throw err;
        throw err;
      });

      const actualApiTarget = apiBaseUrl || fallbackApiUrl;
      const viteChild = spawnNpm(
        ["--workspace", "studio/frontend", "run", "dev", "--", "--port", String(frontendPort), "--strictPort"],
        {
          label: "vite",
          colorCode: "35",
          cwd: rootDir,
          isShuttingDown: () => shuttingDown,
          env: {
            ...process.env,
            REFOLIO_API_TARGET: actualApiTarget,
            REFOLIO_FRONTEND_PORT: String(frontendPort)
          }
        }
      );
      children.push(viteChild);

      viteChild.once("exit", (code, signal) => {
        if (!shuttingDown) {
          console.error(`[dev] Vite exited (code=${code}, signal=${signal}); stopping Go server.`);
          shutdown(code ?? 1);
        }
      });

      await waitForHttpReady(frontendUrl, viteChild, VITE_READY_TIMEOUT_MS, abortController.signal);
      console.log(`\n[dev] Refolio Web Studio ready:`);
      console.log(`      Frontend (HMR): ${frontendUrl}`);
      console.log(`      Local API:      ${actualApiTarget}\n`);
      return;
    }

    // Desktop mode: start Vite first so Wails v3 FRONTEND_DEVSERVER_URL connects immediately.
    console.log("[dev] Starting Refolio Desktop (Vite HMR + Wails v3)...");

    const viteChild = spawnNpm(
      ["--workspace", "studio/frontend", "run", "dev", "--", "--port", String(frontendPort), "--strictPort"],
      {
        label: "vite",
        colorCode: "35",
        cwd: rootDir,
        isShuttingDown: () => shuttingDown,
        env: {
          ...process.env,
          REFOLIO_API_TARGET: `http://127.0.0.1:${apiPort ?? DEFAULT_API_PORT}`,
          REFOLIO_FRONTEND_PORT: String(frontendPort)
        }
      }
    );
    children.push(viteChild);

    viteChild.once("exit", (code, signal) => {
      if (!shuttingDown) {
        console.error(`[dev] Vite exited (code=${code}, signal=${signal}); stopping Desktop app.`);
        shutdown(code ?? 1);
      }
    });

    await waitForHttpReady(frontendUrl, viteChild, VITE_READY_TIMEOUT_MS, abortController.signal);

    console.log(`[dev] Vite ready at ${frontendUrl}; launching Wails v3 desktop app...`);
    const desktopChild = spawnManaged("go", ["run", "./cmd/desktop", "-verbose", ...goFlags], {
      label: "desktop",
      colorCode: "32",
      cwd: studioDir,
      isShuttingDown: () => shuttingDown,
      env: {
        ...process.env,
        FRONTEND_DEVSERVER_URL: frontendUrl
      }
    });
    children.push(desktopChild);

    desktopChild.once("exit", (code, signal) => {
      if (!shuttingDown) {
        console.log(`[dev] Desktop app closed (code=${code}, signal=${signal}); stopping Vite.`);
        shutdown(code ?? 0);
      }
    });
  } catch (err) {
    if (!shuttingDown) {
      console.error(`[dev] Failed to start (${mode}): ${err instanceof Error ? err.message : String(err)}`);
      shutdown(1);
    }
  }
}

void main();
