#!/usr/bin/env node
/**
 * 校验本仓库与服务端共享的契约文件是否与清单一致。
 *
 * 同步逻辑只存在于 ldxp-sync-kit；ldxp-cf-demo 只保留服务端运行时需要的少量契约文件。
 * 两边各存一份完全相同的 contract/sync-contract.json 与 contract/fixtures.json，
 * 本脚本按自己所在的仓库选择对应路径，因此两个仓库可以共用同一个文件。
 *
 * 用法：
 *   node contract/verify.mjs                # 只校验本仓库
 *   node contract/verify.mjs --against=../ldxp-cf-demo
 *                                           # 同时校验另一个检出，并确认清单与 fixtures 一致
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "contract", "sync-contract.json");
const SIDES = ["syncKit", "server"];

function readText(file) {
  return fs.readFileSync(file, "utf8");
}

function sha256(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

/** 由 package.json 名称推断当前仓库是同步工具还是服务端。 */
function detectSide() {
  const pkg = JSON.parse(readText(path.join(root, "package.json")));
  return pkg.name === "ldxp-sync-kit" ? "syncKit" : "server";
}

function parseArgs(argv) {
  const options = { side: null, against: null };
  for (const arg of argv) {
    if (arg.startsWith("--side=")) options.side = arg.slice(7);
    else if (arg.startsWith("--against=")) options.against = path.resolve(arg.slice(10));
    else throw new Error(`未知参数: ${arg}`);
  }
  if (options.side && !SIDES.includes(options.side)) throw new Error("--side 只能为 syncKit 或 server");
  return options;
}

function checkRepository(repoRoot, side, manifest) {
  const problems = [];
  for (const entry of manifest.files) {
    const file = path.join(repoRoot, entry[side]);
    if (!fs.existsSync(file)) {
      problems.push(`缺少文件: ${entry[side]}`);
      continue;
    }
    const actual = sha256(file);
    if (actual !== entry.sha256) {
      problems.push(`摘要不一致: ${entry[side]}\n  期望 ${entry.sha256}\n  实际 ${actual}`);
    }
  }
  const fixtures = path.join(repoRoot, manifest.fixtures.path);
  if (!fs.existsSync(fixtures)) {
    problems.push(`缺少 fixtures: ${manifest.fixtures.path}`);
  } else if (sha256(fixtures) !== manifest.fixtures.sha256) {
    problems.push(`fixtures 摘要不一致: ${manifest.fixtures.path}`);
  }
  if (repoRoot === root) {
    const version = JSON.parse(readText(fixtures)).normalizationVersion;
    if (version !== manifest.normalizationVersion) {
      problems.push(`归一化版本不一致: manifest=${manifest.normalizationVersion} fixtures=${version}`);
    }
  }
  return problems;
}

/** 跨仓库模式下要求清单与 fixtures 字节一致，否则两边的“同一份契约”并不成立。 */
function checkAgainst(otherRoot, manifest) {
  const problems = [];
  const otherManifest = path.join(otherRoot, "contract", "sync-contract.json");
  if (!fs.existsSync(otherManifest)) return [`对方仓库缺少 contract/sync-contract.json: ${otherRoot}`];
  if (readText(otherManifest) !== JSON.stringify(manifest, null, 2) + "\n") {
    problems.push("两边的 contract/sync-contract.json 内容不一致，请以 ldxp-sync-kit 为准重新同步");
  }
  const otherFixtures = path.join(otherRoot, manifest.fixtures.path);
  if (!fs.existsSync(otherFixtures) || sha256(otherFixtures) !== manifest.fixtures.sha256) {
    problems.push("两边的 contract/fixtures.json 不一致，请以 ldxp-sync-kit 为准重新同步");
  }
  return problems;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(readText(manifestPath));
  const side = options.side || detectSide();
  const problems = checkRepository(root, side, manifest);
  if (options.against) {
    if (!fs.existsSync(options.against)) throw new Error(`--against 路径不存在: ${options.against}`);
    problems.push(...checkAgainst(options.against, manifest));
    problems.push(...checkRepository(options.against, side === "syncKit" ? "server" : "syncKit", manifest));
  }
  if (problems.length) {
    console.error(`[contract] ${problems.length} 处不一致（仓库: ${root}，视角: ${side}）`);
    for (const problem of problems) console.error(`- ${problem}`);
    process.exitCode = 1;
    return;
  }
  const scope = options.against ? `本仓库与 ${path.relative(root, options.against) || "."}` : "本仓库";
  console.log(`[contract] ${scope}通过：${manifest.files.length} 个共享文件 + fixtures，归一化版本 ${manifest.normalizationVersion}`);
}

main();
