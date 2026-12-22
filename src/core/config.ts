import { readFile, stat, writeFile } from "node:fs/promises";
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeRegexPattern(pattern: string): boolean {
  // Basic ReDoS guard: reject excessively long patterns or trivially nested quantifiers
  if (pattern.length === 0 || pattern.length > 512) return false;
  if (/\([^)]*[+*][^)]*\)[+*]/.test(pattern)) return false;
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

  if (raw.maxFiles !== undefined) {
    if (typeof raw.maxFiles === "number" && Number.isInteger(raw.maxFiles) && raw.maxFiles > 0) {
      config.maxFiles = raw.maxFiles;
    } else {
      errors.push("config.maxFiles must be a positive integer.");
    }
  }

  if (raw.maxFileSizeKb !== undefined) {
    if (typeof raw.maxFileSizeKb === "number" && Number.isInteger(raw.maxFileSizeKb) && raw.maxFileSizeKb > 0) {
      config.maxFileSizeKb = raw.maxFileSizeKb;
    } else {
      errors.push("config.maxFileSizeKb must be a positive integer.");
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
      config.ignore = raw.ignore;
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
        if (typeof name !== "string" || name.trim().length === 0) {
          errors.push(`config.customSecretRules[${i}].name must be a non-empty string.`);
          continue;
        }
        if (typeof pattern !== "string" || !isSafeRegexPattern(pattern)) {
          errors.push(`config.customSecretRules[${i}].pattern is empty, too long, or unsafe.`);
          continue;
        }
        const safeFlags = typeof flags === "string" ? flags.replace(/[^gim]/g, "") : "g";
        const finalFlags = safeFlags.includes("g") ? safeFlags : `${safeFlags}g`;
        const resolvedSeverity: "critical" | "warning" =
          severity === "warning" ? "warning" : "critical";
        if (severity !== undefined && severity !== "critical" && severity !== "warning") {
          errors.push(`config.customSecretRules[${i}].severity must be "critical" or "warning".`);
          continue;
        }

        try {
          const compiled = new RegExp(pattern, finalFlags);
          compiledSecretRules.push({
            id: id.startsWith("secret.") ? id : `secret.custom.${id}`,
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
