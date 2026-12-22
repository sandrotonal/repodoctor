import type { Diagnostic } from "../core/types.js";
import type { OnlineAuditResult } from "../detectors/online-audit.js";

export function checkOnlineAudit(result: OnlineAuditResult | null): Diagnostic[] {
  if (!result || !result.enabled) {
    return [];
  }

  const diagnostics: Diagnostic[] = [];

  if (result.osvError) {
    diagnostics.push({
      id: "supply-chain.osv-unavailable",
      severity: "warning",
      title: "Online CVE scan (OSV.dev) unavailable",
      message: result.osvError,
      recommendation: "Check network connectivity or run with --offline to skip live registry checks.",
      category: "security",
      confidence: "high",
    });
  }

  if (result.registryError) {
    diagnostics.push({
      id: "supply-chain.registry-unavailable",
      severity: "info",
      title: "Some npm registry metadata lookups failed",
      message: result.registryError,
      recommendation: "Re-run with --online when network access to registry.npmjs.org is available.",
      category: "security",
      confidence: "high",
    });
  }

  for (const vuln of result.vulnerabilities) {
    diagnostics.push({
      id: `supply-chain.cve:${vuln.packageName}:${vuln.id}`,
      severity: vuln.severity ?? "critical",
      title: `Known vulnerability ${vuln.id} in "${vuln.packageName}@${vuln.version}"`,
      message: vuln.summary ?? "Vulnerability reported by OSV.dev for this package version.",
      recommendation: `Upgrade "${vuln.packageName}" to a patched version or review advisory: ${vuln.references[0] ?? "https://osv.dev"}`,
      category: "security",
      confidence: "high",
      references: vuln.references,
      location: { file: "package.json" },
    });
  }

  for (const reg of result.registryFindings) {
    if (reg.deprecatedMessage) {
      diagnostics.push({
        id: `supply-chain.live-deprecated:${reg.packageName}`,
        severity: "warning",
        title: `Live registry reports "${reg.packageName}@${reg.version}" is deprecated`,
        message: reg.deprecatedMessage,
        recommendation: `Migrate away from "${reg.packageName}" to a maintained alternative.`,
        category: "security",
        confidence: "high",
        location: { file: "package.json" },
      });
    } else if (reg.isStale) {
      const year = reg.lastPublishedAt ? reg.lastPublishedAt.slice(0, 10) : "unknown";
      diagnostics.push({
        id: `supply-chain.stale-package:${reg.packageName}`,
        severity: "info",
        title: `Package "${reg.packageName}" appears unmaintained`,
        message: `Last published on ${year}.`,
        recommendation: "Review maintenance status and evaluate actively maintained alternatives if security-sensitive.",
        category: "reliability",
        confidence: "medium",
        location: { file: "package.json" },
      });
    }
  }

  if (
    !result.osvError &&
    result.vulnerabilities.length === 0 &&
    result.packagesChecked > 0
  ) {
    diagnostics.push({
      id: "supply-chain.osv-clean",
      severity: "success",
      title: `No known CVEs found across ${result.packagesChecked} dependencies (OSV.dev)`,
      message: result.fromCache ? "Verified using cached OSV.dev response." : "Verified live against OSV.dev API.",
      category: "security",
      confidence: "high",
    });
  }

  return diagnostics;
}
