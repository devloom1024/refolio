#!/usr/bin/env node
/**
 * Cross-platform desktop packaging script for Refolio (Wails v3).
 *
 * - macOS:   Builds studio/bin/Refolio.app (Info.plist + icon.icns + ad-hoc codesign)
 *            Pass --dmg to additionally produce studio/bin/Refolio-<version>-macos-<arch>.dmg
 * - Windows: Builds studio/bin/Refolio.exe with -H=windowsgui (no console window)
 * - Linux:   Builds studio/bin/refolio alongside refolio.desktop and icon
 *
 * Flags:
 *   --skip-frontend   Skip rebuilding packages/core runtime and studio/frontend dist
 *   --dmg             (macOS only) Also package a distributable .dmg installer
 *   --version <ver>   Override embedded app version (defaults to REFOLIO_VERSION / git tag / package.json)
 */

import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const studioDir = path.join(rootDir, "studio");
const binDir = path.join(studioDir, "bin");
const buildAssetsDir = path.join(studioDir, "build");

const args = process.argv.slice(2);
const skipFrontend = args.includes("--skip-frontend");
const createDmg = args.includes("--dmg");
const versionFlagIdx = args.indexOf("--version");
const explicitVersion = versionFlagIdx >= 0 ? args[versionFlagIdx + 1] : undefined;

function resolveVersion() {
  const candidate = explicitVersion || process.env.REFOLIO_VERSION;
  if (candidate && candidate.trim()) {
    return candidate.trim().replace(/^v/i, "");
  }
  try {
    const tag = execSync("git describe --tags --abbrev=0 --match 'v[0-9]*'", {
      cwd: rootDir,
      stdio: ["ignore", "pipe", "ignore"]
    })
      .toString()
      .trim();
    if (tag) return tag.replace(/^v/i, "");
  } catch {
    // Fallback to package.json version
  }
  const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
  return (pkg.version || "0.8.0").replace(/^v/i, "");
}

function run(cmd, cmdArgs, options = {}) {
  console.log(`> ${cmd} ${cmdArgs.join(" ")}`);
  execFileSync(cmd, cmdArgs, { stdio: "inherit", ...options });
}

function runNpm(npmArgs) {
  if (process.platform === "win32") {
    run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm", ...npmArgs], { cwd: rootDir });
  } else {
    run("npm", npmArgs, { cwd: rootDir });
  }
}

function buildIcns(sourcePng, outputIcns) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "refolio-icns-"));
  const iconsetDir = path.join(tmpDir, "icon.iconset");
  fs.mkdirSync(iconsetDir, { recursive: true });

  const sizes = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024]
  ];

  try {
    const dockPng = path.join(tmpDir, "dock.png");
    run("go", ["run", "./build/darwin", sourcePng, dockPng], { cwd: studioDir });
    for (const [filename, size] of sizes) {
      execFileSync("sips", ["-z", String(size), String(size), dockPng, "--out", path.join(iconsetDir, filename)], {
        stdio: "ignore"
      });
    }
    execFileSync("iconutil", ["-c", "icns", iconsetDir, "-o", outputIcns], { stdio: "inherit" });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function packageMacOS(version, ldflags) {
  const appDir = path.join(binDir, "Refolio.app");
  const contentsDir = path.join(appDir, "Contents");
  const macosDir = path.join(contentsDir, "MacOS");
  const resourcesDir = path.join(contentsDir, "Resources");

  fs.rmSync(appDir, { recursive: true, force: true });
  fs.mkdirSync(macosDir, { recursive: true });
  fs.mkdirSync(resourcesDir, { recursive: true });

  const binaryPath = path.join(macosDir, "refolio");
  run("go", ["build", "-tags", "embed_webui", "-ldflags", ldflags, "-o", binaryPath, "./cmd/desktop"], {
    cwd: studioDir
  });

  // Render Info.plist
  const plistTemplate = fs.readFileSync(path.join(buildAssetsDir, "darwin", "Info.plist.tmpl"), "utf8");
  const plist = plistTemplate.replaceAll("{{VERSION}}", version);
  fs.writeFileSync(path.join(contentsDir, "Info.plist"), plist, "utf8");

  // The packaged app uses this icon both before and after Wails starts.
  buildIcns(path.join(buildAssetsDir, "appicon.png"), path.join(resourcesDir, "icon.icns"));

  // Ad-hoc sign so Apple Silicon LaunchServices / Gatekeeper launches cleanly without Terminal
  try {
    run("codesign", ["--force", "--deep", "--sign", "-", appDir]);
  } catch (err) {
    console.warn("Warning: ad-hoc codesign failed (continuing):", err.message);
  }

  console.log(`\n✓ Built macOS app bundle: ${path.relative(rootDir, appDir)}`);

  if (createDmg) {
    const arch = process.arch === "arm64" ? "arm64" : process.arch === "x64" ? "amd64" : process.arch;
    const dmgPath = path.join(binDir, `Refolio-${version}-macos-${arch}.dmg`);
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), "refolio-dmg-"));

    try {
      fs.rmSync(dmgPath, { force: true });
      run("cp", ["-R", appDir, path.join(stagingDir, "Refolio.app")]);
      fs.symlinkSync("/Applications", path.join(stagingDir, "Applications"));
      run("hdiutil", [
        "create",
        "-volname",
        "Refolio",
        "-srcfolder",
        stagingDir,
        "-ov",
        "-format",
        "UDZO",
        dmgPath
      ]);
      console.log(`✓ Built macOS DMG: ${path.relative(rootDir, dmgPath)}`);
    } finally {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    }
  }
}

function packageWindows(ldflags) {
  fs.mkdirSync(binDir, { recursive: true });
  const exePath = path.join(binDir, "Refolio.exe");
  const winLdflags = `${ldflags} -H=windowsgui`;
  run("go", ["build", "-tags", "embed_webui", "-ldflags", winLdflags, "-o", exePath, "./cmd/desktop"], {
    cwd: studioDir,
    env: { ...process.env, CGO_ENABLED: "0" }
  });
  console.log(`\n✓ Built Windows GUI executable: ${path.relative(rootDir, exePath)}`);
}

function packageLinux(ldflags) {
  fs.mkdirSync(binDir, { recursive: true });
  const binaryPath = path.join(binDir, "refolio");
  run("go", ["build", "-tags", "embed_webui", "-ldflags", ldflags, "-o", binaryPath, "./cmd/desktop"], {
    cwd: studioDir
  });

  const desktopTmpl = path.join(buildAssetsDir, "linux", "refolio.desktop.tmpl");
  if (fs.existsSync(desktopTmpl)) {
    fs.copyFileSync(desktopTmpl, path.join(binDir, "refolio.desktop"));
  }
  const sourcePng = path.join(buildAssetsDir, "appicon.png");
  if (fs.existsSync(sourcePng)) {
    fs.copyFileSync(sourcePng, path.join(binDir, "refolio.png"));
  }
  console.log(`\n✓ Built Linux desktop binary: ${path.relative(rootDir, binaryPath)}`);
}

function main() {
  const version = resolveVersion();
  console.log(`Packaging Refolio Desktop v${version} (${process.platform}/${process.arch})...`);

  if (!skipFrontend) {
    runNpm(["run", "build:runtime"]);
    runNpm(["run", "build:studio"]);
  }

  fs.mkdirSync(binDir, { recursive: true });
  const ldflags = `-s -w -X github.com/devloom1024/refolio/studio/internal/config.Version=${version}`;

  if (process.platform === "darwin") {
    packageMacOS(version, ldflags);
  } else if (process.platform === "win32") {
    packageWindows(ldflags);
  } else {
    packageLinux(ldflags);
  }
}

main();
