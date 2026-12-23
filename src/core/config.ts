import { lstat, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Diagnostic, Severity } from "./types.js";
import type { FailOnThreshold } from "./exit-codes.js";
import type { SupportedLocale } from "./i18n.js";
import { normalizeLocale } from "./i18n.js";
import type { CustomSecretRule } from "../detectors/secrets.js";

export type RuleSetting = "off" | "info" | "warning" | "critical";

export interface RawCustomSecretRule {
  id: string;
  name: string;
  pattern: string;
  flags?: string;
  severity?: "critical" | "warning";
}

export interface RepoDoctorConfig {
  lang?: SupportedLocale;
  maxFiles?: number;
  maxFileSizeKb?: number;
  includeTests?: boolean;
  failOn?: FailOnThreshold;
  online?: boolean;
  ignore?: string[];
  rules?: Record<string, RuleSetting>;
  customSecretRules?: RawCustomSecretRule[];
}

export interface LoadedConfig {
  path: string | null;
  config: RepoDoctorConfig;
  compiledSecretRules: CustomSecretRule[];
  errors: string[];
}

const DEFAULT_CONFIG_FILENAMES = ["repodoctor.config.json", ".repodoctorrc.json", ".repodoctorrc"];
const VALID_RULE_SETTINGS = new Set<string>(["off", "info", "warning", "critical"]);
const VALID_FAIL_ON = new Set<string>(["critical", "warning", "info"]);
const VALID_REGEX_FLAGS = new Set<string>(["g", "i", "m"]);
const KNOWN_CONFIG_KEYS = new Set<string>([
  "lang",
  "maxFiles",
  "maxFileSizeKb",
  "includeTests",
  "failOn",
  "online",
  "ignore",
  "rules",
  "customSecretRules",
]);
const MAX_CONFIG_FILES = 1_000_000;
const MAX_CONFIG_FILE_SIZE_KB = 100_000; // 100 MB ceiling prevents overflow & OOM

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Static ReDoS safety check for user-defined custom secret regexes.
 * Rejects excessively long patterns, nested quantifiers, overlapping alternations
 * with quantifiers, and quantified backreferences.
 */
export function isSafeRegexPattern(pattern: string): boolean {
  if (pattern.length === 0 || pattern.length > 256) return false;
  // Nested quantifiers: (a+)+, (a*)*, ([a-z]+){2,}, (.*)+
  if (/\([^)]*(?:[+*]|\{\d+,?\d*\})[^)]*\)(?:[+*]|\{\d+,?\d*\})/.test(pattern)) return false;
  // Overlapping repeated alternation inside a quantified group: (a|aa)+, (a|a)+
  if (/\([^)|]*\|[^)]*\)(?:[+*]|\{\d+,?\d*\})/.test(pattern)) {
    const altMatch = /\(([^)|]+)\|([^)]+)\)(?:[+*]|\{\d+,?\d*\})/.exec(pattern);
    if (altMatch) {
      const left = altMatch[1]!.trim();
      const right = altMatch[2]!.trim();
      if (left.length > 0 && right.length > 0 && (left.startsWith(right) || right.startsWith(left))) {
        return false;
      }
    }
  }
  // Quantified backreference: (\1)+ or \1+
  if (/\\[1-9][+*]/.test(pattern)) return false;
  return true;
}

export function validateConfig(raw: unknown): {
  config: RepoDoctorConfig;
  compiledSecretRules: CustomSecretRule[];
  errors: string[];
} {
  const errors: string[] = [];
  const config: RepoDoctorConfig = {};
  const compiledSecretRules: CustomSecretRule[] = [];

  if (!isPlainObject(raw)) {
    return { config, compiledSecretRules, errors: ["Configuration root must be a JSON object."] };
  }

  if (raw.lang !== undefined) {
    if (typeof raw.lang === "string") {
      const normalized = normalizeLocale(raw.lang);
      if (normalized) {
        config.lang = normalized;
      } else {
        errors.push('config.lang must be one of "en", "tr", or "de".');
      }
    } else {
      errors.push('config.lang must be one of "en", "tr", or "de".');
    }
  }

  for (const key of Object.keys(raw)) {
    if (!KNOWN_CONFIG_KEYS.has(key)) {
      errors.push(`Unknown configuration property: "${key}".`);
    }
  }

  if (raw.maxFiles !== undefined) {
    if (
      typeof raw.maxFiles === "number" &&
      Number.isFinite(raw.maxFiles) &&
      Number.isInteger(raw.maxFiles) &&
      raw.maxFiles > 0 &&
      raw.maxFiles <= MAX_CONFIG_FILES
    ) {
      config.maxFiles = raw.maxFiles;
    } else {
      errors.push(`config.maxFiles must be a positive integer between 1 and ${MAX_CONFIG_FILES}.`);
    }
  }

  if (raw.maxFileSizeKb !== undefined) {
    if (
      typeof raw.maxFileSizeKb === "number" &&
      Number.isFinite(raw.maxFileSizeKb) &&
      Number.isInteger(raw.maxFileSizeKb) &&
      raw.maxFileSizeKb > 0 &&
      raw.maxFileSizeKb <= MAX_CONFIG_FILE_SIZE_KB
    ) {
      config.maxFileSizeKb = raw.maxFileSizeKb;
    } else {
      errors.push(`config.maxFileSizeKb must be a positive integer between 1 and ${MAX_CONFIG_FILE_SIZE_KB}.`);
    }
  }

  if (raw.includeTests !== undefined) {
    if (typeof raw.includeTests === "boolean") {
      config.includeTests = raw.includeTests;
    } else {
      errors.push("config.includeTests must be a boolean.");
    }
  }

  if (raw.online !== undefined) {
    if (typeof raw.online === "boolean") {
      config.online = raw.online;
    } else {
      errors.push("config.online must be a boolean.");
    }
  }

  if (raw.failOn !== undefined) {
    if (typeof raw.failOn === "string" && VALID_FAIL_ON.has(raw.failOn.toLowerCase())) {
      config.failOn = raw.failOn.toLowerCase() as FailOnThreshold;
    } else {
      errors.push('config.failOn must be one of "critical", "warning", or "info".');
    }
  }

  if (raw.ignore !== undefined) {
    if (Array.isArray(raw.ignore) && raw.ignore.every((item) => typeof item === "string")) {
      const safeIgnore: string[] = [];
      for (const pattern of raw.ignore) {
        if (pattern.includes("..") || pattern.includes("\0")) {
          errors.push(`config.ignore pattern "${pattern}" cannot contain path traversal ("..") or null bytes.`);
        } else {
          safeIgnore.push(pattern);
        }
      }
      config.ignore = safeIgnore;
    } else {
      errors.push("config.ignore must be an array of glob pattern strings.");
    }
  }

  if (raw.rules !== undefined) {
    if (isPlainObject(raw.rules)) {
      const validatedRules: Record<string, RuleSetting> = {};
      for (const [ruleId, setting] of Object.entries(raw.rules)) {
        if (typeof setting === "string" && VALID_RULE_SETTINGS.has(setting)) {
          validatedRules[ruleId] = setting as RuleSetting;
        } else {
          errors.push(`config.rules["${ruleId}"] must be one of "off", "info", "warning", or "critical".`);
        }
      }
      config.rules = validatedRules;
    } else {
      errors.push("config.rules must be an object mapping rule IDs to severity overrides.");
    }
  }

  if (raw.customSecretRules !== undefined) {
    if (Array.isArray(raw.customSecretRules)) {
      const validatedCustom: RawCustomSecretRule[] = [];
      const seenRuleIds = new Set<string>();
      for (let i = 0; i < raw.customSecretRules.length; i++) {
        const entry = raw.customSecretRules[i];
        if (!isPlainObject(entry)) {
          errors.push(`config.customSecretRules[${i}] must be an object.`);
          continue;
        }
        const { id, name, pattern, flags, severity } = entry;
        if (typeof id !== "string" || id.trim().length === 0) {
          errors.push(`config.customSecretRules[${i}].id must be a non-empty string.`);
          continue;
        }
        const normalizedId = id.startsWith("secret.") ? id : `secret.custom.${id}`;
        if (seenRuleIds.has(normalizedId)) {
          errors.push(`config.customSecretRules[${i}].id "${id}" is duplicated.`);
          continue;
        }
        if (typeof name !== "string" || name.trim().length === 0) {
          errors.push(`config.customSecretRules[${i}].name must be a non-empty string.`);
          continue;
        }
        if (typeof pattern !== "string" || !isSafeRegexPattern(pattern)) {
          errors.push(`config.customSecretRules[${i}].pattern is empty, too long, or unsafe (ReDoS risk).`);
          continue;
        }
        let finalFlags = "g";
        if (flags !== undefined) {
          if (typeof flags !== "string") {
            errors.push(`config.customSecretRules[${i}].flags must be a string.`);
            continue;
          }
          const invalidChars = [...flags].filter((ch) => !VALID_REGEX_FLAGS.has(ch));
          if (invalidChars.length > 0) {
            errors.push(
              `config.customSecretRules[${i}].flags contains unsupported flag(s): "${[...new Set(invalidChars)].join("")}". Allowed: g, i, m.`,
            );
            continue;
          }
          const uniqueFlags = [...new Set(flags)];
          if (!uniqueFlags.includes("g")) uniqueFlags.push("g");
          finalFlags = uniqueFlags.join("");
        }
        if (severity !== undefined && severity !== "critical" && severity !== "warning") {
          errors.push(`config.customSecretRules[${i}].severity must be "critical" or "warning".`);
          continue;
        }
        const resolvedSeverity: "critical" | "warning" =
          severity === "warning" ? "warning" : "critical";

        try {
          const compiled = new RegExp(pattern, finalFlags);
          seenRuleIds.add(normalizedId);
          compiledSecretRules.push({
            id: normalizedId,
            name,
            pattern: compiled,
            severity: resolvedSeverity,
          });
          validatedCustom.push({ id, name, pattern, flags: finalFlags, severity: resolvedSeverity });
        } catch (err) {
          errors.push(
            `config.customSecretRules[${i}].pattern is invalid regex: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
      config.customSecretRules = validatedCustom;
    } else {
      errors.push("config.customSecretRules must be an array.");
    }
  }

  return { config, compiledSecretRules, errors };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const s = await stat(filePath);
    return s.isFile();
  } catch {
    return false;
  }
}

export async function loadRepoDoctorConfig(
  root: string,
  explicitPath?: string,
): Promise<LoadedConfig> {
  let targetPath: string | null = null;

  if (explicitPath) {
    const resolved = path.resolve(explicitPath);
    if (!(await fileExists(resolved))) {
      return {
        path: resolved,
        config: {},
        compiledSecretRules: [],
        errors: [`Configuration file not found: ${resolved}`],
      };
    }
    targetPath = resolved;
  } else {
    for (const candidate of DEFAULT_CONFIG_FILENAMES) {
      const candidatePath = path.join(root, candidate);
      if (await fileExists(candidatePath)) {
        targetPath = candidatePath;
        break;
      }
    }
  }

  if (!targetPath) {
    return { path: null, config: {}, compiledSecretRules: [], errors: [] };
  }

  let targetStat;
  try {
    targetStat = await lstat(targetPath);
    if (targetStat.isSymbolicLink()) {
      return {
        path: targetPath,
        config: {},
        compiledSecretRules: [],
        errors: [`Refusing to load symlinked config file: ${targetPath}`],
      };
    }
  } catch (err) {
    return {
      path: targetPath,
      config: {},
      compiledSecretRules: [],
      errors: [`Failed to inspect config file: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  let rawText: string;
  try {
    rawText = await readFile(targetPath, "utf8");
  } catch (err) {
    return {
      path: targetPath,
      config: {},
      compiledSecretRules: [],
      errors: [`Failed to read config file: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    return {
      path: targetPath,
      config: {},
      compiledSecretRules: [],
      errors: [`Invalid JSON in config file: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  const validated = validateConfig(parsed);
  return {
    path: targetPath,
    config: validated.config,
    compiledSecretRules: validated.compiledSecretRules,
    errors: validated.errors,
  };
}

/**
 * Applies rule disable ("off") and severity override settings from config.
 * Matches exact diagnostic ID or its base prefix before ":" (e.g. "secret.aws-key").
 */
export function applyRuleOverrides(
  diagnostics: Diagnostic[],
  rules?: Record<string, RuleSetting>,
): Diagnostic[] {
  if (!rules || Object.keys(rules).length === 0) {
    return diagnostics;
  }

  const result: Diagnostic[] = [];
  for (const diagnostic of diagnostics) {
    const baseId = diagnostic.id.split(":")[0] ?? diagnostic.id;
    const setting = rules[diagnostic.id] ?? rules[baseId];

    if (setting === "off") {
      continue;
    }

    if (setting && diagnostic.severity !== "success") {
      result.push({
        ...diagnostic,
        severity: setting as Severity,
      });
      continue;
    }

    result.push(diagnostic);
  }

  return result;
}

const DEFAULT_CONFIG_TEMPLATE: RepoDoctorConfig = {
  lang: "en",
  maxFiles: 5000,
  maxFileSizeKb: 1024,
  includeTests: false,
  online: false,
  failOn: "warning",
  ignore: ["docs/**", "examples/**"],
  rules: {},
  customSecretRules: [],
};

export async function createDefaultConfigFile(root: string): Promise<{ created: boolean; path: string }> {
  const configPath = path.join(root, "repodoctor.config.json");
  if (await fileExists(configPath)) {
    return { created: false, path: configPath };
  }
  await writeFile(configPath, JSON.stringify(DEFAULT_CONFIG_TEMPLATE, null, 2) + "\n", "utf8");
  return { created: true, path: configPath };
}
