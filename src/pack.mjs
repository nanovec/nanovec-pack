import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const EXIT_CODES = Object.freeze({
  OK: 0,
  USAGE_ERROR: 2,
  PLAN_VALIDATION_ERROR: 3,
  SECURITY_ERROR: 4,
  BUDGET_EXCEEDED: 5,
  VERIFY_OUTSIDE_ALLOWED: 6,
});

export class PackError extends Error {
  constructor(code, exitCode, message) {
    super(message);
    this.name = "PackError";
    this.code = code;
    this.exitCode = exitCode;
  }
}

export class UsageError extends PackError {
  constructor(message) {
    super("usage_error", EXIT_CODES.USAGE_ERROR, message);
    this.name = "UsageError";
  }
}

export class PlanValidationError extends PackError {
  constructor(message) {
    super("plan_validation_error", EXIT_CODES.PLAN_VALIDATION_ERROR, message);
    this.name = "PlanValidationError";
  }
}

export class SecurityError extends PackError {
  constructor(message) {
    super("security_error", EXIT_CODES.SECURITY_ERROR, message);
    this.name = "SecurityError";
  }
}

export class BudgetExceededError extends PackError {
  constructor(message) {
    super("budget_exceeded", EXIT_CODES.BUDGET_EXCEEDED, message);
    this.name = "BudgetExceededError";
  }
}

const EXECUTOR_INSTRUCTION =
  "このPACKだけ読んで編集すること。リポジトリ探索禁止。編集は許可ファイル内のみ。情報が足りなければ推測せず `NEED_CONTEXT: <シンボル名> / <理由>` と1行だけ返して止まること。受け入れ条件を満たせない場合は `BLOCKED: <理由>` と返すこと。";

const PLAN_ALLOWED_KEYS = new Set([
  "task_id",
  "goal",
  "routing",
  "routing_reason",
  "targets",
  "allowed_edit_files",
  "forbidden",
  "acceptance",
  "tests",
  "budget_tokens",
  "risk",
  "unknowns",
]);

const TARGET_ALLOWED_KEYS = new Set(["symbol", "file", "lines", "role", "reason"]);

const VALID_ROLES = new Set(["edit", "read", "test"]);
const VALID_RISKS = new Set(["low", "medium", "high"]);
const VALID_ROUTINGS = new Set(["pack", "direct"]);

const ROLE_PRIORITY = Object.freeze({
  edit: 3,
  test: 2,
  read: 1,
});

const ROLE_DISPLAY_ORDER = ["edit", "read", "test"];
const ROLE_LABELS = Object.freeze({
  edit: "編集対象 (edit)",
  read: "参照対象 (read)",
  test: "テスト対象 (test)",
});

const TASK_ID_RE = /^[A-Za-z0-9_-]+$/;
const LINES_RE = /^(\d+)-(\d+)$/;

const MAX_EXPANSIONS = 2;

const SECRET_EXTENSIONS = new Set([
  ".pem",
  ".key",
  ".p12",
  ".pfx",
  ".jks",
  ".keystore",
  ".ppk",
  ".kdbx",
]);

const SECRET_EXACT_BASENAMES = new Set([
  ".env",
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".htpasswd",
  ".pgpass",
  ".dockercfg",
  ".git-credentials",
]);

const SECRET_SSH_KEY_RE = /^id_(rsa|dsa|ecdsa|ed25519)(\..+)?$/i;
const SECRET_DIR_SEGMENTS = new Set([".ssh", ".aws", ".gnupg"]);
const SECRET_CREDENTIAL_FILE_RE =
  /^(credentials|secrets?|service[-_]?account[^/]*)\.(json|ya?ml|toml|ini|conf|txt)$/i;

const SECRET_CONTENT_RULES = [
  {
    name: "private_key_block",
    regex: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
  },
  {
    name: "aws_access_key",
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  },
  {
    name: "github_token",
    regex: /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
  },
  {
    name: "slack_token",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
  },
  {
    name: "api_key_prefix",
    regex: /\b(?:sk-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35}|(?:sk|rk)_live_[0-9A-Za-z]{20,})\b/,
  },
  {
    name: "bearer_jwt",
    regex: /\bBearer\s+[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  },
  {
    name: "secret_assignment",
    regex:
      /\b[A-Za-z0-9_]*(?:SECRET|API_?KEY|ACCESS_?TOKEN|AUTH_?TOKEN|PRIVATE_?KEY|CLIENT_?SECRET|PASSWORD|PASSWD)[A-Za-z0-9_]*\b\s*[:=]\s*["'`](?=[A-Za-z0-9_+/-]*[A-Za-z])(?=[A-Za-z0-9_+/-]*\d)[A-Za-z0-9_+/-]{20,}["'`]/i,
  },
];

const PLACEHOLDER_VALUE_RE =
  /(your[_-]?|example|changeme|placeholder|replace[_-]?me|dummy|sample|test[_-]?key|xxxx|^\*+$|^<.+>$|\$\{|\{\{|process\.env|os\.environ|os\.getenv)/i;

const NON_SECRET_LITERALS = new Set([
  "true",
  "false",
  "null",
  "none",
  "disabled",
  "enabled",
  "required",
  "optional",
  "password",
  "passwd",
  "passphrase",
  "pass",
  "pwd",
  "secret",
  "token",
  "apikey",
  "api_key",
  "string",
  "integer",
  "boolean",
  "undefined",
  "default",
  "bearer",
  "basic",
  "oauth2",
  "anonymous",
  "login",
  "local",
  "radius",
  "tacacs",
  "public",
  "private",
]);

// Extension-agnostic network device CLI patterns (NEC IX / Cisco IOS / Yamaha RTX / Juniper / VyOS)
const NETWORK_CLI_SECRET_RULES = [
  {
    name: "network_cli_password",
    regex:
      /^\s*(?:set\s+)?(?:[a-z0-9_./-]+\s+){0,4}password\s+(?:plain|cipher|encrypted|md5|sha\d*|0|5|7|8|9)\s+(\S{4,})/i,
  },
  {
    name: "nec_ix_auth_password",
    regex: /^\s*authentication\s+password\s+\S+\s+(\S{4,})/i,
  },
  {
    name: "nec_ix_ike_policy_key",
    regex:
      /^\s*(?:ipsec\s+)?ike(?:v2)?\s+policy\b.*?\bkey\s+(?:(?:char|text|encrypted|hex|ascii|plain|cipher)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_ike_psk",
    regex:
      /^\s*(?:ipsec\s+)?ike(?:v2)?\s+(?:pre-?shared-?key|preshared-?key|authentication\s+psk)\b.*?\b(?:(?:key\s+)?(?:char|text|encrypted|hex|ascii|plain|cipher)|key(?!\s+(?:char|text|encrypted|hex|ascii|plain|cipher)\b))\s+(\S{4,})/i,
  },
  {
    name: "network_cli_preshared_key",
    regex:
      /^\s*(?:pre-?shared-?key|preshared-?key)\s+(?:(?:text|key|ascii|hex|plain|cipher|encrypted)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_enable_secret",
    regex:
      /^\s*enable\s+(?:secret|password)\s+(?:(?:0|5|7|8|9|plain|cipher|encrypted|level\s+\d+)\s+)*(\S{4,})/i,
  },
  {
    name: "network_cli_username_secret",
    regex:
      /^\s*username\s+\S+\s+.*?\b(?:secret|password)\s+(?:(?:0|5|7|8|9|plain|cipher|encrypted)\s+)*(\S{4,})/i,
  },
  {
    name: "yamaha_rtx_admin_password",
    regex: /^\s*(?:administrator|login)\s+password\s+(\S{4,})/i,
  },
  {
    name: "yamaha_rtx_pp_auth",
    regex: /^\s*pp\s+auth\s+username\s+\S+\s+(\S{4,})/i,
  },
  {
    name: "network_cli_isakmp_key",
    regex: /^\s*crypto\s+isakmp\s+key\s+(?:(?:0|6|7)\s+)?(\S{4,})/i,
  },
  {
    name: "nec_ix_radius_host_key",
    regex:
      /^\s*radius\s+host\s+\S+.*?\bkey\s+(?:(?:char|text|encrypted|hex|ascii|plain|cipher|0|6|7)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_aaa_key",
    regex:
      /^\s*(?:radius-server|tacacs-server)\b.*?\bkey\s+(?:(?:0|6|7|plain|cipher|encrypted)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_ppp_password",
    regex:
      /^\s*ppp\s+(?:chap|pap)\s+(?:sent-username\s+\S+\s+)?password\s+(?:(?:0|7|plain|cipher|encrypted)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_bgp_neighbor_password",
    regex: /^\s*neighbor\s+\S+\s+password\s+(?:(?:0|7)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_ospf_auth",
    regex:
      /^\s*ip\s+ospf\s+(?:authentication-key\s+(?:(?:0|7)\s+)?|message-digest-key\s+\d+\s+md5\s+(?:(?:0|7)\s+)?)(\S{4,})/i,
  },
  {
    name: "network_cli_ospf_virtual_link",
    regex:
      /^\s*(?:area\s+\S+\s+)?virtual-link\s+\S+.*?\b(?:authentication-key\s+(?:(?:0|7)\s+)?|message-digest-key\s+\d+\s+md5\s+(?:(?:0|7)\s+)?)(\S{4,})/i,
  },
  {
    name: "network_cli_key_string",
    regex: /^\s*key-string\s+(?:(?:0|7)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_hsrp_auth",
    regex:
      /^\s*standby\s+\d+\s+authentication\s+(?:(?:md5\s+key-string|text)\s+)?(?:(?:0|7)\s+)?(\S{4,})/i,
  },
  {
    name: "network_cli_junos_vyos_secret",
    regex:
      /^\s*(?:set\s+.*?\s+)?(?:encrypted-password|plaintext-password|pre-shared-secret|authentication-key)\s+["']?([^\s"']{4,})["']?;?/i,
  },
];

const SECRET_KEY_CORE =
  "(?:[a-z0-9_.-]*(?:(?:password|passwd)(?:[_-]?hash)?|passphrase|secret(?:[_-]?id|[_-][a-z0-9_.-]*)?|api[_-]?key|access[_-]?key|private[_-]?key|signing[_-]?key|encryption[_-]?key|master[_-]?key|auth[_-]?key|(?:auth|token|secret|api[_-]?key)[_-]?header|token(?:[_-][a-z0-9_.-]*)?)|(?:[a-z0-9_.-]+[_-])?(?:pass|pwd))";

const CODE_HARDCODED_SECRET_RE = new RegExp(
  `^\\s*(?:export\\s+)?(?:(?:const|let|var|final|static|public|private|protected|internal|pub|val|readonly|constexpr|extern|inline|mut|volatile|transient|sealed|override|virtual|required)\\s+)*(?:[A-Za-z_][A-Za-z0-9_.:<>\\[\\]*&?]*\\s+){0,3}[*&]*["']?(${SECRET_KEY_CORE})["']?(?:\\[[0-9]*\\])?(?:(?:\\s*:\\s*[A-Za-z_&*][A-Za-z0-9_:<>.\\[\\]|&*? ]{0,32}?|\\s+[A-Za-z_*][A-Za-z0-9_.*\\[\\]]{0,24})\\s*(?::=|=)|\\s*(?::=|=>|=|:))\\s*(?!=)@?(["'\`])([^"'\`\\r\\n]{6,})\\2`,
  "i"
);

const SCRIPT_SECRET_ASSIGN_RE = new RegExp(
  `^\\s*(?:export\\s+|\\$)?["']?(${SECRET_KEY_CORE})["']?(?:\\s*:\\s*[A-Za-z_][A-Za-z0-9_.\\[\\]| ]{0,32}?\\s*=|\\s*(?:[:?+]?=|:))\\s*(?!=)(?:(["'])([^"'\\r\\n]{6,})\\2|([^\\s#;,$"'()[\\]{}]{6,}))`,
  "i"
);

const SQL_SECRET_PASSWORD_RE =
  /\b(?:IDENTIFIED\s+BY|WITH\s+(?:ENCRYPTED\s+)?PASSWORD|SET\s+PASSWORD\s*(?:FOR\s+\S+\s*)?=)\s*(['"])([^'"\r\n]{6,})\1/i;

const DOC_SECRET_ASSIGN_RE =
  /^\s*(?:[-*]\s+)?(?:\*{1,2}|`)?(password|passwd|passphrase|パスワード|暗証番号)(?:\*{1,2}|`)?\s*[:=：]\s*(?:["'`]([^"'`\r\n]{6,})["'`]|([^\s"'`,;()[\]{}]{6,}))/i;

const SCRIPT_SECRET_EXTS = new Set([".sh", ".bash", ".zsh", ".ps1", ".py", ".rb", ".php", ".envrc"]);
const CODE_SECRET_EXTS = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".go",
  ".rs",
  ".rt",
  ".java",
  ".cs",
  ".kt",
  ".kts",
  ".swift",
  ".c",
  ".h",
  ".cpp",
]);
const DOC_SECRET_EXTS = new Set([".md", ".markdown", ".mdx", ".txt", ".rst"]);
const SQL_SECRET_EXTS = new Set([".sql"]);

const BENIGN_KEY_SUFFIX_RE =
  /(?:(?:^|[_.-])(?:label|hint|message|msg|placeholder|title|error|help|desc|description|text|prompt|field|column|header|env|var|file|path|url|uri|type|format|mode|policy|rules?|min|max|length|regex|regexp?|pattern|strings?|chars?|charset|alphabet|prefix|suffix|realm|scheme|scopes?|matcher|validator|parser|extractor|encoding|algorithm|alg|required|optional|enabled|disabled|header_name|name|ref|id)|[a-z](?:Header|Url|Uri|Path|Env|Var|Name|Ref|Hint|Label|Title|Msg|Message|Desc|Description|Text|Prompt|Error|Help|Placeholder|Type|Format|Mode|Policy|Rules?|Min|Max|Length|Regex|Regexp?|Pattern|Strings?|Chars?|Charset|Alphabet|Prefix|Suffix|Realm|Scheme|Scopes?|Matcher|Validator|Parser|Extractor|Encoding|Algorithm|Alg|Required|Optional|Enabled|Disabled|Id))$/;

function isBenignSecretCandidate(keyName, rawVal) {
  const val = String(rawVal || "").trim();
  if (!val) return true;
  if (NON_SECRET_LITERALS.has(val.toLowerCase())) return true;
  if (PLACEHOLDER_VALUE_RE.test(val)) return true;
  if (keyName) {
    const keyStr = String(keyName);
    if (BENIGN_KEY_SUFFIX_RE.test(keyStr)) return true;
    const lowKey = keyStr.toLowerCase().replace(/[^a-z0-9]/g, "");
    const cleanVal = val.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (lowKey && cleanVal === lowKey) return true;
  }
  return false;
}

function detectSecretRule(line, normalizedRelPath) {
  for (const rule of SECRET_CONTENT_RULES) {
    if (rule.regex.test(line)) {
      return rule.name;
    }
  }

  for (const rule of NETWORK_CLI_SECRET_RULES) {
    const m = rule.regex.exec(line);
    if (m && !isBenignSecretCandidate("", m[1])) {
      return rule.name;
    }
  }

  const ext = path.posix.extname(String(normalizedRelPath || "").toLowerCase());

  if (SQL_SECRET_EXTS.has(ext) || SQL_SECRET_PASSWORD_RE.test(line)) {
    const m = SQL_SECRET_PASSWORD_RE.exec(line);
    if (m && !isBenignSecretCandidate("password", m[2])) {
      return "sql_secret_password";
    }
  }

  if (DOC_SECRET_EXTS.has(ext)) {
    const m = DOC_SECRET_ASSIGN_RE.exec(line);
    if (m) {
      const val = m[2] ?? m[3] ?? "";
      if (!isBenignSecretCandidate(m[1], val)) {
        return "doc_secret_assignment";
      }
    }
  }

  if (SCRIPT_SECRET_EXTS.has(ext)) {
    const m = SCRIPT_SECRET_ASSIGN_RE.exec(line);
    if (m) {
      const key = m[1];
      const val = m[3] ?? m[4] ?? "";
      if (!isBenignSecretCandidate(key, val)) {
        return "script_secret_assignment";
      }
    }
  }

  if (CODE_SECRET_EXTS.has(ext)) {
    const m = CODE_HARDCODED_SECRET_RE.exec(line);
    if (m) {
      const key = m[1];
      const val = m[3] ?? "";
      if (!isBenignSecretCandidate(key, val)) {
        return "code_hardcoded_secret";
      }
    }
  }

  return null;
}

const EXT_TO_LANG = Object.freeze({
  ".mjs": "js",
  ".cjs": "js",
  ".js": "js",
  ".jsx": "jsx",
  ".ts": "ts",
  ".tsx": "tsx",
  ".rs": "rust",
  ".rt": "rattle",
  ".py": "python",
  ".go": "go",
  ".json": "json",
  ".md": "markdown",
  ".sh": "bash",
  ".bash": "bash",
  ".yml": "yaml",
  ".yaml": "yaml",
  ".toml": "toml",
  ".sql": "sql",
  ".html": "html",
  ".css": "css",
  ".c": "c",
  ".h": "c",
  ".cpp": "cpp",
  ".java": "java",
});

export function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

export function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

export function validateTaskId(taskId) {
  if (typeof taskId !== "string" || !TASK_ID_RE.test(taskId)) {
    throw new PlanValidationError(
      "task_id must be a non-empty string containing only letters, digits, hyphens, and underscores."
    );
  }
  return taskId;
}

export function parseLineRange(linesStr, contextLabel = "lines") {
  if (typeof linesStr !== "string") {
    throw new PlanValidationError(`${contextLabel} must be a string in "start-end" format.`);
  }
  const match = LINES_RE.exec(linesStr.trim());
  if (!match) {
    throw new PlanValidationError(
      `${contextLabel} must match "start-end" format (e.g. "10-25"), got "${linesStr}".`
    );
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || start > end) {
    throw new PlanValidationError(
      `${contextLabel} must be 1-based with start <= end, got "${linesStr}".`
    );
  }
  return { start, end, lines: `${start}-${end}` };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertNonEmptyStringArray(arr, fieldName, minItems = 0) {
  if (!Array.isArray(arr)) {
    throw new PlanValidationError(`${fieldName} must be an array of strings.`);
  }
  if (arr.length < minItems) {
    throw new PlanValidationError(`${fieldName} must contain at least ${minItems} item(s).`);
  }
  for (let i = 0; i < arr.length; i += 1) {
    if (typeof arr[i] !== "string" || arr[i].trim().length === 0) {
      throw new PlanValidationError(`${fieldName}[${i}] must be a non-empty string.`);
    }
  }
}

function assertStringArray(arr, fieldName) {
  if (!Array.isArray(arr)) {
    throw new PlanValidationError(`${fieldName} must be an array of strings.`);
  }
  for (let i = 0; i < arr.length; i += 1) {
    if (typeof arr[i] !== "string") {
      throw new PlanValidationError(`${fieldName}[${i}] must be a string.`);
    }
  }
}

export function validatePlan(rawPlan) {
  if (!isPlainObject(rawPlan)) {
    throw new PlanValidationError("plan.json must contain a JSON object.");
  }

  for (const key of Object.keys(rawPlan)) {
    if (!PLAN_ALLOWED_KEYS.has(key)) {
      throw new PlanValidationError(`Unknown field in plan.json: "${key}".`);
    }
  }

  const taskId = validateTaskId(rawPlan.task_id);

  if (typeof rawPlan.goal !== "string" || rawPlan.goal.trim().length === 0) {
    throw new PlanValidationError("goal must be a non-empty string.");
  }

  if (typeof rawPlan.routing !== "string" || !VALID_ROUTINGS.has(rawPlan.routing)) {
    throw new PlanValidationError('routing must be either "pack" or "direct".');
  }
  if (rawPlan.routing === "direct") {
    throw new PlanValidationError(
      'routing is "direct"; PACK generation is skipped because this task is not scoped for Pack mode.'
    );
  }

  if (rawPlan.routing_reason !== undefined && typeof rawPlan.routing_reason !== "string") {
    throw new PlanValidationError("routing_reason must be a string.");
  }

  if (!Array.isArray(rawPlan.targets) || rawPlan.targets.length < 1) {
    throw new PlanValidationError("targets must be a non-empty array.");
  }

  const normalizedTargets = rawPlan.targets.map((target, index) => {
    if (!isPlainObject(target)) {
      throw new PlanValidationError(`targets[${index}] must be an object.`);
    }
    for (const key of Object.keys(target)) {
      if (!TARGET_ALLOWED_KEYS.has(key)) {
        throw new PlanValidationError(`Unknown field in targets[${index}]: "${key}".`);
      }
    }
    if (typeof target.symbol !== "string" || target.symbol.trim().length === 0) {
      throw new PlanValidationError(`targets[${index}].symbol must be a non-empty string.`);
    }
    if (typeof target.file !== "string" || target.file.trim().length === 0) {
      throw new PlanValidationError(`targets[${index}].file must be a non-empty string.`);
    }
    if (typeof target.role !== "string" || !VALID_ROLES.has(target.role)) {
      throw new PlanValidationError(`targets[${index}].role must be one of edit, read, test.`);
    }
    if (target.reason !== undefined && typeof target.reason !== "string") {
      throw new PlanValidationError(`targets[${index}].reason must be a string.`);
    }
    const range = parseLineRange(target.lines, `targets[${index}].lines`);
    return {
      symbol: target.symbol.trim(),
      file: target.file,
      lines: range.lines,
      start: range.start,
      end: range.end,
      role: target.role,
      reason: target.reason ? target.reason.trim() : "",
    };
  });

  assertNonEmptyStringArray(rawPlan.allowed_edit_files, "allowed_edit_files", 1);
  assertNonEmptyStringArray(rawPlan.acceptance, "acceptance", 1);

  if (rawPlan.tests === undefined) {
    throw new PlanValidationError("tests is required and must be an array of strings.");
  }
  assertStringArray(rawPlan.tests, "tests");

  if (rawPlan.forbidden !== undefined) {
    assertStringArray(rawPlan.forbidden, "forbidden");
  }
  if (rawPlan.unknowns !== undefined) {
    assertStringArray(rawPlan.unknowns, "unknowns");
  }

  if (
    typeof rawPlan.budget_tokens !== "number" ||
    !Number.isInteger(rawPlan.budget_tokens) ||
    rawPlan.budget_tokens < 1000
  ) {
    throw new PlanValidationError("budget_tokens must be an integer >= 1000.");
  }

  if (typeof rawPlan.risk !== "string" || !VALID_RISKS.has(rawPlan.risk)) {
    throw new PlanValidationError("risk must be one of low, medium, high.");
  }

  return {
    task_id: taskId,
    goal: rawPlan.goal.trim(),
    routing: rawPlan.routing,
    routing_reason: rawPlan.routing_reason ?? "",
    targets: normalizedTargets,
    allowed_edit_files: rawPlan.allowed_edit_files,
    forbidden: rawPlan.forbidden ?? [],
    acceptance: rawPlan.acceptance,
    tests: rawPlan.tests,
    budget_tokens: rawPlan.budget_tokens,
    risk: rawPlan.risk,
    unknowns: rawPlan.unknowns ?? [],
  };
}

function isInsideRoot(realRoot, candidatePath) {
  const rel = path.relative(realRoot, candidatePath);
  if (rel === "") return true;
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}

export function normalizeAndValidateRelPath(rawPath, realRoot, { mustExist = false } = {}) {
  if (typeof rawPath !== "string" || rawPath.trim().length === 0) {
    throw new SecurityError("Path must be a non-empty relative path.");
  }
  if (rawPath.includes("\0")) {
    throw new SecurityError("Path contains NUL byte.");
  }

  const trimmed = rawPath.trim();

  // Reject Windows drive letters (C:\..., C:/..., C:foo), UNC paths (\\server\share), and POSIX absolute paths.
  if (/^[A-Za-z]:/.test(trimmed) || trimmed.startsWith("\\\\") || trimmed.startsWith("//")) {
    throw new SecurityError(`Absolute or drive-qualified path is forbidden: "${rawPath}".`);
  }
  if (trimmed.startsWith("/") || trimmed.startsWith("\\") || path.isAbsolute(trimmed)) {
    throw new SecurityError(`Absolute path is forbidden: "${rawPath}".`);
  }

  const slashNormalized = trimmed.replace(/\\/g, "/");
  const rawSegments = slashNormalized.split("/");
  for (const seg of rawSegments) {
    if (seg === "..") {
      throw new SecurityError(`Path traversal ("..") is forbidden: "${rawPath}".`);
    }
  }

  const normalizedPosix = path.posix.normalize(slashNormalized).replace(/^\.\//, "");
  if (
    !normalizedPosix ||
    normalizedPosix === "." ||
    normalizedPosix === ".." ||
    normalizedPosix.startsWith("../") ||
    normalizedPosix.startsWith("/")
  ) {
    throw new SecurityError(`Invalid relative path: "${rawPath}".`);
  }

  const absCandidate = path.resolve(realRoot, normalizedPosix);
  if (!isInsideRoot(realRoot, absCandidate) || absCandidate === realRoot) {
    throw new SecurityError(`Path escapes workspace root: "${rawPath}".`);
  }

  // Verify symlink traversal for existing path or nearest existing ancestor.
  let probe = absCandidate;
  let existsAtCandidate = false;
  try {
    fs.lstatSync(absCandidate);
    existsAtCandidate = true;
  } catch {
    existsAtCandidate = false;
  }

  if (existsAtCandidate) {
    let realTarget;
    try {
      realTarget = fs.realpathSync(absCandidate);
    } catch {
      throw new SecurityError(`Broken or inaccessible symlink rejected: "${normalizedPosix}".`);
    }
    if (!isInsideRoot(realRoot, realTarget) || realTarget === realRoot) {
      throw new SecurityError(`Symlink escapes workspace root: "${normalizedPosix}".`);
    }
    if (mustExist) {
      const stat = fs.statSync(realTarget);
      if (!stat.isFile()) {
        throw new PlanValidationError(`Target path is not a regular file: "${normalizedPosix}".`);
      }
    }
    return { relPath: normalizedPosix, absPath: realTarget };
  }

  // Walk up to verify no existing ancestor symlink escapes root.
  while (probe && probe !== realRoot) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
    if (fs.existsSync(probe)) {
      const realParent = fs.realpathSync(probe);
      if (!isInsideRoot(realRoot, realParent)) {
        throw new SecurityError(`Ancestor symlink escapes workspace root: "${normalizedPosix}".`);
      }
      break;
    }
  }

  if (mustExist) {
    throw new PlanValidationError(`Target file not found: "${normalizedPosix}".`);
  }

  return { relPath: normalizedPosix, absPath: absCandidate };
}

export function assertNotSecretFile(normalizedRelPath) {
  const segments = normalizedRelPath.split("/");
  const baseName = segments[segments.length - 1];
  const lowerBase = baseName.toLowerCase();

  for (const seg of segments.slice(0, -1)) {
    if (SECRET_DIR_SEGMENTS.has(seg.toLowerCase())) {
      throw new SecurityError(`Secret directory is forbidden: "${normalizedRelPath}".`);
    }
  }

  if (
    SECRET_EXACT_BASENAMES.has(lowerBase) ||
    lowerBase.startsWith(".env.") ||
    SECRET_SSH_KEY_RE.test(baseName) ||
    SECRET_CREDENTIAL_FILE_RE.test(baseName)
  ) {
    throw new SecurityError(`Secret or credential file is forbidden: "${normalizedRelPath}".`);
  }

  const ext = path.posix.extname(lowerBase);
  if (SECRET_EXTENSIONS.has(ext)) {
    throw new SecurityError(`Key or certificate file is forbidden: "${normalizedRelPath}".`);
  }
}

export function assertNoSecretContent(extractedLines, startLine, normalizedRelPath) {
  for (let i = 0; i < extractedLines.length; i += 1) {
    const ruleName = detectSecretRule(extractedLines[i], normalizedRelPath);
    if (ruleName) {
      throw new SecurityError(
        `Secret-like content detected in "${normalizedRelPath}" at line ${startLine + i} (rule: ${ruleName}). Value omitted.`
      );
    }
  }
}

function splitFileLines(content) {
  if (content.length === 0) return [];
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (normalized.endsWith("\n")) {
    lines.pop();
  }
  return lines;
}

function computeFence(snippet) {
  const matches = snippet.match(/`+/g);
  if (!matches) return "```";
  let maxTicks = 2;
  for (const m of matches) {
    if (m.length > maxTicks) maxTicks = m.length;
  }
  return "`".repeat(maxTicks + 1);
}

function languageForFile(relPath) {
  const ext = path.posix.extname(relPath).toLowerCase();
  return EXT_TO_LANG[ext] || "text";
}

function mergeTargets(targets) {
  const indexed = targets.map((t, idx) => ({ ...t, planIndex: idx }));
  const byFile = new Map();
  for (const t of indexed) {
    if (!byFile.has(t.file)) byFile.set(t.file, []);
    byFile.get(t.file).push(t);
  }

  const merged = [];
  for (const [file, items] of byFile.entries()) {
    items.sort((a, b) => a.start - b.start || a.end - b.end || a.planIndex - b.planIndex);

    let current = null;
    for (const item of items) {
      if (!current) {
        current = {
          file,
          start: item.start,
          end: item.end,
          role: item.role,
          symbols: [item.symbol],
          reasons: item.reason ? [item.reason] : [],
          firstPlanIndex: item.planIndex,
          lastPlanIndex: item.planIndex,
        };
        continue;
      }

      if (item.start <= current.end + 1) {
        current.end = Math.max(current.end, item.end);
        if (ROLE_PRIORITY[item.role] > ROLE_PRIORITY[current.role]) {
          current.role = item.role;
        }
        if (!current.symbols.includes(item.symbol)) {
          current.symbols.push(item.symbol);
        }
        if (item.reason && !current.reasons.includes(item.reason)) {
          current.reasons.push(item.reason);
        }
        current.firstPlanIndex = Math.min(current.firstPlanIndex, item.planIndex);
        current.lastPlanIndex = Math.max(current.lastPlanIndex, item.planIndex);
      } else {
        merged.push(current);
        current = {
          file,
          start: item.start,
          end: item.end,
          role: item.role,
          symbols: [item.symbol],
          reasons: item.reason ? [item.reason] : [],
          firstPlanIndex: item.planIndex,
          lastPlanIndex: item.planIndex,
        };
      }
    }
    if (current) merged.push(current);
  }

  merged.sort(
    (a, b) =>
      a.firstPlanIndex - b.firstPlanIndex ||
      a.file.localeCompare(b.file) ||
      a.start - b.start
  );

  return merged;
}

function getGitInfo(rootDir) {
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const dirtyLines = status
      .split(/\r?\n/)
      .filter((line) => line.length > 0)
      .filter((line) => {
        const filePart = line.slice(3).trim();
        return !(filePart === ".nanovec" || filePart.startsWith(".nanovec/"));
      });
    return {
      git_head: head || null,
      git_dirty: dirtyLines.length > 0,
    };
  } catch {
    return {
      git_head: null,
      git_dirty: false,
    };
  }
}

function hashWorkspaceEntry(realRoot, posixPath) {
  const absPath = path.join(realRoot, posixPath);
  let stat;
  try {
    stat = fs.lstatSync(absPath);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return { exists: false, kind: null, sha256: null };
    }
    throw err;
  }

  if (stat.isSymbolicLink()) {
    const linkTarget = fs.readlinkSync(absPath);
    return {
      exists: true,
      kind: "symlink",
      sha256: crypto.createHash("sha256").update(`symlink:${linkTarget}`, "utf8").digest("hex"),
    };
  }

  if (stat.isFile()) {
    const buf = fs.readFileSync(absPath);
    return {
      exists: true,
      kind: "file",
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
    };
  }

  return {
    exists: true,
    kind: stat.isDirectory() ? "dir" : "other",
    sha256: null,
  };
}

function listGitDirtyFiles(realRoot) {
  const diffOutput = execFileSync(
    "git",
    ["-c", "core.quotepath=false", "diff", "--name-only", "HEAD"],
    {
      cwd: realRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  const untrackedOutput = execFileSync(
    "git",
    ["-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard"],
    {
      cwd: realRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  const dirtySet = new Set();
  for (const raw of `${diffOutput}\n${untrackedOutput}`.split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const posixPath = trimmed.replace(/\\/g, "/");
    if (posixPath === ".nanovec" || posixPath.startsWith(".nanovec/")) continue;
    dirtySet.add(posixPath);
  }
  return Array.from(dirtySet).sort();
}

function captureBaselineSnapshot(realRoot, taskId, capturedAt, gitHead) {
  let dirtyFiles;
  try {
    dirtyFiles = listGitDirtyFiles(realRoot);
  } catch {
    return {
      version: 1,
      task_id: taskId,
      captured_at: capturedAt,
      git_head: gitHead,
      available: false,
      files: {},
    };
  }

  const files = {};
  for (const posixPath of dirtyFiles) {
    files[posixPath] = hashWorkspaceEntry(realRoot, posixPath);
  }

  return {
    version: 1,
    task_id: taskId,
    captured_at: capturedAt,
    git_head: gitHead,
    available: true,
    files,
  };
}

function isBaselineEntryUnchanged(baselineEntry, currentEntry) {
  if (!baselineEntry || !currentEntry) return false;
  if (Boolean(baselineEntry.exists) !== Boolean(currentEntry.exists)) return false;
  if ((baselineEntry.kind ?? null) !== (currentEntry.kind ?? null)) return false;
  return (baselineEntry.sha256 ?? null) === (currentEntry.sha256 ?? null);
}

function renderPackMarkdown({
  plan,
  packVersion,
  generatedAt,
  gitInfo,
  estimatedTokens,
  expansions,
  activeBlocks,
  omitted,
}) {
  const lines = [];
  lines.push(`# PACK: ${plan.task_id}`);
  lines.push("");
  lines.push(`> ${EXECUTOR_INSTRUCTION}`);
  lines.push("");

  // 2. マニフェスト
  lines.push("## マニフェスト");
  lines.push("");
  lines.push(`- task_id: ${plan.task_id}`);
  lines.push(`- PACK版: v${packVersion}`);
  lines.push(`- 生成日時: ${generatedAt}`);
  lines.push(`- Git HEAD: ${gitInfo.git_head ?? "null"}`);
  lines.push(`- 作業ツリー汚れ: ${gitInfo.git_dirty ? "あり" : "なし"}`);
  lines.push(`- 概算トークン数: ${estimatedTokens} / ${plan.budget_tokens}`);
  lines.push("- 拡張記録:");
  lines.push("  - v1: 初版");
  for (const exp of expansions) {
    lines.push(
      `  - v${exp.pack_version}: ${exp.symbol}（${exp.file}:${exp.lines}）を追加 — ${exp.reason}`
    );
  }
  lines.push("");

  // 3. 目的と受け入れ条件
  lines.push("## 目的");
  lines.push("");
  lines.push(plan.goal);
  lines.push("");
  lines.push("## 受け入れ条件");
  lines.push("");
  for (const item of plan.acceptance) {
    lines.push(`- ${item}`);
  }
  lines.push("");

  // 4. 編集許可ファイルと禁止範囲
  lines.push("## 編集許可ファイル");
  lines.push("");
  for (const f of plan.allowed_edit_files) {
    lines.push(`- ${f}`);
  }
  lines.push("");
  lines.push("## 禁止範囲");
  lines.push("");
  for (const item of plan.forbidden) {
    lines.push(`- ${item}`);
  }
  lines.push("- 許可ファイル以外の編集");
  lines.push("- PACKに無いコードの推測による変更");
  lines.push("");

  // 5. 対象コード (edit -> read -> test)
  lines.push("## 対象コード");
  lines.push("");
  for (const role of ROLE_DISPLAY_ORDER) {
    const roleBlocks = activeBlocks.filter((b) => b.role === role);
    if (roleBlocks.length === 0) continue;
    lines.push(`### ${ROLE_LABELS[role]}`);
    lines.push("");
    for (const block of roleBlocks) {
      const symbolList = block.symbols.join(", ");
      lines.push(`#### ${symbolList}（${block.file}:${block.start}-${block.end}）`);
      if (block.reasons.length > 0) {
        lines.push(`理由: ${block.reasons.join(" / ")}`);
      }
      lines.push("");
      const fence = computeFence(block.snippet);
      const lang = languageForFile(block.file);
      lines.push(`${fence}${lang}`);
      lines.push(block.snippet);
      lines.push(fence);
      lines.push("");
    }
  }

  // 6. 省略した対象（ある場合のみ）
  if (omitted.length > 0) {
    lines.push("## 省略した対象");
    lines.push("");
    for (const item of omitted) {
      const symbolList = item.symbols.join(", ");
      const reasonSuffix = item.reason ? ` / ${item.reason}` : "";
      lines.push(
        `- ${symbolList}（${item.file}:${item.lines}）: 予算超過のため省略${reasonSuffix}`
      );
    }
    lines.push("");
  }

  // 7. 実行すべきテスト
  lines.push("## 実行すべきテスト");
  lines.push("");
  if (plan.tests.length === 0) {
    lines.push("- （なし）");
  } else {
    for (const t of plan.tests) {
      lines.push(`- \`${t}\``);
    }
  }
  lines.push("");

  return lines.join("\n");
}

function renderWithExactTokenCount(renderArgs) {
  let est = 0;
  let md = "";
  for (let i = 0; i < 4; i += 1) {
    md = renderPackMarkdown({ ...renderArgs, estimatedTokens: est });
    const nextEst = estimateTokens(md);
    if (nextEst === est) break;
    est = nextEst;
  }
  return { md, estimatedTokens: est };
}

function atomicWriteFile(filePath, content) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpName = `.${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
  const tmpPath = path.join(dir, tmpName);
  try {
    fs.writeFileSync(tmpPath, content, "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function buildPackArtifacts({
  plan,
  rawPlanText,
  rootDir,
  packVersion,
  expansions,
  allowDropRead,
  writeBaseline = false,
  generatedAt = new Date().toISOString(),
}) {
  let realRoot;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    throw new UsageError(`Workspace root directory does not exist: "${rootDir}".`);
  }

  // Validate and normalize allowed_edit_files
  const normalizedAllowed = [];
  for (const rawAllowed of plan.allowed_edit_files) {
    const { relPath } = normalizeAndValidateRelPath(rawAllowed, realRoot, { mustExist: false });
    assertNotSecretFile(relPath);
    if (!normalizedAllowed.includes(relPath)) {
      normalizedAllowed.push(relPath);
    }
  }

  // Validate, normalize, and load target files
  const fileCache = new Map();
  const normalizedTargets = [];

  for (let i = 0; i < plan.targets.length; i += 1) {
    const t = plan.targets[i];
    const { relPath, absPath } = normalizeAndValidateRelPath(t.file, realRoot, { mustExist: true });
    assertNotSecretFile(relPath);

    let fileData = fileCache.get(relPath);
    if (!fileData) {
      const content = fs.readFileSync(absPath, "utf8");
      const lines = splitFileLines(content);
      fileData = {
        relPath,
        absPath,
        content,
        lines,
        sha256: sha256(content),
      };
      fileCache.set(relPath, fileData);
    }

    if (t.end > fileData.lines.length) {
      throw new PlanValidationError(
        `Line range ${t.start}-${t.end} exceeds file length (${fileData.lines.length} lines) for "${relPath}".`
      );
    }

    const slice = fileData.lines.slice(t.start - 1, t.end);
    assertNoSecretContent(slice, t.start, relPath);

    normalizedTargets.push({
      ...t,
      file: relPath,
    });
  }

  const normalizedPlan = {
    ...plan,
    targets: normalizedTargets,
    allowed_edit_files: normalizedAllowed,
  };

  // Merge overlapping/adjacent ranges per file
  const mergedBlocks = mergeTargets(normalizedTargets).map((block) => {
    const fileData = fileCache.get(block.file);
    const slice = fileData.lines.slice(block.start - 1, block.end);
    assertNoSecretContent(slice, block.start, block.file);
    const snippet = slice.map((line, idx) => `${block.start + idx}: ${line}`).join("\n");
    return {
      ...block,
      lines: `${block.start}-${block.end}`,
      snippet,
      snippetSha256: sha256(snippet),
    };
  });

  const gitInfo = getGitInfo(realRoot);

  // Budget enforcement
  const activeBlocks = [...mergedBlocks];
  const omitted = [];

  let rendered = renderWithExactTokenCount({
    plan: normalizedPlan,
    packVersion,
    generatedAt,
    gitInfo,
    expansions,
    activeBlocks,
    omitted,
  });

  while (rendered.estimatedTokens > normalizedPlan.budget_tokens) {
    if (!allowDropRead) {
      throw new BudgetExceededError(
        `Estimated tokens (${rendered.estimatedTokens}) exceed budget_tokens (${normalizedPlan.budget_tokens}).`
      );
    }

    // Find the last read block by lastPlanIndex (drop from the back of the plan)
    let dropIdx = -1;
    let maxPlanIndex = -1;
    for (let i = 0; i < activeBlocks.length; i += 1) {
      if (activeBlocks[i].role === "read" && activeBlocks[i].lastPlanIndex > maxPlanIndex) {
        maxPlanIndex = activeBlocks[i].lastPlanIndex;
        dropIdx = i;
      }
    }

    if (dropIdx === -1) {
      throw new BudgetExceededError(
        `Estimated tokens (${rendered.estimatedTokens}) exceed budget_tokens (${normalizedPlan.budget_tokens}) even after omitting all read targets.`
      );
    }

    const [dropped] = activeBlocks.splice(dropIdx, 1);
    omitted.push({
      symbols: dropped.symbols,
      file: dropped.file,
      lines: dropped.lines,
      role: dropped.role,
      reason: dropped.reasons.join(" / "),
    });

    rendered = renderWithExactTokenCount({
      plan: normalizedPlan,
      packVersion,
      generatedAt,
      gitInfo,
      expansions,
      activeBlocks,
      omitted,
    });
  }

  // Build manifest.files from activeBlocks
  const filesMap = new Map();
  for (const block of activeBlocks) {
    if (!filesMap.has(block.file)) {
      const fileData = fileCache.get(block.file);
      filesMap.set(block.file, {
        file: block.file,
        sha256: fileData.sha256,
        ranges: [],
      });
    }
    filesMap.get(block.file).ranges.push({
      lines: block.lines,
      start: block.start,
      end: block.end,
      role: block.role,
      symbols: block.symbols,
      sha256: block.snippetSha256,
    });
  }

  const filesSummary = Array.from(filesMap.values()).sort((a, b) => a.file.localeCompare(b.file));
  for (const entry of filesSummary) {
    entry.ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  }

  const packRelDir = path.posix.join(".nanovec", "packs", normalizedPlan.task_id);
  const packAbsDir = path.join(realRoot, ".nanovec", "packs", normalizedPlan.task_id);
  const packPath = path.posix.join(packRelDir, "PACK.md");
  const manifestPath = path.posix.join(packRelDir, "manifest.json");

  const manifest = {
    task_id: normalizedPlan.task_id,
    pack_version: packVersion,
    generated_at: generatedAt,
    git_head: gitInfo.git_head,
    git_dirty: gitInfo.git_dirty,
    estimated_tokens: rendered.estimatedTokens,
    budget_tokens: normalizedPlan.budget_tokens,
    files: filesSummary,
    expansions,
    omitted,
    plan: normalizedPlan,
  };

  atomicWriteFile(path.join(packAbsDir, "PACK.md"), rendered.md);
  atomicWriteFile(path.join(packAbsDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  if (rawPlanText !== undefined) {
    atomicWriteFile(path.join(packAbsDir, "plan.json"), rawPlanText);
  }
  if (writeBaseline) {
    const baseline = captureBaselineSnapshot(
      realRoot,
      normalizedPlan.task_id,
      generatedAt,
      gitInfo.git_head
    );
    atomicWriteFile(
      path.join(packAbsDir, "baseline.json"),
      `${JSON.stringify(baseline, null, 2)}\n`
    );
  }
  atomicWriteFile(
    path.join(realRoot, ".nanovec", "active-pack.json"),
    `${JSON.stringify({ task_id: normalizedPlan.task_id, updated_at: generatedAt }, null, 2)}\n`
  );

  return {
    ok: true,
    task_id: normalizedPlan.task_id,
    pack_path: packPath,
    manifest_path: manifestPath,
    pack_version: packVersion,
    estimated_tokens: rendered.estimatedTokens,
    git_dirty: gitInfo.git_dirty,
    omitted,
  };
}

export function runPack({ planPath, rootDir = process.cwd(), generatedAt } = {}) {
  if (!planPath || typeof planPath !== "string") {
    throw new UsageError("pack requires <plan.json> path.");
  }

  let rawPlanText;
  try {
    rawPlanText = fs.readFileSync(path.resolve(planPath), "utf8");
  } catch (err) {
    throw new PlanValidationError(`Could not read plan file "${planPath}": ${err.message}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(rawPlanText);
  } catch (err) {
    throw new PlanValidationError(`Invalid JSON in plan file "${planPath}": ${err.message}`);
  }

  const plan = validatePlan(parsed);

  return buildPackArtifacts({
    plan,
    rawPlanText,
    rootDir,
    packVersion: 1,
    expansions: [],
    allowDropRead: true,
    writeBaseline: true,
    generatedAt,
  });
}

export function runPackExpand({
  taskId,
  symbol,
  file,
  lines,
  reason,
  role = "read",
  rootDir = process.cwd(),
  generatedAt,
} = {}) {
  const validTaskId = validateTaskId(taskId);

  if (typeof symbol !== "string" || symbol.trim().length === 0) {
    throw new UsageError("pack-expand requires --symbol <name>.");
  }
  if (typeof file !== "string" || file.trim().length === 0) {
    throw new UsageError("pack-expand requires --file <path>.");
  }
  if (typeof lines !== "string" || lines.trim().length === 0) {
    throw new UsageError("pack-expand requires --lines <start>-<end>.");
  }
  if (typeof reason !== "string" || reason.trim().length === 0) {
    throw new UsageError('pack-expand requires --reason "<reason>".');
  }
  if (!VALID_ROLES.has(role)) {
    throw new PlanValidationError(`Invalid role "${role}"; must be one of edit, read, test.`);
  }

  const range = parseLineRange(lines, "--lines");

  let realRoot;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    throw new UsageError(`Workspace root directory does not exist: "${rootDir}".`);
  }

  const manifestAbsPath = path.join(realRoot, ".nanovec", "packs", validTaskId, "manifest.json");
  if (!fs.existsSync(manifestAbsPath)) {
    throw new PlanValidationError(
      `Existing pack manifest not found for task "${validTaskId}". Run "pack" first.`
    );
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestAbsPath, "utf8"));
  } catch (err) {
    throw new PlanValidationError(`Failed to read manifest.json: ${err.message}`);
  }

  const existingExpansions = Array.isArray(manifest.expansions) ? manifest.expansions : [];
  if (existingExpansions.length >= MAX_EXPANSIONS) {
    throw new PlanValidationError(
      `Expansion limit (${MAX_EXPANSIONS}) reached for task "${validTaskId}". Further expansion is rejected.`
    );
  }

  if (!manifest.plan || !isPlainObject(manifest.plan)) {
    throw new PlanValidationError("manifest.json is missing plan data needed for expansion.");
  }

  const { relPath } = normalizeAndValidateRelPath(file, realRoot, { mustExist: true });
  assertNotSecretFile(relPath);

  const existingTargets = Array.isArray(manifest.plan.targets) ? manifest.plan.targets : [];
  const trimmedSymbol = symbol.trim();
  const trimmedReason = reason.trim();

  // Duplicate check against existing targets in the pack
  for (const existing of existingTargets) {
    if (existing.file !== relPath) continue;
    if (existing.symbol === trimmedSymbol) {
      throw new PlanValidationError(
        `Duplicate target: symbol "${trimmedSymbol}" in "${relPath}" is already included.`
      );
    }
    if (range.start >= existing.start && range.end <= existing.end) {
      throw new PlanValidationError(
        `Duplicate target: range ${range.lines} in "${relPath}" is already covered by ${existing.start}-${existing.end}.`
      );
    }
  }

  const nextVersion = (Number.isInteger(manifest.pack_version) ? manifest.pack_version : 1) + 1;
  const now = generatedAt || new Date().toISOString();

  const newTarget = {
    symbol: trimmedSymbol,
    file: relPath,
    lines: range.lines,
    start: range.start,
    end: range.end,
    role,
    reason: trimmedReason,
  };

  const updatedPlan = {
    ...manifest.plan,
    targets: [...existingTargets, newTarget],
  };

  const updatedExpansions = [
    ...existingExpansions,
    {
      pack_version: nextVersion,
      symbol: trimmedSymbol,
      file: relPath,
      lines: range.lines,
      role,
      reason: trimmedReason,
      added_at: now,
    },
  ];

  return buildPackArtifacts({
    plan: updatedPlan,
    rootDir: realRoot,
    packVersion: nextVersion,
    expansions: updatedExpansions,
    allowDropRead: false,
    generatedAt: now,
  });
}

export function runPackVerify({ taskId, rootDir = process.cwd() } = {}) {
  const validTaskId = validateTaskId(taskId);

  let realRoot;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    throw new UsageError(`Workspace root directory does not exist: "${rootDir}".`);
  }

  const manifestAbsPath = path.join(realRoot, ".nanovec", "packs", validTaskId, "manifest.json");
  if (!fs.existsSync(manifestAbsPath)) {
    throw new PlanValidationError(
      `Existing pack manifest not found for task "${validTaskId}". Run "pack" first.`
    );
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestAbsPath, "utf8"));
  } catch (err) {
    throw new PlanValidationError(`Failed to read manifest.json: ${err.message}`);
  }

  const allowedList = manifest?.plan?.allowed_edit_files;
  if (!Array.isArray(allowedList)) {
    throw new PlanValidationError("manifest.json is missing plan.allowed_edit_files.");
  }

  const allowedSet = new Set(
    allowedList.map((p) => normalizeAndValidateRelPath(p, realRoot, { mustExist: false }).relPath)
  );

  let currentDirtyFiles;
  try {
    currentDirtyFiles = listGitDirtyFiles(realRoot);
  } catch {
    throw new PlanValidationError(
      `Failed to inspect git status in "${rootDir}". Ensure it is a git repository with at least one commit.`
    );
  }

  const baselineAbsPath = path.join(realRoot, ".nanovec", "packs", validTaskId, "baseline.json");
  let baseline = null;
  if (fs.existsSync(baselineAbsPath)) {
    try {
      baseline = JSON.parse(fs.readFileSync(baselineAbsPath, "utf8"));
    } catch (err) {
      throw new PlanValidationError(`Failed to read baseline.json: ${err.message}`);
    }
  }

  const changedSet = new Set();
  if (baseline && baseline.available === true && baseline.files && typeof baseline.files === "object") {
    const baselineFiles = baseline.files;
    const currentDirtySet = new Set(currentDirtyFiles);

    for (const posixPath of currentDirtyFiles) {
      if (!Object.prototype.hasOwnProperty.call(baselineFiles, posixPath)) {
        changedSet.add(posixPath);
      } else {
        const currentEntry = hashWorkspaceEntry(realRoot, posixPath);
        if (!isBaselineEntryUnchanged(baselineFiles[posixPath], currentEntry)) {
          changedSet.add(posixPath);
        }
      }
    }

    for (const posixPath of Object.keys(baselineFiles)) {
      if (!currentDirtySet.has(posixPath)) {
        changedSet.add(posixPath);
      }
    }
  } else {
    for (const posixPath of currentDirtyFiles) {
      changedSet.add(posixPath);
    }
  }

  const changed = Array.from(changedSet).sort();
  const outside = changed.filter((f) => !allowedSet.has(f));
  const ok = outside.length === 0;

  if (ok) {
    clearActivePackFile(realRoot, validTaskId);
  }

  return {
    ok,
    changed,
    outside,
  };
}

export function runPackGuard({ taskId, file, rootDir = process.cwd(), strict = false } = {}) {
  const validTaskId = validateTaskId(taskId);

  if (!file || typeof file !== "string" || file.trim().length === 0) {
    throw new UsageError("pack-guard requires --file <target_path>.");
  }

  let realRoot;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    throw new UsageError(`Workspace root directory does not exist: "${rootDir}".`);
  }

  const { relPath } = normalizeAndValidateRelPath(file, realRoot, { mustExist: false });
  assertNotSecretFile(relPath);

  const manifestAbsPath = path.join(realRoot, ".nanovec", "packs", validTaskId, "manifest.json");
  if (!fs.existsSync(manifestAbsPath)) {
    if (strict) {
      throw new PlanValidationError(
        `Existing pack manifest not found for task "${validTaskId}". Run "pack" first.`
      );
    }
    return {
      ok: true,
      allowed: true,
      file: relPath,
      no_manifest: true,
    };
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestAbsPath, "utf8"));
  } catch (err) {
    throw new PlanValidationError(`Failed to read manifest.json: ${err.message}`);
  }

  const allowedList = manifest?.plan?.allowed_edit_files;
  if (!Array.isArray(allowedList)) {
    throw new PlanValidationError("manifest.json is missing plan.allowed_edit_files.");
  }

  const normalizedAllowed = allowedList.map(
    (p) => normalizeAndValidateRelPath(p, realRoot, { mustExist: false }).relPath
  );
  const allowedSet = new Set(normalizedAllowed);

  if (allowedSet.has(relPath)) {
    return {
      ok: true,
      allowed: true,
      file: relPath,
    };
  }

  return {
    ok: false,
    allowed: false,
    file: relPath,
    allowed_edit_files: normalizedAllowed,
    hint: "Use NEED_CONTEXT if additional files are required.",
  };
}

function clearActivePackFile(realRoot, expectedTaskId = null) {
  const activePath = path.join(realRoot, ".nanovec", "active-pack.json");
  if (!fs.existsSync(activePath)) {
    return { closed: false, task_id: null };
  }

  let activeTaskId = null;
  try {
    const parsed = JSON.parse(fs.readFileSync(activePath, "utf8"));
    if (typeof parsed?.task_id === "string") {
      activeTaskId = parsed.task_id;
    }
  } catch {
    // Treat unreadable active-pack.json as stale and remove it.
  }

  if (expectedTaskId && activeTaskId && activeTaskId !== expectedTaskId) {
    return { closed: false, task_id: activeTaskId };
  }

  fs.rmSync(activePath, { force: true });
  return { closed: true, task_id: activeTaskId };
}

export function runPackClose({ taskId, rootDir = process.cwd() } = {}) {
  const validTaskId = taskId !== undefined ? validateTaskId(taskId) : null;

  let realRoot;
  try {
    realRoot = fs.realpathSync(rootDir);
  } catch {
    throw new UsageError(`Workspace root directory does not exist: "${rootDir}".`);
  }

  const { closed, task_id } = clearActivePackFile(realRoot, validTaskId);
  return {
    ok: true,
    closed,
    task_id,
  };
}

const KNOWN_PLUGIN_TOP_LEVEL_ENTRIES = new Set([
  ".antigravity-plugin",
  "plugin.json",
  "mcp_config.json",
  "hooks.json",
  "README.md",
  "agents",
  "assets",
  "rules",
  "scripts",
  "skills",
]);

function assertSafeInstallDestination(destDir) {
  let stat;
  try {
    stat = fs.lstatSync(destDir);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      return;
    }
    throw err;
  }

  if (!stat.isDirectory()) {
    throw new SecurityError(`Refusing to overwrite non-directory path at "${destDir}".`);
  }

  const entries = fs.readdirSync(destDir);
  if (entries.length === 0) {
    return;
  }

  const manifestCandidates = [
    path.join(destDir, ".antigravity-plugin", "plugin.json"),
    path.join(destDir, "plugin.json"),
  ];
  let isNanovecManifest = false;
  for (const candidate of manifestCandidates) {
    if (!fs.existsSync(candidate)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, "utf8"));
      if (parsed && parsed.name === "nanovec-pack") {
        isNanovecManifest = true;
        break;
      }
    } catch {
      // Unreadable or non-JSON manifest is treated as non-nanovec-pack.
    }
  }

  const unexpectedEntries = entries.filter((name) => !KNOWN_PLUGIN_TOP_LEVEL_ENTRIES.has(name));
  if (!isNanovecManifest || unexpectedEntries.length > 0) {
    throw new SecurityError(
      `Refusing to overwrite non-empty directory "${destDir}" because it contains non-plugin files or is not an existing nanovec-pack installation.`
    );
  }
}

export function runInstallPlugin({ workspace = false, rootDir = process.cwd(), targetDir } = {}) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const pluginSrcDir = path.resolve(__dirname, "..", "plugin");
  const hasManifest =
    fs.existsSync(path.join(pluginSrcDir, ".antigravity-plugin", "plugin.json")) ||
    fs.existsSync(path.join(pluginSrcDir, "plugin.json"));
  if (!hasManifest) {
    throw new PackError("install_error", 1, "Bundled plugin/ directory not found in package.");
  }

  let scope;
  let destDir;
  if (targetDir !== undefined) {
    if (typeof targetDir !== "string" || targetDir.trim().length === 0) {
      throw new UsageError("--target requires a non-empty directory path.");
    }
    scope = "custom";
    const resolvedTarget = path.resolve(targetDir);
    destDir = path.join(resolvedTarget, "nanovec-pack");
  } else if (workspace) {
    scope = "workspace";
    destDir = path.join(path.resolve(rootDir), ".agents", "plugins", "nanovec-pack");
  } else {
    scope = "global";
    destDir = path.join(os.homedir(), ".gemini", "config", "plugins", "nanovec-pack");
  }

  const parsedRoot = path.parse(destDir).root;
  if (destDir === parsedRoot || destDir === path.resolve(os.homedir())) {
    throw new SecurityError(`Refusing to install plugin directly into "${destDir}".`);
  }
  if (path.resolve(destDir) === pluginSrcDir || isInsideRoot(pluginSrcDir, path.resolve(destDir))) {
    throw new UsageError("Target directory cannot be inside the bundled plugin source directory.");
  }

  assertSafeInstallDestination(destDir);

  const INSTALL_RM_FALLBACK_CODES = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EACCES"]);
  const INSTALL_LOCK_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);
  const throwInstallFsError = (err) => {
    const code = err?.code;
    if (INSTALL_LOCK_CODES.has(code)) {
      throw new PackError(
        "install_locked",
        1,
        `Plugin directory is locked (${code}) at "${destDir}". Antigravity を終了してから再実行してください（または --workspace を使用）。`
      );
    }
    throw new PackError(
      "install_error",
      1,
      `Failed to install plugin (${code ?? "FS_ERROR"}): ${err?.message ?? String(err)}`
    );
  };

  let overwrittenInPlace = false;
  try {
    fs.mkdirSync(path.dirname(destDir), { recursive: true });
  } catch (err) {
    throwInstallFsError(err);
  }

  try {
    fs.rmSync(destDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (err) {
    if (INSTALL_RM_FALLBACK_CODES.has(err?.code)) {
      overwrittenInPlace = true;
    } else {
      throwInstallFsError(err);
    }
  }

  try {
    fs.cpSync(pluginSrcDir, destDir, { recursive: true, force: true });
  } catch (err) {
    throwInstallFsError(err);
  }

  if (process.platform !== "win32") {
    const hookPath = path.join(destDir, "scripts", "pack-guard-hook.mjs");
    if (fs.existsSync(hookPath)) {
      try {
        fs.chmodSync(hookPath, 0o755);
      } catch {
        // Ignore chmod errors on non-POSIX filesystems.
      }
    }
  }

  const warnings = [];
  const legacyNanovecDir = path.join(path.dirname(destDir), "nanovec");
  if (fs.existsSync(legacyNanovecDir) && path.resolve(legacyNanovecDir) !== path.resolve(destDir)) {
    warnings.push(
      `Legacy "nanovec" plugin detected at "${legacyNanovecDir}". Disable or uninstall it in Customizations > Installed so agents do not call an older nanovec-mcp version.`
    );
  }

  return {
    ok: true,
    scope,
    installed_to: destDir,
    ...(overwrittenInPlace ? { overwritten_in_place: true } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    next_steps: [
      "Reload Antigravity, open Customizations > Installed, and enable NanoVec Pack.",
      "Run /nanovec (full auto) or /nanovec-plan (plan + PACK.md only).",
    ],
  };
}
