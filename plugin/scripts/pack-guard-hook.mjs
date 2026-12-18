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
  if (explicitTaskId && /^[A-Za-z0-9_-]+$/.test(explicitTaskId)) {
    const candidate = path.join(packsDir, explicitTaskId, "manifest.json");
    if (fs.existsSync(candidate)) {
      return { taskId: explicitTaskId, manifestPath: candidate };
    }
    return null;
  }

  const activePackPath = path.join(realRoot, ".nanovec", "active-pack.json");
  if (!fs.existsSync(activePackPath)) {
    return null;
  }

  let active;
  try {
    active = JSON.parse(fs.readFileSync(activePackPath, "utf8"));
  } catch {
    return null;
  }

  const taskId = active?.task_id;
  if (typeof taskId !== "string" || !/^[A-Za-z0-9_-]+$/.test(taskId)) {
    return null;
  }

  const manifestPath = path.join(packsDir, taskId, "manifest.json");
  if (!fs.existsSync(manifestPath)) {
    return null;
  }

  return { taskId, manifestPath };
}

function resolveTargetRelPath(rawTarget, realRoot) {
  if (typeof rawTarget !== "string" || rawTarget.trim().length === 0) {
    return null;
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
    allow();
    return;
  }

  if (!rawInput.trim()) {
    allow();
    return;
  }

  let payload;
  try {
    payload = JSON.parse(rawInput);
  } catch {
    allow();
    return;
  }

  const args = payload?.toolCall?.args ?? {};
  const rawTarget = args.Path ?? args.path ?? args.TargetFile ?? args.file_path ?? null;
  const cwd = payload?.cwd ?? payload?.workspacePaths?.[0] ?? process.cwd();

  if (!rawTarget || typeof rawTarget !== "string" || !cwd) {
    allow();
    return;
  }

  let realRoot;
  try {
    realRoot = fs.realpathSync(cwd);
  } catch {
    allow();
    return;
  }

  const active = findActiveManifest(realRoot);
  if (!active) {
    allow();
    return;
  }

  const resolved = resolveTargetRelPath(rawTarget, realRoot);
  if (!resolved) {
    allow();
    return;
  }
  if (resolved.error) {
    deny(`Blocked by pack-guard: ${resolved.error}`);
    return;
  }

  const { relPath } = resolved;
  if (relPath === ".nanovec" || relPath.startsWith(".nanovec/")) {
    allow();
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
    allow();
    return;
  }

  const allowedList = manifest?.plan?.allowed_edit_files;
  if (!Array.isArray(allowedList)) {
    allow();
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

main();
