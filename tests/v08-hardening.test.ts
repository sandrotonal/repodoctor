import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { EXIT_CODES, shouldFailScan } from "../src/core/exit-codes.js";
import { scanProject } from "../src/core/scanner.js";
import { createUnifiedDiff } from "../src/fixes.js";
import { detectCircularDependencies, detectWorkspaces, parsePnpmWorkspaceYaml } from "../src/detectors/workspaces.js";
import { generateHtmlReport } from "../src/output/html.js";
import { generateSarifReport } from "../src/output/sarif.js";
import { TOOL_VERSION } from "../src/core/version.js";
import { makeFixture, removeFixture } from "./helpers/fixtures.js";

const execFileAsync = promisify(execFile);
const distEntry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

describe("v0.8.0 Hardening & Bugfixes", () => {
  it("ignores suppressed diagnostics in shouldFailScan", () => {
    expect(
      shouldFailScan(
        [{ severity: "critical", suppressed: true }, { severity: "warning", suppressed: true }],
        { ci: true, strict: true, failOn: "info" },
      ),
    ).toBe(false);
  });

  it("emits scan.limit-reached warning when maxFiles is exceeded", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "limit-test" }),
      "src/a.ts": "export const a = 1;\n",
      "src/b.ts": "export const b = 2;\n",
      "src/c.ts": "export const c = 3;\n",
    });
    try {
      const res = await scanProject(root, { maxFiles: 1 });
      expect(res.coverage?.scanLimitReached).toBe(true);
      expect(res.diagnostics.some((d) => d.id === "scan.limit-reached" && d.severity === "warning")).toBe(true);
    } finally {
      await removeFixture(root);
    }
  });

  it("supports opt-in includeTests for secret scanning", async () => {
    const fakeToken = ["ghp_", "ZzYyXxWwVvUuTtSsRrQqPpOoNnMmLlKk1234"].join("");
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "tests-scan" }),
      "tests/secret.ts": `export const t = "${fakeToken}";\n`,
    });
    try {
      const skipped = await scanProject(root, { includeTests: false });
      expect(skipped.diagnostics.some((d) => d.id.startsWith("secret.github-token:"))).toBe(false);

      const included = await scanProject(root, { includeTests: true });
      expect(included.diagnostics.some((d) => d.id.startsWith("secret.github-token:"))).toBe(true);
    } finally {
      await removeFixture(root);
    }
  });

  it("produces an accurate LCS unified diff", () => {
    const diff = createUnifiedDiff("a.txt", "line1\nline2\nline1\n", "line1\nline3\nline1\n");
    expect(diff).toContain("-line2");
    expect(diff).toContain("+line3");
    expect(diff).toContain(" line1");
  });

  it("parses pnpm-workspace.yaml globs with exclusions and detects circular deps", async () => {
    expect(parsePnpmWorkspaceYaml("packages:\n  - 'packages/*'\n  - '!packages/legacy'\nother: true\n")).toEqual([
      "packages/*",
      "!packages/legacy",
    ]);

    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "mono" }),
      "pnpm-workspace.yaml": "packages:\n  - 'services/*'\n  - '!services/ignored'\n",
      "services/alpha/package.json": JSON.stringify({
        name: "@mono/alpha",
        dependencies: { "@mono/beta": "workspace:*" },
      }),
      "services/beta/package.json": JSON.stringify({
        name: "@mono/beta",
        dependencies: { "@mono/alpha": "workspace:*" },
      }),
      "services/ignored/package.json": JSON.stringify({
        name: "@mono/ignored",
      }),
    });

    try {
      const ws = await detectWorkspaces(root, { name: "mono" });
      expect(ws.packages.map((p) => p.name)).toEqual(["@mono/alpha", "@mono/beta"]);
      expect(ws.circularDependencies).toHaveLength(1);
      expect(detectCircularDependencies(ws.packages).length).toBe(1);
    } finally {
      await removeFixture(root);
    }
  });

  it("passes button reference explicitly in HTML filter and includes SARIF partialFingerprints", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "report-check" }),
    });
    try {
      const res = await scanProject(root);
      const html = generateHtmlReport(res);
      expect(html).toContain("function filterDiags(severity, btn)");
      expect(html).toContain("onclick=\"filterDiags('all', this)\"");

      const sarif = JSON.parse(generateSarifReport(res)) as {
        runs: Array<{ tool: { driver: { version: string } }; results: Array<{ partialFingerprints?: Record<string, string> }> }>;
      };
      expect(sarif.runs[0]?.tool.driver.version).toBe(TOOL_VERSION);
      for (const item of sarif.runs[0]?.results ?? []) {
        expect(item.partialFingerprints?.repodoctorFingerprint).toBeDefined();
      }
    } finally {
      await removeFixture(root);
    }
  });

  it("returns exit code 2 for invalid numeric CLI flags", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "bad-cli" }),
    });
    try {
      let exitCode = 0;
      let stderr = "";
      try {
        await execFileAsync(process.execPath, [distEntry, root, "--max-files", "abc"]);
      } catch (err) {
        const e = err as { code?: number; stderr?: string };
        exitCode = e.code ?? 0;
        stderr = e.stderr ?? "";
      }
      expect(exitCode).toBe(EXIT_CODES.CLI_USAGE_ERROR);
      expect(stderr).toContain("Invalid --max-files value");
    } finally {
      await removeFixture(root);
    }
  });
});
