import type { ScanResult, Severity } from "../core/types.js";
import { getMessages, resolveLocale, translateDiagnostic, type SupportedLocale } from "../core/i18n.js";
import { redactSensitiveData } from "../core/redact.js";

function cleanCell(text?: string | null): string {
  if (!text) return "-";
  return text
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ")
    .trim();
}

function capitalize(text: string): string {
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

function severityBadge(severity: Severity, locale: SupportedLocale): string {
  const m = getMessages(locale);
  switch (severity) {
    case "critical":
      return `🔴 **${capitalize(m.critical)}**`;
    case "warning":
      return `🟡 **${capitalize(m.warning)}**`;
    case "info":
      return `🔵 **${capitalize(m.info)}**`;
    case "success":
      return `🟢 **${capitalize(m.passed)}**`;
  }
}

export function generateMarkdownReport(rawResult: ScanResult, locale?: SupportedLocale): string {
  const result = redactSensitiveData(rawResult);
  const effectiveLocale = locale ?? result.locale ?? resolveLocale();
  const m = getMessages(effectiveLocale);
  const md = m.markdown;

  const counts = { critical: 0, warning: 0, info: 0, success: 0 };
  for (const d of result.diagnostics) {
    counts[d.severity] += 1;
  }

  const issues = result.diagnostics
    .filter((d) => d.severity !== "success")
    .map((d) => translateDiagnostic(d, effectiveLocale));
  const passed = result.diagnostics
    .filter((d) => d.severity === "success")
    .map((d) => translateDiagnostic(d, effectiveLocale));

  const isPassed = counts.critical === 0;
  const statusText = isPassed ? md.statusPassed : md.statusActionRequired;
  const scorePercent = `${result.health.score}/100 (${m.grades[result.health.grade]})`;
  const secScore = result.health.securityScore ?? result.health.score;
  const secGrade = m.grades[result.health.securityGrade ?? result.health.grade];
  const relScore = result.health.reliabilityScore ?? result.health.score;
  const relGrade = m.grades[result.health.reliabilityGrade ?? result.health.grade];

  const lines: string[] = [
    md.title,
    "",
    `| ${md.metric} | ${md.value} |`,
    "| :--- | :--- |",
    `| **${md.status}** | ${statusText} |`,
    `| **${md.healthScore}** | ${scorePercent} |`,
    `| **${md.securityScore}** | ${secScore}/100 (${secGrade}) |`,
    `| **${md.reliabilityScore}** | ${relScore}/100 (${relGrade}) |`,
    `| **${md.criticalIssues}** | ${counts.critical} |`,
    `| **${md.warnings}** | ${counts.warning} |`,
    `| **${md.suggestions}** | ${counts.info} |`,
    `| **${md.passingChecks}** | ${counts.success} |`,
  ];

  if (result.coverage) {
    lines.push(
      `| **${md.filesScanned}** | ${result.coverage.filesScanned} (${result.coverage.filesSkipped} ${m.skipped}) |`,
      `| **${md.scanDuration}** | ${result.coverage.durationMs}ms |`,
    );
  }

  lines.push("");

  if (issues.length > 0) {
    lines.push(md.findingsHeading, "");
    lines.push(`| ${md.colSeverity} | ${md.colCheck} | ${md.colIssue} | ${md.colRecommendation} |`);
    lines.push("| :--- | :--- | :--- | :--- |");

    for (const item of issues) {
      const badge = severityBadge(item.severity, effectiveLocale);
      const title = cleanCell(item.title);
      const msg = cleanCell(item.message);
      const rec = cleanCell(item.recommendation);
      lines.push(`| ${badge} | ${title} | ${msg} | ${rec} |`);
    }
    lines.push("");
  } else {
    lines.push(md.allGreen, "");
  }

  if (passed.length > 0) {
    lines.push("<details>", `<summary><b>${md.passedChecks} (${passed.length})</b></summary>`, "");
    for (const item of passed) {
      lines.push(`- ✅ **${cleanCell(item.title)}**${item.message ? `: ${cleanCell(item.message)}` : ""}`);
    }
    lines.push("", "</details>", "");
  }

  lines.push("---");
  lines.push(md.footer);

  return lines.join("\n") + "\n";
}
