import { describe, expect, it } from "vitest";
import { extractCheckablePackages, runOnlineSupplyChainAudit } from "../src/detectors/online-audit.js";
import { checkOnlineAudit } from "../src/checks/online-audit.js";

describe("Online Supply-Chain & CVE Audit", () => {
  it("normalizes semver ranges and skips non-registry specs", () => {
    const pkgs = extractCheckablePackages({
      dependencies: {
        lodash: "^4.17.20",
        "@scope/local": "workspace:*",
        "git-dep": "git+https://github.com/org/repo.git",
        "file-dep": "file:../other",
        "star-dep": "*",
        "http-dep": "http://example.com/pkg.tgz",
      },
      devDependencies: {
        typescript: "~5.7.2",
      },
    });

    expect(pkgs).toEqual([
      { name: "lodash", version: "4.17.20" },
      { name: "typescript", version: "5.7.2" },
    ]);
  });

  it("parses OSV.dev vulnerabilities and live npm deprecation/staleness metadata", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.osv.dev")) {
        return new Response(
          JSON.stringify({
            results: [
              {
                vulns: [
                  {
                    id: "GHSA-29mw-wpgm-hmr9",
                    summary: "Prototype pollution in lodash",
                    references: [{ url: "https://github.com/advisories/GHSA-29mw-wpgm-hmr9" }],
                  },
                ],
              },
              {},
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url.includes("registry.npmjs.org/lodash")) {
        return new Response(
          JSON.stringify({
            deprecated: "Use native methods where possible",
            repository: { url: "https://github.com/lodash/lodash" },
            "dist-tags": { latest: "4.17.21" },
            time: { "4.17.21": "2021-02-20T00:00:00.000Z" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          repository: { url: "https://github.com/example/oldpkg" },
          "dist-tags": { latest: "1.0.0" },
          time: { "1.0.0": "2018-01-01T00:00:00.000Z" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };

    const result = await runOnlineSupplyChainAudit(
      {
        dependencies: { lodash: "^4.17.20", oldpkg: "1.0.0" },
      },
      { fetchFn: mockFetch, useCache: false, staleYears: 3 },
    );

    expect(result.osvError).toBeNull();
    expect(result.vulnerabilities).toHaveLength(1);
    expect(result.vulnerabilities[0]?.id).toBe("GHSA-29mw-wpgm-hmr9");
    expect(result.registryFindings.some((f) => f.packageName === "lodash" && f.deprecatedMessage)).toBe(true);
    expect(result.registryFindings.some((f) => f.packageName === "oldpkg" && f.isStale)).toBe(true);

    const diagnostics = checkOnlineAudit(result);
    expect(diagnostics.some((d) => d.id.startsWith("supply-chain.cve:lodash:"))).toBe(true);
    expect(diagnostics.some((d) => d.id === "supply-chain.live-deprecated:lodash")).toBe(true);
    expect(diagnostics.some((d) => d.id === "supply-chain.stale-package:oldpkg")).toBe(true);
  });

  it("never reports network failures as security clean", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("ENOTFOUND offline");
    };

    const result = await runOnlineSupplyChainAudit(
      { dependencies: { chalk: "^5.4.1" } },
      { fetchFn: failingFetch, useCache: false },
    );

    expect(result.osvError).toContain("ENOTFOUND");
    const diagnostics = checkOnlineAudit(result);
    expect(diagnostics.some((d) => d.id === "supply-chain.osv-unavailable" && d.severity === "warning")).toBe(true);
    expect(diagnostics.some((d) => d.id === "supply-chain.osv-clean")).toBe(false);
  });
});
