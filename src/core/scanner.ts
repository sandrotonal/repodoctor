import { resolve } from "node:path";
import type { Diagnostic, PackageJsonResult, PackageManagerDetection, ProjectFacts, ScanCoverage, ScanResult } from "./types.js";
import type { NpmLockResult } from "../detectors/lock-file.js";
import type { EnvState } from "../detectors/env.js";
import type { GitState } from "../detectors/git.js";
import type { PortSource } from "../detectors/ports.js";
import type { ImportScan } from "../detectors/imports.js";
import type { SecurityScan } from "../detectors/secrets.js";
import type { ConfigsState } from "../detectors/configs.js";
import type { FrameworkScanResult } from "../detectors/frameworks.js";
import type { WorkspaceScanResult } from "../detectors/workspaces.js";
import type { PackageSupplyChainResult } from "../detectors/packages.js";
import type { CiScanResult } from "../detectors/ci.js";
import type { OnlineAuditOptions, OnlineAuditResult } from "../detectors/online-audit.js";
import type { GitSecretScanResult } from "../detectors/git-secrets.js";
import { detectPackageManager } from "../detectors/package-manager.js";
import { readPackageJson } from "../detectors/package-json.js";
import { detectProjectFiles, directoryExists } from "../detectors/project.js";
import { readNpmLock } from "../detectors/lock-file.js";
import { readEnvState } from "../detectors/env.js";
import { readGitState } from "../detectors/git.js";
import { detectPorts } from "../detectors/ports.js";
import { collectImportsFromText } from "../detectors/imports.js";
import { scanDangerousScripts, scanSecretsFromText } from "../detectors/secrets.js";
import { detectConfigs } from "../detectors/configs.js";
import { detectFrameworks } from "../detectors/frameworks.js";
import { detectWorkspaces } from "../detectors/workspaces.js";
import { checkPackageSupplyChain } from "../detectors/packages.js";
import { detectCiWorkflows } from "../detectors/ci.js";
import { runOnlineSupplyChainAudit } from "../detectors/online-audit.js";
import { scanGitHistorySecrets, scanGitStagedSecrets } from "../detectors/git-secrets.js";
import { checkNodeProject } from "../checks/node.js";
import { checkNodeVersion } from "../checks/node-version.js";
import { checkPackageJson } from "../checks/package-json.js";
import { checkDependencies } from "../checks/dependencies.js";
import { checkEnv } from "../checks/env.js";
import { checkGit } from "../checks/git.js";
import { checkPortConflicts } from "../checks/port-conflict.js";
import { checkDependencyUsage } from "../checks/dependency-usage.js";
import { checkSecurity } from "../checks/security.js";
import { checkConfigs } from "../checks/configs.js";
import { checkFrameworks } from "../checks/frameworks.js";
import { checkWorkspaces } from "../checks/workspaces.js";
import { checkPackages } from "../checks/packages.js";
import { checkCi } from "../checks/ci.js";
import { checkOnlineAudit } from "../checks/online-audit.js";
import { computeHealthScore } from "./score.js";
import type { IgnoreConfig } from "./ignore.js";
import { isDiagnosticIgnored, loadIgnoreConfig, parseIgnoreContent } from "./ignore.js";
import type { BaselineData } from "./baseline.js";
import { filterBaselineDiagnostics, generateFingerprint } from "./baseline.js";
import { applyRuleOverrides, loadRepoDoctorConfig, type RepoDoctorConfig } from "./config.js";
import { walkAndReadFiles } from "./file-walker.js";
import { resolveLocale, type SupportedLocale } from "./i18n.js";
import { redactDiagnostic, redactSensitiveText, summarizePackageJson } from "./redact.js";

export interface ScanOptions {
  onProgress?: (label: string) => void;
  lang?: SupportedLocale;
  configFile?: string;
  ignoreConfig?: IgnoreConfig;
  ignoreFile?: string;
  baseline?: BaselineData | null;
  newOnly?: boolean;
  maxFiles?: number;
  maxFileSize?: number;
  includeTests?: boolean;
  online?: boolean;
  onlineOptions?: OnlineAuditOptions;
  staged?: boolean;
  history?: boolean;
  historyDepth?: number;
}

export interface ExtendedScanResult extends ScanResult {
  config?: RepoDoctorConfig;
}

function mergeIgnoreConfigs(base: IgnoreConfig, extraPatterns?: string[]): IgnoreConfig {
  if (!extraPatterns || extraPatterns.length === 0) {
    return base;
  }
  const extra = parseIgnoreContent(extraPatterns.join("\n"));
  return {
    rules: [...base.rules, ...extra.rules],
    syntaxErrors: [...base.syntaxErrors, ...extra.syntaxErrors],
  };
}

export async function scanProject(root: string, options: ScanOptions = {}): Promise<ExtendedScanResult> {
  const startTime = performance.now();
  const absoluteRoot = resolve(root);
  const { onProgress } = options;

  if (!(await directoryExists(absoluteRoot))) {
    const diagnostics: Diagnostic[] = [
      {
        id: "project.directory-missing",
        severity: "critical",
        title: "Project directory not found",
        message: `Directory does not exist: ${absoluteRoot}`,
        recommendation: "Check the path and run RepoDoctor again.",
      },
    ];
    return {
      root: absoluteRoot,
      projectDetected: false,
      packageJsonExists: false,
      gitRepo: false,
      nodeModulesInstalled: false,
      envFileExists: false,
      envExampleExists: false,
      envFiles: [],
      packageManager: { manager: null, lockFiles: [], ambiguous: false },
      packageJson: { exists: false, parseError: null },
      diagnostics,
      health: computeHealthScore(diagnostics),
    };
  }

  // Load config & ignore early so single-pass walker skips ignored paths before disk reads
  const [loadedConfig, rawIgnoreConfig, files, packageManager, packageJson, envState] = await Promise.all([
    loadRepoDoctorConfig(absoluteRoot, options.configFile),
    options.ignoreConfig
      ? Promise.resolve(options.ignoreConfig)
      : loadIgnoreConfig(options.ignoreFile ? resolve(options.ignoreFile) : absoluteRoot),
    track(detectProjectFiles(absoluteRoot), "Detecting project structure", onProgress),
    track(detectPackageManager(absoluteRoot), "Detecting package manager", onProgress),
    track(readPackageJson(absoluteRoot), "Reading package.json", onProgress),
    track(readEnvState(absoluteRoot), "Checking environment variables", onProgress),
  ]);

  const packageJsonData = packageJson.content ?? null;
  const ignoreConfig = mergeIgnoreConfigs(rawIgnoreConfig, loadedConfig.config.ignore);
  const effectiveMaxFiles = options.maxFiles ?? loadedConfig.config.maxFiles;
  const effectiveMaxFileSize =
    options.maxFileSize ??
    (loadedConfig.config.maxFileSizeKb ? loadedConfig.config.maxFileSizeKb * 1024 : undefined);
  const effectiveIncludeTests = options.includeTests ?? loadedConfig.config.includeTests ?? false;
  const effectiveOnline = options.online ?? loadedConfig.config.online ?? false;
  const effectiveLocale = resolveLocale(options.lang, loadedConfig.config.lang);

  // Single-pass repository traversal for both AST import analysis and secret scanning
  const imports: ImportScan = {
    packagesUsed: new Set<string>(),
    packagesImported: new Set<string>(),
  };
  const secretFindings: SecurityScan["secretFindings"] = [];
  const dangerousScripts = scanDangerousScripts(packageJsonData);

  const walkStats = await track(
    walkAndReadFiles(
      absoluteRoot,
      {
        maxFiles: effectiveMaxFiles,
        maxFileSize: effectiveMaxFileSize,
        includeTests: effectiveIncludeTests,
        ignoreConfig,
      },
      (entry) => {
        if (entry.isSource) {
          collectImportsFromText(entry.text, entry.fullPath, imports);
        }
        if (entry.isSecretTarget) {
          secretFindings.push(...scanSecretsFromText(entry.text, entry.relPath, loadedConfig.compiledSecretRules));
        }
      },
    ),
    "Scanning source imports and secrets",
    onProgress,
  );

  const security: SecurityScan = {
    secretFindings,
    dangerousScripts,
    filesDiscovered: walkStats.filesDiscovered,
    filesScanned: walkStats.filesScanned,
    filesSkipped: walkStats.filesSkipped,
    bytesScanned: walkStats.bytesScanned,
    peakMemoryMb: walkStats.peakMemoryMb,
    scanLimitReached: walkStats.scanLimitReached,
    skippedReasons: walkStats.skippedReasons,
  };

  const [npmLock, git, ports, configs, frameworks, workspaces, ci] = await Promise.all([
    packageManager.manager === "npm"
      ? track(readNpmLock(absoluteRoot), "Reading npm lock file", onProgress)
      : Promise.resolve(null),
    files.gitRepo ? track(readGitState(absoluteRoot), "Inspecting git state", onProgress) : Promise.resolve(null),
    track(detectPorts(absoluteRoot, packageJsonData), "Checking configured ports", onProgress),
    track(detectConfigs(absoluteRoot), "Checking TypeScript and tooling configs", onProgress),
    track(detectFrameworks(absoluteRoot, packageJsonData), "Analyzing web frameworks", onProgress),
    track(detectWorkspaces(absoluteRoot, packageJsonData), "Scanning monorepo workspaces", onProgress),
    track(detectCiWorkflows(absoluteRoot), "Scanning CI/CD workflows", onProgress),
  ]);

  const packages = checkPackageSupplyChain(packageJsonData);

  const [onlineAudit, stagedScan, historyScan] = await Promise.all([
    effectiveOnline
      ? track(
          runOnlineSupplyChainAudit(packageJsonData, options.onlineOptions),
          "Auditing dependencies online (OSV.dev & npm)",
          onProgress,
        )
      : Promise.resolve(null),
    options.staged && files.gitRepo
      ? track(
          scanGitStagedSecrets(absoluteRoot, loadedConfig.compiledSecretRules),
          "Scanning staged git changes for secrets",
          onProgress,
        )
      : Promise.resolve(null),
    options.history && files.gitRepo
      ? track(
          scanGitHistorySecrets(absoluteRoot, {
            maxCommits: options.historyDepth ?? 100,
            extraRules: loadedConfig.compiledSecretRules,
          }),
          "Scanning git history for leaked secrets",
          onProgress,
        )
      : Promise.resolve(null),
  ]);

  onProgress?.("Evaluating diagnostics");
  let diagnostics = await buildDiagnostics({
    root: absoluteRoot,
    files,
    packageManager,
    packageJson,
    npmLock,
    envState,
    git,
    ports,
    imports,
    security,
    configs,
    frameworks,
    workspaces,
    packages,
    ci,
    onlineAudit,
    stagedScan,
    historyScan,
  });

  if (walkStats.scanLimitReached) {
    diagnostics.push({
      id: "scan.limit-reached",
      severity: "warning",
      title: "Scan file limit reached",
      message: `Stopped scanning after reaching the limit (${effectiveMaxFiles ?? 5000} files). ${walkStats.skippedReasons.scanLimit} additional file(s) were skipped.`,
      recommendation: "Increase --max-files or add exclusions to .repodoctorignore for full coverage.",
      category: "reliability",
      confidence: "high",
    });
  }

  for (const cfgErr of loadedConfig.errors) {
    diagnostics.push({
      id: "config.invalid",
      severity: "warning",
      title: "Configuration validation error",
      message: cfgErr,
      recommendation: `Review ${loadedConfig.path ?? "repodoctor.config.json"} to fix the configuration issue.`,
      category: "reliability",
      confidence: "high",
    });
  }

  // 1. Apply .repodoctorignore (and config ignore patterns)
  if (ignoreConfig.rules.length > 0) {
    diagnostics = diagnostics.filter((d) => {
      const filePath = d.location?.file ?? "";
      return !isDiagnosticIgnored(ignoreConfig, filePath, d.id);
    });
  }

  if (ignoreConfig.syntaxErrors && ignoreConfig.syntaxErrors.length > 0) {
    for (const err of ignoreConfig.syntaxErrors) {
      diagnostics.push({
        id: "ignore.syntax-error",
        severity: "warning",
        title: `Syntax error in .repodoctorignore (line ${err.line})`,
        message: `${err.error}: "${err.raw}".`,
        recommendation: "Ensure each rule uses '<rule-id>:<file-pattern>' or a valid glob pattern.",
        category: "reliability",
      });
    }
  }

  // 2. Apply rule disable / severity overrides from config
  diagnostics = applyRuleOverrides(diagnostics, loadedConfig.config.rules);

  // 3. Assign deterministic fingerprints
  for (const d of diagnostics) {
    if (!d.fingerprint) {
      d.fingerprint = generateFingerprint(d);
    }
  }

  // 4. Apply baseline if present
  if (options.baseline) {
    const { newFindings, baselineMatchedCount, staleFindings } = filterBaselineDiagnostics(diagnostics, options.baseline);
    if (options.newOnly) {
      diagnostics = newFindings;
    }
    if (baselineMatchedCount > 0) {
      diagnostics.push({
        id: "baseline.suppressed",
        severity: "info",
        title: "Baseline active",
        message: `${baselineMatchedCount} known baseline issue(s) suppressed.`,
        category: "reliability",
      });
    }
    if (staleFindings && staleFindings.length > 0) {
      diagnostics.push({
        id: "baseline.stale",
        severity: "info",
        title: "Stale baseline findings detected",
        message: `${staleFindings.length} issue(s) recorded in baseline are no longer present in repository.`,
        recommendation: "Run 'repodoctor --baseline <file> --update-baseline' to refresh the baseline snapshot.",
        category: "reliability",
      });
    }
  }

  const redactedDiagnostics = diagnostics.map((d) => {
    const isSecurity =
      d.category === "security" ||
      d.id.startsWith("secret") ||
      d.id.startsWith("security") ||
      d.id.startsWith("supply-chain") ||
      d.id.startsWith("git.staged-secret") ||
      d.id.startsWith("git.history-secret");
    return redactDiagnostic({
      ...d,
      category: d.category ?? (isSecurity ? "security" : "reliability"),
      confidence: d.confidence ?? (d.suppressed ? "suppressed" : "high"),
      fingerprint: d.fingerprint ?? generateFingerprint(d),
    });
  });
  const health = computeHealthScore(redactedDiagnostics);
  const durationMs = Math.round(performance.now() - startTime);
  const coverage: ScanCoverage = {
    filesDiscovered: security.filesDiscovered,
    filesScanned: security.filesScanned,
    filesSkipped: security.filesSkipped,
    bytesScanned: security.bytesScanned,
    peakMemoryMb: security.peakMemoryMb,
    scanLimitReached: security.scanLimitReached,
    durationMs,
    skippedReasons: security.skippedReasons,
  };

  const safeSummary = summarizePackageJson(packageJsonData);

  return {
    root: absoluteRoot,
    ...files,
    packageManager,
    packageJson: {
      exists: packageJson.exists,
      parseError: packageJson.parseError ? redactSensitiveText(packageJson.parseError) : null,
      ...(safeSummary ? { summary: safeSummary } : {}),
    },
    diagnostics: redactedDiagnostics,
    health,
    coverage,
    locale: effectiveLocale,
    ...(loadedConfig.path ? { config: loadedConfig.config } : {}),
  };
}

interface BuildContext {
  root: string;
  files: ProjectFacts;
  packageManager: PackageManagerDetection;
  packageJson: PackageJsonResult;
  npmLock: NpmLockResult | null;
  envState: EnvState;
  git: GitState | null;
  ports: PortSource[];
  imports: ImportScan;
  security: SecurityScan;
  configs: ConfigsState;
  frameworks: FrameworkScanResult;
  workspaces: WorkspaceScanResult;
  packages: PackageSupplyChainResult;
  ci: CiScanResult;
  onlineAudit: OnlineAuditResult | null;
  stagedScan: GitSecretScanResult | null;
  historyScan: GitSecretScanResult | null;
}

async function track<T>(promise: Promise<T>, label: string, onProgress?: (label: string) => void): Promise<T> {
  const value = await promise;
  onProgress?.(label);
  return value;
}

function gitSecretScanToDiagnostics(scan: GitSecretScanResult | null): Diagnostic[] {
  if (!scan) return [];
  const diagnostics: Diagnostic[] = [];

  if (scan.error) {
    diagnostics.push({
      id: `git.${scan.mode}-scan-error`,
      severity: "info",
      title: `Git ${scan.mode} secret scan unavailable`,
      message: scan.error,
      category: "reliability",
    });
    return diagnostics;
  }

  for (const finding of scan.findings) {
    const scopeLabel = scan.mode === "history" ? `commit ${finding.commitHash}` : "staged changes";
    diagnostics.push({
      id: `git.${scan.mode}-secret:${finding.ruleId}:${finding.file}:${finding.line}`,
      severity: finding.severity,
      title: `Leaked ${finding.ruleName} in git ${scopeLabel}`,
      message: `Found in ${finding.file}:${finding.line} (${finding.maskedMatch})`,
      recommendation:
        scan.mode === "history"
          ? "Revoke and rotate this credential immediately, then remove it from git history."
          : "Remove the secret before committing and store it in an ignored .env file.",
      category: "security",
      confidence: finding.confidence,
      location: {
        file: finding.file,
        line: finding.line,
        column: finding.column,
      },
    });
  }

  if (scan.findings.length === 0) {
    diagnostics.push({
      id: `git.${scan.mode}-clean`,
      severity: "success",
      title:
        scan.mode === "history"
          ? `No leaked secrets found across ${scan.commitsScanned ?? 0} recent git commit(s)`
          : "No secrets detected in staged git changes",
      category: "security",
    });
  }

  return diagnostics;
}

async function buildDiagnostics(ctx: BuildContext): Promise<Diagnostic[]> {
  const {
    root,
    files,
    packageManager,
    packageJson,
    npmLock,
    envState,
    git,
    ports,
    imports,
    security,
    configs,
    frameworks,
    workspaces,
    packages,
    ci,
    onlineAudit,
    stagedScan,
    historyScan,
  } = ctx;

  const diagnostics: Diagnostic[] = [
    {
      id: "project.directory",
      severity: "success",
      title: "Project directory detected",
      message: root,
    },
  ];

  if (!files.projectDetected) {
    diagnostics.push({
      id: "project.not-detected",
      severity: "warning",
      title: "No project detected",
      message: "No known project files were found in this directory.",
    });
    return diagnostics;
  }

  if (files.packageJsonExists) {
    diagnostics.push({ id: "project.package-json", severity: "success", title: "package.json detected" });
  }

  if (files.gitRepo) {
    diagnostics.push({ id: "project.git", severity: "success", title: "Git repository detected" });
  }

  if (packageManager.ambiguous) {
    diagnostics.push({
      id: "package-manager.ambiguous",
      severity: "warning",
      title: "Multiple package managers detected",
      message: `Found: ${packageManager.lockFiles.join(", ")}`,
      recommendation: "Keep only the lock file belonging to the package manager used by this project.",
    });
  } else if (packageManager.manager) {
    diagnostics.push({
      id: "project.package-manager",
      severity: "success",
      title: `${packageManager.manager} detected`,
      message: `Lock file: ${packageManager.lockFiles[0]}`,
    });
  }

  if (files.nodeModulesInstalled) {
    diagnostics.push({ id: "project.node-modules", severity: "success", title: "node_modules detected" });
  }

  if (files.envFileExists) {
    diagnostics.push({ id: "project.env", severity: "success", title: ".env detected" });
  }

  if (files.envExampleExists) {
    diagnostics.push({ id: "project.env-example", severity: "success", title: ".env.example detected" });
  }

  const pkgData = packageJson.content ?? null;
  diagnostics.push(...checkNodeProject(files.packageJsonExists));
  diagnostics.push(...checkPackageJson(pkgData, packageJson.parseError, packageManager));
  diagnostics.push(...checkNodeVersion(process.version, pkgData));
  diagnostics.push(
    ...checkDependencies({
      data: pkgData,
      nodeModulesInstalled: files.nodeModulesInstalled,
      packageManager,
      npmLock,
    }),
  );
  diagnostics.push(...checkEnv(envState));
  diagnostics.push(...checkGit(git, files.gitRepo));
  diagnostics.push(...(await checkPortConflicts(ports)));
  diagnostics.push(...checkDependencyUsage({ data: pkgData, imports }));
  diagnostics.push(...checkSecurity(security));
  diagnostics.push(...checkConfigs(configs));
  diagnostics.push(...checkFrameworks(frameworks));
  diagnostics.push(...checkWorkspaces(workspaces));
  diagnostics.push(...checkPackages(packages));
  diagnostics.push(...checkCi(ci));
  diagnostics.push(...checkOnlineAudit(onlineAudit));
  diagnostics.push(...gitSecretScanToDiagnostics(stagedScan));
  diagnostics.push(...gitSecretScanToDiagnostics(historyScan));

  return diagnostics;
}
