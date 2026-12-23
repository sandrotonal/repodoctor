import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import semver from "semver";
import type { PackageJsonData } from "../core/types.js";

export interface OsvVulnerability {
  packageName: string;
  version: string;
  id: string;
  summary?: string;
  severity?: "critical" | "warning" | "info";
  references: string[];
}

export interface LiveRegistryFinding {
  packageName: string;
  version: string;
  deprecatedMessage?: string;
  lastPublishedAt?: string;
  isStale: boolean;
  missingRepository: boolean;
}

export interface OnlineAuditResult {
  enabled: boolean;
  packagesChecked: number;
  vulnerabilities: OsvVulnerability[];
  registryFindings: LiveRegistryFinding[];
  osvError: string | null;
  registryError: string | null;
  fromCache: boolean;
}

export interface OnlineAuditOptions {
  timeoutMs?: number;
  useCache?: boolean;
  cacheTtlMs?: number;
  fetchFn?: typeof fetch;
  maxRegistryChecks?: number;
  staleYears?: number;
}

const DEFAULT_TIMEOUT_MS = 8000;
const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const DEFAULT_MAX_REGISTRY_CHECKS = 40;
const DEFAULT_STALE_YEARS = 3;
const CACHE_SCHEMA_VERSION = 2;
const DEFAULT_MAX_RETRIES = 2;
const OSV_BATCH_URL = "https://api.osv.dev/v1/querybatch";
const NPM_REGISTRY_BASE = "https://registry.npmjs.org";
const CACHE_DIR = path.join(os.tmpdir(), "repodoctor-online-cache");

interface CachePayload<T> {
  schemaVersion: number;
  cachedAt: number;
  integrity: string;
  data: T;
}

function computeIntegrity(data: unknown): string {
  return createHash("sha256").update(JSON.stringify(data), "utf8").digest("hex");
}

async function readCache<T>(key: string, ttlMs: number): Promise<T | null> {
  try {
    const file = path.join(CACHE_DIR, `${key}.json`);
    const raw = await readFile(file, "utf8");
    const parsed = JSON.parse(raw) as Partial<CachePayload<T>>;
    if (
      parsed.schemaVersion !== CACHE_SCHEMA_VERSION ||
      typeof parsed.cachedAt !== "number" ||
      typeof parsed.integrity !== "string" ||
      parsed.data === undefined
    ) {
      return null;
    }
    if (Date.now() - parsed.cachedAt > ttlMs) {
      return null;
    }
    if (computeIntegrity(parsed.data) !== parsed.integrity) {
      // Cache integrity mismatch — ignore potentially poisoned entry
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

async function writeCache<T>(key: string, data: T): Promise<void> {
  try {
    await mkdir(CACHE_DIR, { recursive: true });
    const file = path.join(CACHE_DIR, `${key}.json`);
    const payload: CachePayload<T> = {
      schemaVersion: CACHE_SCHEMA_VERSION,
      cachedAt: Date.now(),
      integrity: computeIntegrity(data),
      data,
    };
    await writeFile(file, JSON.stringify(payload), "utf8");
  } catch {
    // Non-fatal cache write error
  }
}

function cacheKey(prefix: string, input: string): string {
  return `${prefix}-${createHash("sha256").update(input).digest("hex").slice(0, 24)}`;
}

function normalizeDeclaredVersion(rawVersion: string): string | null {
  const trimmed = rawVersion.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith("workspace:") ||
    trimmed.startsWith("file:") ||
    trimmed.startsWith("link:") ||
    trimmed.startsWith("portal:") ||
    trimmed.startsWith("git") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("https://") ||
    trimmed === "*" ||
    trimmed === "latest" ||
    trimmed === "x"
  ) {
    return null;
  }
  const minVer = semver.minVersion(trimmed);
  return minVer ? minVer.version : null;
}

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxRetries: number = DEFAULT_MAX_RETRIES,
): Promise<Response> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, { ...init, signal: controller.signal });
      // Retry on transient 429 (rate limit) or 5xx responses
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfterRaw = res.headers.get("retry-after");
        const retryAfterMs = retryAfterRaw && /^\d+$/.test(retryAfterRaw)
          ? Math.min(parseInt(retryAfterRaw, 10) * 1000, 5000)
          : 250 * 2 ** attempt;
        await new Promise((r) => setTimeout(r, retryAfterMs));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

interface OsvBatchResponse {
  results?: Array<{
    vulns?: Array<{
      id: string;
      summary?: string;
      modified?: string;
      aliases?: string[];
      references?: Array<{ type?: string; url?: string }>;
    }>;
  }>;
}

interface NpmRegistryMetadata {
  deprecated?: string;
  repository?: unknown;
  time?: Record<string, string>;
  "dist-tags"?: { latest?: string };
  versions?: Record<string, { deprecated?: string }>;
}

export function extractCheckablePackages(pkg: PackageJsonData | null): Array<{ name: string; version: string }> {
  if (!pkg) return [];
  const merged: Record<string, string> = {
    ...(pkg.dependencies ?? {}),
    ...(pkg.devDependencies ?? {}),
    ...((pkg.optionalDependencies as Record<string, string> | undefined) ?? {}),
  };

  const results: Array<{ name: string; version: string }> = [];
  for (const [name, rawVersion] of Object.entries(merged)) {
    if (typeof rawVersion !== "string") continue;
    const normalized = normalizeDeclaredVersion(rawVersion);
    if (!normalized) continue;
    results.push({ name, version: normalized });
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

async function queryOsvBatch(
  packages: Array<{ name: string; version: string }>,
  fetchFn: typeof fetch,
  timeoutMs: number,
  useCache: boolean,
  ttlMs: number,
): Promise<{ vulnerabilities: OsvVulnerability[]; error: string | null; fromCache: boolean }> {
  const key = cacheKey("osv", JSON.stringify(packages));
  if (useCache) {
    const cached = await readCache<OsvVulnerability[]>(key, ttlMs);
    if (cached) {
      return { vulnerabilities: cached, error: null, fromCache: true };
    }
  }

  const vulnerabilities: OsvVulnerability[] = [];
  const CHUNK_SIZE = 100;

  try {
    for (let i = 0; i < packages.length; i += CHUNK_SIZE) {
      const chunk = packages.slice(i, i + CHUNK_SIZE);
      const body = {
        queries: chunk.map((p) => ({
          package: { name: p.name, ecosystem: "npm" },
          version: p.version,
        })),
      };

      const res = await fetchWithTimeout(
        fetchFn,
        OSV_BATCH_URL,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        timeoutMs,
      );

      if (!res.ok) {
        if (res.status === 429) {
          return {
            vulnerabilities: [],
            error: "OSV.dev API rate limit exceeded (HTTP 429). Retry later.",
            fromCache: false,
          };
        }
        return {
          vulnerabilities: [],
          error: `OSV.dev API returned HTTP ${res.status}`,
          fromCache: false,
        };
      }

      const data = (await res.json()) as OsvBatchResponse;
      const results = data.results ?? [];

      for (let j = 0; j < chunk.length; j++) {
        const pkg = chunk[j]!;
        const entry = results[j];
        if (!entry?.vulns || entry.vulns.length === 0) continue;

        for (const vuln of entry.vulns) {
          const refs = (vuln.references ?? [])
            .map((r) => r.url)
            .filter((u): u is string => typeof u === "string");
          const fallbackRef = `https://osv.dev/vulnerability/${encodeURIComponent(vuln.id)}`;
          vulnerabilities.push({
            packageName: pkg.name,
            version: pkg.version,
            id: vuln.id,
            summary: vuln.summary,
            severity: "critical",
            references: refs.length > 0 ? refs.slice(0, 3) : [fallbackRef],
          });
        }
      }
    }

    if (useCache) {
      await writeCache(key, vulnerabilities);
    }

    return { vulnerabilities, error: null, fromCache: false };
  } catch (err) {
    return {
      vulnerabilities: [],
      error: `Failed to reach OSV.dev: ${err instanceof Error ? err.message : String(err)}`,
      fromCache: false,
    };
  }
}

async function queryNpmRegistry(
  packages: Array<{ name: string; version: string }>,
  fetchFn: typeof fetch,
  timeoutMs: number,
  useCache: boolean,
  ttlMs: number,
  staleYears: number,
): Promise<{ findings: LiveRegistryFinding[]; error: string | null }> {
  const findings: LiveRegistryFinding[] = [];
  const staleCutoffMs = Date.now() - staleYears * 365 * 24 * 60 * 60 * 1000;
  let failedCount = 0;
  const CONCURRENCY = 6;

  async function inspectPackage(pkg: { name: string; version: string }): Promise<void> {
    const key = cacheKey("npm", `${pkg.name}@${pkg.version}`);
    if (useCache) {
      const cached = await readCache<LiveRegistryFinding | null>(key, ttlMs);
      if (cached !== null) {
        if (cached.deprecatedMessage || cached.isStale || cached.missingRepository) {
          findings.push(cached);
        }
        return;
      }
    }

    try {
      const encodedName = pkg.name.startsWith("@")
        ? `@${encodeURIComponent(pkg.name.slice(1))}`
        : encodeURIComponent(pkg.name);
      const res = await fetchWithTimeout(
        fetchFn,
        `${NPM_REGISTRY_BASE}/${encodedName}`,
        {
          method: "GET",
          headers: { accept: "application/vnd.npm.install-v1+json, application/json" },
        },
        timeoutMs,
      );

      if (!res.ok) {
        if (res.status !== 404) {
          failedCount += 1;
        }
        return;
      }

      const data = (await res.json()) as NpmRegistryMetadata;
      const versionMeta = data.versions?.[pkg.version];
      const deprecatedMessage = versionMeta?.deprecated ?? data.deprecated;
      const modifiedIso = data.time?.modified;
      const latestTag = data["dist-tags"]?.latest;
      const latestPublishedIso = latestTag ? data.time?.[latestTag] : undefined;
      const lastPublishedAt = latestPublishedIso ?? modifiedIso;

      let isStale = false;
      if (lastPublishedAt) {
        const ts = Date.parse(lastPublishedAt);
        if (!Number.isNaN(ts) && ts < staleCutoffMs) {
          isStale = true;
        }
      }

      const missingRepository = !data.repository;

      const finding: LiveRegistryFinding = {
        packageName: pkg.name,
        version: pkg.version,
        deprecatedMessage: typeof deprecatedMessage === "string" ? deprecatedMessage : undefined,
        lastPublishedAt,
        isStale,
        missingRepository,
      };

      if (useCache) {
        await writeCache(key, finding);
      }

      if (finding.deprecatedMessage || finding.isStale || finding.missingRepository) {
        findings.push(finding);
      }
    } catch {
      failedCount += 1;
    }
  }

  for (let i = 0; i < packages.length; i += CONCURRENCY) {
    const batch = packages.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map((pkg) => inspectPackage(pkg)));
  }

  const error =
    failedCount > 0
      ? `npm registry metadata lookup failed for ${failedCount} of ${packages.length} package(s).`
      : null;

  return { findings, error };
}

/**
 * Runs a real, privacy-preserving online supply-chain audit using OSV.dev and the npm registry.
 * Only package names and semver versions are transmitted — never source code or secrets.
 */
export async function runOnlineSupplyChainAudit(
  pkg: PackageJsonData | null,
  options: OnlineAuditOptions = {},
): Promise<OnlineAuditResult> {
  const packages = extractCheckablePackages(pkg);
  if (packages.length === 0) {
    return {
      enabled: true,
      packagesChecked: 0,
      vulnerabilities: [],
      registryFindings: [],
      osvError: null,
      registryError: null,
      fromCache: false,
    };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const useCache = options.useCache ?? true;
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxRegistryChecks = options.maxRegistryChecks ?? DEFAULT_MAX_REGISTRY_CHECKS;
  const staleYears = options.staleYears ?? DEFAULT_STALE_YEARS;

  const [osvRes, npmRes] = await Promise.all([
    queryOsvBatch(packages, fetchFn, timeoutMs, useCache, cacheTtlMs),
    queryNpmRegistry(packages.slice(0, maxRegistryChecks), fetchFn, timeoutMs, useCache, cacheTtlMs, staleYears),
  ]);

  return {
    enabled: true,
    packagesChecked: packages.length,
    vulnerabilities: osvRes.vulnerabilities,
    registryFindings: npmRes.findings,
    osvError: osvRes.error,
    registryError: npmRes.error,
    fromCache: osvRes.fromCache,
  };
}
