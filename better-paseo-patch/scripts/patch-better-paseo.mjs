#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
const id = "better-paseo";
const formulaId = "better-paseo-markdown-patch";
const home = path.resolve(process.env.PASEO_HOME || path.join(os.homedir(), ".paseo"));
const cli = process.env.PASEO_CLI || "paseo";
const storage = path.join(home, "plugin-data", "better-paseo-patch", "source-patch");
const backup = path.join(storage, "backup");
const receiptFile = path.join(backup, "receipt.json");
const prebuilt = path.join(root, "prebuilt");
const restoreRequest = path.join(storage, "restore-on-disable");
const retention = 5;
const catalog = JSON.parse(await readFile(path.join(root, "patches", "catalog.json"), "utf8"))
  .sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }))
  .slice(0, retention);
const files = ["index.server.ts", "index.client.ts", "server/tasks-chunk.ts", "server/formula-support.ts"];
const mathClient = [
  "client/components/markdown/inline-math-token.ts",
  "client/components/markdown/render/display-math.tsx",
  "client/components/markdown/render/inline-math.tsx",
  "client/components/markdown/render/math-queue.ts",
  "client/components/markdown/render/use-formula.ts",
  "shared/math-rpc.ts",
];
const mathServer = "server/math";
const mathGenerated = path.join(mathServer, "generated");
const mathFont = "third-party/math/fonts/NotoSansCJKsc-Regular.otf";
const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxArtifactSize = 128 * 1024 * 1024;

function paseo(...args) {
  return JSON.parse(execFileSync(cli, ["plugin", ...args, "--home", home, "--json"], { encoding: "utf8" }));
}

async function formulaSource() {
  const parent = path.dirname(root);
  for (const candidate of [parent, path.join(parent, formulaId)]) {
    const manifest = await readOptional(path.join(candidate, "paseo-plugin.json"));
    if (manifest && JSON.parse(manifest.toString()).id === formulaId &&
      [...mathClient, "server/math/register.ts"].every((file) => existsSync(path.join(candidate, file)))) {
      return realpath(candidate);
    }
  }
  throw new Error("缺少 LaTeX 公式源码。请在完整源码仓库中出包。");
}

async function findOfficial(plugins = paseo("ls")) {
  const plugin = plugins.find((entry) => entry.id === id);
  if (plugin?.installation?.identity?.registry?.id !== "roundreddot/better-paseo" || !plugin.commit) return null;
  const directory = await realpath(plugin.path);
  const managed = await realpath(path.join(home, "plugins", id));
  if (!directory.startsWith(managed + path.sep) || path.basename(directory) !== "checkout" ||
      execFileSync("git", ["rev-parse", "HEAD"], { cwd: directory, encoding: "utf8" }).trim() !== plugin.commit) {
    throw new Error("The official checkout does not match its installed revision.");
  }
  const manifest = JSON.parse(await readFile(path.join(directory, "package.json"), "utf8"));
  return { directory, revision: plugin.commit, version: manifest.version ?? null, enabled: plugin.enabled, status: plugin.status };
}

async function readOptional(file) {
  try {
    if (!(await lstat(file)).isFile()) throw new Error(`Expected a regular file at ${file}.`);
    return await readFile(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

const hash = (value) => value === null ? null : createHash("sha256").update(value).digest("hex");
const hashes = (values) => values.map(hash);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const readFiles = (directory) => Promise.all(files.map((name) => readOptional(path.join(directory, name))));

async function replaceFile(file, contents, mode) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, contents, { flag: "wx", mode });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

async function writeFiles(directory, values) {
  for (const [index, name] of files.entries()) {
    const file = path.join(directory, name);
    const contents = values[index];
    if (contents === null) {
      await rm(file, { force: true });
      continue;
    }
    await replaceFile(file, contents);
  }
}

const patchPath = ({ version }) => path.join(root, "patches", `better-paseo-${version}.patch`);
const packedPath = (digest) => path.join(prebuilt, "files", `${digest}.gz`);
const manifestPath = ({ version }) => path.join(prebuilt, "versions", `${version}.json`);

async function compilePatch(directory, release, work, formulas) {
  const archive = execFileSync("git", ["archive", release.revision], { cwd: directory, maxBuffer: 128 * 1024 * 1024 });
  execFileSync("tar", ["-xf", "-", "-C", work], { input: archive });
  const packageJson = JSON.parse(await readFile(path.join(work, "package.json"), "utf8"));
  if (packageJson.version !== release.version) throw new Error(`Better Paseo ${release.version} 版本与提交不匹配。`);
  execFileSync("git", ["apply", patchPath(release)], { cwd: work });
  const modules = path.join(root, "node_modules");
  const localModules = path.join(work, "node_modules");
  const manager = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  if (packageJson.devDependencies["@getpaseo/plugin"] === manager.devDependencies["@getpaseo/plugin"]) {
    await symlink(modules, localModules, "dir");
  } else {
    // 宿主 SDK 类型跨版本不兼容，按官方锁文件安装，公式依赖仍由补丁提供。
    execFileSync("npm", ["ci", "--ignore-scripts", "--prefer-offline", "--no-audit", "--no-fund"], { cwd: work, stdio: "inherit" });
    for (const name of ["@mathjax", "@resvg", "fontkit", "@types/fontkit"]) {
      await symlink(path.join(modules, name), path.join(localModules, name), "dir");
    }
  }
  for (const name of mathClient) await cp(path.join(formulas, name), path.join(work, name));
  const generated = path.join(formulas, mathGenerated);
  await cp(path.join(formulas, mathServer), path.join(work, mathServer), {
    recursive: true, filter: (source) => source !== generated,
  });
  await mkdir(path.dirname(path.join(work, mathFont)), { recursive: true });
  await cp(path.join(formulas, mathFont), path.join(work, mathFont));
  for (const script of ["server/math/prepare-wasm.mjs", "server/math/prepare-engine.mjs"]) {
    execFileSync(process.execPath, [script], { cwd: work, stdio: "inherit" });
  }
  await writeFile(path.join(work, "server", "formula-support.ts"), 'export { default } from "./math/register";\n');
  execFileSync(process.execPath, [path.join(root, "node_modules", "typescript", "bin", "tsc"), "--noEmit"], { cwd: work, stdio: "inherit" });
  execFileSync(process.execPath, ["scripts/build-client.mjs", "--out", ".formula-build"], { cwd: work, stdio: "inherit" });
  const serverBundle = await build({
    absWorkingDir: work, entryPoints: ["server/math/register.ts"], platform: "node", format: "esm", target: "node22",
    bundle: true, minify: true, write: false, external: ["@getpaseo/plugin", "zod"],
  });
  return [
    await readFile(path.join(work, files[0])),
    await readFile(path.join(work, ".formula-build", "index.client.ts")),
    await readFile(path.join(work, ".formula-build", "tasks-chunk.ts")),
    Buffer.from(serverBundle.outputFiles[0].contents),
  ];
}

async function mathInputs(directory) {
  const entries = await readdir(path.join(directory, mathServer), { recursive: true, withFileTypes: true });
  const serverFiles = entries.filter((entry) => !entry.isDirectory()).map((entry) =>
    path.relative(directory, path.join(entry.parentPath, entry.name)))
    .filter((name) => !name.startsWith(mathGenerated + path.sep));
  const sources = [...mathClient, ...serverFiles, mathFont];
  return Promise.all(sources.sort().map(async (name) => [name, hash(await readFile(path.join(directory, name)))]));
}

async function readManifest(release) {
  const data = await readOptional(manifestPath(release));
  if (!data) return null;
  const manifest = JSON.parse(data.toString());
  if (manifest.version !== release.version || manifest.revision !== release.revision ||
      !Array.isArray(manifest.files) || manifest.files.length !== files.length ||
      manifest.files.some((file) => !file || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256) ||
        !Number.isSafeInteger(file.size) || file.size < 1 || file.size > maxArtifactSize)) {
    throw new Error(`Better Paseo ${release.version} 补丁包清单无效。`);
  }
  return manifest;
}

async function readPackedFile({ sha256, size }) {
  const packed = await readOptional(packedPath(sha256));
  if (!packed) throw new Error("缺少补丁包文件。");
  const contents = await decompress(packed, { maxOutputLength: size });
  if (contents.length !== size || hash(contents) !== sha256) throw new Error("补丁包校验失败。");
  return contents;
}

async function saveArtifacts(release, sourceKey, values) {
  await mkdir(path.join(prebuilt, "files"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(prebuilt, "versions"), { recursive: true, mode: 0o700 });
  const entries = [];
  for (const contents of values) {
    const entry = { sha256: hash(contents), size: contents.length };
    entries.push(entry);
    const existing = await readPackedFile(entry).catch(() => null);
    if (!existing) await replaceFile(packedPath(entry.sha256), await compress(contents), 0o600);
  }
  await replaceFile(manifestPath(release), JSON.stringify({ ...release, sourceKey, files: entries }) + "\n", 0o600);
}

async function prebuild(directory, version) {
  const releases = catalog.filter((release) => !version || release.version === version);
  if (!releases.length) throw new Error(`补丁目录中没有 Better Paseo ${version}。`);
  const formulas = await formulaSource();
  const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8"));
  // 管理器版本随官方更新，只有依赖变化才影响旧包的构建输入。
  delete lock.version;
  delete lock.packages[""].version;
  const inputs = [hash(JSON.stringify(lock)), await mathInputs(formulas)];
  for (const release of releases) {
    const sourceKey = hash(JSON.stringify([release.revision, hash(await readFile(patchPath(release))), inputs]));
    const manifest = await readManifest(release).catch(() => null);
    const valid = manifest?.sourceKey === sourceKey &&
      await Promise.all(manifest.files.map(readPackedFile)).then(() => true, () => false);
    if (!valid) {
      const work = await mkdtemp(path.join(os.tmpdir(), "better-paseo-source-patch-"));
      try {
        await saveArtifacts(release, sourceKey, await compilePatch(directory, release, work, formulas));
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    }
    console.log(`Better Paseo ${release.version} (${release.revision.slice(0, 7)})`);
  }
  if (version) return;

  // 先确认保留的包全部可读，再清理超出窗口的包和无人引用的压缩文件。
  const kept = new Set();
  for (const release of catalog) {
    const manifest = await readManifest(release);
    for (const entry of manifest.files) {
      await readPackedFile(entry);
      kept.add(`${entry.sha256}.gz`);
    }
  }
  const versions = new Set(catalog.map((release) => `${release.version}.json`));
  for (const [folder, names, pattern] of [
    ["versions", versions, /^\d+\.\d+\.\d+\.json$/],
    ["files", kept, /^[a-f0-9]{64}\.gz$/],
  ]) {
    const directory = path.join(prebuilt, folder);
    for (const name of await readdir(directory)) {
      if (pattern.test(name) && !names.has(name)) await rm(path.join(directory, name));
    }
  }
}

async function saveBackup(receipt, originals) {
  const pending = await mkdtemp(path.join(storage, ".backup-"));
  try {
    for (const [index, value] of originals.entries()) {
      if (value !== null) await writeFile(path.join(pending, String(index)), value, { mode: 0o600 });
    }
    await writeFile(path.join(pending, "receipt.json"), JSON.stringify(receipt), { mode: 0o600 });
    await rename(pending, backup);
  } finally {
    await rm(pending, { recursive: true, force: true });
  }
}

async function readReceipt() {
  const receipt = await readOptional(receiptFile);
  return receipt ? JSON.parse(receipt.toString()) : null;
}

async function readOriginals(receipt) {
  const original = await Promise.all(files.map((_, index) => readOptional(path.join(backup, String(index)))));
  if (!same(hashes(original), receipt.original)) throw new Error("The Better Paseo patch backup has changed.");
  return original;
}

function checkKnownFiles(receipt, currentHashes) {
  const snapshots = [receipt.original, receipt.patched, receipt.before].filter(Array.isArray);
  if (currentHashes.some((value, index) => !snapshots.some((snapshot) => value === snapshot[index]))) {
    throw new Error(`Better Paseo files changed since applying the patch. Backup: ${backup}`);
  }
}

async function acquireSourceLock(waitForOperation = false) {
  await mkdir(storage, { recursive: true, mode: 0o700 });
  const lock = path.join(storage, "lock");
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      await mkdir(lock, { mode: 0o700 });
      return () => rm(lock, { recursive: true });
    } catch (error) {
      if (!waitForOperation || error.code !== "EEXIST" || Date.now() >= deadline) throw error;
      await setTimeout(250);
    }
  }
}

async function checkApplyAllowed() {
  const { plugins } = JSON.parse(await readFile(path.join(home, "config.json"), "utf8"));
  if (plugins?.["better-paseo-patch"]?.enabled === false || await readOptional(restoreRequest)) {
    throw new Error("Better Paseo Patch is disabled or restoring the original files.");
  }
}

const sameInstall = (official, receipt) => Boolean(official && receipt &&
  official.directory === receipt.directory && official.revision === receipt.revision);
const findRelease = (official) => catalog.find((release) =>
  release.version === official?.version && release.revision === official?.revision);

async function inspect() {
  const official = await findOfficial();
  const release = findRelease(official);
  const manifest = release ? await readManifest(release).catch(() => null) : null;
  const receipt = await readReceipt();
  let state = receipt ? "overwritten" : "unapplied";
  if (sameInstall(official, receipt)) {
    const current = hashes(await readFiles(official.directory));
    if (same(current, receipt.original)) {
      state = "unapplied";
    } else {
      try {
        checkKnownFiles(receipt, current);
        state = same(current, manifest?.files.map(({ sha256 }) => sha256)) ? "applied" : "outdated";
      } catch {
        state = "changed";
      }
    }
  }
  return {
    installedVersion: official?.version ?? null,
    installedRevision: official?.revision ?? null,
    packageVersion: manifest?.version ?? null,
    versions: catalog.map(({ version }) => version),
    compatible: Boolean(official?.enabled && manifest),
    canRestore: Boolean(official?.enabled && (state === "applied" || state === "outdated")),
    state,
  };
}

function reload() {
  const result = paseo("reload", id);
  if (result.id !== id || result.status !== "running" || !result.enabled) throw new Error("Better Paseo did not reload successfully.");
}

async function activate(official, next, current, reloadAfterWrite = true) {
  const { directory } = official;
  const installed = await findOfficial();
  if (!sameInstall(installed, official) || !same(hashes(await readFiles(directory)), hashes(current))) {
    throw new Error("Better Paseo changed while the patch was being prepared.");
  }
  try {
    await writeFiles(directory, next);
    if (reloadAfterWrite) reload();
  } catch (error) {
    try {
      await writeFiles(directory, current);
      if (reloadAfterWrite) reload();
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], `Could not switch or roll back Better Paseo. Backup: ${backup}`);
    }
    throw error;
  }
  return installed;
}

async function restoreAll() {
  let unlock;
  try {
    unlock = await acquireSourceLock(true);
    const receipt = await readReceipt();
    if (!receipt) return console.log("Better Paseo has no source patch to restore.");
    const official = await findOfficial();
    if (!sameInstall(official, receipt)) {
      return console.log(`Better Paseo installation changed. Previous backup retained: ${backup}`);
    }
    const current = await readFiles(official.directory);
    checkKnownFiles(receipt, hashes(current));
    const originals = await readOriginals(receipt);
    const installed = await activate(official, originals, current, false);
    if (installed.enabled && installed.status !== "disabled") {
      try {
        reload();
      } catch (error) {
        const latest = await findOfficial();
        if (latest?.enabled && latest.status !== "disabled") throw error;
      }
    }
    await rm(backup, { recursive: true });
    console.log("Restored the official Better Paseo renderer.");
  } finally {
    try {
      await rm(restoreRequest, { force: true });
    } finally {
      await unlock?.();
    }
  }
}

async function main() {
  const [, , command, argument, version] = process.argv;
  if (command === "status") return console.log(JSON.stringify(await inspect()));
  if (command === "restore-all") return restoreAll();
  if (command === "prebuild") return prebuild(path.resolve(argument ?? path.dirname(root)), version);
  if (command !== "apply" && command !== "restore") throw new Error("Unknown Better Paseo patch command.");

  const unlock = await acquireSourceLock();
  try {
    const official = await findOfficial();
    if (!official?.enabled) throw new Error("请先启用官方 Better Paseo。");
    if (argument && official.revision !== argument) throw new Error("Better Paseo 已变更，请重新检查版本。");
    const { directory, revision } = official;
    let previous = await readReceipt();
    const current = await readFiles(directory);
    const currentHashes = hashes(current);
    if (command === "restore") {
      if (!sameInstall(official, previous)) throw new Error("当前安装没有可回退的补丁。");
      checkKnownFiles(previous, currentHashes);
      await activate(official, await readOriginals(previous), current);
      await rm(backup, { recursive: true });
      return console.log(`已回退 Better Paseo ${official.version} 补丁包。`);
    }

    await checkApplyAllowed();
    const release = findRelease(official);
    const manifest = release ? await readManifest(release) : null;
    if (!manifest) throw new Error(`没有与 Better Paseo ${official.version} (${revision.slice(0, 7)}) 匹配的补丁包。`);
    const next = await Promise.all(manifest.files.map(readPackedFile));
    if (previous && !sameInstall(official, previous)) {
      // 保留其他安装的原始文件，当前安装单独建立备份。
      await rename(backup, path.join(storage, `previous-${randomUUID()}`));
      previous = null;
    }
    const originals = previous ? await readOriginals(previous) : current;
    if (previous) checkKnownFiles(previous, currentHashes);
    const stockServer = execFileSync("git", ["show", `${revision}:index.server.ts`], { cwd: directory });
    if (!originals[0]?.equals(stockServer) || !originals[1] || !originals[2] || originals[3]) {
      throw new Error("The Better Paseo install contains unexpected files.");
    }
    await checkApplyAllowed();
    const receipt = { directory, revision, original: hashes(originals), patched: hashes(next) };
    if (!same(currentHashes, receipt.patched)) {
      if (previous) {
        // 保留切换前的校验值，支持失败回退和中断恢复。
        await replaceFile(receiptFile, JSON.stringify({ ...receipt, before: currentHashes }), 0o600);
      } else {
        await saveBackup(receipt, originals);
      }
      await activate(official, next, current);
    }
    if (previous) await replaceFile(receiptFile, JSON.stringify(receipt), 0o600);
    console.log(`已应用 Better Paseo ${release.version} 补丁包。`);
  } finally {
    await unlock();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
