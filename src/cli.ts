import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Command } from "commander";
import chalk from "chalk";
import { TOOL_VERSION } from "./core/version.js";
import { scanProject, type ScanOptions } from "./core/scanner.js";
import { renderScan, type ScanStyle } from "./output/terminal.js";
import { renderJson } from "./output/json.js";
import { generateHtmlReport } from "./output/html.js";
import { generateSarifReport } from "./output/sarif.js";
import { generateMarkdownReport } from "./output/markdown.js";
import { applyFixes } from "./fixes.js";
import type { ScanAnimationHandle } from "./output/animate.js";
import { createScanAnimation } from "./output/animate.js";
import { loadBaseline, saveBaseline } from "./core/baseline.js";
import { EXIT_CODES, shouldFailScan, type FailOnThreshold } from "./core/exit-codes.js";
import {
  formatGuide,
  getMessages,
  normalizeLocale,
  resolveLocale,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "./core/i18n.js";

const version = TOOL_VERSION;

interface CliOptions {
  json: boolean;
  ci: boolean;
  fix: boolean;
  dryRun?: boolean;
  backup?: boolean;
  style?: string;
  lang?: string;
  html?: string;
  sarif?: string;
  markdown?: string;
  config?: string;
  ignoreFile?: string;
  baseline?: string;
  updateBaseline?: boolean;
  newOnly?: boolean;
  maxFiles?: string;
  maxFileSize?: string;
  includeTests?: boolean;
  online?: boolean;
  offline?: boolean;
  staged?: boolean;
  history?: boolean;
  historyDepth?: string;
  failOn?: string;
  strict?: boolean;
}

function parsePositiveIntOption(value: string | undefined, flagName: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value.trim())) {
    console.error(chalk.red(`Invalid ${flagName} value: "${value}". Must be a positive integer.`));
    return null;
  }
  const parsed = Number.parseInt(value.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    console.error(chalk.red(`Invalid ${flagName} value: "${value}". Must be a positive integer.`));
    return null;
  }
  return parsed;
}

export function run(argv: string[] = process.argv): void {
  const program = new Command();

  program
    .name("repodoctor")
    .description("Diagnose your project before you waste time debugging it.")
    .version(version, "-v, --version", "output the current version")
    .argument("[dir]", "project directory to analyze", process.cwd())
    .option("--json", "output the scan result as JSON")
    .option("--ci", "machine-readable mode; exits non-zero on warnings or worse")
    .option("--fix", "attempt safe automatic fixes for the issues found")
    .option("--dry-run", "preview fixes as unified diffs without modifying files")
    .option("--backup", "create .repodoctor.bak backup files before applying fixes")
    .option("--style <mode>", "output style: plain, panel or auto (default: auto)")
    .option("--lang <code>", "output language: en, tr, or de (default: auto from config/env)")
    .option("--html <file>", "export interactive HTML report to file")
    .option("--sarif <file>", "export SARIF 2.1.0 report for GitHub Code Scanning")
    .option("--markdown <file>", "export GitHub Flavored Markdown summary to file")
    .option("--config <file>", "path to RepoDoctor config file (default: repodoctor.config.json)")
    .option("--ignore-file <file>", "path to custom ignore file (default: .repodoctorignore)")
    .option("--baseline <file>", "path to baseline file to suppress existing findings")
    .option("--update-baseline", "generate or update baseline file from current scan")
    .option("--new-only", "report only new findings not recorded in baseline")
    .option("--max-files <number>", "maximum number of files to scan (default: 5000)")
    .option("--max-file-size <kb>", "maximum file size to scan in KB (default: 1024)")
    .option("--include-tests", "include test and fixture directories in secret scanning")
    .option("--online", "enable live CVE and registry metadata audit (OSV.dev & npm)")
    .option("--offline", "force offline mode and skip live registry checks")
    .option("--staged", "scan staged git changes for leaked secrets")
    .option("--history", "scan recent git commit history for leaked secrets")
    .option("--history-depth <number>", "number of recent git commits to scan with --history (default: 100)")
    .option("--fail-on <severity>", "fail threshold: critical, warning, or info")
    .option("--strict", "strict mode; exits non-zero on any warnings or critical findings")
    .action(async (dir: string, options: CliOptions) => {
      try {
        if (options.failOn && !["critical", "warning", "info"].includes(options.failOn.toLowerCase())) {
          console.error(
            chalk.red(`Invalid --fail-on value: "${options.failOn}". Allowed values: critical, warning, info`),
          );
          process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
          return;
        }

        if (options.lang && !normalizeLocale(options.lang)) {
          console.error(
            chalk.red(`Invalid --lang value: "${options.lang}". Allowed values: ${SUPPORTED_LOCALES.join(", ")}`),
          );
          process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
          return;
        }
        const explicitLang: SupportedLocale | undefined = options.lang
          ? (normalizeLocale(options.lang) ?? undefined)
          : undefined;

        const style = resolveStyle(options.style);

        const baselinePath = options.baseline ? resolve(process.cwd(), options.baseline) : null;
        let baselineData = null;
        if (baselinePath && !options.updateBaseline) {
          baselineData = await loadBaseline(baselinePath);
        }

        const maxFiles = parsePositiveIntOption(options.maxFiles, "--max-files");
        if (maxFiles === null) {
          process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
          return;
        }
        const maxFileSizeKb = parsePositiveIntOption(options.maxFileSize, "--max-file-size");
        if (maxFileSizeKb === null) {
          process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
          return;
        }
        const historyDepth = parsePositiveIntOption(options.historyDepth, "--history-depth");
        if (historyDepth === null) {
          process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
          return;
        }
        const maxFileSize = maxFileSizeKb !== undefined ? maxFileSizeKb * 1024 : undefined;
        const online = options.offline ? false : options.online ? true : undefined;

        const scanOpts: Omit<ScanOptions, "onProgress"> = {
          lang: explicitLang,
          configFile: options.config,
          ignoreFile: options.ignoreFile,
          baseline: baselineData,
          newOnly: options.newOnly || (options.ci && !!baselineData),
          maxFiles,
          maxFileSize,
          includeTests: options.includeTests,
          online,
          staged: options.staged,
          history: options.history,
          historyDepth,
        };

        let result;
        try {
          result = await scanWithAnimation(dir, style, scanOpts);
        } catch (scanErr) {
          console.error(chalk.red("Unable to analyze the project directory:"), scanErr instanceof Error ? scanErr.message : String(scanErr));
          process.exitCode = EXIT_CODES.SCAN_ABORTED_IO;
          return;
        }

        const missingDirDiag = result.diagnostics.find((d) => d.id === "project.directory-missing");
        if (missingDirDiag) {
          console.error(chalk.red("Unable to analyze the project directory:"), missingDirDiag.message ?? "Directory does not exist");
          process.exitCode = EXIT_CODES.SCAN_ABORTED_IO;
          return;
        }

        if (baselinePath && options.updateBaseline) {
          await saveBaseline(baselinePath, result.diagnostics);
          console.error(chalk.green(`Baseline snapshot saved to: ${baselinePath}`));
        }

        if (options.fix) {
          const { applied, diffs } = await applyFixes(result.root, result.diagnostics, {
            dryRun: options.dryRun,
            backup: options.backup,
          });
          if (options.dryRun) {
            if (applied.length > 0) {
              console.error(chalk.cyan(`[DRY-RUN] ${applied.length} fix(es) available (no files modified):`));
              for (const diffItem of diffs) {
                console.error(chalk.yellow(`\n--- Unified Diff: ${diffItem.file} ---`));
                console.error(diffItem.diff);
              }
            } else {
              console.error(chalk.dim("[DRY-RUN] No automatic fixes available for current findings."));
            }
          } else {
            if (applied.length > 0) {
              console.error(chalk.green(`Applied ${applied.length} fix(es): ${applied.join("; ")}`));
              result = await scanWithAnimation(dir, style, scanOpts);
            }
          }
        }

        let exportFailed = false;

        if (options.html) {
          try {
            const htmlContent = generateHtmlReport(result, explicitLang);
            const outputPath = resolve(process.cwd(), options.html);
            await writeFile(outputPath, htmlContent, "utf8");
            console.error(chalk.green(`HTML report saved to: ${outputPath}`));
          } catch (err) {
            console.error(chalk.red(`Failed to export HTML report: ${err instanceof Error ? err.message : String(err)}`));
            exportFailed = true;
          }
        }

        if (options.sarif) {
          try {
            const sarifContent = generateSarifReport(result, version);
            const outputPath = resolve(process.cwd(), options.sarif);
            await writeFile(outputPath, sarifContent, "utf8");
            console.error(chalk.green(`SARIF report saved to: ${outputPath}`));
          } catch (err) {
            console.error(chalk.red(`Failed to export SARIF report: ${err instanceof Error ? err.message : String(err)}`));
            exportFailed = true;
          }
        }

        if (options.markdown) {
          try {
            const mdContent = generateMarkdownReport(result, explicitLang);
            const outputPath = resolve(process.cwd(), options.markdown);
            await writeFile(outputPath, mdContent, "utf8");
            console.error(chalk.green(`Markdown report saved to: ${outputPath}`));
          } catch (err) {
            console.error(chalk.red(`Failed to export Markdown report: ${err instanceof Error ? err.message : String(err)}`));
            exportFailed = true;
          }
        }

        if (options.json) {
          renderJson(result);
        } else {
          renderScan(result, style, explicitLang);
        }

        if (exportFailed) {
          process.exitCode = EXIT_CODES.EXPORT_FAILED;
          return;
        }

        const effectiveFailOn = (options.failOn as FailOnThreshold | undefined) ?? result.config?.failOn;
        const fail = shouldFailScan(result.diagnostics, {
          ci: options.ci,
          strict: options.strict,
          failOn: effectiveFailOn,
        });

        if (fail) {
          process.exitCode = EXIT_CODES.FINDINGS_THRESHOLD;
        } else {
          process.exitCode = EXIT_CODES.SUCCESS;
        }
      } catch (err) {
        console.error(chalk.red("Unexpected error occurred:"), err instanceof Error ? err.message : String(err));
        process.exitCode = EXIT_CODES.SCAN_ABORTED_IO;
      }
    });

  program
    .command("init-hook")
    .description("install a git pre-commit hook that runs repodoctor before each commit")
    .argument("[dir]", "project root directory", process.cwd())
    .action(async (dir: string) => {
      try {
        const { installPreCommitHook } = await import("./hooks.js");
        const res = await installPreCommitHook(resolve(dir));
        if (res.success) {
          console.log(chalk.green(res.message));
        } else {
          console.error(chalk.red(res.message));
          process.exitCode = 1;
        }
      } catch {
        console.error(chalk.red("Failed to install pre-commit hook."));
        process.exitCode = 1;
      }
    });

  program
    .command("init-ci")
    .description("install GitHub Actions CI workflow to automate RepoDoctor diagnostics")
    .argument("[dir]", "project root directory", process.cwd())
    .option("-f, --force", "overwrite existing repodoctor.yml workflow if present")
    .option("-p, --package-manager <pm>", "package manager to use (npm, pnpm, yarn, bun, auto)", "auto")
    .option("--pin-actions", "pin third-party GitHub Actions to verified immutable commit SHAs")
    .action(async (dir: string, cmdOptions: { force?: boolean; packageManager?: string; pinActions?: boolean }) => {
      try {
        const { installCiWorkflow } = await import("./ci-generator.js");
        const res = await installCiWorkflow(resolve(dir), {
          force: cmdOptions.force,
          packageManager: (cmdOptions.packageManager as import("./core/types.js").PackageManager | "auto") ?? "auto",
          pinActions: cmdOptions.pinActions,
        });
        if (res.success) {
          console.log(chalk.green(res.message));
        } else {
          console.error(chalk.red(res.message));
          process.exitCode = 1;
        }
      } catch {
        console.error(chalk.red("Failed to install CI workflow."));
        process.exitCode = 1;
      }
    });

  program
    .command("init-ignore")
    .description("create a default .repodoctorignore template file")
    .argument("[dir]", "project root directory", process.cwd())
    .action(async (dir: string) => {
      try {
        const { createDefaultIgnoreFile } = await import("./core/ignore.js");
        const res = await createDefaultIgnoreFile(resolve(dir));
        if (res.created) {
          console.log(chalk.green(`Created .repodoctorignore at: ${res.path}`));
        } else {
          console.log(chalk.yellow(`.repodoctorignore already exists at: ${res.path}`));
        }
      } catch {
        console.error(chalk.red("Failed to create .repodoctorignore."));
        process.exitCode = 1;
      }
    });

  program
    .command("init-config")
    .description("create a default repodoctor.config.json configuration file")
    .argument("[dir]", "project root directory", process.cwd())
    .action(async (dir: string) => {
      try {
        const { createDefaultConfigFile } = await import("./core/config.js");
        const res = await createDefaultConfigFile(resolve(dir));
        if (res.created) {
          console.log(chalk.green(`Created repodoctor.config.json at: ${res.path}`));
        } else {
          console.log(chalk.yellow(`repodoctor.config.json already exists at: ${res.path}`));
        }
      } catch {
        console.error(chalk.red("Failed to create repodoctor.config.json."));
        process.exitCode = 1;
      }
    });

  program
    .command("guide")
    .description("show a quick-reference guide of commands, flags, exit codes, and categories")
    .option("--lang <code>", "guide language: en, tr, or de")
    .action((cmdOptions: { lang?: string }, command: Command) => {
      const globals = command.optsWithGlobals<{ lang?: string }>();
      const rawLang = cmdOptions.lang ?? globals.lang;
      if (rawLang && !normalizeLocale(rawLang)) {
        console.error(
          chalk.red(`Invalid --lang value: "${rawLang}". Allowed values: ${SUPPORTED_LOCALES.join(", ")}`),
        );
        process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
        return;
      }
      const locale = resolveLocale(rawLang);
      console.log(formatGuide(locale));
    });

  program
    .command("benchmark")
    .description("measure scan throughput, memory usage, and file metrics on a repository")
    .argument("[dir]", "directory to benchmark", process.cwd())
    .option("--json", "output benchmark metrics as pure JSON")
    .option("--lang <code>", "output language: en, tr, or de")
    .option("--max-files <number>", "maximum files to scan")
    .option("--max-file-size <kb>", "maximum file size in KB")
    .action(async (dir: string, cmdOptions: { json?: boolean; lang?: string; maxFiles?: string; maxFileSize?: string }, command: Command) => {
      try {
        const { runBenchmark } = await import("./core/benchmark.js");
        const resolvedOpts = command.optsWithGlobals<{ json?: boolean; lang?: string; maxFiles?: string; maxFileSize?: string }>();
        const isJson = Boolean(cmdOptions.json || resolvedOpts.json);
        const rawLang = cmdOptions.lang ?? resolvedOpts.lang;
        if (rawLang && !normalizeLocale(rawLang)) {
          console.error(
            chalk.red(`Invalid --lang value: "${rawLang}". Allowed values: ${SUPPORTED_LOCALES.join(", ")}`),
          );
          process.exitCode = EXIT_CODES.CLI_USAGE_ERROR;
          return;
        }
        const locale = resolveLocale(rawLang);
        const bm = getMessages(locale).benchmark;
        const maxFilesStr = cmdOptions.maxFiles || resolvedOpts.maxFiles;
        const maxFileSizeStr = cmdOptions.maxFileSize || resolvedOpts.maxFileSize;
        const maxFiles = maxFilesStr ? parseInt(maxFilesStr, 10) : undefined;
        const maxFileSize = maxFileSizeStr ? parseInt(maxFileSizeStr, 10) * 1024 : undefined;

        const res = await runBenchmark(resolve(dir), { maxFiles, maxFileSize });

        if (isJson) {
          console.log(JSON.stringify(res, null, 2));
          return;
        }

        console.log(chalk.bold.cyan(`\n${bm.title}\n`));
        console.log(`${bm.target}:`.padEnd(18) + chalk.white(res.targetDir));
        console.log(`${bm.discovered}:`.padEnd(18) + chalk.yellow(res.filesDiscovered));
        console.log(`${bm.scanned}:`.padEnd(18) + chalk.green(`${res.filesScanned} (${(res.bytesScanned / 1024).toFixed(1)} KB)`));
        console.log(`${bm.skipped}:`.padEnd(18) + chalk.dim(res.filesSkipped));
        console.log(`${bm.duration}:`.padEnd(18) + chalk.cyan(`${res.durationMs}ms`));
        console.log(`${bm.throughput}:`.padEnd(18) + chalk.bold.green(`${res.throughputFilesPerSec} files/sec (${res.throughputMbPerSec} MB/sec)`));
        console.log(`${bm.peakMemory}:`.padEnd(18) + chalk.magenta(`${res.peakMemoryMb} MB (delta: ${res.memoryDeltaMb} MB)`));
        console.log(`${bm.limitReached}:`.padEnd(18) + (res.scanLimitReached ? chalk.red(bm.yes) : chalk.green(bm.no)));
        console.log(`\n${bm.skippedBreakdown}:`);
        console.log(`  ${bm.ignored}:`.padEnd(18) + res.skippedReasons.ignored);
        console.log(`  ${bm.binary}:`.padEnd(18) + res.skippedReasons.binary);
        console.log(`  ${bm.tooLarge}:`.padEnd(18) + res.skippedReasons.tooLarge);
        console.log(`  ${bm.unsupported}:`.padEnd(18) + res.skippedReasons.unsupportedExtension);
        console.log(`  ${bm.permission}:`.padEnd(18) + res.skippedReasons.permissionDenied);
        console.log(`  ${bm.scanLimit}:`.padEnd(18) + `${res.skippedReasons.scanLimit}\n`);
      } catch (err) {
        console.error(chalk.red("Benchmark execution failed:"), err);
        process.exitCode = 1;
      }
    });

  program.parse(argv);
}

async function scanWithAnimation(
  dir: string,
  style: ScanStyle,
  scanOpts: Omit<ScanOptions, "onProgress"> = {},
): Promise<ReturnType<typeof scanProject>> {
  let animation: ScanAnimationHandle | null = null;
  if (style === "panel") {
    animation = createScanAnimation();
  }

  try {
    const result = await scanProject(dir, {
      ...scanOpts,
      onProgress: (label) => animation?.progress(label),
    });
    animation?.finish();
    return result;
  } catch (error) {
    animation?.abort();
    throw error;
  }
}

function resolveStyle(preferred?: string): ScanStyle {
  const value = (preferred ?? process.env.REPODOCTOR_STYLE ?? "auto").toLowerCase();
  if (value === "plain") {
    return "plain";
  }
  if (value === "panel") {
    return "panel";
  }
  return process.stdout.isTTY ? "panel" : "plain";
}