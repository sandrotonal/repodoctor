import chalk from "chalk";
import type { Diagnostic, HealthGrade, ScanResult, Severity } from "../core/types.js";
import { CATEGORY_ORDER, categoryOf } from "../core/categories.js";
import { getMessages, resolveLocale, translateDiagnostic, type SupportedLocale } from "../core/i18n.js";
import { clamp, gradient, padAnsi, segmentBar, visibleLength, wordWrap } from "./theme.js";
import { renderLogo } from "./logo.js";

export type ScanStyle = "plain" | "panel";

export function renderScan(result: ScanResult, style: ScanStyle = "plain", locale?: SupportedLocale): void {
  process.stdout.write(`${formatScan(result, style, locale)}\n`);
}

export function formatScan(result: ScanResult, style: ScanStyle, locale?: SupportedLocale): string {
  const effectiveLocale = locale ?? result.locale ?? resolveLocale();
  return style === "panel"
    ? formatPanelScan(result, effectiveLocale)
    : formatPlainScan(result, effectiveLocale);
}

/* ---------------------------------- plain --------------------------------- */

function formatPlainScan(result: ScanResult, locale: SupportedLocale): string {
  const m = getMessages(locale);
  const lines: string[] = [chalk.cyan("RepoDoctor"), "", m.scanning, ""];

  for (const rawDiagnostic of result.diagnostics) {
    const diagnostic = translateDiagnostic(rawDiagnostic, locale);
    lines.push(renderDiagnostic(diagnostic));
    if (diagnostic.message) {
      lines.push(chalk.dim(`  ${diagnostic.message}`));
    }
    if (diagnostic.recommendation) {
      lines.push(chalk.dim(`  -> ${diagnostic.recommendation}`));
    }
  }

  const secScore = result.health.securityScore;
  const relScore = result.health.reliabilityScore;
  const dualSummary =
    secScore !== undefined && relScore !== undefined
      ? ` (${m.security}: ${secScore}/100, ${m.reliability}: ${relScore}/100)`
      : "";
  lines.push("", `${m.healthScore}: ${renderHealth(result.health.score, result.health.grade, locale)}${dualSummary}`);
  if (result.coverage) {
    const bytesStr = formatBytes(result.coverage.bytesScanned);
    const skipDetails = formatSkipReasons(result.coverage.skippedReasons, locale);
    lines.push(
      chalk.dim(
        `${m.coverage}: ${result.coverage.filesScanned} ${m.filesScanned} (${bytesStr}, ${result.coverage.filesSkipped} ${m.skipped}${skipDetails}) in ${result.coverage.durationMs}ms`,
      ),
    );
  }
  lines.push(m.scanCompleted);
  return lines.join("\n");
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatSkipReasons(
  reasons?: import("../core/types.js").SkippedReasons,
  locale: SupportedLocale = "en",
): string {
  if (!reasons) return "";
  const labels = getMessages(locale).skipReasons;
  const parts: string[] = [];
  if (reasons.ignored) parts.push(`${reasons.ignored} ${labels.ignored}`);
  if (reasons.binary) parts.push(`${reasons.binary} ${labels.binary}`);
  if (reasons.tooLarge) parts.push(`${reasons.tooLarge} ${labels.tooLarge}`);
  if (reasons.unsupportedExtension) parts.push(`${reasons.unsupportedExtension} ${labels.unsupportedExtension}`);
  if (reasons.permissionDenied) parts.push(`${reasons.permissionDenied} ${labels.permissionDenied}`);
  if (reasons.scanLimit) parts.push(`${reasons.scanLimit} ${labels.scanLimit}`);
  return parts.length > 0 ? ` [${parts.join(", ")}]` : "";
}

export function sanitizeAnsi(text?: string | null): string {
  if (!text) return "";
  return text.replace(/\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "").replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "");
}

function renderDiagnostic(diagnostic: Diagnostic): string {
  const safeTitle = sanitizeAnsi(diagnostic.title);
  switch (diagnostic.severity) {
    case "success":
      return `${chalk.green("[OK]")} ${safeTitle}`;
    case "warning":
      return `${chalk.yellow("[WARN]")} ${safeTitle}`;
    case "info":
      return `${chalk.blue("[INFO]")} ${safeTitle}`;
    case "critical":
      return `${chalk.red("[FAIL]")} ${safeTitle}`;
  }
}

/* ---------------------------------- panel --------------------------------- */

const SEVERITY_COLORS: Record<Severity, (text: string) => string> = {
  critical: chalk.red,
  warning: chalk.yellow,
  success: chalk.green,
  info: chalk.blue,
};

const SEVERITY_LABELS: Record<Severity, string> = {
  success: "[OK]",
  warning: "[WARN]",
  info: "[INFO]",
  critical: "[FAIL]",
};

const SEVERITY_ORDER: Record<Severity, number> = { success: 0, info: 1, warning: 2, critical: 3 };

function groupDiagnostics(diagnostics: Diagnostic[]): Array<[string, Diagnostic[]]> {
  const map = new Map<string, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    const category = categoryOf(diagnostic.id);
    const group = map.get(category);
    if (group) {
      group.push(diagnostic);
    } else {
      map.set(category, [diagnostic]);
    }
  }
  return CATEGORY_ORDER.filter((category) => map.has(category)).map((category) => [category, map.get(category)!]);
}

function worstSeverity(diagnostics: Diagnostic[]): Severity {
  let worst: Severity = "success";
  for (const diagnostic of diagnostics) {
    if (SEVERITY_ORDER[diagnostic.severity] > SEVERITY_ORDER[worst]) {
      worst = diagnostic.severity;
    }
  }
  return worst;
}

function formatPanelScan(result: ScanResult, locale: SupportedLocale): string {
  const m = getMessages(locale);
  const columns = process.stdout.columns ?? 82;
  const inner = clamp(columns - 4, 46, 100);
  const lines: string[] = [renderHeader(inner)];

  for (const [category, diagnostics] of groupDiagnostics(result.diagnostics)) {
    const label = m.categories[category as keyof typeof m.categories] ?? category;
    lines.push(renderCategoryPanel(label, diagnostics, inner, locale));
  }

  lines.push(renderHealthPanel(result, inner, locale), chalk.dim(m.scanCompleted));
  return lines.join("\n");
}

function renderHeader(inner: number): string {
  const border = chalk.cyan;
  return [
    border(`╔${"═".repeat(inner)}╗`),
    ...renderLogo(inner).map((row) => `║${padAnsi(row, inner)}║`),
    border(`╚${"═".repeat(inner)}╝`),
  ].join("\n");
}

function renderCategoryPanel(
  category: string,
  diagnostics: Diagnostic[],
  inner: number,
  locale: SupportedLocale,
): string {
  const worst = worstSeverity(diagnostics);
  const color = SEVERITY_COLORS[worst];

  const dashes = Math.max(2, inner - 3 - visibleLength(category));

  const body: string[] = [];
  for (const rawDiagnostic of diagnostics) {
    const diagnostic = translateDiagnostic(rawDiagnostic, locale);
    const label = SEVERITY_LABELS[diagnostic.severity];
    const itemColor = SEVERITY_COLORS[diagnostic.severity];
    const head = `${itemColor(label)} ${sanitizeAnsi(diagnostic.title)}`;

    body.push(...wordWrap(head, inner - 2));

    if (diagnostic.message) {
      body.push(...wordWrap(chalk.dim(sanitizeAnsi(diagnostic.message)), inner - 2).map((l) => `  ${l}`));
    }
    if (diagnostic.recommendation) {
      body.push(...wordWrap(chalk.dim(`-> ${sanitizeAnsi(diagnostic.recommendation)}`), inner - 2).map((l) => `  ${l}`));
    }
  }

  return [
    `${color("╭")}${color("─")} ${gradient(category, [0, 196, 255], [255, 106, 255])} ${color("─".repeat(dashes))}${color("╮")}`,
    ...body.map((line) => `${color("│")} ${padAnsi(line, inner - 2)} ${color("│")}`),
    `${color("╰")}${color("─".repeat(inner))}${color("╯")}`,
    "",
  ].join("\n");
}

function renderHealthPanel(result: ScanResult, inner: number, locale: SupportedLocale): string {
  const m = getMessages(locale);
  const gradeColor = healthColor(result.health.grade);
  const barWidth = Math.max(8, inner - 24);
  const bar = segmentBar(result.health.score / 100, barWidth);
  const title = gradeColor(`${m.health} ${result.health.score}/100 ${m.grades[result.health.grade]}`);
  const dashes = Math.max(2, inner - 3 - visibleLength(title));

  const counts = { critical: 0, warning: 0, info: 0 };
  for (const diagnostic of result.diagnostics) {
    if (diagnostic.severity in counts) {
      counts[diagnostic.severity as keyof typeof counts] += 1;
    }
  }
  const summary = `${counts.critical} ${m.critical} ${chalk.dim("·")} ${counts.warning} ${m.warning} ${chalk.dim("·")} ${counts.info} ${m.info.toLowerCase()}`;

  const lines = [
    `${chalk.cyan("╭")}${chalk.cyan("─")} ${title} ${chalk.cyan("─".repeat(dashes))}${chalk.cyan("╮")}`,
    `${chalk.cyan("│")} ${padAnsi(gradeColor(bar), inner - 2)} ${chalk.cyan("│")}`,
    `${chalk.cyan("│")} ${padAnsi(summary, inner - 2)} ${chalk.cyan("│")}`,
  ];

  const secScore = result.health.securityScore;
  const relScore = result.health.reliabilityScore;
  if (secScore !== undefined && relScore !== undefined) {
    const secColor = healthColor(result.health.securityGrade ?? result.health.grade);
    const relColor = healthColor(result.health.reliabilityGrade ?? result.health.grade);
    const dualSummary = `${m.security}: ${secColor(`${secScore}/100`)} ${chalk.dim("·")} ${m.reliability}: ${relColor(`${relScore}/100`)}`;
    lines.push(`${chalk.cyan("│")} ${padAnsi(dualSummary, inner - 2)} ${chalk.cyan("│")}`);
  }

  if (result.coverage) {
    const bytesStr = formatBytes(result.coverage.bytesScanned);
    const skipDetails = formatSkipReasons(result.coverage.skippedReasons, locale);
    const cov = chalk.dim(`${m.coverage}: ${result.coverage.filesScanned} ${m.filesLabel} (${bytesStr}, ${result.coverage.filesSkipped} ${m.skipped}${skipDetails}) in ${result.coverage.durationMs}ms`);
    lines.push(`${chalk.cyan("│")} ${padAnsi(cov, inner - 2)} ${chalk.cyan("│")}`);
  }

  lines.push(`${chalk.cyan("╰")}${chalk.cyan("─".repeat(inner))}${chalk.cyan("╯")}`, "");
  return lines.join("\n");
}

function healthColor(grade?: HealthGrade): (text: string) => string {
  switch (grade) {
    case "excellent":
    case "good":
      return chalk.green;
    case "fair":
      return chalk.yellow;
    case "poor":
      return chalk.magenta;
    case "critical":
      return chalk.red;
    default:
      return chalk.green;
  }
}

function renderHealth(score: number, grade: HealthGrade, locale: SupportedLocale = "en"): string {
  return healthColor(grade)(`${score}/100 (${getMessages(locale).grades[grade]})`);
}