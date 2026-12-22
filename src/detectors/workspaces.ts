import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import type { PackageJsonData } from "../core/types.js";

export interface WorkspacePackage {
  name: string;
  relativeDir: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
}

export interface VersionDrift {
  packageName: string;
  versions: Array<{ workspaceName: string; version: string }>;
}

export interface WorkspaceScanResult {
  isMonorepo: boolean;
  tool: "pnpm" | "turborepo" | "npm/yarn" | "lerna" | null;
  packages: WorkspacePackage[];
  versionDrifts: VersionDrift[];
  circularDependencies: string[][];
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const s = await stat(filePath);
    return s.isFile();
  } catch {
    return false;
  }
}

async function dirExists(dirPath: string): Promise<boolean> {
  try {
    const s = await stat(dirPath);
    return s.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Lightweight parser for the `packages:` list inside `pnpm-workspace.yaml`.
 */
export function parsePnpmWorkspaceYaml(content: string): string[] {
  const patterns: string[] = [];
  const lines = content.split(/\r?\n/);
  let inPackages = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    if (/^packages\s*:/.test(trimmed)) {
      inPackages = true;
      continue;
    }

    if (inPackages) {
      if (trimmed.startsWith("-")) {
        const value = trimmed
          .slice(1)
          .trim()
          .replace(/^['"]|['"]$/g, "");
        if (value.length > 0) {
          patterns.push(value);
        }
      } else if (/^[a-zA-Z0-9_-]+\s*:/.test(trimmed)) {
        // Reached a new top-level YAML key
        inPackages = false;
      }
    }
  }

  return patterns;
}

function globSegmentMatch(pattern: string, value: string): boolean {
  if (pattern === "*") return true;
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`).test(value);
}

async function resolveWorkspacePattern(root: string, rawPattern: string): Promise<string[]> {
  const cleaned = rawPattern.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!cleaned || cleaned.includes("..")) return [];

  const segments = cleaned.split("/");
  let currentDirs = [root];

  for (let idx = 0; idx < segments.length; idx++) {
    const segment = segments[idx]!;
    const nextDirs: string[] = [];

    if (segment === "**") {
      const queue = [...currentDirs];
      const visited = new Set<string>(currentDirs);
      while (queue.length > 0) {
        const dir = queue.shift()!;
        nextDirs.push(dir);
        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist") continue;
          const child = path.join(dir, entry.name);
          if (!visited.has(child)) {
            visited.add(child);
            queue.push(child);
          }
        }
      }
    } else if (segment.includes("*") || segment.includes("?")) {
      for (const dir of currentDirs) {
        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          if (entry.name === "node_modules" || entry.name === ".git") continue;
          if (globSegmentMatch(segment, entry.name)) {
            nextDirs.push(path.join(dir, entry.name));
          }
        }
      }
    } else {
      for (const dir of currentDirs) {
        const candidate = path.join(dir, segment);
        if (await dirExists(candidate)) {
          nextDirs.push(candidate);
        }
      }
    }

    currentDirs = nextDirs;
    if (currentDirs.length === 0) break;
  }

  return currentDirs;
}

async function resolveWorkspaceDirs(root: string, patterns: string[]): Promise<string[]> {
  const included = new Set<string>();
  const excluded = new Set<string>();

  for (const raw of patterns) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("!")) {
      const dirs = await resolveWorkspacePattern(root, trimmed.slice(1));
      for (const d of dirs) excluded.add(path.relative(root, d).replace(/\\/g, "/"));
    } else {
      const dirs = await resolveWorkspacePattern(root, trimmed);
      for (const d of dirs) included.add(path.relative(root, d).replace(/\\/g, "/"));
    }
  }

  return Array.from(included)
    .filter((rel) => rel.length > 0 && !excluded.has(rel))
    .sort();
}

export function detectCircularDependencies(packages: WorkspacePackage[]): string[][] {
  const packageNames = new Set(packages.map((p) => p.name));
  const adjacency = new Map<string, string[]>();

  for (const pkg of packages) {
    const deps = new Set<string>();
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const depName of Object.keys(allDeps)) {
      if (packageNames.has(depName) && depName !== pkg.name) {
        deps.add(depName);
      }
    }
    adjacency.set(pkg.name, Array.from(deps).sort());
  }

  const cycles: string[][] = [];
  const seenCycles = new Set<string>();
  const state = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=visited
  const stack: string[] = [];

  function dfs(node: string): void {
    state.set(node, 1);
    stack.push(node);

    for (const neighbor of adjacency.get(node) ?? []) {
      const nState = state.get(neighbor) ?? 0;
      if (nState === 1) {
        const startIdx = stack.indexOf(neighbor);
        if (startIdx !== -1) {
          const cycle = [...stack.slice(startIdx), neighbor];
          const canonical = [...cycle.slice(0, -1)].sort().join("->");
          if (!seenCycles.has(canonical)) {
            seenCycles.add(canonical);
            cycles.push(cycle);
          }
        }
      } else if (nState === 0) {
        dfs(neighbor);
      }
    }

    stack.pop();
    state.set(node, 2);
  }

  for (const pkg of packages) {
    if ((state.get(pkg.name) ?? 0) === 0) {
      dfs(pkg.name);
    }
  }

  return cycles;
}

export async function detectWorkspaces(
  root: string,
  rootPkg: PackageJsonData | null,
): Promise<WorkspaceScanResult> {
  const [hasPnpmWorkspace, hasTurbo, hasLerna] = await Promise.all([
    fileExists(path.join(root, "pnpm-workspace.yaml")),
    fileExists(path.join(root, "turbo.json")),
    fileExists(path.join(root, "lerna.json")),
  ]);

  const rawWorkspaces = rootPkg?.workspaces;
  const hasNpmWorkspaces = Boolean(
    Array.isArray(rawWorkspaces) || (rawWorkspaces && typeof rawWorkspaces === "object"),
  );

  const isMonorepo = hasPnpmWorkspace || hasTurbo || hasLerna || hasNpmWorkspaces;

  if (!isMonorepo) {
    return {
      isMonorepo: false,
      tool: null,
      packages: [],
      versionDrifts: [],
      circularDependencies: [],
    };
  }

  let tool: "pnpm" | "turborepo" | "npm/yarn" | "lerna" = "npm/yarn";
  if (hasPnpmWorkspace) tool = "pnpm";
  else if (hasTurbo) tool = "turborepo";
  else if (hasLerna) tool = "lerna";

  // Extract real workspace globs from config files
  let patterns: string[] = [];
  if (hasPnpmWorkspace) {
    try {
      const yaml = await readFile(path.join(root, "pnpm-workspace.yaml"), "utf8");
      patterns.push(...parsePnpmWorkspaceYaml(yaml));
    } catch {
      // Fallback below
    }
  }

  if (patterns.length === 0 && Array.isArray(rawWorkspaces)) {
    patterns.push(...rawWorkspaces.filter((p): p is string => typeof p === "string"));
  } else if (
    patterns.length === 0 &&
    rawWorkspaces &&
    typeof rawWorkspaces === "object" &&
    "packages" in rawWorkspaces &&
    Array.isArray((rawWorkspaces as { packages?: unknown }).packages)
  ) {
    patterns.push(
      ...((rawWorkspaces as { packages: unknown[] }).packages.filter((p): p is string => typeof p === "string")),
    );
  }

  if (patterns.length === 0 && hasLerna) {
    try {
      const lernaRaw = await readFile(path.join(root, "lerna.json"), "utf8");
      const lerna = JSON.parse(lernaRaw) as { packages?: unknown };
      if (Array.isArray(lerna.packages)) {
        patterns.push(...lerna.packages.filter((p): p is string => typeof p === "string"));
      }
    } catch {
      // Fallback below
    }
  }

  if (patterns.length === 0) {
    patterns = ["packages/*", "apps/*", "libs/*", "modules/*"];
  }

  const relativeDirs = await resolveWorkspaceDirs(root, patterns);
  const packages: WorkspacePackage[] = [];

  for (const relDir of relativeDirs) {
    const pkgJsonPath = path.join(root, relDir, "package.json");
    if (!(await fileExists(pkgJsonPath))) continue;
    try {
      const raw = await readFile(pkgJsonPath, "utf8");
      const parsed = JSON.parse(raw) as PackageJsonData;
      packages.push({
        name: parsed.name || relDir,
        relativeDir: relDir,
        dependencies: (parsed.dependencies as Record<string, string>) || {},
        devDependencies: (parsed.devDependencies as Record<string, string>) || {},
      });
    } catch {
      // Ignore corrupted sub-package JSON
    }
  }

  // Find version drifts across workspace packages
  const depVersionsMap = new Map<string, Map<string, string>>();
  for (const pkg of packages) {
    const allDeps = { ...pkg.dependencies, ...pkg.devDependencies };
    for (const [depName, version] of Object.entries(allDeps)) {
      if (typeof version !== "string" || version.startsWith("workspace:")) continue;
      let map = depVersionsMap.get(depName);
      if (!map) {
        map = new Map();
        depVersionsMap.set(depName, map);
      }
      map.set(pkg.name, version);
    }
  }

  const versionDrifts: VersionDrift[] = [];
  for (const [depName, pkgVersionMap] of depVersionsMap.entries()) {
    const uniqueVersions = new Set(pkgVersionMap.values());
    if (uniqueVersions.size > 1) {
      versionDrifts.push({
        packageName: depName,
        versions: Array.from(pkgVersionMap.entries()).map(([workspaceName, version]) => ({
          workspaceName,
          version,
        })),
      });
    }
  }

  const circularDependencies = detectCircularDependencies(packages);

  return {
    isMonorepo: true,
    tool,
    packages,
    versionDrifts,
    circularDependencies,
  };
}
