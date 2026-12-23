import { createHash } from "node:crypto";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Diagnostic } from "./core/types.js";
import { parseEnvKeys } from "./detectors/env.js";

export interface FixDiff {
  file: string;
  diff: string;
}

export interface FixReport {
  applied: string[];
  diffs: FixDiff[];
}

export interface FixOptions {
  dryRun?: boolean;
  backup?: boolean;
}

const ALLOWED_FIX_FILES = new Set([
  ".gitignore",
  ".dockerignore",
  ".env",
  ".env.example",
  "tsconfig.json",
  "tailwind.config.js",
]);

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

export function isPathSafe(root: string, targetPath: string): boolean {
  try {
    if (typeof root !== "string" || typeof targetPath !== "string") return false;
    if (targetPath.includes("\0") || root.includes("\0")) return false;

    const normalizedTarget = targetPath.split(/[\\/]/).join("/");
    const resolvedRoot = path.resolve(root);
    const resolvedTarget = path.isAbsolute(targetPath) || path.isAbsolute(normalizedTarget)
      ? path.resolve(targetPath)
      : path.resolve(resolvedRoot, normalizedTarget);

    const rel = path.relative(resolvedRoot, resolvedTarget);
    return !rel.startsWith("..") && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

export async function isSymlinkSafe(targetPath: string): Promise<boolean> {
  try {
    const stats = await lstat(targetPath);
    if (stats.isSymbolicLink()) {
      return false;
    }
  } catch {
    // File doesn't exist yet
  }
  return true;
}

function lcsDiffOps(oldLines: string[], newLines: string[]): Array<{ type: "equal" | "delete" | "insert"; line: string }> {
  const m = oldLines.length;
  const n = newLines.length;

  // Bound DP matrix size to avoid excessive memory on huge files
  if (m * n > 250_000) {
    const ops: Array<{ type: "equal" | "delete" | "insert"; line: string }> = [];
    for (const line of oldLines) ops.push({ type: "delete", line });
    for (const line of newLines) ops.push({ type: "insert", line });
    return ops;
  }

  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = n - 1; j >= 0; j--) {
      if (oldLines[i] === newLines[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        const down = nextRow[j] ?? 0;
        const right = row[j + 1] ?? 0;
        row[j] = down >= right ? down : right;
      }
    }
  }

  const ops: Array<{ type: "equal" | "delete" | "insert"; line: string }> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldLines[i] === newLines[j]) {
      ops.push({ type: "equal", line: oldLines[i]! });
      i += 1;
      j += 1;
    } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
      ops.push({ type: "delete", line: oldLines[i]! });
      i += 1;
    } else {
      ops.push({ type: "insert", line: newLines[j]! });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({ type: "delete", line: oldLines[i]! });
    i += 1;
  }
  while (j < n) {
    ops.push({ type: "insert", line: newLines[j]! });
    j += 1;
  }
  return ops;
}

export function createUnifiedDiff(filename: string, oldContent: string | null, newContent: string): string {
  const normFilename = filename.replace(/\\/g, "/");
  const oldLines = oldContent !== null ? oldContent.split(/\r?\n/) : [];
  const newLines = newContent.split(/\r?\n/);
  const diffLines: string[] = [`--- a/${normFilename}`, `+++ b/${normFilename}`];

  if (oldContent === null) {
    diffLines.push(`@@ -0,0 +1,${newLines.length} @@`);
    for (const line of newLines) {
      diffLines.push(`+${line}`);
    }
    return diffLines.join("\n");
  }

  const ops = lcsDiffOps(oldLines, newLines);
  if (ops.every((op) => op.type === "equal")) {
    return diffLines.join("\n");
  }

  diffLines.push(`@@ -1,${oldLines.length} +1,${newLines.length} @@`);
  for (const op of ops) {
    if (op.type === "equal") {
      diffLines.push(` ${op.line}`);
    } else if (op.type === "delete") {
      diffLines.push(`-${op.line}`);
    } else {
      diffLines.push(`+${op.line}`);
    }
  }
  return diffLines.join("\n");
}

async function readOr(root: string, name: string): Promise<string | null> {
  const fullPath = path.join(root, name);
  if (!isPathSafe(root, fullPath)) return null;
  try {
    return await readFile(fullPath, "utf8");
  } catch {
    return null;
  }
}

async function safeWrite(
  root: string,
  relPath: string,
  newContent: string,
  dryRun: boolean,
  expectedHash?: string | null,
  backup: boolean = false,
): Promise<boolean> {
  if (!ALLOWED_FIX_FILES.has(relPath)) return false;
  const fullPath = path.join(root, relPath);
  if (!isPathSafe(root, fullPath)) return false;
  if (!(await isSymlinkSafe(fullPath))) return false;

  if (!dryRun) {
    // Verify file content has not changed since planning the fix (TOCTOU guard)
    if (expectedHash !== undefined) {
      let currentContent: string | null = null;
      try {
        currentContent = await readFile(fullPath, "utf8");
      } catch {
        currentContent = null;
      }
      const currentHash = currentContent !== null ? sha256(currentContent) : null;
      if (currentHash !== expectedHash) {
        return false;
      }
      if (backup && currentContent !== null) {
        await writeFile(`${fullPath}.repodoctor.bak`, currentContent, "utf8");
      }
    }
    await writeFile(fullPath, newContent, "utf8");
  }
  return true;
}

async function ensureGitIgnoreEntries(
  root: string,
  entries: string[],
  dryRun: boolean,
  backup: boolean = false,
): Promise<{ applied: boolean; diff?: FixDiff }> {
  const targetPath = path.join(root, ".gitignore");
  if (!isPathSafe(root, targetPath) || !(await isSymlinkSafe(targetPath))) {
    return { applied: false };
  }

  const existing = await readOr(root, ".gitignore");
  const lines = existing ? existing.split(/\r?\n/).map((l) => l.trim()) : [];

  const toAdd = entries.filter((entry) => !lines.includes(entry));
  if (toAdd.length === 0) {
    return { applied: false };
  }

  const prefix = existing !== null ? (existing.endsWith("\n") ? "" : "\n") : "";
  const addition = toAdd.join("\n") + "\n";
  const newContent = `${existing ?? ""}${prefix}${addition}`;

  const diff = {
    file: ".gitignore",
    diff: createUnifiedDiff(".gitignore", existing, newContent),
  };

  const expectedHash = existing !== null ? sha256(existing) : null;
  const ok = await safeWrite(root, ".gitignore", newContent, dryRun, expectedHash, backup);
  return { applied: ok, diff };
}

async function createEnvFromExample(
  root: string,
  dryRun: boolean,
): Promise<{ applied: boolean; diff?: FixDiff }> {
  const example = await readOr(root, ".env.example");
  const env = await readOr(root, ".env");
  if (example === null || env !== null) {
    return { applied: false };
  }
  const keys = parseEnvKeys(example);
  const newContent = `# Generated by RepoDoctor from .env.example\n${keys.map((key) => `${key}=\n`).join("")}`;
  const diff = {
    file: ".env",
    diff: createUnifiedDiff(".env", null, newContent),
  };
  const ok = await safeWrite(root, ".env", newContent, dryRun);
  return { applied: ok, diff };
}

async function createExampleFromEnv(
  root: string,
  dryRun: boolean,
): Promise<{ applied: boolean; diff?: FixDiff }> {
  const env = await readOr(root, ".env");
  const example = await readOr(root, ".env.example");
  if (env === null || example !== null) {
    return { applied: false };
  }
  const keys = parseEnvKeys(env);
  if (keys.length === 0) {
    return { applied: false };
  }
  const newContent = `# Generated by RepoDoctor from local .env template\n${keys.map((key) => `${key}=\n`).join("")}`;
  const diff = {
    file: ".env.example",
    diff: createUnifiedDiff(".env.example", null, newContent),
  };
  const ok = await safeWrite(root, ".env.example", newContent, dryRun);
  return { applied: ok, diff };
}

async function ensureDockerignore(
  root: string,
  dryRun: boolean,
): Promise<{ applied: boolean; diff?: FixDiff }> {
  const existing = await readOr(root, ".dockerignore");
  const required = ["node_modules", ".env", ".env.local", ".git", "dist", "build"];

  const lines = existing ? existing.split(/\r?\n/).map((l) => l.trim()) : [];
  const toAdd = required.filter((r) => !lines.includes(r));
  if (toAdd.length === 0) {
    return { applied: false };
  }

  const prefix = existing !== null ? (existing.endsWith("\n") ? "" : "\n") : "";
  const addition = toAdd.join("\n") + "\n";
  const newContent = `${existing ?? ""}${prefix}${addition}`;
  const diff = {
    file: ".dockerignore",
    diff: createUnifiedDiff(".dockerignore", existing, newContent),
  };
  const ok = await safeWrite(root, ".dockerignore", newContent, dryRun);
  return { applied: ok, diff };
}

async function createMinimalTsConfig(
  root: string,
  dryRun: boolean,
): Promise<{ applied: boolean; diff?: FixDiff }> {
  const existing = await readOr(root, "tsconfig.json");
  if (existing !== null) return { applied: false };

  const newContent =
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          esModuleInterop: true,
          strict: true,
          skipLibCheck: true,
        },
        include: ["src/**/*"],
      },
      null,
      2,
    ) + "\n";
  const diff = {
    file: "tsconfig.json",
    diff: createUnifiedDiff("tsconfig.json", null, newContent),
  };
  const ok = await safeWrite(root, "tsconfig.json", newContent, dryRun);
  return { applied: ok, diff };
}

async function createMinimalTailwindConfig(
  root: string,
  dryRun: boolean,
): Promise<{ applied: boolean; diff?: FixDiff }> {
  const existing = await readOr(root, "tailwind.config.js");
  if (existing !== null) return { applied: false };

  const newContent = `/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx,vue,svelte}"],
  theme: {
    extend: {},
  },
  plugins: [],
};
`;
  const diff = {
    file: "tailwind.config.js",
    diff: createUnifiedDiff("tailwind.config.js", null, newContent),
  };
  const ok = await safeWrite(root, "tailwind.config.js", newContent, dryRun);
  return { applied: ok, diff };
}

export async function applyFixes(
  root: string,
  diagnostics: Diagnostic[],
  options: FixOptions = {},
): Promise<FixReport> {
  const applied: string[] = [];
  const diffs: FixDiff[] = [];
  const dryRun = !!options.dryRun;
  const backup = !!options.backup;

  for (const diagnostic of diagnostics) {
    if (diagnostic.id === "env.not-gitignored") {
      const res = await ensureGitIgnoreEntries(root, [".env", ".env.local"], dryRun, backup);
      if (res.applied) {
        applied.push("Added .env and .env.local to .gitignore");
        if (res.diff) diffs.push(res.diff);
      }
    } else if (diagnostic.id === "env.missing") {
      const res = await createEnvFromExample(root, dryRun);
      if (res.applied) {
        applied.push("Created .env from .env.example template");
        if (res.diff) diffs.push(res.diff);
      }
    } else if (diagnostic.id === "env.example-missing") {
      const res = await createExampleFromEnv(root, dryRun);
      if (res.applied) {
        applied.push("Generated .env.example with placeholder keys from .env");
        if (res.diff) diffs.push(res.diff);
      }
    } else if (
      diagnostic.id === "docker.missing-dockerignore" ||
      diagnostic.id === "docker.dockerignore-incomplete"
    ) {
      const res = await ensureDockerignore(root, dryRun);
      if (res.applied) {
        applied.push("Configured .dockerignore to exclude node_modules, .env, and .git");
        if (res.diff) diffs.push(res.diff);
      }
    } else if (diagnostic.id === "typescript.missing-config") {
      const res = await createMinimalTsConfig(root, dryRun);
      if (res.applied) {
        applied.push("Created default tsconfig.json");
        if (res.diff) diffs.push(res.diff);
      }
    } else if (diagnostic.id === "framework.tailwind.missing-config") {
      const res = await createMinimalTailwindConfig(root, dryRun);
      if (res.applied) {
        applied.push("Created default tailwind.config.js");
        if (res.diff) diffs.push(res.diff);
      }
    } else if (diagnostic.id.startsWith("security.exposed-file:")) {
      const fileName = diagnostic.id.split(":")[1];
      // Guard against path traversal in rule IDs
      if (fileName && !fileName.includes("..") && !fileName.includes("/") && !fileName.includes("\\")) {
        const res = await ensureGitIgnoreEntries(root, [fileName], dryRun, backup);
        if (res.applied) {
          applied.push(`Added sensitive file '${fileName}' to .gitignore`);
          if (res.diff) diffs.push(res.diff);
        }
      }
    }
  }

  return {
    applied: [...new Set(applied)],
    diffs,
  };
}