#!/usr/bin/env node
import {
  EXIT_CODES,
  PackError,
  UsageError,
  runInstallPlugin,
  runPack,
  runPackClose,
  runPackExpand,
  runPackGuard,
  runPackVerify,
} from "../src/pack.mjs";

const BOOLEAN_OPTIONS = new Set(["strict", "workspace"]);

function parseArgs(argv) {
  const positionals = [];
  const options = {};

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith("--")) {
      const key = token.slice(2);
      if (!key) {
        throw new UsageError(`Invalid option "${token}".`);
      }
      if (BOOLEAN_OPTIONS.has(key)) {
        options[key] = true;
        continue;
      }
      if (i + 1 >= argv.length) {
        throw new UsageError(`Option "--${key}" requires a value.`);
      }
      options[key] = argv[i + 1];
      i += 1;
    } else {
      positionals.push(token);
    }
  }

  return { positionals, options };
}

function assertAllowedOptions(options, allowedKeys, commandName) {
  for (const key of Object.keys(options)) {
    if (!allowedKeys.has(key)) {
      throw new UsageError(`Unknown option "--${key}" for "${commandName}".`);
    }
  }
}

function main(argv) {
  if (argv.length === 0) {
    throw new UsageError(
      "Subcommand required: install [--workspace] | pack <plan.json> | pack-expand <task_id> ... | pack-verify <task_id> | pack-guard <task_id> --file <path> | pack-close [<task_id>]"
    );
  }

  const [subcommand, ...rest] = argv;
  const { positionals, options } = parseArgs(rest);

  if (subcommand === "pack") {
    assertAllowedOptions(options, new Set(["root"]), "pack");
    if (positionals.length !== 1) {
      throw new UsageError("Usage: pack <plan.json> [--root <dir>]");
    }
    const result = runPack({
      planPath: positionals[0],
      rootDir: options.root ?? process.cwd(),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return EXIT_CODES.OK;
  }

  if (subcommand === "pack-expand") {
    assertAllowedOptions(
      options,
      new Set(["symbol", "file", "lines", "reason", "role", "root"]),
      "pack-expand"
    );
    if (positionals.length !== 1) {
      throw new UsageError(
        'Usage: pack-expand <task_id> --symbol <name> --file <path> --lines <start>-<end> --reason "<reason>" [--root <dir>]'
      );
    }
    const result = runPackExpand({
      taskId: positionals[0],
      symbol: options.symbol,
      file: options.file,
      lines: options.lines,
      reason: options.reason,
      role: options.role ?? "read",
      rootDir: options.root ?? process.cwd(),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return EXIT_CODES.OK;
  }

  if (subcommand === "pack-verify") {
    assertAllowedOptions(options, new Set(["root"]), "pack-verify");
    if (positionals.length !== 1) {
      throw new UsageError("Usage: pack-verify <task_id> [--root <dir>]");
    }
    const result = runPackVerify({
      taskId: positionals[0],
      rootDir: options.root ?? process.cwd(),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.ok ? EXIT_CODES.OK : EXIT_CODES.VERIFY_OUTSIDE_ALLOWED;
  }

  if (subcommand === "pack-guard") {
    assertAllowedOptions(options, new Set(["file", "root", "strict"]), "pack-guard");
    if (positionals.length !== 1) {
      throw new UsageError(
        "Usage: pack-guard <task_id> --file <target_path> [--root <dir>] [--strict]"
      );
    }
    const result = runPackGuard({
      taskId: positionals[0],
      file: options.file,
      rootDir: options.root ?? process.cwd(),
      strict: Boolean(options.strict),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return result.ok ? EXIT_CODES.OK : EXIT_CODES.VERIFY_OUTSIDE_ALLOWED;
  }

  if (subcommand === "pack-close") {
    assertAllowedOptions(options, new Set(["root"]), "pack-close");
    if (positionals.length > 1) {
      throw new UsageError("Usage: pack-close [<task_id>] [--root <dir>]");
    }
    const result = runPackClose({
      taskId: positionals[0],
      rootDir: options.root ?? process.cwd(),
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return EXIT_CODES.OK;
  }

  if (subcommand === "install") {
    assertAllowedOptions(options, new Set(["workspace", "root", "target"]), "install");
    if (positionals.length !== 0) {
      throw new UsageError("Usage: install [--workspace] [--root <dir>] [--target <dir>]");
    }
    const result = runInstallPlugin({
      workspace: Boolean(options.workspace),
      rootDir: options.root ?? process.cwd(),
      targetDir: options.target,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return EXIT_CODES.OK;
  }

  throw new UsageError(
    `Unknown subcommand "${subcommand}". Expected one of: install, pack, pack-expand, pack-verify, pack-guard, pack-close.`
  );
}

try {
  const exitCode = main(process.argv.slice(2));
  process.exitCode = exitCode;
} catch (err) {
  if (err instanceof PackError) {
    process.stderr.write(
      `${JSON.stringify({ ok: false, error: err.code, message: err.message })}\n`
    );
    process.exitCode = err.exitCode;
  } else {
    process.stderr.write(
      `${JSON.stringify({ ok: false, error: "internal_error", message: "Unexpected error occurred." })}\n`
    );
    process.exitCode = 1;
  }
}
