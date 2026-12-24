import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { PackError, runInstallPlugin } from "../src/pack.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const BIN_PATH = path.join(PROJECT_ROOT, "bin", "pack.mjs");
const FIXTURE_DIR = path.join(PROJECT_ROOT, "fixture");

function runCli(args, cwd = PROJECT_ROOT) {
  return spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd,
    encoding: "utf8",
  });
}

function makeTempDir(prefix = "code-pack-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeFile(root, relPath, content) {
  const abs = path.join(root, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, "utf8");
  return abs;
}

function initGitRepo(dir) {
  execFileSync("git", ["init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], {
    cwd: dir,
    stdio: "ignore",
  });
  execFileSync("git", ["config", "user.name", "Test User"], {
    cwd: dir,
    stdio: "ignore",
  });
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
}

function createSyntheticRepo() {
  const dir = makeTempDir();
  const sampleLines = [
    "export function alpha(x) {",
    "  return x + 1;",
    "}",
    "",
    "export function beta(x, y) {",
    "  const sum = x + y;",
    "  return sum * 2;",
    "}",
    "",
    "export function gamma(v) {",
    "  return `value: ${v}`;",
    "}",
    "",
    "export function delta() {",
    "  return '```nested fence```';",
    "}",
    "",
  ];
  writeFile(dir, "src/math.mjs", sampleLines.join("\n"));
  writeFile(
    dir,
    "src/extra.mjs",
    Array.from({ length: 20 }, (_, i) => `export const item_${i + 1} = ${i + 1};`).join("\n") + "\n"
  );
  writeFile(
    dir,
    "test/math.test.mjs",
    [
      'import assert from "node:assert/strict";',
      'import test from "node:test";',
      'import { beta } from "../src/math.mjs";',
      "",
      'test("beta doubles sum", () => {',
      "  assert.equal(beta(2, 3), 10);",
      "});",
      "",
    ].join("\n")
  );
  return dir;
}

function basePlan(overrides = {}) {
  return {
    task_id: "task-basic-01",
    goal: "beta の計算ロジックを更新する",
    routing: "pack",
    routing_reason: "局所編集のため",
    targets: [
      {
        symbol: "beta",
        file: "src/math.mjs",
        lines: "5-8",
        role: "edit",
        reason: "編集対象本体",
      },
      {
        symbol: "gamma",
        file: "src/math.mjs",
        lines: "10-12",
        role: "read",
        reason: "出力形式の確認",
      },
      {
        symbol: "beta doubles sum",
        file: "test/math.test.mjs",
        lines: "5-7",
        role: "test",
        reason: "既存テスト確認",
      },
    ],
    allowed_edit_files: ["src/math.mjs"],
    forbidden: ["alpha の挙動変更"],
    acceptance: ["beta のテストが通る"],
    tests: ["node --test"],
    budget_tokens: 4000,
    risk: "low",
    unknowns: [],
    ...overrides,
  };
}

test("1. 正常系: plan.json から PACK.md と manifest.json を生成し実ファイルと完全一致する", () => {
  const dir = createSyntheticRepo();
  try {
    initGitRepo(dir);
    const planPath = writeFile(dir, "plan.json", JSON.stringify(basePlan(), null, 2));
    const res = runCli(["pack", planPath, "--root", dir]);

    assert.equal(res.status, 0, res.stderr);
    assert.equal(res.stderr, "");
    const out = JSON.parse(res.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.task_id, "task-basic-01");
    assert.equal(out.pack_path, ".nanovec/packs/task-basic-01/PACK.md");
    assert.equal(out.manifest_path, ".nanovec/packs/task-basic-01/manifest.json");
    assert.equal(out.pack_version, 1);
    assert.equal(typeof out.estimated_tokens, "number");
    assert.equal(typeof out.git_dirty, "boolean");
    assert.deepEqual(out.omitted, []);

    const packMd = fs.readFileSync(path.join(dir, out.pack_path), "utf8");
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, out.manifest_path), "utf8"));
    const copiedPlan = fs.readFileSync(
      path.join(dir, ".nanovec/packs/task-basic-01/plan.json"),
      "utf8"
    );

    assert.ok(copiedPlan.includes('"task_id": "task-basic-01"'));
    assert.ok(packMd.includes("このPACKだけ読んで編集すること。リポジトリ探索禁止。"));
    assert.ok(
      packMd.includes(
        [
          "5: export function beta(x, y) {",
          "6:   const sum = x + y;",
          "7:   return sum * 2;",
          "8: }",
        ].join("\n")
      )
    );
    assert.equal(manifest.task_id, "task-basic-01");
    assert.equal(manifest.pack_version, 1);
    assert.equal(manifest.estimated_tokens, Math.ceil(packMd.length / 4));
    assert.equal(out.estimated_tokens, manifest.estimated_tokens);
    assert.equal(typeof manifest.git_head, "string");
    assert.equal(manifest.git_head.length, 40);
    assert.equal(manifest.files.length, 2);
    assert.equal(manifest.files[0].ranges[0].sha256.length, 64);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("1b. 正常系: fixture/plan.json を使って隔離コピー上で生成できる", () => {
  const dir = makeTempDir("code-pack-fixture-");
  try {
    fs.cpSync(FIXTURE_DIR, dir, { recursive: true });
    const res = runCli(["pack", path.join(dir, "plan.json"), "--root", dir]);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    assert.equal(out.ok, true);
    assert.equal(out.task_id, "fixture-clamp");
    const packMd = fs.readFileSync(path.join(dir, out.pack_path), "utf8");
    assert.ok(packMd.includes("export function clamp(value, min, max) {"));
    assert.ok(packMd.includes("export function formatTotal(value) {"));
    assert.ok(packMd.includes('test("clamp keeps values inside the range", () => {'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("2. 範囲統合: 重なる・隣接する範囲が統合され、役割優先順位 (edit > test > read) が効く", () => {
  const dir = createSyntheticRepo();
  try {
    const plan = basePlan({
      task_id: "task-merge-02",
      targets: [
        { symbol: "alpha", file: "src/math.mjs", lines: "1-4", role: "read", reason: "先頭確認" },
        { symbol: "beta", file: "src/math.mjs", lines: "5-8", role: "edit", reason: "本体編集" },
        { symbol: "beta_tail", file: "src/math.mjs", lines: "7-12", role: "test", reason: "重なり確認" },
      ],
    });
    const planPath = writeFile(dir, "plan.json", JSON.stringify(plan, null, 2));
    const res = runCli(["pack", planPath, "--root", dir]);
    assert.equal(res.status, 0, res.stderr);

    const out = JSON.parse(res.stdout);
    const packMd = fs.readFileSync(path.join(dir, out.pack_path), "utf8");
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, out.manifest_path), "utf8"));

    assert.equal(manifest.files.length, 1);
    assert.equal(manifest.files[0].ranges.length, 1);
    assert.equal(manifest.files[0].ranges[0].lines, "1-12");
    assert.equal(manifest.files[0].ranges[0].role, "edit");
    assert.deepEqual(manifest.files[0].ranges[0].symbols, ["alpha", "beta", "beta_tail"]);
    assert.ok(packMd.includes("#### alpha, beta, beta_tail（src/math.mjs:1-12）"));
    assert.ok(packMd.includes("### 編集対象 (edit)"));
    assert.ok(!packMd.includes("### 参照対象 (read)"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("2b. バッククォートを含むコードでもコードフェンスが壊れない", () => {
  const dir = createSyntheticRepo();
  try {
    const plan = basePlan({
      task_id: "task-fence",
      targets: [
        { symbol: "delta", file: "src/math.mjs", lines: "14-16", role: "edit", reason: "フェンス確認" },
      ],
    });
    const planPath = writeFile(dir, "plan.json", JSON.stringify(plan, null, 2));
    const res = runCli(["pack", planPath, "--root", dir]);
    assert.equal(res.status, 0, res.stderr);
    const out = JSON.parse(res.stdout);
    const packMd = fs.readFileSync(path.join(dir, out.pack_path), "utf8");
    assert.ok(packMd.includes("````js\n14: export function delta() {"));
    assert.ok(packMd.includes("15:   return '```nested fence```';"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("3. パス脱出拒否: ../ や絶対パス、Windowsドライブ指定、ルート外シンボリックリンクが拒否される", () => {
  const dir = createSyntheticRepo();
  const outsideDir = makeTempDir("code-pack-outside-");
  try {
    const outsideFile = writeFile(outsideDir, "outside.txt", "line1\nline2\n");
    let linkCase = { label: "symlink", file: "src/escape-link.mjs" };
    try {
      fs.symlinkSync(outsideFile, path.join(dir, "src", "escape-link.mjs"));
    } catch (err) {
      if (process.platform === "win32" && err && err.code === "EPERM") {
        fs.symlinkSync(outsideDir, path.join(dir, "src", "escape-dir"), "junction");
        linkCase = { label: "junction", file: "src/escape-dir/outside.txt" };
      } else {
        throw err;
      }
    }

    const cases = [
      { label: "dotdot", file: "../outside.txt" },
      { label: "posix_abs", file: "/etc/passwd" },
      { label: "win_drive", file: "C:\\Windows\\System32\\drivers\\etc\\hosts" },
      linkCase,
    ];

    for (const c of cases) {
      const plan = basePlan({
        task_id: `task-sec-${c.label}`,
        targets: [
          { symbol: "bad", file: c.file, lines: "1-1", role: "read", reason: "test" },
        ],
      });
      const planPath = writeFile(dir, `plan-${c.label}.json`, JSON.stringify(plan));
      const res = runCli(["pack", planPath, "--root", dir]);
      assert.equal(res.status, 4, `${c.label}: expected exit 4, got ${res.status} (${res.stderr})`);
      const err = JSON.parse(res.stderr);
      assert.equal(err.ok, false);
      assert.equal(err.error, "security_error");
      assert.equal(
        fs.existsSync(path.join(dir, ".nanovec", "packs", `task-sec-${c.label}`)),
        false
      );
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test("4. 秘密ファイル拒否および秘密らしき本文の拒否（エラー文に値を含めない）", () => {
  const dir = createSyntheticRepo();
  try {
    const dummyVal = "NOT_A_REAL_ENV_VAL_9876543210";
    writeFile(dir, ".env", `APP_TOKEN=${dummyVal}\n`);

    const envPlan = basePlan({
      task_id: "task-secret-env",
      targets: [{ symbol: "env", file: ".env", lines: "1-1", role: "read", reason: "確認" }],
    });
    const envPlanPath = writeFile(dir, "plan-env.json", JSON.stringify(envPlan));
    const envRes = runCli(["pack", envPlanPath, "--root", dir]);
    assert.equal(envRes.status, 4);
    const envErr = JSON.parse(envRes.stderr);
    assert.equal(envErr.ok, false);
    assert.equal(envErr.error, "security_error");
    assert.equal(envRes.stderr.includes(dummyVal), false);

    // Also test secret-like assignment in a regular source file
    const dummySecretLiteral = "UNIT_TEST_FAKE_VAL_1234567890ABCD";
    writeFile(dir, "src/leak.mjs", `export const API_KEY = "${dummySecretLiteral}";\n`);
    const leakPlan = basePlan({
      task_id: "task-secret-content",
      targets: [
        { symbol: "API_KEY", file: "src/leak.mjs", lines: "1-1", role: "read", reason: "確認" },
      ],
    });
    const leakPlanPath = writeFile(dir, "plan-leak.json", JSON.stringify(leakPlan));
    const leakRes = runCli(["pack", leakPlanPath, "--root", dir]);
    assert.equal(leakRes.status, 4);
    const leakErr = JSON.parse(leakRes.stderr);
    assert.equal(leakErr.ok, false);
    assert.equal(leakErr.error, "security_error");
    assert.equal(leakRes.stderr.includes(dummySecretLiteral), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("5. 予算: read対象が後ろから落ちて省略が明示され、editだけでも収まらない場合は終了コード5", () => {
  const dir = createSyntheticRepo();
  try {
    const bigReadA = Array.from({ length: 60 }, (_, i) => `export const readA_${i} = "${"a".repeat(35)}";`).join("\n") + "\n";
    const bigReadB = Array.from({ length: 60 }, (_, i) => `export const readB_${i} = "${"b".repeat(35)}";`).join("\n") + "\n";
    writeFile(dir, "src/readA.mjs", bigReadA);
    writeFile(dir, "src/readB.mjs", bigReadB);

    const dropPlan = basePlan({
      task_id: "task-budget-drop",
      budget_tokens: 1400,
      targets: [
        { symbol: "beta", file: "src/math.mjs", lines: "5-8", role: "edit", reason: "編集対象" },
        { symbol: "readA", file: "src/readA.mjs", lines: "1-60", role: "read", reason: "先頭参照" },
        { symbol: "readB", file: "src/readB.mjs", lines: "1-60", role: "read", reason: "末尾参照" },
      ],
    });
    const dropPlanPath = writeFile(dir, "plan-drop.json", JSON.stringify(dropPlan));
    const dropRes = runCli(["pack", dropPlanPath, "--root", dir]);
    assert.equal(dropRes.status, 0, dropRes.stderr);
    const dropOut = JSON.parse(dropRes.stdout);
    assert.equal(dropOut.ok, true);
    assert.ok(dropOut.estimated_tokens <= 1400);
    assert.equal(dropOut.omitted.length, 1);
    assert.deepEqual(dropOut.omitted[0].symbols, ["readB"]);

    const packMd = fs.readFileSync(path.join(dir, dropOut.pack_path), "utf8");
    assert.ok(packMd.includes("## 省略した対象"));
    assert.ok(packMd.includes("readB（src/readB.mjs:1-60）"));
    assert.ok(packMd.includes("#### readA（src/readA.mjs:1-60）"));

    // Edit target alone exceeds budget -> exit 5, no files written
    const hugeEdit = Array.from({ length: 120 }, (_, i) => `export const edit_${i} = "${"e".repeat(40)}";`).join("\n") + "\n";
    writeFile(dir, "src/huge.mjs", hugeEdit);
    const overPlan = basePlan({
      task_id: "task-budget-over",
      budget_tokens: 1000,
      allowed_edit_files: ["src/huge.mjs"],
      targets: [
        { symbol: "huge", file: "src/huge.mjs", lines: "1-120", role: "edit", reason: "巨大編集" },
      ],
    });
    const overPlanPath = writeFile(dir, "plan-over.json", JSON.stringify(overPlan));
    const overRes = runCli(["pack", overPlanPath, "--root", dir]);
    assert.equal(overRes.status, 5);
    const overErr = JSON.parse(overRes.stderr);
    assert.equal(overErr.ok, false);
    assert.equal(overErr.error, "budget_exceeded");
    assert.equal(fs.existsSync(path.join(dir, ".nanovec/packs/task-budget-over")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('6. routing: "direct" はPACKを生成せず計画検証エラー (終了コード3) で止まる', () => {
  const dir = createSyntheticRepo();
  try {
    const plan = basePlan({ task_id: "task-direct", routing: "direct" });
    const planPath = writeFile(dir, "plan-direct.json", JSON.stringify(plan));
    const res = runCli(["pack", planPath, "--root", dir]);
    assert.equal(res.status, 3);
    const err = JSON.parse(res.stderr);
    assert.equal(err.ok, false);
    assert.equal(err.error, "plan_validation_error");
    assert.equal(fs.existsSync(path.join(dir, ".nanovec/packs/task-direct")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("7. 行範囲の異常（開始>終了、行数超過、形式不正）および未知フィールドが検証エラー (終了コード3) になる", () => {
  const dir = createSyntheticRepo();
  try {
    const badPlans = [
      {
        name: "start_gt_end",
        plan: basePlan({
          targets: [{ symbol: "beta", file: "src/math.mjs", lines: "9-5", role: "edit" }],
        }),
      },
      {
        name: "exceeds_eof",
        plan: basePlan({
          targets: [{ symbol: "beta", file: "src/math.mjs", lines: "1-999", role: "edit" }],
        }),
      },
      {
        name: "bad_format",
        plan: basePlan({
          targets: [{ symbol: "beta", file: "src/math.mjs", lines: "abc", role: "edit" }],
        }),
      },
      {
        name: "unknown_field",
        plan: { ...basePlan(), unexpected_key: 123 },
      },
      {
        name: "bad_task_id",
        plan: basePlan({ task_id: "bad/id" }),
      },
    ];

    for (const tc of badPlans) {
      const planPath = writeFile(dir, `plan-${tc.name}.json`, JSON.stringify(tc.plan));
      const res = runCli(["pack", planPath, "--root", dir]);
      assert.equal(res.status, 3, `${tc.name}: expected exit 3, got ${res.status} (${res.stderr})`);
      const err = JSON.parse(res.stderr);
      assert.equal(err.ok, false);
      assert.equal(err.error, "plan_validation_error");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("8. pack-expand: 1回目・2回目は版が上がり記録が残る。3回目と重複追加は拒否される", () => {
  const dir = createSyntheticRepo();
  try {
    const planPath = writeFile(dir, "plan.json", JSON.stringify(basePlan({ task_id: "task-exp" })));
    const initRes = runCli(["pack", planPath, "--root", dir]);
    assert.equal(initRes.status, 0, initRes.stderr);

    // 1st expansion -> v2
    const exp1 = runCli([
      "pack-expand",
      "task-exp",
      "--symbol",
      "item_1",
      "--file",
      "src/extra.mjs",
      "--lines",
      "1-5",
      "--reason",
      "定数定義を確認するため",
      "--root",
      dir,
    ]);
    assert.equal(exp1.status, 0, exp1.stderr);
    const out1 = JSON.parse(exp1.stdout);
    assert.equal(out1.ok, true);
    assert.equal(out1.pack_version, 2);

    // Duplicate addition -> rejected (exit 3)
    const dup = runCli([
      "pack-expand",
      "task-exp",
      "--symbol",
      "item_1",
      "--file",
      "src/extra.mjs",
      "--lines",
      "1-5",
      "--reason",
      "重複確認",
      "--root",
      dir,
    ]);
    assert.equal(dup.status, 3);
    assert.equal(JSON.parse(dup.stderr).error, "plan_validation_error");

    // 2nd expansion -> v3
    const exp2 = runCli([
      "pack-expand",
      "task-exp",
      "--symbol",
      "item_10",
      "--file",
      "src/extra.mjs",
      "--lines",
      "10-15",
      "--reason",
      "追加定数の確認",
      "--root",
      dir,
    ]);
    assert.equal(exp2.status, 0, exp2.stderr);
    const out2 = JSON.parse(exp2.stdout);
    assert.equal(out2.pack_version, 3);

    const manifest = JSON.parse(fs.readFileSync(path.join(dir, out2.manifest_path), "utf8"));
    assert.equal(manifest.expansions.length, 2);
    assert.equal(manifest.expansions[0].symbol, "item_1");
    assert.equal(manifest.expansions[1].symbol, "item_10");

    // 3rd expansion -> rejected (exit 3)
    const exp3 = runCli([
      "pack-expand",
      "task-exp",
      "--symbol",
      "item_20",
      "--file",
      "src/extra.mjs",
      "--lines",
      "16-20",
      "--reason",
      "3回目の拡張",
      "--root",
      dir,
    ]);
    assert.equal(exp3.status, 3);
    assert.equal(JSON.parse(exp3.stderr).error, "plan_validation_error");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("9. pack-verify: 許可内のみは ok:true、許可外変更は ok:false (終了コード6)、.nanovec/ は無視", () => {
  const dir = createSyntheticRepo();
  try {
    initGitRepo(dir);
    const planPath = writeFile(
      dir,
      ".nanovec/tmp-plan.json",
      JSON.stringify(basePlan({ task_id: "task-verify" }))
    );
    const packRes = runCli(["pack", planPath, "--root", dir]);
    assert.equal(packRes.status, 0, packRes.stderr);

    // Edit allowed file + add file inside .nanovec/
    fs.appendFileSync(path.join(dir, "src/math.mjs"), "// allowed edit\n", "utf8");
    writeFile(dir, ".nanovec/scratch.txt", "ignored\n");

    const okRes = runCli(["pack-verify", "task-verify", "--root", dir]);
    assert.equal(okRes.status, 0, okRes.stderr);
    const okOut = JSON.parse(okRes.stdout);
    assert.equal(okOut.ok, true);
    assert.deepEqual(okOut.changed, ["src/math.mjs"]);
    assert.deepEqual(okOut.outside, []);

    // Add an untracked file outside allowed_edit_files
    writeFile(dir, "src/unapproved.mjs", "export const x = 1;\n");
    const badRes = runCli(["pack-verify", "task-verify", "--root", dir]);
    assert.equal(badRes.status, 6);
    const badOut = JSON.parse(badRes.stdout);
    assert.equal(badOut.ok, false);
    assert.deepEqual(badOut.changed, ["src/math.mjs", "src/unapproved.mjs"]);
    assert.deepEqual(badOut.outside, ["src/unapproved.mjs"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("10. 決定的生成: 同じ入力で2回生成し、生成日時を除いて PACK.md が完全一致する", () => {
  const dir = createSyntheticRepo();
  try {
    initGitRepo(dir);
    const planPath = writeFile(dir, "plan.json", JSON.stringify(basePlan({ task_id: "task-det" })));

    const res1 = runCli(["pack", planPath, "--root", dir]);
    assert.equal(res1.status, 0, res1.stderr);
    const md1 = fs.readFileSync(path.join(dir, ".nanovec/packs/task-det/PACK.md"), "utf8");

    const res2 = runCli(["pack", planPath, "--root", dir]);
    assert.equal(res2.status, 0, res2.stderr);
    const md2 = fs.readFileSync(path.join(dir, ".nanovec/packs/task-det/PACK.md"), "utf8");

    const stripTimestamp = (md) => md.replace(/^- 生成日時: .+$/m, "- 生成日時: <TIMESTAMP>");
    assert.equal(stripTimestamp(md1), stripTimestamp(md2));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("8b. pack-expand: 予算超過になる場合は終了コード5で拒否し既存PACKを壊さない", () => {
  const dir = createSyntheticRepo();
  try {
    const hugeExtra =
      Array.from({ length: 120 }, (_, i) => `export const extra_${i} = "${"x".repeat(40)}";`).join(
        "\n"
      ) + "\n";
    writeFile(dir, "src/huge_extra.mjs", hugeExtra);

    const planPath = writeFile(
      dir,
      "plan.json",
      JSON.stringify(basePlan({ task_id: "task-exp-budget", budget_tokens: 1200 }))
    );
    const initRes = runCli(["pack", planPath, "--root", dir]);
    assert.equal(initRes.status, 0, initRes.stderr);
    const beforeManifest = fs.readFileSync(
      path.join(dir, ".nanovec/packs/task-exp-budget/manifest.json"),
      "utf8"
    );

    const expRes = runCli([
      "pack-expand",
      "task-exp-budget",
      "--symbol",
      "huge_extra",
      "--file",
      "src/huge_extra.mjs",
      "--lines",
      "1-120",
      "--reason",
      "予算超過テスト",
      "--root",
      dir,
    ]);
    assert.equal(expRes.status, 5);
    assert.equal(JSON.parse(expRes.stderr).error, "budget_exceeded");

    const afterManifest = fs.readFileSync(
      path.join(dir, ".nanovec/packs/task-exp-budget/manifest.json"),
      "utf8"
    );
    assert.equal(afterManifest, beforeManifest);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function assertConformsToSchema(value, schema, label = "root") {
  if (schema.type === "object") {
    assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), `${label}: must be object`);
    if (Array.isArray(schema.required)) {
      for (const req of schema.required) {
        assert.ok(Object.prototype.hasOwnProperty.call(value, req), `${label}: missing required "${req}"`);
      }
    }
    const props = schema.properties ?? {};
    for (const [key, val] of Object.entries(value)) {
      if (schema.additionalProperties === false) {
        assert.ok(Object.prototype.hasOwnProperty.call(props, key), `${label}: unexpected key "${key}"`);
      }
      if (props[key]) {
        assertConformsToSchema(val, props[key], `${label}.${key}`);
      }
    }
  } else if (schema.type === "array") {
    assert.ok(Array.isArray(value), `${label}: must be array`);
    if (typeof schema.minItems === "number") {
      assert.ok(value.length >= schema.minItems, `${label}: length < ${schema.minItems}`);
    }
    if (schema.items) {
      value.forEach((item, idx) => assertConformsToSchema(item, schema.items, `${label}[${idx}]`));
    }
  } else if (schema.type === "string") {
    assert.equal(typeof value, "string", `${label}: must be string`);
    if (typeof schema.minLength === "number") {
      assert.ok(value.length >= schema.minLength, `${label}: length < ${schema.minLength}`);
    }
    if (typeof schema.pattern === "string") {
      assert.match(value, new RegExp(schema.pattern), `${label}: pattern mismatch`);
    }
    if (Array.isArray(schema.enum)) {
      assert.ok(schema.enum.includes(value), `${label}: not in enum`);
    }
  } else if (schema.type === "integer") {
    assert.ok(typeof value === "number" && Number.isInteger(value), `${label}: must be integer`);
    if (typeof schema.minimum === "number") {
      assert.ok(value >= schema.minimum, `${label}: < ${schema.minimum}`);
    }
  }
}

test("11. plan.schema.json が有効な JSON であり fixture/plan.json と examples/plan.example.json に整合する", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "plan.schema.json"), "utf8"));
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.targets.items.additionalProperties, false);

  const fixturePlan = JSON.parse(fs.readFileSync(path.join(FIXTURE_DIR, "plan.json"), "utf8"));
  const examplePlan = JSON.parse(
    fs.readFileSync(path.join(PROJECT_ROOT, "examples", "plan.example.json"), "utf8")
  );

  assertConformsToSchema(fixturePlan, schema, "fixture/plan.json");
  assertConformsToSchema(examplePlan, schema, "examples/plan.example.json");
});

test("12. git_dirty が作業ツリーの汚れを反映し、PACK.md に 1-based 行番号が付く", () => {
  const dir = createSyntheticRepo();
  initGitRepo(dir);
  const planDir = makeTempDir("code-pack-plan-");
  try {
    const cleanPlanPath = writeFile(
      planDir,
      "plan-clean.json",
      JSON.stringify(basePlan({ task_id: "task-clean" }))
    );
    const cleanRes = runCli(["pack", cleanPlanPath, "--root", dir]);
    assert.equal(cleanRes.status, 0, cleanRes.stderr);
    const cleanOut = JSON.parse(cleanRes.stdout);
    assert.equal(cleanOut.git_dirty, false);

    writeFile(dir, "src/helper.mjs", "export const dirty = true;\n");
    const dirtyPlanPath = writeFile(
      planDir,
      "plan-dirty.json",
      JSON.stringify(basePlan({ task_id: "task-dirty" }))
    );
    const dirtyRes = runCli(["pack", dirtyPlanPath, "--root", dir]);
    assert.equal(dirtyRes.status, 0, dirtyRes.stderr);
    const dirtyOut = JSON.parse(dirtyRes.stdout);
    assert.equal(dirtyOut.git_dirty, true);
    const packMd = fs.readFileSync(path.join(dir, dirtyOut.pack_path), "utf8");
    assert.ok(packMd.includes("5: export function beta(x, y) {"));
    assert.ok(packMd.includes("8: }"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(planDir, { recursive: true, force: true });
  }
});

test("13. pack-guard: 許可内通過・範囲外拒否(終了コード6)・パストラバーサル/秘密ファイル拒否(終了コード4)・manifest不在時通過", () => {
  const dir = createSyntheticRepo();
  try {
    // manifest 不在時は通常作業として通す
    const noManifestRes = runCli([
      "pack-guard",
      "task-missing",
      "--file",
      "src/math.mjs",
      "--root",
      dir,
    ]);
    assert.equal(noManifestRes.status, 0, noManifestRes.stderr);
    const noManifestOut = JSON.parse(noManifestRes.stdout);
    assert.equal(noManifestOut.ok, true);
    assert.equal(noManifestOut.allowed, true);
    assert.equal(noManifestOut.no_manifest, true);

    // --strict 指定時は manifest 不在を終了コード 3 で拒否
    const strictRes = runCli([
      "pack-guard",
      "task-missing",
      "--file",
      "src/math.mjs",
      "--root",
      dir,
      "--strict",
    ]);
    assert.equal(strictRes.status, 3);

    // パック生成後の検証
    const planPath = writeFile(
      dir,
      "plan.json",
      JSON.stringify(basePlan({ task_id: "task-guard-01", allowed_edit_files: ["src/math.mjs"] }))
    );
    const packRes = runCli(["pack", planPath, "--root", dir]);
    assert.equal(packRes.status, 0, packRes.stderr);

    // 許可ファイル内 → 終了コード 0
    const okRes = runCli(["pack-guard", "task-guard-01", "--file", "src/math.mjs", "--root", dir]);
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.deepEqual(JSON.parse(okRes.stdout), {
      ok: true,
      allowed: true,
      file: "src/math.mjs",
    });

    // 許可外ファイル → 終了コード 6
    const denyRes = runCli([
      "pack-guard",
      "task-guard-01",
      "--file",
      "src/helper.mjs",
      "--root",
      dir,
    ]);
    assert.equal(denyRes.status, 6);
    assert.deepEqual(JSON.parse(denyRes.stdout), {
      ok: false,
      allowed: false,
      file: "src/helper.mjs",
      allowed_edit_files: ["src/math.mjs"],
      hint: "Use NEED_CONTEXT if additional files are required.",
    });

    // パストラバーサル / 絶対パス / 秘密ファイル → 終了コード 4
    for (const badPath of ["../outside.txt", "/etc/passwd", ".env"]) {
      const secRes = runCli(["pack-guard", "task-guard-01", "--file", badPath, "--root", dir]);
      assert.equal(secRes.status, 4, `expected exit 4 for ${badPath}`);
      assert.equal(JSON.parse(secRes.stderr).error, "security_error");
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("14. plugin/hooks.json と pack-guard-hook.mjs が PreToolUse で許可内を通し範囲外を拒否する", () => {
  const hooksJson = JSON.parse(
    fs.readFileSync(path.join(PROJECT_ROOT, "plugin", "hooks.json"), "utf8")
  );
  assert.equal(hooksJson["pack-guard"].enabled, true);
  assert.equal(
    hooksJson["pack-guard"].PreToolUse[0].matcher,
    "edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content"
  );

  const hookScript = path.join(PROJECT_ROOT, "plugin", "scripts", "pack-guard-hook.mjs");
  const dir = createSyntheticRepo();
  initGitRepo(dir);
  const planDir = makeTempDir("code-pack-hook-plan-");
  try {
    const runHook = (payload) =>
      spawnSync(process.execPath, [hookScript], {
        input: JSON.stringify(payload),
        encoding: "utf8",
      });

    // active-pack.json 不在時は通過
    const noPack = runHook({
      toolCall: { name: "edit_file", args: { Path: path.join(dir, "src", "helper.mjs") } },
      cwd: dir,
    });
    assert.equal(noPack.status, 0);
    assert.deepEqual(JSON.parse(noPack.stdout), {});

    // PACK 生成後 → active-pack.json が作られガードが有効になる
    const planPath = writeFile(
      planDir,
      "plan.json",
      JSON.stringify(basePlan({ task_id: "task-hook-01", allowed_edit_files: ["src/math.mjs"] }))
    );
    assert.equal(runCli(["pack", planPath, "--root", dir]).status, 0);
    const activePackPath = path.join(dir, ".nanovec", "active-pack.json");
    assert.equal(fs.existsSync(activePackPath), true);
    assert.equal(JSON.parse(fs.readFileSync(activePackPath, "utf8")).task_id, "task-hook-01");

    // 許可内 → allow ({})
    const allowed = runHook({
      toolCall: { name: "edit_file", args: { Path: path.join(dir, "src", "math.mjs") } },
      cwd: dir,
    });
    assert.equal(allowed.status, 0);
    assert.deepEqual(JSON.parse(allowed.stdout), {});

    // 範囲外 → exit 0 + decision: deny
    const denied = runHook({
      toolCall: { name: "write_file", args: { Path: path.join(dir, "src", "helper.mjs") } },
      cwd: dir,
    });
    assert.equal(denied.status, 0);
    const deniedOut = JSON.parse(denied.stdout);
    assert.equal(deniedOut.decision, "deny");
    assert.ok(deniedOut.reason.includes("NEED_CONTEXT"));

    // pack-verify が ok: true のとき active-pack.json が削除され、履歴は残しつつ通常作業が通過する
    const verifyRes = runCli(["pack-verify", "task-hook-01", "--root", dir]);
    assert.equal(verifyRes.status, 0, verifyRes.stderr);
    assert.equal(fs.existsSync(activePackPath), false);
    assert.equal(
      fs.existsSync(path.join(dir, ".nanovec", "packs", "task-hook-01", "manifest.json")),
      true
    );

    const afterVerify = runHook({
      toolCall: { name: "write_file", args: { Path: path.join(dir, "src", "helper.mjs") } },
      cwd: dir,
    });
    assert.equal(afterVerify.status, 0);
    assert.deepEqual(JSON.parse(afterVerify.stdout), {});

    // pack-close でも active-pack.json を明示解除できる
    assert.equal(runCli(["pack", planPath, "--root", dir]).status, 0);
    assert.equal(fs.existsSync(activePackPath), true);
    const closeRes = runCli(["pack-close", "task-hook-01", "--root", dir]);
    assert.equal(closeRes.status, 0, closeRes.stderr);
    assert.deepEqual(JSON.parse(closeRes.stdout), {
      ok: true,
      closed: true,
      task_id: "task-hook-01",
    });
    assert.equal(fs.existsSync(activePackPath), false);

    const afterClose = runHook({
      toolCall: { name: "write_file", args: { Path: path.join(dir, "src", "helper.mjs") } },
      cwd: dir,
    });
    assert.equal(afterClose.status, 0);
    assert.deepEqual(JSON.parse(afterClose.stdout), {});
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(planDir, { recursive: true, force: true });
  }
});

test("15. install: 1コマンドで同梱 plugin/ を --workspace および --target へ配置できる", () => {
  const wsDir = makeTempDir("code-pack-install-ws-");
  const customDir = makeTempDir("code-pack-install-custom-");
  try {
    const wsRes = runCli(["install", "--workspace", "--root", wsDir]);
    assert.equal(wsRes.status, 0, wsRes.stderr);
    const wsOut = JSON.parse(wsRes.stdout);
    assert.equal(wsOut.ok, true);
    assert.equal(wsOut.scope, "workspace");
    const expectedWsDest = path.join(wsDir, ".agents", "plugins", "nanovec-pack");
    assert.equal(wsOut.installed_to, expectedWsDest);
    assert.equal(
      fs.existsSync(path.join(expectedWsDest, ".antigravity-plugin", "plugin.json")),
      true
    );
    assert.equal(fs.existsSync(path.join(expectedWsDest, "plugin.json")), false);
    assert.equal(fs.existsSync(path.join(expectedWsDest, "hooks.json")), true);
    assert.equal(fs.existsSync(path.join(expectedWsDest, "scripts", "pack-guard-hook.mjs")), true);
    assert.equal(fs.existsSync(path.join(expectedWsDest, "mcp_config.json")), true);

    const customDest = path.join(customDir, "nanovec-pack");
    const customRes = runCli(["install", "--target", customDir]);
    assert.equal(customRes.status, 0, customRes.stderr);
    const customOut = JSON.parse(customRes.stdout);
    assert.equal(customOut.ok, true);
    assert.equal(customOut.scope, "custom");
    assert.equal(customOut.installed_to, customDest);
    const installedPlugin = JSON.parse(
      fs.readFileSync(path.join(customDest, ".antigravity-plugin", "plugin.json"), "utf8")
    );
    assert.equal(installedPlugin.version, "0.4.10");
    const installedMcp = JSON.parse(
      fs.readFileSync(path.join(customDest, "mcp_config.json"), "utf8")
    );
    assert.deepEqual(
      installedMcp.mcpServers["nanovec-code"].args,
      ["-y", "nanovec-mcp@0.9.38", "--root", "auto"],
      "mcp_config.json should pin nanovec-mcp@0.9.38 with --root auto for auto-root binding"
    );

    // 必須ファイル一式が漏れなく配置され、nanovec-executor に編集・コマンド権限と物理隔離が含まれること
    const expectedRelFiles = [
      "rules/AGENTS.md",
      "scripts/secret-files.mjs",
      "scripts/pack-guard-hook.mjs",
      "skills/nanovec/SKILL.md",
      "skills/nanovec-plan/SKILL.md",
      "skills/nanovec-edit/SKILL.md",
      "agents/nanovec-executor.md",
      "agents/nanovec-planner.md",
      "agents/nanovec-verifier.md",
    ];
    for (const rel of expectedRelFiles) {
      const installedText = fs.readFileSync(path.join(customDest, rel), "utf8");
      const sourceText = fs.readFileSync(path.join(PROJECT_ROOT, "plugin", rel), "utf8");
      assert.equal(installedText, sourceText, `installed ${rel} must match bundled plugin source`);
    }
    const installedExec = fs.readFileSync(
      path.join(customDest, "agents", "nanovec-executor.md"),
      "utf8"
    );
    assert.match(installedExec, /- edit_file/);
    assert.match(installedExec, /- write_file/);
    assert.match(installedExec, /- run_command/);
    assert.match(installedExec, /^inheritMcp:\s*false\s*$/m);
    assert.match(installedExec, /^inheritCustomizations:\s*false\s*$/m);
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(customDir, { recursive: true, force: true });
  }
});

test("16. install: 既存destDir再インストールが成功し、EBUSY/EPERM時のフォールバックとinstall_locked変換が機能する", () => {
  const baseDir = makeTempDir("code-pack-install-overwrite-");
  const destDir = path.join(baseDir, "nanovec-pack");
  const origMkdirSync = fs.mkdirSync;
  const origRmSync = fs.rmSync;
  const origCpSync = fs.cpSync;

  try {
    // 1. 既存 destDir がある状態での通常再インストール成功
    writeFile(
      destDir,
      ".antigravity-plugin/plugin.json",
      JSON.stringify({ name: "nanovec-pack", version: "0.0.1" })
    );
    const reinstall = runInstallPlugin({ targetDir: baseDir });
    assert.equal(reinstall.ok, true);
    assert.equal(reinstall.scope, "custom");
    assert.equal(reinstall.installed_to, destDir);
    assert.equal(reinstall.overwritten_in_place, undefined);
    const updatedPlugin = JSON.parse(
      fs.readFileSync(path.join(destDir, ".antigravity-plugin", "plugin.json"), "utf8")
    );
    assert.equal(updatedPlugin.version, "0.4.10");

    // 2. fs.rmSync が EBUSY / EPERM を投げてもインプレース上書きで ok: true
    for (const code of ["EBUSY", "EPERM"]) {
      writeFile(
        destDir,
        ".antigravity-plugin/plugin.json",
        JSON.stringify({ name: "nanovec-pack", version: "0.0.0" })
      );
      fs.rmSync = () => {
        const err = new Error(`mock ${code} on rmSync`);
        err.code = code;
        throw err;
      };
      fs.cpSync = origCpSync;

      const fallbackRes = runInstallPlugin({ targetDir: baseDir });
      assert.equal(fallbackRes.ok, true);
      assert.equal(fallbackRes.overwritten_in_place, true);
      const afterFallback = JSON.parse(
        fs.readFileSync(path.join(destDir, ".antigravity-plugin", "plugin.json"), "utf8")
      );
      assert.equal(afterFallback.version, "0.4.10");
    }

    // 3. 上書き自体 (cpSync) も EBUSY / EPERM で失敗 -> install_locked + 対処案内
    for (const code of ["EBUSY", "EPERM"]) {
      fs.rmSync = () => {
        const err = new Error(`mock ${code} on rmSync`);
        err.code = code;
        throw err;
      };
      fs.cpSync = () => {
        const err = new Error(`mock ${code} on cpSync`);
        err.code = code;
        throw err;
      };

      assert.throws(
        () => runInstallPlugin({ targetDir: baseDir }),
        (err) => {
          assert.ok(err instanceof PackError);
          assert.equal(err.code, "install_locked");
          assert.equal(err.exitCode, 1);
          assert.match(err.message, new RegExp(code));
          assert.match(err.message, /Antigravity を終了してから再実行してください/);
          assert.match(err.message, /--workspace/);
          return true;
        }
      );
    }

    // 4. mkdirSync が EPERM で失敗した場合も install_locked に変換
    fs.rmSync = origRmSync;
    fs.cpSync = origCpSync;
    fs.mkdirSync = () => {
      const err = new Error("mock EPERM on mkdirSync");
      err.code = "EPERM";
      throw err;
    };
    assert.throws(
      () => runInstallPlugin({ targetDir: baseDir }),
      (err) => {
        assert.ok(err instanceof PackError);
        assert.equal(err.code, "install_locked");
        assert.equal(err.exitCode, 1);
        assert.match(err.message, /EPERM/);
        return true;
      }
    );

    // 5. その他の fs 例外は install_error に包んで原因コードを保持
    fs.mkdirSync = origMkdirSync;
    fs.cpSync = () => {
      const err = new Error("no space left on device");
      err.code = "ENOSPC";
      throw err;
    };
    assert.throws(
      () => runInstallPlugin({ targetDir: baseDir }),
      (err) => {
        assert.ok(err instanceof PackError);
        assert.equal(err.code, "install_error");
        assert.equal(err.exitCode, 1);
        assert.match(err.message, /ENOSPC/);
        assert.match(err.message, /no space left on device/);
        return true;
      }
    );
  } finally {
    fs.mkdirSync = origMkdirSync;
    fs.rmSync = origRmSync;
    fs.cpSync = origCpSync;
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test("17. install: mcp_config.json に --root auto が含まれ、旧 nanovec プラグイン共存時に warnings を返す", () => {
  const baseDir = makeTempDir("code-pack-legacy-warn-");
  const legacyDir = path.join(baseDir, "nanovec");
  const destDir = path.join(baseDir, "nanovec-pack");
  try {
    fs.mkdirSync(legacyDir, { recursive: true });
    const res = runInstallPlugin({ targetDir: baseDir });
    assert.equal(res.ok, true);
    assert.ok(Array.isArray(res.warnings) && res.warnings.length === 1);
    assert.match(res.warnings[0], /Legacy "nanovec" plugin detected/);
    assert.equal(fs.existsSync(legacyDir), true, "legacy plugin must not be deleted automatically");

    const installedMcp = JSON.parse(fs.readFileSync(path.join(destDir, "mcp_config.json"), "utf8"));
    const args = installedMcp?.mcpServers?.["nanovec-code"]?.args || [];
    assert.deepEqual(args, ["-y", "nanovec-mcp@0.9.38", "--root", "auto"]);
  } finally {
    fs.rmSync(baseDir, { recursive: true, force: true });
  }
});

test("17. pack-verify (v0.3.0 連続ループ): baseline.json により前サブタスクの未コミット変更を誤検知せず許可外編集のみ検知する", () => {
  const dir = createSyntheticRepo();
  try {
    writeFile(dir, "src/fileA.mjs", "export function a() {\n  return 1;\n}\n");
    writeFile(dir, "src/fileB.mjs", "export function b() {\n  return 2;\n}\n");
    writeFile(dir, "src/fileC.mjs", "export function c() {\n  return 3;\n}\n");
    initGitRepo(dir);

    // サブタスク1: fileA のみ許可
    const plan1Path = writeFile(
      dir,
      ".nanovec/plan-sub1.json",
      JSON.stringify(
        basePlan({
          task_id: "loop-sub1",
          targets: [
            {
              symbol: "a",
              file: "src/fileA.mjs",
              lines: "1-3",
              role: "edit",
              reason: "サブタスク1の編集対象",
            },
          ],
          allowed_edit_files: ["src/fileA.mjs"],
        })
      )
    );
    const pack1Res = runCli(["pack", plan1Path, "--root", dir]);
    assert.equal(pack1Res.status, 0, pack1Res.stderr);

    const baseline1 = JSON.parse(
      fs.readFileSync(path.join(dir, ".nanovec/packs/loop-sub1/baseline.json"), "utf8")
    );
    assert.equal(baseline1.available, true);
    assert.deepEqual(baseline1.files, {});

    fs.appendFileSync(path.join(dir, "src/fileA.mjs"), "// sub1 edit\n", "utf8");
    const verify1Res = runCli(["pack-verify", "loop-sub1", "--root", dir]);
    assert.equal(verify1Res.status, 0, verify1Res.stderr);
    const verify1Out = JSON.parse(verify1Res.stdout);
    assert.equal(verify1Out.ok, true);
    assert.deepEqual(verify1Out.changed, ["src/fileA.mjs"]);
    assert.deepEqual(verify1Out.outside, []);

    // サブタスク2: fileA が未コミット変更済みの状態で fileB のみ許可して pack 生成
    const plan2Path = writeFile(
      dir,
      ".nanovec/plan-sub2.json",
      JSON.stringify(
        basePlan({
          task_id: "loop-sub2",
          targets: [
            {
              symbol: "b",
              file: "src/fileB.mjs",
              lines: "1-3",
              role: "edit",
              reason: "サブタスク2の編集対象",
            },
          ],
          allowed_edit_files: ["src/fileB.mjs"],
        })
      )
    );
    const pack2Res = runCli(["pack", plan2Path, "--root", dir]);
    assert.equal(pack2Res.status, 0, pack2Res.stderr);

    const baseline2 = JSON.parse(
      fs.readFileSync(path.join(dir, ".nanovec/packs/loop-sub2/baseline.json"), "utf8")
    );
    assert.equal(baseline2.available, true);
    assert.ok(baseline2.files["src/fileA.mjs"], "baseline.json should record prior dirty fileA");
    assert.equal(baseline2.files["src/fileA.mjs"].exists, true);
    assert.equal(typeof baseline2.files["src/fileA.mjs"].sha256, "string");

    // fileB のみ編集 -> fileA はハッシュ不変のため許可外編集として誤爆しない
    fs.appendFileSync(path.join(dir, "src/fileB.mjs"), "// sub2 edit\n", "utf8");
    const verify2OkRes = runCli(["pack-verify", "loop-sub2", "--root", dir]);
    assert.equal(verify2OkRes.status, 0, verify2OkRes.stderr);
    const verify2OkOut = JSON.parse(verify2OkRes.stdout);
    assert.equal(verify2OkOut.ok, true);
    assert.deepEqual(verify2OkOut.changed, ["src/fileB.mjs"]);
    assert.deepEqual(verify2OkOut.outside, []);

    // 許可外の fileC を触った場合は正しく pack-verify が失敗する (終了コード6)
    fs.appendFileSync(path.join(dir, "src/fileC.mjs"), "// unauthorized edit\n", "utf8");
    const verify2BadRes = runCli(["pack-verify", "loop-sub2", "--root", dir]);
    assert.equal(verify2BadRes.status, 6);
    const verify2BadOut = JSON.parse(verify2BadRes.stdout);
    assert.equal(verify2BadOut.ok, false);
    assert.deepEqual(verify2BadOut.changed, ["src/fileB.mjs", "src/fileC.mjs"]);
    assert.deepEqual(verify2BadOut.outside, ["src/fileC.mjs"]);

    // さらにベースライン記録済みの fileA を改変した場合もハッシュ変化を検知して拒否する
    fs.appendFileSync(path.join(dir, "src/fileA.mjs"), "// tampered in sub2\n", "utf8");
    const verify2TamperRes = runCli(["pack-verify", "loop-sub2", "--root", dir]);
    assert.equal(verify2TamperRes.status, 6);
    const verify2TamperOut = JSON.parse(verify2TamperRes.stdout);
    assert.equal(verify2TamperOut.ok, false);
    assert.deepEqual(verify2TamperOut.outside, ["src/fileA.mjs", "src/fileC.mjs"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("18. plugin/agents: 各サブエージェントの YAML frontmatter に最小権限 tools・commandExecutionPolicy・物理隔離・有効な相対パスが定義されている", () => {
  const agentsDir = path.join(PROJECT_ROOT, "plugin", "agents");
  const parseListField = (body, key) => {
    const re = new RegExp(`^${key}:\\r?\\n((?:[ \\t]+-\\s+\\S+\\r?\\n?)+)`, "m");
    const m = body.match(re);
    if (!m) return [];
    return m[1]
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith("-"))
      .map((line) => line.replace(/^-\s+/, ""));
  };
  const parseScalarField = (body, key) => {
    const re = new RegExp(`^${key}:\\s*(\\S+)\\s*$`, "m");
    const m = body.match(re);
    return m ? m[1] : null;
  };
  const parseFrontmatter = (fileName) => {
    const raw = fs.readFileSync(path.join(agentsDir, fileName), "utf8");
    const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    assert.ok(match, `${fileName}: YAML frontmatter is missing`);
    const body = match[1];
    return {
      tools: parseListField(body, "tools"),
      skills: parseListField(body, "skills"),
      hooks: parseListField(body, "hooks"),
      commandExecutionPolicy: parseScalarField(body, "commandExecutionPolicy"),
      inheritMcp: parseScalarField(body, "inheritMcp"),
      inheritCustomizations: parseScalarField(body, "inheritCustomizations"),
    };
  };

  const executor = parseFrontmatter("nanovec-executor.md");
  assert.deepEqual(executor.tools, [
    "read_file",
    "edit_file",
    "write_file",
    "run_command",
    "manage_task",
    "send_message",
  ]);
  assert.equal(executor.commandExecutionPolicy, "sandbox");
  assert.equal(executor.inheritMcp, "false");
  assert.equal(executor.inheritCustomizations, "false");
  assert.ok(!executor.tools.includes("invoke_subagent"), "executor must not spawn subagents");
  assert.ok(!executor.tools.includes("define_subagent"), "executor must not define subagents");
  assert.deepEqual(executor.skills, ["../skills/nanovec-edit"]);
  assert.equal(
    fs.existsSync(path.resolve(agentsDir, executor.skills[0], "SKILL.md")),
    true,
    "executor skill path must resolve relative to plugin/agents/"
  );
  assert.deepEqual(executor.hooks, ["../hooks.json"]);
  assert.equal(
    fs.existsSync(path.resolve(agentsDir, executor.hooks[0])),
    true,
    "executor hooks path must resolve relative to plugin/agents/"
  );

  const planner = parseFrontmatter("nanovec-planner.md");
  assert.deepEqual(planner.tools, [
    "read_file",
    "write_file",
    "run_command",
    "manage_task",
    "send_message",
  ]);
  assert.equal(planner.commandExecutionPolicy, "sandbox");
  assert.equal(planner.inheritMcp, "true");
  assert.ok(!planner.tools.includes("edit_file"), "planner must not have edit_file");
  assert.deepEqual(planner.skills, ["../skills/nanovec-plan"]);
  assert.equal(
    fs.existsSync(path.resolve(agentsDir, planner.skills[0], "SKILL.md")),
    true,
    "planner skill path must resolve relative to plugin/agents/"
  );

  const verifier = parseFrontmatter("nanovec-verifier.md");
  assert.deepEqual(verifier.tools, ["read_file", "send_message"]);
  assert.equal(verifier.commandExecutionPolicy, null);
  assert.equal(verifier.inheritMcp, "false");
  assert.equal(verifier.inheritCustomizations, "false");
});

test("19. 公開ドキュメント・ルール・スキルの非対称契約整合および内部アルゴリズム用語の不記載確認", () => {
  const docRelPaths = [
    "README.md",
    "PACK_TEMPLATE.md",
    "plugin/README.md",
    "plugin/rules/AGENTS.md",
    "plugin/skills/nanovec/SKILL.md",
    "plugin/skills/nanovec-plan/SKILL.md",
    "plugin/skills/nanovec-edit/SKILL.md",
    "plugin/agents/nanovec-executor.md",
    "plugin/agents/nanovec-planner.md",
    "plugin/agents/nanovec-verifier.md",
  ];
  const forbiddenTermsRe = /\b(BM25|Model2Vec|AST)\b|tree-sitter/i;

  for (const rel of docRelPaths) {
    const text = fs.readFileSync(path.join(PROJECT_ROOT, rel), "utf8");
    assert.equal(
      forbiddenTermsRe.test(text),
      false,
      `${rel} must not contain internal engine implementation jargon`
    );
  }

  // 旗艦向けセンサー契約・死角連動ルーティングが含まれること
  for (const flagshipRel of [
    "plugin/rules/AGENTS.md",
    "plugin/skills/nanovec/SKILL.md",
    "plugin/skills/nanovec-plan/SKILL.md",
  ]) {
    const text = fs.readFileSync(path.join(PROJECT_ROOT, flagshipRel), "utf8");
    assert.match(text, /local_blind_spots/);
    assert.match(text, /indexed_files_in_scope/);
    assert.match(text, /secret_filtered/);
  }

  // 軽量 Executor 側の厳格手順ガードが維持されていること
  const editSkill = fs.readFileSync(
    path.join(PROJECT_ROOT, "plugin/skills/nanovec-edit/SKILL.md"),
    "utf8"
  );
  assert.match(editSkill, /NEED_CONTEXT:/);
  assert.match(editSkill, /allowed_edit_files/);
  assert.match(editSkill, /PreToolUse/);
  assert.match(editSkill, /pack-verify/);
});

test("20. plugin/.antigravity-plugin/plugin.json の JSON 構文と Antigravity マニフェスト必須項目検証", () => {
  const pluginDir = path.join(PROJECT_ROOT, "plugin");
  const manifestPath = path.join(pluginDir, ".antigravity-plugin", "plugin.json");
  const raw = fs.readFileSync(manifestPath, "utf8");
  const manifest = JSON.parse(raw);

  assert.equal(typeof manifest, "object");
  assert.notEqual(manifest, null);
  assert.equal(Array.isArray(manifest), false);

  const requiredKeys = [
    "$schema",
    "name",
    "displayName",
    "version",
    "description",
    "logo",
    "suggestedPrompts",
    "author",
    "homepage",
    "repository",
    "license",
    "keywords",
  ];
  const allowedKeys = new Set(requiredKeys);

  for (const key of Object.keys(manifest)) {
    assert.equal(allowedKeys.has(key), true, `unexpected top-level key in plugin.json: ${key}`);
  }
  for (const key of requiredKeys) {
    assert.equal(Object.hasOwn(manifest, key), true, `missing required key in plugin.json: ${key}`);
  }

  assert.equal(typeof manifest.$schema, "string");
  assert.match(manifest.$schema, /^https?:\/\//);

  assert.equal(typeof manifest.name, "string");
  assert.match(manifest.name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);

  assert.equal(typeof manifest.displayName, "string");
  assert.ok(manifest.displayName.trim().length > 0);

  const pkg = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, "package.json"), "utf8"));
  assert.equal(typeof manifest.version, "string");
  assert.match(
    manifest.version,
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
  );
  assert.equal(manifest.version, pkg.version);

  assert.equal(typeof manifest.description, "string");
  assert.ok(manifest.description.trim().length > 0);

  assert.equal(typeof manifest.logo, "string");
  assert.ok(manifest.logo.trim().length > 0);
  const logoAbs = path.resolve(pluginDir, manifest.logo);
  const relativeLogo = path.relative(pluginDir, logoAbs);
  assert.equal(
    relativeLogo.startsWith("..") || path.isAbsolute(relativeLogo),
    false,
    "logo must resolve inside plugin/"
  );
  assert.equal(fs.existsSync(logoAbs) && fs.statSync(logoAbs).isFile(), true);

  assert.equal(Array.isArray(manifest.suggestedPrompts), true);
  assert.ok(
    manifest.suggestedPrompts.length >= 1 && manifest.suggestedPrompts.length <= 3,
    "suggestedPrompts must contain 1..3 entries"
  );
  for (const prompt of manifest.suggestedPrompts) {
    assert.equal(typeof prompt, "string");
    assert.ok(prompt.trim().length > 0);
  }

  assert.equal(typeof manifest.author, "object");
  assert.notEqual(manifest.author, null);
  assert.equal(Array.isArray(manifest.author), false);
  assert.equal(typeof manifest.author.name, "string");
  assert.ok(manifest.author.name.trim().length > 0);
  if (Object.hasOwn(manifest.author, "url")) {
    assert.equal(typeof manifest.author.url, "string");
    assert.match(manifest.author.url, /^https?:\/\//);
  }

  assert.equal(typeof manifest.homepage, "string");
  assert.match(manifest.homepage, /^https?:\/\//);

  assert.equal(typeof manifest.repository, "string");
  assert.ok(manifest.repository.trim().length > 0);

  assert.equal(typeof manifest.license, "string");
  assert.ok(manifest.license.trim().length > 0);

  assert.equal(Array.isArray(manifest.keywords), true);
  assert.ok(manifest.keywords.length > 0);
  for (const kw of manifest.keywords) {
    assert.equal(typeof kw, "string");
    assert.ok(kw.trim().length > 0);
  }
});

test("21. H1回帰: install --target . は <target>/nanovec-pack へ配置し既存ダミーファイルを一切削除せず、非プラグイン既存ディレクトリは拒否する", () => {
  const cliBin = path.join(PROJECT_ROOT, "bin", "pack.mjs");
  const workDir = makeTempDir("code-pack-h1-dot-");
  const conflictDir = makeTempDir("code-pack-h1-conflict-");
  const otherPluginDir = makeTempDir("code-pack-h1-other-");
  try {
    // 1. ダミーファイルを置いたディレクトリで install --target . を実行
    const dummy1 = writeFile(workDir, "dummy.txt", "do not delete me\n");
    const dummy2 = writeFile(workDir, "nested/keep.txt", "still intact\n");
    const dotRes = spawnSync(process.execPath, [cliBin, "install", "--target", "."], {
      cwd: workDir,
      encoding: "utf8",
    });
    assert.equal(dotRes.status, 0, dotRes.stderr);
    const dotOut = JSON.parse(dotRes.stdout);
    assert.equal(dotOut.ok, true);
    assert.equal(dotOut.installed_to, path.join(workDir, "nanovec-pack"));
    assert.equal(fs.existsSync(dummy1), true, "dummy.txt must survive install --target .");
    assert.equal(fs.readFileSync(dummy1, "utf8"), "do not delete me\n");
    assert.equal(fs.existsSync(dummy2), true, "nested/keep.txt must survive install --target .");
    assert.equal(fs.readFileSync(dummy2, "utf8"), "still intact\n");
    assert.equal(
      fs.existsSync(path.join(workDir, "nanovec-pack", ".antigravity-plugin", "plugin.json")),
      true
    );

    // 2. 配置先 <target>/nanovec-pack にユーザー独自ファイルがある場合は削除せずエラー拒否 (終了コード4)
    const userFile = writeFile(conflictDir, "nanovec-pack/user-data.txt", "precious\n");
    const conflictRes = spawnSync(process.execPath, [cliBin, "install", "--target", "."], {
      cwd: conflictDir,
      encoding: "utf8",
    });
    assert.equal(conflictRes.status, 4);
    assert.equal(JSON.parse(conflictRes.stderr).error, "security_error");
    assert.equal(fs.existsSync(userFile), true, "user-data.txt must not be deleted on rejection");
    assert.equal(fs.readFileSync(userFile, "utf8"), "precious\n");

    // 3. 配置先 <target>/nanovec-pack が別プラグインの場合も削除せずエラー拒否 (終了コード4)
    const otherManifest = writeFile(
      otherPluginDir,
      "nanovec-pack/plugin.json",
      JSON.stringify({ name: "other-plugin", version: "1.0.0" })
    );
    const otherRes = spawnSync(process.execPath, [cliBin, "install", "--target", "."], {
      cwd: otherPluginDir,
      encoding: "utf8",
    });
    assert.equal(otherRes.status, 4);
    assert.equal(JSON.parse(otherRes.stderr).error, "security_error");
    assert.equal(fs.existsSync(otherManifest), true, "other-plugin manifest must not be deleted");
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    fs.rmSync(conflictDir, { recursive: true, force: true });
    fs.rmSync(otherPluginDir, { recursive: true, force: true });
  }
});

test("22. M5回帰: pack-guard-hook.mjs は .nanovec/ 自己書き換えを拒否し、pack 有効時の不正入力・破損マニフェストで fail-closed となる", () => {
  const hookScript = path.join(PROJECT_ROOT, "plugin", "scripts", "pack-guard-hook.mjs");
  const dir = createSyntheticRepo();
  initGitRepo(dir);
  const planDir = makeTempDir("code-pack-m5-plan-");
  try {
    const runRawHook = (rawInput, cwd = dir) =>
      spawnSync(process.execPath, [hookScript], {
        cwd,
        input: rawInput,
        encoding: "utf8",
      });
    const runHook = (payload) => runRawHook(JSON.stringify(payload), dir);

    const planPath = writeFile(
      planDir,
      "plan.json",
      JSON.stringify(basePlan({ task_id: "task-m5", allowed_edit_files: ["src/math.mjs"] }))
    );
    assert.equal(runCli(["pack", planPath, "--root", dir]).status, 0);

    // 1. .nanovec/ 配下の自己書き換えはすべて deny
    for (const rel of [
      ".nanovec/active-pack.json",
      ".nanovec/packs/task-m5/manifest.json",
      ".nanovec/packs/task-m5/baseline.json",
    ]) {
      const res = runHook({
        toolCall: { name: "write_file", args: { Path: path.join(dir, rel) } },
        cwd: dir,
      });
      assert.equal(res.status, 0);
      const out = JSON.parse(res.stdout);
      assert.equal(out.decision, "deny", `${rel} must be denied while pack is active`);
    }

    // 2. pack 有効中の不正 JSON / 空入力 / Path 欠落は fail-closed (deny)
    for (const badInput of ["{not-json", "   "]) {
      const res = runRawHook(badInput, dir);
      assert.equal(res.status, 0);
      assert.equal(JSON.parse(res.stdout).decision, "deny");
    }
    const missingPathRes = runHook({
      toolCall: { name: "edit_file", args: {} },
      cwd: dir,
    });
    assert.equal(missingPathRes.status, 0);
    assert.equal(JSON.parse(missingPathRes.stdout).decision, "deny");

    // 3. 壊れた manifest.json は fail-closed (deny)
    const manifestPath = path.join(dir, ".nanovec", "packs", "task-m5", "manifest.json");
    const origManifest = fs.readFileSync(manifestPath, "utf8");
    fs.writeFileSync(manifestPath, "{broken-json", "utf8");
    const corruptManifestRes = runHook({
      toolCall: { name: "edit_file", args: { Path: path.join(dir, "src", "math.mjs") } },
      cwd: dir,
    });
    assert.equal(corruptManifestRes.status, 0);
    assert.equal(JSON.parse(corruptManifestRes.stdout).decision, "deny");

    fs.writeFileSync(manifestPath, JSON.stringify({ plan: {} }), "utf8");
    const missingAllowedRes = runHook({
      toolCall: { name: "edit_file", args: { Path: path.join(dir, "src", "math.mjs") } },
      cwd: dir,
    });
    assert.equal(missingAllowedRes.status, 0);
    assert.equal(JSON.parse(missingAllowedRes.stdout).decision, "deny");
    fs.writeFileSync(manifestPath, origManifest, "utf8");

    // 4. 壊れた active-pack.json も fail-closed (deny)
    const activePackPath = path.join(dir, ".nanovec", "active-pack.json");
    fs.writeFileSync(activePackPath, "{broken-active", "utf8");
    const corruptActiveRes = runHook({
      toolCall: { name: "edit_file", args: { Path: path.join(dir, "src", "math.mjs") } },
      cwd: dir,
    });
    assert.equal(corruptActiveRes.status, 0);
    assert.equal(JSON.parse(corruptActiveRes.stdout).decision, "deny");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(planDir, { recursive: true, force: true });
  }
});

test("23. v0.4.7 秘密情報フィルタ強化: NEC IX 3件・!#;入りCLIパスワード・TS DB_PASSWORD 2件・多言語/SQL/MD秘密が遮断されプレースホルダーは通過する", () => {
  const dir = createSyntheticRepo();
  try {
    const blockedCases = [
      // NEC IX コンフィグ 3 件
      {
        label: "ix_ike",
        file: "configs/r1.cfg",
        content: "ike policy site1 peer 198.51.100.1 key char Xy9zK2mP7q\n",
        secret: "Xy9zK2mP7q",
        expectedRule: "nec_ix_ike_policy_key",
      },
      {
        label: "ix_radius",
        file: "configs/r2.cfg",
        content: "radius host 192.0.2.10 key char Qw8eR4tY6u\n",
        secret: "Qw8eR4tY6u",
        expectedRule: "nec_ix_radius_host_key",
      },
      {
        label: "ix_auth",
        file: "configs/r3.cfg",
        content: "authentication password user@isp !a#b;c99\n",
        secret: "!a#b;c99",
        expectedRule: "nec_ix_auth_password",
      },
      // !#; 入り CLI パスワード
      {
        label: "cli_enable_bang",
        file: "configs/r4.cfg",
        content: "enable secret 0 !#;SecPass99\n",
        secret: "!#;SecPass99",
        expectedRule: "network_cli_enable_secret",
      },
      {
        label: "cli_ospf_vlink",
        file: "configs/r5.cfg",
        content: "area 1 virtual-link 10.0.0.1 message-digest-key 1 md5 ;!Ospf#Key99\n",
        secret: ";!Ospf#Key99",
        expectedRule: "network_cli_ospf_virtual_link",
      },
      // TS の DB_PASSWORD 2 件
      {
        label: "ts_db_password_plain",
        file: "src/db1.ts",
        content: 'export const DB_PASSWORD = "FakeTsDbPass99!";\n',
        secret: "FakeTsDbPass99!",
        expectedRule: "code_hardcoded_secret",
      },
      {
        label: "ts_db_password_typed",
        file: "src/db2.ts",
        content: 'export const DB_PASSWORD: string = "TypedTsDbPass88!";\n',
        secret: "TypedTsDbPass88!",
        expectedRule: "code_hardcoded_secret",
      },
      // Py / Go / Rust / PHP / PowerShell / SQL / Markdown
      {
        label: "py_typed",
        file: "app/config.py",
        content: 'password: str = "S3cr3tPyPass99!"\n',
        secret: "S3cr3tPyPass99!",
        expectedRule: "script_secret_assignment",
      },
      {
        label: "go_typed",
        file: "pkg/db.go",
        content: 'var dbPassword string = "S3cr3tGoPass99!"\n',
        secret: "S3cr3tGoPass99!",
        expectedRule: "code_hardcoded_secret",
      },
      {
        label: "rs_typed",
        file: "src/db.rs",
        content: 'const DB_PASSWORD: &str = "S3cr3tRsPass99!";\n',
        secret: "S3cr3tRsPass99!",
        expectedRule: "code_hardcoded_secret",
      },
      {
        label: "php_var",
        file: "config.php",
        content: '$db_password = "S3cr3tPhpPass99!";\n',
        secret: "S3cr3tPhpPass99!",
        expectedRule: "script_secret_assignment",
      },
      {
        label: "ps1_var",
        file: "deploy.ps1",
        content: '$api_token = "S3cr3tPs1Tok99!"\n',
        secret: "S3cr3tPs1Tok99!",
        expectedRule: "script_secret_assignment",
      },
      {
        label: "sql_identified_by",
        file: "init.sql",
        content: "CREATE USER 'app'@'%' IDENTIFIED BY 'S3cr3tSql99!';\n",
        secret: "S3cr3tSql99!",
        expectedRule: "sql_secret_password",
      },
      {
        label: "md_en",
        file: "runbook-en.md",
        content: "# Ops\npassword: S3cr3tDoc99!\n",
        secret: "S3cr3tDoc99!",
        expectedRule: "doc_secret_assignment",
      },
      {
        label: "md_ja",
        file: "runbook-ja.md",
        content: "# 手順書\n- **パスワード**: S3cr3tJp99!\n",
        secret: "S3cr3tJp99!",
        expectedRule: "doc_secret_assignment",
      },
    ];

    for (const c of blockedCases) {
      writeFile(dir, c.file, c.content);
      const lineCount = c.content.trimEnd().split("\n").length;
      const plan = basePlan({
        task_id: `task-sec-${c.label}`,
        targets: [
          { symbol: c.label, file: c.file, lines: `1-${lineCount}`, role: "read", reason: "確認" },
        ],
      });
      const planPath = writeFile(dir, `plan-${c.label}.json`, JSON.stringify(plan));
      const res = runCli(["pack", planPath, "--root", dir]);
      assert.equal(res.status, 4, `${c.label}: expected exit 4, got ${res.status} (${res.stderr})`);
      const err = JSON.parse(res.stderr);
      assert.equal(err.ok, false);
      assert.equal(err.error, "security_error");
      assert.match(err.message, new RegExp(`rule: ${c.expectedRule}`), `${c.label}: wrong rule`);
      assert.equal(res.stderr.includes(c.secret), false, `${c.label}: secret value leaked in stderr`);
      assert.equal(
        fs.existsSync(path.join(dir, ".nanovec", "packs", `task-sec-${c.label}`, "PACK.md")),
        false,
        `${c.label}: PACK.md must not be written when secret is detected`
      );
    }

    // プレースホルダーは誤検知しない
    const allowedCases = [
      {
        label: "ok_ix_placeholder",
        file: "configs/example.cfg",
        content: "ike policy site1 peer 198.51.100.1 key char YOUR_IKE_KEY\n",
      },
      {
        label: "ok_ts_placeholder",
        file: "src/config.ts",
        content: 'export const DB_PASSWORD: string = "YOUR_PASSWORD";\n',
      },
      {
        label: "ok_md_placeholder",
        file: "guide.md",
        content: "# Guide\npassword: YOUR_PASSWORD\nパスワード: example_placeholder\n",
      },
    ];
    for (const c of allowedCases) {
      writeFile(dir, c.file, c.content);
      const lineCount = c.content.trimEnd().split("\n").length;
      const plan = basePlan({
        task_id: `task-ok-${c.label}`,
        targets: [
          { symbol: c.label, file: c.file, lines: `1-${lineCount}`, role: "read", reason: "確認" },
        ],
      });
      const planPath = writeFile(dir, `plan-${c.label}.json`, JSON.stringify(plan));
      const res = runCli(["pack", planPath, "--root", dir]);
      assert.equal(res.status, 0, `${c.label}: unexpected failure (${res.stderr})`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("24. v0.4.8 回帰: hooks.json matcher・全パス引数キー・Java/C# 型付き定数シークレット遮断を検証する", () => {
  // 1. plugin/hooks.json の PreToolUse matcher が主要編集ツール名を網羅していること
  const hooksJson = JSON.parse(
    fs.readFileSync(path.join(PROJECT_ROOT, "plugin", "hooks.json"), "utf8")
  );
  const matcherStr = hooksJson?.["pack-guard"]?.PreToolUse?.[0]?.matcher;
  assert.equal(typeof matcherStr, "string");
  const matcherRe = new RegExp(`^(?:${matcherStr})$`);
  for (const toolName of [
    "edit_file",
    "write_file",
    "write_to_file",
    "replace_file_content",
    "multi_replace_file_content",
  ]) {
    assert.equal(matcherRe.test(toolName), true, `hooks.json matcher must match ${toolName}`);
  }

  // 2. pack-guard-hook.mjs が全パス引数キーを漏れなく抽出して許可/拒否できること
  const hookScript = path.join(PROJECT_ROOT, "plugin", "scripts", "pack-guard-hook.mjs");
  const dir = createSyntheticRepo();
  initGitRepo(dir);
  const planDir = makeTempDir("code-pack-v048-plan-");
  try {
    const planPath = writeFile(
      planDir,
      "plan.json",
      JSON.stringify(basePlan({ task_id: "task-v048-keys", allowed_edit_files: ["src/math.mjs"] }))
    );
    assert.equal(runCli(["pack", planPath, "--root", dir]).status, 0);

    const runHook = (toolName, argsObj) =>
      spawnSync(process.execPath, [hookScript], {
        cwd: dir,
        input: JSON.stringify({ toolCall: { name: toolName, args: argsObj }, cwd: dir }),
        encoding: "utf8",
      });

    for (const key of [
      "Path",
      "path",
      "TargetFile",
      "target_file",
      "file_path",
      "FilePath",
      "filePath",
      "targetFile",
    ]) {
      const okRes = runHook("replace_file_content", { [key]: path.join(dir, "src", "math.mjs") });
      assert.equal(okRes.status, 0);
      assert.deepEqual(JSON.parse(okRes.stdout), {}, `key "${key}" should allow src/math.mjs`);

      const denyRes = runHook("Edit", { [key]: path.join(dir, "src", "helper.mjs") });
      assert.equal(denyRes.status, 0);
      assert.equal(
        JSON.parse(denyRes.stdout).decision,
        "deny",
        `key "${key}" should deny out-of-scope src/helper.mjs`
      );
    }

    // 3. Java / C# 型付き定数シークレットの遮断（およびプレースホルダー通過）
    const blockedCases = [
      {
        label: "java_final_const",
        file: "src/DbConfig.java",
        content: '  private static final String DB_PASSWORD = "S3cr3tJavaPass99!";\n',
        secret: "S3cr3tJavaPass99!",
      },
      {
        label: "csharp_const",
        file: "src/ApiConfig.cs",
        content: '  const string ApiSecret = "S3cr3tCSharpKey99!";\n',
        secret: "S3cr3tCSharpKey99!",
      },
      {
        label: "csharp_internal_verbatim",
        file: "src/Config.cs",
        content: '  internal static readonly string? DbPassword => @"S3cr3tCsRaw99!";\n',
        secret: "S3cr3tCsRaw99!",
      },
    ];
    for (const c of blockedCases) {
      writeFile(dir, c.file, c.content);
      const p = basePlan({
        task_id: `task-v048-${c.label}`,
        targets: [{ symbol: c.label, file: c.file, lines: "1-1", role: "read", reason: "確認" }],
      });
      const pPath = writeFile(planDir, `plan-${c.label}.json`, JSON.stringify(p));
      const res = runCli(["pack", pPath, "--root", dir]);
      assert.equal(res.status, 4, `${c.label}: expected exit 4, got ${res.status} (${res.stderr})`);
      const err = JSON.parse(res.stderr);
      assert.equal(err.error, "security_error");
      assert.match(err.message, /rule: code_hardcoded_secret/);
      assert.equal(res.stderr.includes(c.secret), false, `${c.label}: secret leaked in stderr`);
      assert.equal(
        fs.existsSync(path.join(dir, ".nanovec", "packs", `task-v048-${c.label}`, "PACK.md")),
        false
      );
    }

    const okCases = [
      {
        label: "java_placeholder",
        file: "src/Example.java",
        content: '  private static final String DB_PASSWORD = "YOUR_PASSWORD";\n',
      },
      {
        label: "csharp_placeholder",
        file: "src/Example.cs",
        content: '  const string ApiSecret = "YOUR_SECRET";\n',
      },
    ];
    for (const c of okCases) {
      writeFile(dir, c.file, c.content);
      const p = basePlan({
        task_id: `task-v048-${c.label}`,
        targets: [{ symbol: c.label, file: c.file, lines: "1-1", role: "read", reason: "確認" }],
      });
      const pPath = writeFile(planDir, `plan-${c.label}.json`, JSON.stringify(p));
      const res = runCli(["pack", pPath, "--root", dir]);
      assert.equal(res.status, 0, `${c.label}: unexpected failure (${res.stderr})`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(planDir, { recursive: true, force: true });
  }
});

test("25. v0.4.9 回帰: pack.mjs と pack-guard-hook.mjs が共通 secret-files.mjs を参照し全シークレット除外対象で一致する", () => {
  const hookScript = path.join(PROJECT_ROOT, "plugin", "scripts", "pack-guard-hook.mjs");
  const dir = createSyntheticRepo();
  initGitRepo(dir);
  const planDir = makeTempDir("code-pack-v049-plan-");
  try {
    // テスト対象パス（pack-guard CLI と PreToolUse Hook の両方で 100% 一致して拒否されること）
    const secretPaths = [
      ".docker/config.json",
      "sub/.docker/config.json",
      ".dockercfg",
      ".kube",
      ".kube/config",
      ".htpasswd",
      ".pgpass",
      ".git-credentials",
      "service-account.json",
      "service-account-prod",
      "config/service_account.yaml",
      "keys/apple.p8",
      "keys/putty.ppk",
      "infra/terraform.tfstate",
      ".env",
      ".env.production",
      ".npmrc",
      ".pypirc",
      ".netrc",
      ".ssh/id_ed25519",
      ".aws/credentials",
      ".gnupg/secring.gpg",
      "credentials.json",
      "secrets.yaml",
      "server.pem",
      "private.key",
    ];

    // 通常の許可ファイルを1つ作って pack を有効化してから、manifest.json の allowed_edit_files に秘密ファイルを注入
    const planPath = writeFile(
      planDir,
      "plan.json",
      JSON.stringify(
        basePlan({
          task_id: "task-v049-parity",
          allowed_edit_files: ["src/math.mjs"],
        })
      )
    );
    const packRes = runCli(["pack", planPath, "--root", dir]);
    assert.equal(packRes.status, 0, packRes.stderr);

    const manifestPath = path.join(dir, ".nanovec", "packs", "task-v049-parity", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.plan.allowed_edit_files = ["src/math.mjs", ...secretPaths];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    for (const rel of secretPaths) {
      // 1. pack-guard (src/pack.mjs 経由) -> 終了コード 4 (security_error)
      const guardRes = runCli(["pack-guard", "task-v049-parity", "--file", rel, "--root", dir]);
      assert.equal(
        guardRes.status,
        4,
        `pack-guard must block "${rel}" with exit 4 (got ${guardRes.status}: ${guardRes.stderr})`
      );
      assert.equal(JSON.parse(guardRes.stderr).error, "security_error");

      // 2. pack-guard-hook.mjs (PreToolUse 経由) -> decision: deny
      const hookRes = spawnSync(process.execPath, [hookScript], {
        cwd: dir,
        input: JSON.stringify({
          toolCall: { name: "write_file", args: { Path: path.join(dir, rel) } },
          cwd: dir,
        }),
        encoding: "utf8",
      });
      assert.equal(hookRes.status, 0, `hook must exit 0 for "${rel}"`);
      const hookOut = JSON.parse(hookRes.stdout);
      assert.equal(hookOut.decision, "deny", `hook must deny "${rel}"`);
    }

    // 非秘密ファイル (secret-files.mjs 自体を含む) は誤検知されないこと
    for (const safeRel of ["src/math.mjs", "plugin/scripts/secret-files.mjs"]) {
      const guardOk = runCli(["pack-guard", "task-v049-parity", "--file", safeRel, "--root", dir]);
      assert.notEqual(guardOk.status, 4, `pack-guard must not classify "${safeRel}" as secret`);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(planDir, { recursive: true, force: true });
  }
});

test("26. v0.4.10 回帰: pack-guard-hook.mjs は .NANOVEC/ を専用ガードで拒否し、win32/darwin では大文字小文字差のある許可ファイルを照合する", () => {
  const hookScript = path.join(PROJECT_ROOT, "plugin", "scripts", "pack-guard-hook.mjs");
  const dir = createSyntheticRepo();
  initGitRepo(dir);
  const planDir = makeTempDir("code-pack-v0410-plan-");
  try {
    const planPath = writeFile(
      planDir,
      "plan.json",
      JSON.stringify(
        basePlan({
          task_id: "task-v0410-case",
          allowed_edit_files: ["src/math.mjs"],
        })
      )
    );
    assert.equal(runCli(["pack", planPath, "--root", dir]).status, 0);

    const runHook = (targetPath) =>
      spawnSync(process.execPath, [hookScript], {
        cwd: dir,
        input: JSON.stringify({
          toolCall: { name: "edit_file", args: { Path: targetPath } },
          cwd: dir,
        }),
        encoding: "utf8",
      });

    // 1. .NANOVEC/active-pack.json 等の大文字表記も .nanovec/ 専用ガードで拒否されること
    // （存在しない大文字パスも含め、relPath.toLowerCase() で .nanovec/ 判定が発火する）
    for (const rel of [
      ".NANOVEC/active-pack.json",
      ".NanoVec/packs/task-v0410-case/manifest.json",
      ".NANOVEC/custom-new.json",
    ]) {
      const res = runHook(path.join(dir, rel));
      assert.equal(res.status, 0);
      const out = JSON.parse(res.stdout);
      assert.equal(out.decision, "deny", `${rel} must be denied`);
      assert.match(out.reason, /under \.nanovec\//, `${rel} must hit .nanovec/ dedicated guard`);
    }

    // 2. 大文字小文字差のある許可ファイル（SRC/MATH.MJS）の照合
    // 非存在パス（SRC/NEW_ALLOWED.MJS）でも realpathSync に依存せず比較ロジック自体を検証する
    const manifestPath = path.join(dir, ".nanovec", "packs", "task-v0410-case", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    manifest.plan.allowed_edit_files = ["src/math.mjs", "src/NewAllowed.mjs"];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

    const caseInsensitiveFs = process.platform === "win32" || process.platform === "darwin";
    const allowedCaseRes = runHook(path.join(dir, "SRC", "newallowed.mjs"));
    assert.equal(allowedCaseRes.status, 0);
    const allowedCaseOut = JSON.parse(allowedCaseRes.stdout);
    if (caseInsensitiveFs) {
      assert.deepEqual(
        allowedCaseOut,
        {},
        "win32/darwin must allow case-variant match against allowed_edit_files"
      );
    } else {
      assert.equal(
        allowedCaseOut.decision,
        "deny",
        "case-sensitive OS must reject case-mismatched path"
      );
    }

    // 3. 許可外ファイルは大文字表記でも拒否
    const deniedUpperRes = runHook(path.join(dir, "SRC", "HELPER.MJS"));
    assert.equal(deniedUpperRes.status, 0);
    assert.equal(JSON.parse(deniedUpperRes.stdout).decision, "deny");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(planDir, { recursive: true, force: true });
  }
});
