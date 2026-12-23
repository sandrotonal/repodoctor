import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { SkippedReasons } from "./types.js";
import type { IgnoreConfig } from "./ignore.js";
import { isPathFullyIgnored } from "./ignore.js";

export interface ScannedFileEntry {
  fullPath: string;
  relPath: string;
  ext: string;
  text: string;
  bytes: number;
  isSource: boolean;
  isSecretTarget: boolean;
}

export interface FileWalkerOptions {
  maxFiles?: number;
  maxFileSize?: number;
  includeTests?: boolean;
  ignoreConfig?: IgnoreConfig;
}

export interface FileWalkerStats {
  filesDiscovered: number;
  filesScanned: number;
  filesSkipped: number;
  bytesScanned: number;
  peakMemoryMb: number;
  scanLimitReached: boolean;
  skippedReasons: SkippedReasons;
}

export const DEFAULT_MAX_FILES = 5000;
export const DEFAULT_MAX_FILE_BYTES = 1_000_000;

export const ALWAYS_SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  ".next",
  ".nuxt",
  ".cache",
  ".turbo",
  ".vercel",
  ".yarn",
  ".out",
]);

export const TEST_DIRS = new Set(["tests", "test", "__tests__", "fixtures"]);

export const SKIP_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  ".env.example",
  "report.html",
  "results.sarif",
  "repodoctor.sarif",
]);

export const KNOWN_BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".svg",
  ".webp",
  ".avif",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".pdf",
  ".zip",
  ".tar",
  ".gz",
  ".7z",
  ".rar",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".mp3",
  ".mp4",
  ".mov",
  ".avi",
  ".webm",
  ".sqlite",
  ".db",
]);

export const SOURCE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".vue",
  ".svelte",
]);

export const SECRET_SCANNABLE_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".mjs",
  ".cjs",
  ".mts",
  ".cts",
  ".json",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".xml",
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  ".env.test",
  ".py",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".pem",
  ".key",
  ".cer",
  ".p12",
  ".pfx",
  ".md",
  ".html",
  ".sql",
  ".tfstate",
  ".tfvars",
  ".npmrc",
  ".pypirc",
  ".cfg",
  ".conf",
  ".properties",
]);

const SENSITIVE_BASENAMES = new Set([
  ".npmrc",
  ".pypirc",
  ".netrc",
  ".env",
  "terraform.tfstate",
  "credentials",
]);

function isSensitiveConfigPath(entryName: string, relPath: string): boolean {
  const lowerName = entryName.toLowerCase();
  const normRel = relPath.toLowerCase().replace(/\\/g, "/");
  return (
    SENSITIVE_BASENAMES.has(lowerName) ||
    lowerName.startsWith(".env") ||
    lowerName.endsWith(".tfstate") ||
    normRel.endsWith(".docker/config.json") ||
    normRel.endsWith(".kube/config")
  );
}

function isTestFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.endsWith(".test.ts") ||
    lower.endsWith(".spec.ts") ||
    lower.endsWith(".test.js") ||
    lower.endsWith(".spec.js") ||
    lower.endsWith(".test.tsx") ||
    lower.endsWith(".spec.tsx") ||
    lower.endsWith(".test.jsx") ||
    lower.endsWith(".spec.jsx")
  );
}

/**
 * Single-pass repository walker that reads each eligible file once,
 * enforces symlink safety, size/count limits, and early ignore rules,
 * and invokes `onFile` immediately so file contents can be GC'd right away.
 */
export async function walkAndReadFiles(
  root: string,
  options: FileWalkerOptions,
  onFile: (entry: ScannedFileEntry) => void,
): Promise<FileWalkerStats> {
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES;
  const maxFileSize = options.maxFileSize ?? DEFAULT_MAX_FILE_BYTES;
  const includeTests = options.includeTests ?? false;
  const ignoreConfig = options.ignoreConfig;

  let filesDiscovered = 0;
  let filesScanned = 0;
  let filesSkipped = 0;
  let bytesScanned = 0;
  let scanLimitReached = false;
  let eligibleCount = 0;

  const skippedReasons: SkippedReasons = {
    ignored: 0,
    binary: 0,
    tooLarge: 0,
    permissionDenied: 0,
    unsupportedExtension: 0,
    scanLimit: 0,
  };

  const candidates: Array<{ fullPath: string; relPath: string; ext: string; isSource: boolean; isSecretTarget: boolean }> = [];

  async function visit(dir: string): Promise<void> {
    if (eligibleCount >= maxFiles) {
      scanLimitReached = true;
      return;
    }

    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (err: unknown) {
      if (err && typeof err === "object" && "code" in err && (err.code === "EACCES" || err.code === "EPERM")) {
        skippedReasons.permissionDenied += 1;
      }
      return;
    }

    for (const entry of entries) {
      // Never follow symlinks outside the repository root
      if (entry.isSymbolicLink()) {
        if (entry.isFile()) {
          filesDiscovered += 1;
          filesSkipped += 1;
          skippedReasons.ignored += 1;
        }
        continue;
      }

      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(root, fullPath).replace(/\\/g, "/");

      if (entry.isDirectory()) {
        if (ALWAYS_SKIP_DIRS.has(entry.name)) {
          continue;
        }
        if (ignoreConfig && isPathFullyIgnored(ignoreConfig, `${relPath}/`)) {
          continue;
        }
        if (eligibleCount >= maxFiles) {
          scanLimitReached = true;
          continue;
        }
        await visit(fullPath);
        continue;
      }

      if (!entry.isFile()) {
        continue;
      }

      filesDiscovered += 1;

      if (eligibleCount >= maxFiles) {
        scanLimitReached = true;
        filesSkipped += 1;
        skippedReasons.scanLimit += 1;
        continue;
      }

      if (ignoreConfig && isPathFullyIgnored(ignoreConfig, relPath)) {
        filesSkipped += 1;
        skippedReasons.ignored += 1;
        continue;
      }

      const ext = path.extname(entry.name).toLowerCase();
      if (KNOWN_BINARY_EXTENSIONS.has(ext)) {
        filesSkipped += 1;
        skippedReasons.binary += 1;
        continue;
      }

      if (SKIP_FILES.has(entry.name)) {
        filesSkipped += 1;
        skippedReasons.ignored += 1;
        continue;
      }

      const inTestDir = relPath.split("/").some((segment) => TEST_DIRS.has(segment));
      const isTestFile = inTestDir || isTestFileName(entry.name);

      if (isTestFile && !includeTests) {
        filesSkipped += 1;
        skippedReasons.ignored += 1;
        continue;
      }

      const isSource = SOURCE_EXTENSIONS.has(ext);
      const isSecretTarget = SECRET_SCANNABLE_EXTENSIONS.has(ext) || isSensitiveConfigPath(entry.name, relPath);

      if (!isSource && !isSecretTarget) {
        filesSkipped += 1;
        skippedReasons.unsupportedExtension += 1;
        continue;
      }

      eligibleCount += 1;
      candidates.push({ fullPath, relPath, ext, isSource, isSecretTarget });
    }
  }

  await visit(root);

  for (const candidate of candidates) {
    let buffer: Buffer;
    try {
      buffer = await readFile(candidate.fullPath);
    } catch (err: unknown) {
      filesSkipped += 1;
      if (err && typeof err === "object" && "code" in err && (err.code === "EACCES" || err.code === "EPERM")) {
        skippedReasons.permissionDenied += 1;
      } else {
        skippedReasons.binary += 1;
      }
      continue;
    }

    if (buffer.byteLength > maxFileSize) {
      filesSkipped += 1;
      skippedReasons.tooLarge += 1;
      continue;
    }

    if (buffer.subarray(0, 8000).includes(0)) {
      filesSkipped += 1;
      skippedReasons.binary += 1;
      continue;
    }

    const text = buffer.toString("utf8");
    bytesScanned += buffer.byteLength;
    filesScanned += 1;

    onFile({
      fullPath: candidate.fullPath,
      relPath: candidate.relPath,
      ext: candidate.ext,
      text,
      bytes: buffer.byteLength,
      isSource: candidate.isSource,
      isSecretTarget: candidate.isSecretTarget,
    });
  }

  const peakMemoryMb = Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;

  return {
    filesDiscovered,
    filesScanned,
    filesSkipped,
    bytesScanned,
    peakMemoryMb,
    scanLimitReached,
    skippedReasons,
  };
}
