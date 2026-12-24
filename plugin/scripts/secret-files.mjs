import path from "node:path";

export const SECRET_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p8",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".ppk",
  ".kdbx",
  ".tfstate",
]);

export const SECRET_EXACT_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".htpasswd",
  ".pgpass",
  ".dockercfg",
  ".git-credentials",
  ".kube",
]);

export const SECRET_SSH_KEY_RE = /^id_(rsa|dsa|ecdsa|ed25519)(\..+)?$/i;

export const SECRET_DIR_SEGMENTS = new Set([".ssh", ".aws", ".gnupg", ".kube"]);

export const SECRET_CREDENTIAL_FILE_RE =
  /^(?:credentials(?:\..+)?|secrets?(?:\..+)?|service[-_]?account[^/]*)$/i;

export const SECRET_REL_PATH_PATTERNS = [/(?:^|\/)\.docker\/config\.json$/i];

/**
 * Check whether a normalized POSIX relative path refers to a restricted secret file.
 * Shared single source of truth for both src/pack.mjs and plugin/scripts/pack-guard-hook.mjs.
 */
export function matchSecretFileReason(relPath) {
  const normalized = String(relPath || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized) return null;

  if (SECRET_REL_PATH_PATTERNS.some((re) => re.test(normalized))) {
    return "Secret config path is forbidden";
  }

  const segments = normalized.split("/");
  const baseName = segments[segments.length - 1];
  const lowerBase = baseName.toLowerCase();

  for (const seg of segments.slice(0, -1)) {
    if (SECRET_DIR_SEGMENTS.has(seg.toLowerCase())) {
      return "Secret directory is forbidden";
    }
  }

  if (
    SECRET_EXACT_BASENAMES.has(lowerBase) ||
    lowerBase.startsWith(".env.") ||
    SECRET_SSH_KEY_RE.test(baseName) ||
    SECRET_CREDENTIAL_FILE_RE.test(baseName)
  ) {
    return "Secret or credential file is forbidden";
  }

  const ext = path.posix.extname(lowerBase);
  if (SECRET_EXTENSIONS.has(ext)) {
    return "Key, certificate, or state file is forbidden";
  }

  return null;
}

export function isSecretFile(relPath) {
  return matchSecretFileReason(relPath) !== null;
}
