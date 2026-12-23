export { scanProject, type ScanOptions, type ExtendedScanResult } from "./core/scanner.js";
export { computeHealthScore } from "./core/score.js";
export { EXIT_CODES, shouldFailScan, type ExitCode, type FailOnThreshold } from "./core/exit-codes.js";
export {
  loadRepoDoctorConfig,
  validateConfig,
  isSafeRegexPattern,
  applyRuleOverrides,
  createDefaultConfigFile,
  type RepoDoctorConfig,
  type RuleSetting,
  type RawCustomSecretRule,
  type LoadedConfig,
} from "./core/config.js";
export {
  redactSensitiveData,
  redactSensitiveText,
  redactDiagnostic,
  summarizePackageJson,
  maskToken,
} from "./core/redact.js";
export {
  loadIgnoreConfig,
  parseIgnoreContent,
  isDiagnosticIgnored,
  isPathFullyIgnored,
  createDefaultIgnoreFile,
  type IgnoreConfig,
  type IgnoreRule,
  type IgnoreSyntaxError,
} from "./core/ignore.js";
export {
  loadBaseline,
  saveBaseline,
  generateFingerprint,
  filterBaselineDiagnostics,
  type BaselineData,
  type BaselineEntry,
} from "./core/baseline.js";
export { runBenchmark, type BenchmarkOptions, type BenchmarkResult } from "./core/benchmark.js";
export { categoryOf, CATEGORY_ORDER, type DiagnosticCategoryLabel } from "./core/categories.js";
export {
  SUPPORTED_LOCALES,
  normalizeLocale,
  detectSystemLocale,
  resolveLocale,
  getMessages,
  translateDiagnostic,
  formatGuide,
  type SupportedLocale,
  type LocaleMessages,
} from "./core/i18n.js";
export { TOOL_VERSION } from "./core/version.js";
export { applyFixes, createUnifiedDiff, isPathSafe, isSymlinkSafe, type FixDiff, type FixOptions, type FixReport } from "./fixes.js";
export { generateHtmlReport } from "./output/html.js";
export { generateSarifReport } from "./output/sarif.js";
export { generateMarkdownReport } from "./output/markdown.js";
export { formatScan, renderScan, type ScanStyle } from "./output/terminal.js";
export {
  runOnlineSupplyChainAudit,
  extractCheckablePackages,
  type OnlineAuditOptions,
  type OnlineAuditResult,
  type OsvVulnerability,
  type LiveRegistryFinding,
} from "./detectors/online-audit.js";
export {
  scanGitStagedSecrets,
  scanGitHistorySecrets,
  type GitSecretScanResult,
  type GitHistorySecretFinding,
  type GitHistoryScanOptions,
} from "./detectors/git-secrets.js";
export type {
  Diagnostic,
  DiagnosticConfidence,
  DiagnosticLocation,
  HealthGrade,
  HealthScore,
  PackageJsonData,
  PackageJsonResult,
  PackageJsonSummary,
  PackageManager,
  PackageManagerDetection,
  ProjectFacts,
  ScanCoverage,
  ScanResult,
  ScoreBreakdown,
  Severity,
  SkippedReasons,
} from "./core/types.js";
