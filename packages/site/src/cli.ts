import path from "node:path";
import {
  buildWorkspaceDirToOutput,
  checkWorkspaceDir,
  gcWorkspaceAssets,
  initWorkspaceDir
} from "./workspace-fs";

const HELP_TEXT = `Refolio Workspace CLI

Usage:
  refolio init [dir] [--title <title>] [--force]
  refolio build [dir] [-o|--out <dist-dir>] [--include-drafts]
  refolio check [dir]
  refolio gc [dir] [--dry-run]

Commands:
  init    Scaffold a Workspace v1 repository (refolio.yaml, projects/, .github/workflows/deploy.yml)
  build   Compile local Workspace MDX/YAML/assets into a zero-CDN static site
  check   Validate YAML configs, MDX syntax, and asset/widget references
  gc      Find or remove unreferenced files in global assets/
`;

type ParsedArgs = {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
};

export function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "-o" || arg === "--out") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        flags.out = next;
        i += 1;
      }
    } else if (arg.startsWith("--out=")) {
      flags.out = arg.slice("--out=".length);
    } else if (arg === "--title") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        flags.title = next;
        i += 1;
      }
    } else if (arg.startsWith("--title=")) {
      flags.title = arg.slice("--title=".length);
    } else if (arg === "--include-drafts") {
      flags.includeDrafts = true;
    } else if (arg === "--dry-run") {
      flags.dryRun = true;
    } else if (arg === "--force") {
      flags.force = true;
    } else if (arg === "-h" || arg === "--help") {
      flags.help = true;
    } else if (!arg.startsWith("-")) {
      positionals.push(arg);
    }
  }

  return {
    command: positionals[0] || "",
    positionals: positionals.slice(1),
    flags
  };
}

export async function runCli(
  argv: string[],
  io: { stdout: (msg: string) => void; stderr: (msg: string) => void } = {
    stdout: (msg) => process.stdout.write(`${msg}\n`),
    stderr: (msg) => process.stderr.write(`${msg}\n`)
  }
): Promise<number> {
  const { command, positionals, flags } = parseCliArgs(argv);

  if (!command || flags.help || command === "help") {
    io.stdout(HELP_TEXT.trimEnd());
    return 0;
  }

  const workspaceDir = path.resolve(positionals[0] || ".");

  try {
    switch (command) {
      case "init": {
        const res = await initWorkspaceDir(workspaceDir, {
          title: typeof flags.title === "string" ? flags.title : undefined,
          force: Boolean(flags.force)
        });
        io.stdout(`Initialized Refolio Workspace at ${workspaceDir}`);
        for (const f of res.createdFiles) io.stdout(`  + ${f}`);
        for (const f of res.skippedFiles) io.stdout(`  = ${f} (kept existing)`);
        return 0;
      }

      case "build": {
        const outDir = typeof flags.out === "string"
          ? path.resolve(flags.out)
          : path.join(workspaceDir, "dist");
        const res = await buildWorkspaceDirToOutput(workspaceDir, outDir, {
          includeDrafts: Boolean(flags.includeDrafts)
        });
        for (const w of res.warnings) {
          io.stderr(`warn: ${w}`);
        }
        io.stdout(
          `Built static site to ${res.outDir} (${res.stats.projectCount} projects, ${res.stats.pageCount} pages, ${res.stats.assetCount} media assets, ${res.stats.fileCount} files)`
        );
        return 0;
      }

      case "check": {
        const res = await checkWorkspaceDir(workspaceDir);
        for (const w of res.warnings) io.stderr(`warn: ${w}`);
        for (const e of res.errors) io.stderr(`error: ${e}`);
        io.stdout(
          `Checked ${workspaceDir}: ${res.stats.projectCount} projects, ${res.stats.pageCount} pages, ${res.stats.widgetCount} widgets, ${res.stats.assetCount} assets (${res.errors.length} errors, ${res.warnings.length} warnings)`
        );
        return res.ok ? 0 : 1;
      }

      case "gc": {
        const dryRun = Boolean(flags.dryRun);
        const res = await gcWorkspaceAssets(workspaceDir, { dryRun });
        if (res.orphanedAssets.length === 0) {
          io.stdout(`No orphaned assets found (${res.totalAssets} total, ${res.referencedCount} referenced).`);
          return 0;
        }
        for (const orphan of res.orphanedAssets) {
          io.stdout(`${dryRun ? "  [dry-run] would remove" : "  removed"} ${orphan}`);
        }
        io.stdout(
          dryRun
            ? `Found ${res.orphanedAssets.length} orphaned asset(s). Re-run without --dry-run to remove.`
            : `Removed ${res.deletedAssets.length} orphaned asset(s).`
        );
        return 0;
      }

      default:
        io.stderr(`Unknown command: ${command}\n\n${HELP_TEXT.trimEnd()}`);
        return 1;
    }
  } catch (err) {
    io.stderr(`Error: ${(err as Error).message}`);
    return 1;
  }
}

// Run directly when invoked as a CLI entry
const isMain = typeof process !== "undefined"
  && Array.isArray(process.argv)
  && process.argv[1]
  && (process.argv[1].endsWith("refolio.mjs") || process.argv[1].endsWith("cli.ts") || process.argv[1].endsWith("refolio"));

if (isMain) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
