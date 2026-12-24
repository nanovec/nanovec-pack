#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";

const SECRET_FILE_BASENAME_PATTERNS = [
  /^\.env(\..+)?$/i,
  /^id_rsa(\..+)?$/i,
  /^id_ed25519(\..+)?$/i,
  /^id_ecdsa(\..+)?$/i,
  /^id_dsa(\..+)?$/i,
  /^credentials(\..+)?$/i,
  /^secrets?(\..+)?$/i,
  /^\.npmrc$/i,
  /^\.pypirc$/i,
  /^\.netrc$/i,
];

const SECRET_FILE_EXT_PATTERNS = [
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.jks$/i,
  /\.keystore$/i,
  /\.kdbx$/i,
];

const SECRET_PATH_SEGMENT_PATTERNS = [/^\.ssh$/i, /^\.aws$/i, /^\.gnupg$/i];

function isSecretFile(relPath) {
  const segments = relPath.split("/");
  const base = segments[segments.length - 1];

  for (const seg of segments.slice(0, -1)) {
    if (SECRET_PATH_SEGMENT_PATTERNS.some((re) => re.test(seg))) {
      return true;
    }
  }
  if (SECRET_FILE_BASENAME_PATTERNS.some((re) => re.test(base))) {
    return true;
  }
  if (SECRET_FILE_EXT_PATTERNS.some((re) => re.test(base))) {
    return true;
  }
  return false;
}

function normalizePosixRel(rawPath) {
  return rawPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+/g, "/");
}

function findActiveManifest(realRoot) {
  const packsDir = path.join(realRoot, ".nanovec", "packs");

  const explicitTaskId = process.env.NANOVEC_TASK_ID;
  if (explicitTaskId !== undefined && explicitTaskId !== "") {
    if (!/^[A-Za-z0-9_-]+$/.test(explicitTaskId)) {
      return { error: `Invalid NANOVEC_TASK_ID "${explicitTaskId}".` };
    }
    const candidate = path.join(packsDir, explicitTaskId, "manifest.json");
    if (!fs.existsSync(candidate)) {
      return { error: `Active manifest.json not found for NANOVEC_TASK_ID "${explicitTaskId}".` };
    }
    return { taskId: explicitTaskId, manifestPath: candidate };
  }

  const activePackPath = path.join(realRoot, ".nanovec", "active-pack.json");
  if (!fs.existsSync(activePackPath)) {
    return null;
  }

  let active;
  try {
    active = JSON.parse(fs.readFileSync(activePackPath, "utf8"));
  } catch {
    return { error: "Failed to parse .nanovec/active-pack.json while pack guard is active." };
  }

  const taskId = active?.task_id;
  if (typeof taskId !== "string" || !/^[A-Za-z0-9_-]+$/.test(taskId)) {
    return { error: "Invalid or missing task_id in .nanovec/active-pack.json." };
  }

  const manifestPath = path.join(packsDir, taskId, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return { error: `Active pack manifest.json not found for task "${taskId}".` };
  }

  return { taskId, manifestPath };
}

function hasActivePackIndicator(dir) {
  if (process.env.NANOVEC_TASK_ID) return true;
  if (!dir) return false;
  try {
    const real = fs.realpathSync(dir);
    return fs.existsSync(path.join(real, ".nanovec", "active-pack.json"));
  } catch {
    return false;
  }
}

function resolveTargetRelPath(rawTarget, realRoot) {
  if (typeof rawTarget !== "string" || rawTarget.trim().length === 0) {
    return { error: "Missing or empty target path while pack guard is active." };
  }

  const absTarget = path.isAbsolute(rawTarget)
    ? path.resolve(rawTarget)
    : path.resolve(realRoot, rawTarget);

  let checkedPath = absTarget;
  if (fs.existsSync(absTarget)) {
    try {
      checkedPath = fs.realpathSync(absTarget);
    } catch {
      return { error: `Cannot resolve real path for "${rawTarget}".` };
    }
  } else {
    let cursor = path.dirname(absTarget);
    while (!fs.existsSync(cursor)) {
      const parent = path.dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
    if (fs.existsSync(cursor)) {
      try {
        const realParent = fs.realpathSync(cursor);
        const tail = path.relative(cursor, absTarget);
        checkedPath = path.join(realParent, tail);
      } catch {
        return { error: `Cannot resolve parent directory for "${rawTarget}".` };
      }
    }
  }

  const rel = path.relative(realRoot, checkedPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return { error: `Path "${rawTarget}" escapes workspace root.` };
  }

  const posixRel = normalizePosixRel(rel);
  if (!posixRel || posixRel === "." || posixRel.split("/").includes("..")) {
    return { error: `Invalid target path "${rawTarget}".` };
  }

  return { relPath: posixRel };
}

function allow() {
  process.stdout.write("{}\n");
}

function deny(reason) {
  process.stdout.write(`${JSON.stringify({ decision: "deny", reason })}\n`);
}

function main() {
  let rawInput = "";
  try {
    rawInput = fs.readFileSync(0, "utf8");
  } catch {
    if (hasActivePackIndicator(process.cwd())) {
      deny("Blocked by pack-guard: failed to read hook input while pack is active.");
      return;
    }
    allow();
    return;
  }

  if (!rawInput.trim()) {
    if (hasActivePackIndicator(process.cwd())) {
      deny("Blocked by pack-guard: empty hook input while pack is active.");
      return;
    }
    allow();
    return;
  }

  let payload;
  try {
    payload = JSON.parse(rawInput);
  } catch {
    if (hasActivePackIndicator(process.cwd())) {
      deny("Blocked by pack-guard: malformed JSON hook input while pack is active.");
      return;
    }
    allow();
    return;
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    if (hasActivePackIndicator(process.cwd())) {
      deny("Blocked by pack-guard: invalid hook payload while pack is active.");
      return;
    }
    allow();
    return;
  }

  const cwd = payload?.cwd ?? payload?.workspacePaths?.[0] ?? process.cwd();
  if (!cwd || typeof cwd !== "string") {
    if (hasActivePackIndicator(process.cwd())) {
      deny("Blocked by pack-guard: missing workspace cwd while pack is active.");
      return;
    }
    allow();
    return;
  }

  let realRoot;
  try {
    realRoot = fs.realpathSync(cwd);
  } catch {
    if (hasActivePackIndicator(process.cwd())) {
      deny(`Blocked by pack-guard: cannot resolve workspace cwd "${cwd}" while pack is active.`);
      return;
    }
    allow();
    return;
  }

  const active = findActiveManifest(realRoot);
  if (!active) {
    allow();
    return;
  }
  if (active.error) {
    deny(`Blocked by pack-guard: ${active.error}`);
    return;
  }

  const args = payload?.toolCall?.args;
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    deny("Blocked by pack-guard: missing or invalid toolCall.args while pack is active.");
    return;
  }
  const rawTarget =
    args.Path ??
    args.path ??
    args.TargetFile ??
    args.target_file ??
    args.file_path ??
    args.FilePath ??
    args.filePath ??
    args.targetFile ??
    null;

  const resolved = resolveTargetRelPath(rawTarget, realRoot);
  if (!resolved || resolved.error) {
    deny(`Blocked by pack-guard: ${resolved?.error ?? "Invalid target path."}`);
    return;
  }

  const { relPath } = resolved;
  if (relPath === ".nanovec" || relPath.startsWith(".nanovec/")) {
    deny(
      `Blocked by pack-guard (task ${active.taskId}): modifying "${relPath}" under .nanovec/ is forbidden while a pack is active.`
    );
    return;
  }

  if (isSecretFile(relPath)) {
    deny(`Blocked by pack-guard: "${relPath}" is a restricted secret file.`);
    return;
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(active.manifestPath, "utf8"));
  } catch {
    deny(`Blocked by pack-guard (task ${active.taskId}): failed to read or parse manifest.json.`);
    return;
  }

  const allowedList = manifest?.plan?.allowed_edit_files;
  if (!Array.isArray(allowedList)) {
    deny(
      `Blocked by pack-guard (task ${active.taskId}): manifest.json is missing valid plan.allowed_edit_files.`
    );
    return;
  }

  const normalizedAllowed = allowedList
    .filter((p) => typeof p === "string" && p.trim().length > 0)
    .map((p) => normalizePosixRel(p));

  if (normalizedAllowed.includes(relPath)) {
    allow();
    return;
  }

  deny(
    `Blocked by pack-guard (task ${active.taskId}): "${relPath}" is outside allowed_edit_files [${normalizedAllowed.join(", ")}]. Use NEED_CONTEXT if additional files are required.`
  );
}

try {
  main();
} catch (err) {
  if (hasActivePackIndicator(process.cwd())) {
    deny(`Blocked by pack-guard: unexpected internal error (${err?.message ?? "unknown"}).`);
  } else {
    allow();
  }
}
