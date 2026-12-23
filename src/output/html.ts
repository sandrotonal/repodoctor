import type { Diagnostic, ScanResult, Severity } from "../core/types.js";
import { categoryOf } from "../core/categories.js";
import { getMessages, resolveLocale, translateDiagnostic, type SupportedLocale } from "../core/i18n.js";
import { TOOL_VERSION } from "../core/version.js";
import { redactSensitiveData } from "../core/redact.js";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function severityIconSvg(severity: Severity): string {
  switch (severity) {
    case "critical":
      return `<svg class="row-icon icon-critical" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.5"/><path d="M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
    case "warning":
      return `<svg class="row-icon icon-warning" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M8 2.25L14.25 13.25H1.75L8 2.25Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 6.25V9.25" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><circle cx="8" cy="11.35" r="0.75" fill="currentColor"/></svg>`;
    case "info":
      return `<svg class="row-icon icon-info" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M8 7.25V11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="8" cy="4.9" r="0.8" fill="currentColor"/></svg>`;
    case "success":
      return `<svg class="row-icon icon-success" viewBox="0 0 16 16" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="6.5" stroke="currentColor" stroke-width="1.4"/><path d="M5.25 8.2L7.1 10.05L10.85 6.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
}

function severityLabel(severity: Severity, m: ReturnType<typeof getMessages>): string {
  switch (severity) {
    case "critical":
      return m.critical.charAt(0).toUpperCase() + m.critical.slice(1);
    case "warning":
      return m.warning.charAt(0).toUpperCase() + m.warning.slice(1);
    case "info":
      return m.info;
    case "success":
      return m.passed;
  }
}

function scoreToneClass(score: number): string {
  if (score >= 85) return "tone-ok";
  if (score >= 60) return "tone-warn";
  return "tone-crit";
}

function capitalize(str: string): string {
  return str.length > 0 ? str.charAt(0).toUpperCase() + str.slice(1) : str;
}

export function generateHtmlReport(rawResult: ScanResult, locale?: SupportedLocale): string {
  const result = redactSensitiveData(rawResult);
  const effectiveLocale = locale ?? result.locale ?? resolveLocale();
  const m = getMessages(effectiveLocale);
  const counts = { critical: 0, warning: 0, info: 0, success: 0 };
  for (const d of result.diagnostics) {
    counts[d.severity] += 1;
  }

  const categories = new Map<string, Diagnostic[]>();
  for (const d of result.diagnostics) {
    const cat = categoryOf(d.id);
    const list = categories.get(cat) ?? [];
    list.push(d);
    categories.set(cat, list);
  }

  const overallScore = result.health.score;
  const securityScore = result.health.securityScore ?? overallScore;
  const reliabilityScore = result.health.reliabilityScore ?? overallScore;
  const targetLabel = result.packageJson.summary?.name
    ? `${result.packageJson.summary.name}`
    : result.root;

  const searchPlaceholder =
    effectiveLocale === "tr"
      ? "Kural, dosya veya mesaj ara..."
      : effectiveLocale === "de"
        ? "Regel, Datei oder Meldung suchen..."
        : "Filter by rule, file, or message...";
  const emptyTitle =
    effectiveLocale === "tr"
      ? "Eşleşen kayıt bulunamadı"
      : effectiveLocale === "de"
        ? "Keine passenden Einträge"
        : "No matching diagnostics";
  const emptySub =
    effectiveLocale === "tr"
      ? "Arama terimini temizleyin veya farklı bir filtre seçin."
      : effectiveLocale === "de"
        ? "Suchbegriff löschen oder einen anderen Filter wählen."
        : "Clear the search query or switch to another filter.";
  const badgeAll = effectiveLocale === "tr" ? "Tümü" : effectiveLocale === "de" ? "Alle" : "All";
  const critCap = capitalize(m.critical);

  const sectionsHtml = Array.from(categories.entries())
    .map(([cat, diags]) => {
      const catLabel = m.categories[cat as keyof typeof m.categories] ?? cat;
      const rows = diags
        .map((rawDiag) => {
          const d = translateDiagnostic(rawDiag, effectiveLocale);
          const ruleBase = d.id.split(":")[0] ?? d.id;
          const locationText = d.location?.file
            ? `${d.location.file}${d.location.line ? `:${d.location.line}` : ""}`
            : "";
          const searchBlob = escapeHtml(
            `${d.title} ${d.message ?? ""} ${d.recommendation ?? ""} ${d.id} ${locationText}`.toLowerCase(),
          );

          return `
            <li class="diag-row diag-${d.severity}" data-severity="${d.severity}" data-search="${searchBlob}">
              <div class="row-main">
                ${severityIconSvg(d.severity)}
                <div class="row-content">
                  <div class="row-head">
                    <span class="row-title">${escapeHtml(d.title)}</span>
                    <span class="row-meta">
                      <span class="sr-only">${escapeHtml(severityLabel(d.severity, m))}: </span>
                      <code class="rule-id">${escapeHtml(ruleBase)}</code>
                    </span>
                  </div>
                  ${d.message ? `<p class="row-message">${escapeHtml(d.message)}</p>` : ""}
                  ${
                    locationText
                      ? `<p class="row-location"><code>${escapeHtml(locationText)}</code></p>`
                      : ""
                  }
                  ${
                    d.recommendation
                      ? `<div class="row-fix"><span class="fix-label">${escapeHtml(m.fixLabel)}</span><span>${escapeHtml(d.recommendation)}</span></div>`
                      : ""
                  }
                </div>
              </div>
            </li>`;
        })
        .join("");

      return `
      <section class="group-section" data-section>
        <div class="group-header">
          <h2 class="group-title">${escapeHtml(catLabel)}</h2>
          <span class="group-count" data-section-count>${diags.length}</span>
        </div>
        <ul class="group-list">
          ${rows}
        </ul>
      </section>`;
    })
    .join("");

  const coverageLine = result.coverage
    ? `<span class="meta-item"><strong>${result.coverage.filesScanned}</strong> ${escapeHtml(m.filesScanned)}</span>
       <span class="meta-sep" aria-hidden="true">·</span>
       <span class="meta-item">${result.coverage.bytesScanned ? `${(result.coverage.bytesScanned / 1024).toFixed(1)} KB` : "0 KB"}</span>
       <span class="meta-sep" aria-hidden="true">·</span>
       <span class="meta-item">${result.coverage.filesSkipped} ${escapeHtml(m.skipped)}</span>
       <span class="meta-sep" aria-hidden="true">·</span>
       <span class="meta-item">${result.coverage.durationMs} ms</span>`
    : "";

  return `<!DOCTYPE html>
<html lang="${effectiveLocale}">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(m.html.reportTitle)} — ${escapeHtml(targetLabel)}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f5f5f7;
      --surface: #ffffff;
      --surface-subtle: #f2f2f7;
      --surface-hover: #f9f9fb;
      --toolbar-bg: rgba(245, 245, 247, 0.78);
      --seg-bg: rgba(118, 118, 128, 0.12);
      --seg-active: #ffffff;
      --seg-shadow: 0 1px 3px rgba(0, 0, 0, 0.08), 0 0 0 0.5px rgba(0, 0, 0, 0.04);
      --separator: rgba(60, 60, 67, 0.14);
      --border: rgba(60, 60, 67, 0.12);
      --text: #1d1d1f;
      --text-secondary: #515154;
      --text-tertiary: #6e6e73;
      --accent: #0066cc;
      --accent-soft: rgba(0, 102, 204, 0.10);
      --ok: #1b7f37;
      --warn: #9a6700;
      --crit: #cf222e;
      --info: #0969da;
      --bar-track: rgba(60, 60, 67, 0.10);
      --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      --font-mono: "SF Mono", ui-monospace, "Cascadia Code", Consolas, "Liberation Mono", Menlo, monospace;
    }

    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0e0e10;
        --surface: #18181b;
        --surface-subtle: #232327;
        --surface-hover: #1e1e22;
        --toolbar-bg: rgba(14, 14, 16, 0.78);
        --seg-bg: rgba(118, 118, 128, 0.24);
        --seg-active: #3a3a3c;
        --seg-shadow: 0 1px 3px rgba(0, 0, 0, 0.35), 0 0 0 0.5px rgba(255, 255, 255, 0.06);
        --separator: rgba(255, 255, 255, 0.09);
        --border: rgba(255, 255, 255, 0.08);
        --text: #f5f5f7;
        --text-secondary: #b0b0b5;
        --text-tertiary: #8e8e93;
        --accent: #2997ff;
        --accent-soft: rgba(41, 151, 255, 0.14);
        --ok: #30d158;
        --warn: #ffd60a;
        --crit: #ff453a;
        --info: #64d2ff;
        --bar-track: rgba(255, 255, 255, 0.12);
      }
    }

    * {
      box-sizing: border-box;
      margin: 0;
      padding: 0;
    }

    ::selection {
      background: var(--accent-soft);
      color: var(--text);
    }

    :focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    html {
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
    }

    body {
      font-family: var(--font-sans);
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
      font-size: 14px;
      font-variant-numeric: tabular-nums;
      min-height: 100vh;
    }

    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
      border: 0;
    }

    .page {
      max-width: 920px;
      margin: 0 auto;
      padding: 40px 24px 64px;
    }

    /* Header */
    .report-header {
      margin-bottom: 28px;
    }

    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 12px;
      flex-wrap: wrap;
    }

    .brand-mark {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      font-weight: 600;
      color: var(--text-secondary);
      letter-spacing: -0.01em;
    }

    .brand-mark svg {
      width: 16px;
      height: 16px;
      color: var(--text);
    }

    .version-tag {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-tertiary);
      background: var(--surface-subtle);
      border: 1px solid var(--border);
      padding: 2px 8px;
      border-radius: 999px;
    }

    .report-title {
      font-size: 28px;
      font-weight: 700;
      letter-spacing: -0.025em;
      line-height: 1.15;
      color: var(--text);
      margin-bottom: 8px;
    }

    .target-path {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text-secondary);
      word-break: break-all;
      margin-bottom: 8px;
    }

    .coverage-line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      color: var(--text-tertiary);
    }

    .meta-item strong {
      color: var(--text-secondary);
      font-weight: 600;
    }

    /* Unified Score Summary Strip */
    .summary-strip {
      display: grid;
      grid-template-columns: minmax(0, 1.4fr) repeat(2, minmax(0, 1fr));
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      overflow: hidden;
      margin-bottom: 24px;
    }

    .summary-cell {
      padding: 20px 22px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 10px;
    }

    .summary-cell + .summary-cell {
      border-left: 1px solid var(--separator);
    }

    .summary-label {
      font-size: 12px;
      font-weight: 500;
      color: var(--text-secondary);
    }

    .summary-value-row {
      display: flex;
      align-items: baseline;
      gap: 8px;
    }

    .summary-number {
      font-size: 32px;
      font-weight: 700;
      letter-spacing: -0.03em;
      line-height: 1;
      color: var(--text);
    }

    .summary-denom {
      font-size: 14px;
      font-weight: 500;
      color: var(--text-tertiary);
    }

    .summary-grade {
      font-size: 12px;
      font-weight: 600;
      margin-left: auto;
    }

    .score-track {
      width: 100%;
      height: 5px;
      background: var(--bar-track);
      border-radius: 999px;
      overflow: hidden;
    }

    .score-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.35s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .tone-ok .summary-grade { color: var(--ok); }
    .tone-ok .score-fill { background: var(--ok); }
    .tone-warn .summary-grade { color: var(--warn); }
    .tone-warn .score-fill { background: var(--warn); }
    .tone-crit .summary-grade { color: var(--crit); }
    .tone-crit .score-fill { background: var(--crit); }

    /* Sticky Functional Toolbar (Liquid Glass on floating controls only) */
    .toolbar-wrap {
      position: sticky;
      top: 0;
      z-index: 20;
      margin: 0 -12px 24px;
      padding: 12px;
      background: var(--toolbar-bg);
      backdrop-filter: saturate(180%) blur(20px);
      -webkit-backdrop-filter: saturate(180%) blur(20px);
      border-bottom: 1px solid var(--separator);
    }

    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .segmented {
      display: inline-flex;
      align-items: center;
      background: var(--seg-bg);
      padding: 3px;
      border-radius: 10px;
      gap: 2px;
      flex-wrap: wrap;
    }

    .seg-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--text-secondary);
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 500;
      padding: 6px 11px;
      border-radius: 7px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      transition: background 0.16s ease, color 0.16s ease;
    }

    .seg-btn:hover {
      color: var(--text);
    }

    .seg-btn.active {
      background: var(--seg-active);
      color: var(--text);
      font-weight: 600;
      box-shadow: var(--seg-shadow);
    }

    .seg-count {
      font-size: 11px;
      color: var(--text-tertiary);
    }

    .seg-btn.active .seg-count {
      color: var(--text-secondary);
    }

    .search-box {
      position: relative;
      flex: 1 1 210px;
      max-width: 280px;
      min-width: 180px;
    }

    .search-icon {
      position: absolute;
      left: 10px;
      top: 50%;
      transform: translateY(-50%);
      width: 14px;
      height: 14px;
      color: var(--text-tertiary);
      pointer-events: none;
    }

    .search-input {
      width: 100%;
      height: 32px;
      padding: 0 12px 0 30px;
      font-family: inherit;
      font-size: 12.5px;
      color: var(--text);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      transition: border-color 0.15s ease;
    }

    .search-input::placeholder {
      color: var(--text-tertiary);
    }

    .search-input:focus {
      border-color: var(--accent);
      outline: none;
    }

    /* Grouped Inset Lists */
    .group-section {
      margin-bottom: 24px;
    }

    .group-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      padding: 0 4px 8px;
    }

    .group-title {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--text);
    }

    .group-count {
      font-size: 12px;
      color: var(--text-tertiary);
    }

    .group-list {
      list-style: none;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }

    .diag-row {
      padding: 13px 16px;
      transition: background 0.12s ease;
    }

    .diag-row + .diag-row {
      border-top: 1px solid var(--separator);
    }

    .diag-row:hover {
      background: var(--surface-hover);
    }

    .row-main {
      display: flex;
      align-items: flex-start;
      gap: 11px;
    }

    .row-icon {
      width: 16px;
      height: 16px;
      flex: 0 0 16px;
      margin-top: 2px;
    }

    .icon-critical { color: var(--crit); }
    .icon-warning { color: var(--warn); }
    .icon-info { color: var(--info); }
    .icon-success { color: var(--ok); }

    .row-content {
      flex: 1 1 auto;
      min-width: 0;
    }

    .row-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }

    .row-title {
      font-size: 14px;
      font-weight: 500;
      color: var(--text);
      line-height: 1.38;
    }

    .rule-id {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-tertiary);
      white-space: nowrap;
    }

    .row-message {
      margin-top: 3px;
      font-size: 13px;
      color: var(--text-secondary);
      line-height: 1.45;
      max-width: 72ch;
      word-break: break-word;
    }

    .row-location {
      margin-top: 4px;
      font-size: 12px;
    }

    .row-location code {
      font-family: var(--font-mono);
      color: var(--text-tertiary);
      background: var(--surface-subtle);
      padding: 1px 6px;
      border-radius: 4px;
    }

    .row-fix {
      margin-top: 8px;
      padding: 7px 10px;
      border-radius: 8px;
      background: var(--surface-subtle);
      font-size: 12.5px;
      color: var(--text-secondary);
      display: flex;
      align-items: baseline;
      gap: 8px;
      line-height: 1.4;
    }

    .fix-label {
      font-weight: 600;
      color: var(--text);
      font-size: 11.5px;
      flex-shrink: 0;
    }

    .empty-state {
      display: none;
      text-align: center;
      padding: 48px 24px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
    }

    .empty-state h3 {
      font-size: 15px;
      font-weight: 600;
      margin-bottom: 4px;
    }

    .empty-state p {
      font-size: 13px;
      color: var(--text-secondary);
    }

    .report-footer {
      margin-top: 40px;
      padding-top: 20px;
      border-top: 1px solid var(--separator);
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 12px;
      color: var(--text-tertiary);
    }

    .report-footer a {
      color: var(--text-secondary);
      text-decoration: none;
      font-weight: 500;
    }

    .report-footer a:hover {
      color: var(--accent);
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    /* Subtle scrollbar */
    ::-webkit-scrollbar { width: 10px; height: 10px; }
    ::-webkit-scrollbar-track { background: transparent; }
    ::-webkit-scrollbar-thumb {
      background: rgba(128, 128, 134, 0.32);
      border: 3px solid transparent;
      background-clip: content-box;
      border-radius: 999px;
    }
    ::-webkit-scrollbar-thumb:hover {
      background: rgba(128, 128, 134, 0.5);
      border: 3px solid transparent;
      background-clip: content-box;
    }

    @media (max-width: 680px) {
      .page { padding: 24px 16px 48px; }
      .summary-strip { grid-template-columns: 1fr; }
      .summary-cell + .summary-cell {
        border-left: 0;
        border-top: 1px solid var(--separator);
      }
      .search-box { max-width: none; }
      .report-title { font-size: 23px; }
    }

    @media (prefers-reduced-motion: reduce) {
      * { transition: none !important; }
    }

    @media print {
      .toolbar-wrap { display: none; }
      body { background: #fff; color: #000; }
      .summary-strip, .group-list { border-color: #d1d5db; }
    }
  </style>
</head>
<body>
  <div class="page">
    <header class="report-header">
      <div class="brand-row">
        <span class="brand-mark">
          <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <rect x="2.25" y="2.25" width="15.5" height="15.5" rx="4" stroke="currentColor" stroke-width="1.5"/>
            <path d="M5.5 10.5H7.75L9.25 6.75L11 13.25L12.5 10.5H14.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
          RepoDoctor
        </span>
        <span class="version-tag">v${escapeHtml(TOOL_VERSION)}</span>
      </div>
      <h1 class="report-title">${escapeHtml(m.html.reportTitle)}</h1>
      <p class="target-path">${escapeHtml(result.packageJson.summary?.name ? `${result.packageJson.summary.name} — ${result.root}` : result.root)}</p>
      ${coverageLine ? `<div class="coverage-line">${coverageLine}</div>` : ""}
    </header>

    <section class="summary-strip" aria-label="${escapeHtml(m.healthScore)}">
      <div class="summary-cell ${scoreToneClass(overallScore)}">
        <span class="summary-label">${escapeHtml(m.healthScore)}</span>
        <div class="summary-value-row">
          <span class="summary-number">${overallScore}</span>
          <span class="summary-denom">/ 100</span>
          <span class="summary-grade">${escapeHtml(m.grades[result.health.grade])}</span>
        </div>
        <div class="score-track" aria-hidden="true"><div class="score-fill" style="width:${overallScore}%"></div></div>
      </div>

      <div class="summary-cell ${scoreToneClass(securityScore)}">
        <span class="summary-label">${escapeHtml(m.security)}</span>
        <div class="summary-value-row">
          <span class="summary-number">${securityScore}</span>
          <span class="summary-denom">/ 100</span>
          <span class="summary-grade">${escapeHtml(m.grades[result.health.securityGrade ?? result.health.grade])}</span>
        </div>
        <div class="score-track" aria-hidden="true"><div class="score-fill" style="width:${securityScore}%"></div></div>
      </div>

      <div class="summary-cell ${scoreToneClass(reliabilityScore)}">
        <span class="summary-label">${escapeHtml(m.reliability)}</span>
        <div class="summary-value-row">
          <span class="summary-number">${reliabilityScore}</span>
          <span class="summary-denom">/ 100</span>
          <span class="summary-grade">${escapeHtml(m.grades[result.health.reliabilityGrade ?? result.health.grade])}</span>
        </div>
        <div class="score-track" aria-hidden="true"><div class="score-fill" style="width:${reliabilityScore}%"></div></div>
      </div>
    </section>

    <div class="toolbar-wrap">
      <div class="toolbar">
        <div class="segmented" role="tablist" aria-label="Filter diagnostics">
          <button class="seg-btn active" type="button" role="tab" aria-selected="true" data-filter="all" onclick="filterDiags('all', this)">
            ${escapeHtml(badgeAll)} <span class="seg-count">${result.diagnostics.length}</span>
          </button>
          <button class="seg-btn" type="button" role="tab" aria-selected="false" data-filter="critical" onclick="filterDiags('critical', this)">
            ${escapeHtml(critCap)} <span class="seg-count">${counts.critical}</span>
          </button>
          <button class="seg-btn" type="button" role="tab" aria-selected="false" data-filter="warning" onclick="filterDiags('warning', this)">
            ${escapeHtml(m.warnings)} <span class="seg-count">${counts.warning}</span>
          </button>
          <button class="seg-btn" type="button" role="tab" aria-selected="false" data-filter="info" onclick="filterDiags('info', this)">
            ${escapeHtml(m.info)} <span class="seg-count">${counts.info}</span>
          </button>
          <button class="seg-btn" type="button" role="tab" aria-selected="false" data-filter="success" onclick="filterDiags('success', this)">
            ${escapeHtml(m.passed)} <span class="seg-count">${counts.success}</span>
          </button>
        </div>

        <label class="search-box">
          <svg class="search-icon" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <circle cx="7" cy="7" r="4.75" stroke="currentColor" stroke-width="1.4"/>
            <path d="M10.75 10.75L13.75 13.75" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
          </svg>
          <input id="diag-search" class="search-input" type="search" placeholder="${escapeHtml(searchPlaceholder)}" aria-label="${escapeHtml(searchPlaceholder)}" oninput="applyFilters()">
        </label>
      </div>
    </div>

    <main id="category-container">
      ${sectionsHtml}
      <div id="empty-state" class="empty-state">
        <h3>${escapeHtml(emptyTitle)}</h3>
        <p>${escapeHtml(emptySub)}</p>
      </div>
    </main>

    <footer class="report-footer">
      <a href="https://gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics" target="_blank" rel="noopener noreferrer">RepoDoctor v${escapeHtml(TOOL_VERSION)}</a>
      <span>${escapeHtml(m.html.footerTagline)}</span>
    </footer>
  </div>

  <script>
    let activeSeverity = 'all';

    function filterDiags(severity, btn) {
      activeSeverity = severity;
      document.querySelectorAll('.seg-btn').forEach(b => {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      if (btn) {
        btn.classList.add('active');
        btn.setAttribute('aria-selected', 'true');
      }
      applyFilters();
    }

    function applyFilters() {
      const input = document.getElementById('diag-search');
      const query = input ? input.value.trim().toLowerCase() : '';
      let totalVisible = 0;

      document.querySelectorAll('[data-section]').forEach(section => {
        let visibleInSection = 0;
        section.querySelectorAll('.diag-row').forEach(row => {
          const sev = row.getAttribute('data-severity');
          const hay = row.getAttribute('data-search') || '';
          const matchSev = activeSeverity === 'all' || sev === activeSeverity;
          const matchQuery = !query || hay.includes(query);
          const show = matchSev && matchQuery;
          row.style.display = show ? '' : 'none';
          if (show) {
            visibleInSection += 1;
            totalVisible += 1;
          }
        });
        section.style.display = visibleInSection > 0 ? '' : 'none';
        const badge = section.querySelector('[data-section-count]');
        if (badge) badge.textContent = String(visibleInSection);
      });

      const empty = document.getElementById('empty-state');
      if (empty) empty.style.display = totalVisible === 0 ? 'block' : 'none';
    }

    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const input = document.getElementById('diag-search');
        if (input) input.focus();
      }
    });
  </script>
</body>
</html>`;
}
