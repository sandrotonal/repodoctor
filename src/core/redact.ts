import type { Diagnostic, PackageJsonData, PackageJsonSummary, ScanResult } from "./types.js";

export function maskToken(secret: string): string {
  if (!secret || secret.length <= 8) {
    return "****";
  }
  return `${secret.slice(0, 4)}****${secret.slice(-3)}`;
}

// High-confidence patterns redacted whenever text leaves the scanner (diagnostics, scripts, URLs, reports)
const INLINE_REDACTION_PATTERNS: RegExp[] = [
  // AWS access keys (long-term & temporary STS)
  /\b((?:AKIA|ABIA|ACCA|ASIA)[0-9A-Z]{16})\b/g,
  // OpenAI / Anthropic
  /\b(sk-ant-api03-[a-zA-Z0-9_-]{20,})\b/g,
  /\b(sk-proj-[a-zA-Z0-9_-]{16,}|sk-[a-zA-Z0-9]{20,})\b/g,
  // Google AI / GCP API key
  /\b(AIzaSy[a-zA-Z0-9_-]{25,40})\b/g,
  // HuggingFace
  /\b(hf_[a-zA-Z0-9]{20,})\b/g,
  // GitHub tokens
  /\b(gh[pousr]_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{22,100})\b/g,
  // GitLab PAT / runner / deploy tokens
  /\b(glpat-[a-zA-Z0-9_-]{20,}|glcbt-[a-zA-Z0-9_-]{20,}|gldt-[a-zA-Z0-9_-]{20,})\b/g,
  // npm / PyPI / Docker Hub tokens
  /\b(npm_[a-zA-Z0-9]{24,})\b/g,
  /\b(pypi-[a-zA-Z0-9_-]{32,})\b/g,
  /\b(dckr_pat_[a-zA-Z0-9_-]{20,})\b/g,
  // Stripe
  /\b([sr]k_live_[0-9a-zA-Z]{20,}|whsec_[0-9a-zA-Z]{24,})\b/g,
  // Slack
  /\b(xox[baprs]-[0-9a-zA-Z-]{10,80})\b/g,
  // SendGrid
  /\b(SG\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,})\b/g,
  // Twilio
  /\b(SK[0-9a-fA-F]{32})\b/g,
  // Discord bot token
  /\b([MN][A-Za-z\d]{23,}\.[\w-]{6}\.[\w-]{27,})\b/g,
  // Telegram bot token
  /\b(\d{8,10}:[a-zA-Z0-9_-]{32,38})\b/g,
  // JWT
  /\b(eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]{10,})\b/g,
];

const URL_CREDENTIAL_PATTERN = /\b([a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^/\s:@]+):([^@\s/]+)@/g;
const QUERY_SECRET_PATTERN =
  /([?&](?:api[_-]?key|apikey|token|access[_-]?token|auth|secret|password|passwd|key|sig|signature)=)([^&#\s"']+)/gi;
const BEARER_PATTERN = /(Bearer\s+|Basic\s+)([A-Za-z0-9._~+/=-]{8,})/gi;
const ASSIGNED_SECRET_PATTERN =
  /(\b(?:PASSWORD|PASSWD|SECRET|API_KEY|APIKEY|ACCESS_TOKEN|AUTH_TOKEN|PRIVATE_KEY|CLIENT_SECRET|AWS_SECRET_ACCESS_KEY|TOKEN)\s*[=:]\s*["']?)([^"'\s,;}{]{4,})/gi;
const PRIVATE_KEY_BLOCK_PATTERN =
  /(-----BEGIN (?:RSA|OPENSSH|DSA|EC|PGP|ENCRYPTED)?\s*PRIVATE KEY-----)[\s\S]*?(-----END (?:RSA|OPENSSH|DSA|EC|PGP|ENCRYPTED)?\s*PRIVATE KEY-----)/g;

/**
 * Redacts credentials, tokens, passwords, URL auth info, private key bodies,
 * and sensitive query parameters from any text before exporting or displaying.
 */
export function redactSensitiveText(input: string): string {
  if (!input) return input;
  let out = input;

  // Strip private key body contents if ever present
  out = out.replace(PRIVATE_KEY_BLOCK_PATTERN, "$1 [REDACTED] $2");

  // Mask URL user:password@host
  out = out.replace(URL_CREDENTIAL_PATTERN, "$1:****@");

  // Mask sensitive query string params
  out = out.replace(QUERY_SECRET_PATTERN, "$1****");

  // Mask Authorization Bearer/Basic tokens
  out = out.replace(BEARER_PATTERN, "$1****");

  // Mask explicit KEY=value assignments
  out = out.replace(ASSIGNED_SECRET_PATTERN, (_m, prefix: string, val: string) => {
    if (/^\$|\{\{|process\.env\.|REDACTED|\*{4}/i.test(val)) {
      return `${prefix}${val}`;
    }
    return `${prefix}${maskToken(val)}`;
  });

  // Mask known token formats anywhere inline
  for (const pattern of INLINE_REDACTION_PATTERNS) {
    const regex = new RegExp(pattern.source, pattern.flags);
    out = out.replace(regex, (match: string) => maskToken(match));
  }

  return out;
}

/**
 * Strips raw package.json contents into a safe summary suitable for exports and reports.
 * Script commands, dependency URLs, and arbitrary custom fields are NEVER retained.
 */
export function summarizePackageJson(pkg: PackageJsonData | null): PackageJsonSummary | undefined {
  if (!pkg) return undefined;
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? Object.keys(pkg.scripts) : [];
  const dependencyCount = pkg.dependencies && typeof pkg.dependencies === "object" ? Object.keys(pkg.dependencies).length : 0;
  const devDependencyCount =
    pkg.devDependencies && typeof pkg.devDependencies === "object" ? Object.keys(pkg.devDependencies).length : 0;

  return {
    ...(typeof pkg.name === "string" ? { name: redactSensitiveText(pkg.name) } : {}),
    ...(typeof pkg.version === "string" ? { version: pkg.version } : {}),
    scripts,
    dependencyCount,
    devDependencyCount,
    ...(typeof pkg.license === "string" ? { license: pkg.license } : {}),
    ...(typeof pkg.engines?.node === "string" ? { enginesNode: pkg.engines.node } : {}),
    ...(typeof pkg.packageManager === "string" ? { packageManager: pkg.packageManager } : {}),
  };
}

/**
 * Produces a redacted copy of a diagnostic safe for JSON/HTML/Markdown/SARIF export.
 */
export function redactDiagnostic(diagnostic: Diagnostic): Diagnostic {
  return {
    ...diagnostic,
    title: redactSensitiveText(diagnostic.title),
    ...(diagnostic.message !== undefined ? { message: redactSensitiveText(diagnostic.message) } : {}),
    ...(diagnostic.recommendation !== undefined
      ? { recommendation: redactSensitiveText(diagnostic.recommendation) }
      : {}),
  };
}

/**
 * Recursively redacts a ScanResult and strictly strips raw `packageJson.content`
 * so no secrets from package.json can ever leak into exported reports.
 */
export function redactSensitiveData(result: ScanResult): ScanResult {
  const safeSummary =
    result.packageJson.summary ?? summarizePackageJson(result.packageJson.content ?? null);

  return {
    ...result,
    packageJson: {
      exists: result.packageJson.exists,
      parseError: result.packageJson.parseError ? redactSensitiveText(result.packageJson.parseError) : null,
      ...(safeSummary ? { summary: safeSummary } : {}),
    },
    diagnostics: result.diagnostics.map((d) => redactDiagnostic(d)),
  };
}
