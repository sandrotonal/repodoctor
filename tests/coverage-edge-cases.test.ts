import { execFile } from "node:child_process";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { runOnlineSupplyChainAudit } from "../src/detectors/online-audit.js";
import { scanSecrets, scanSecretsFromText, evaluateConfidence } from "../src/detectors/secrets.js";
import { scanGitHistorySecrets, scanGitStagedSecrets } from "../src/detectors/git-secrets.js";
import { scanProject } from "../src/core/scanner.js";
import { checkWorkspaces } from "../src/checks/workspaces.js";
import { renderJson } from "../src/output/json.js";
import { checkConfigs } from "../src/checks/configs.js";
import { makeFixture, removeFixture } from "./helpers/fixtures.js";

const execFileAsync = promisify(execFile);

describe("Edge-Case Coverage: Online Audit, Secrets, Git, and Scanner", () => {
  it("handles Unicode, split strings, comments, docs, and low-entropy tokens in secret detector", () => {
    const unicodeText = `const açıklama = "türkçe-metin-ğüşiöç-🔑";\nconst safe = "placeholder-api-key";\n`;
    expect(scanSecretsFromText(unicodeText, "src/i18n.ts").filter((f) => !f.suppressed)).toHaveLength(0);

    // Low entropy repeated token
    const low = evaluateConfidence("secret.generic-high-entropy", "AAAAAAAAAAAAAAAAAAAAAAAAAA", "src/a.ts");
    expect(low.suppressed).toBe(true);

    // Generic placeholder containing env reference
    const envRef = evaluateConfidence("secret.bearer-token", "${process.env.API_TOKEN_VALUE}", "src/a.ts");
    expect(envRef.suppressed).toBe(true);

    // Non-matching docs path gives medium confidence for real-looking token
    const docHit = evaluateConfidence("secret.github-token", ["ghp_", "9xA2mK8qL4vP1rT6yU3wZ7cB5nM0jH8kD2eF"].join(""), "docs/guide.md");
    expect(docHit.confidence).toBe("medium");
    expect(docHit.suppressed).toBe(false);

    // Empty line / zero-length guard
    expect(scanSecretsFromText("\n   \n", "src/empty.ts")).toEqual([]);
  });

  it("handles online-audit caching, poisoned cache rejection, chunking, HTTP 500, and npm 404", async () => {
    const runTag = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const deps: Record<string, string> = {};
    for (let i = 0; i < 105; i++) {
      deps[`rd-test-${runTag}-${i}`] = "1.0.0";
    }

    let osvHits = 0;
    const okFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("api.osv.dev")) {
        osvHits += 1;
        const count = osvHits === 1 ? 100 : 5;
        return new Response(JSON.stringify({ results: Array.from({ length: count }, () => ({})) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("-0")) {
        return new Response("not found", { status: 404 });
      }
      return new Response(JSON.stringify({ repository: { url: "https://github.com/x/y" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const first = await runOnlineSupplyChainAudit(
      { dependencies: deps },
      { fetchFn: okFetch, useCache: true, maxRegistryChecks: 2, cacheTtlMs: 60_000 },
    );
    expect(first.packagesChecked).toBe(105);
    expect(osvHits).toBe(2); // 100 + 5 chunking
    expect(first.osvError).toBeNull();
    expect(first.fromCache).toBe(false);

    // Second call must hit cache
    const second = await runOnlineSupplyChainAudit(
      { dependencies: deps },
      { fetchFn: okFetch, useCache: true, maxRegistryChecks: 2, cacheTtlMs: 60_000 },
    );
    expect(second.fromCache).toBe(true);
    expect(osvHits).toBe(2);

    // Verify poisoned cache entry is rejected gracefully
    const cacheDir = path.join(os.tmpdir(), "repodoctor-online-cache");
    await mkdir(cacheDir, { recursive: true });
    const singlePkg = [{ name: "rd-poison-test-pkg", version: "1.0.0" }];
    const key = `osv-${createHash("sha256").update(JSON.stringify(singlePkg)).digest("hex").slice(0, 24)}`;
    const poisonedFile = path.join(cacheDir, `${key}.json`);
    await writeFile(
      poisonedFile,
      JSON.stringify({ schemaVersion: 2, cachedAt: Date.now(), integrity: "bad-hash", data: [{ id: "FAKE" }] }),
      "utf8",
    );

    try {
      const serverErrFetch: typeof fetch = async () => new Response("error", { status: 500 });
      const res = await runOnlineSupplyChainAudit(
        { dependencies: { "rd-poison-test-pkg": "1.0.0" } },
        { fetchFn: serverErrFetch, useCache: true },
      );
      expect(res.fromCache).toBe(false);
      expect(res.osvError).toContain("HTTP 500");
    } finally {
      await unlink(poisonedFile).catch(() => {});
    }

    // Empty package.json returns fast
    const emptyRes = await runOnlineSupplyChainAudit(null, { fetchFn: okFetch, useCache: false });
    expect(emptyRes.packagesChecked).toBe(0);
  });

  it("handles non-git directory and empty git repository gracefully in git-secrets", async () => {
    const missingDir = path.join(os.tmpdir(), `rd-definitely-missing-${Date.now()}`);
    const stagedErr = await scanGitStagedSecrets(missingDir);
    expect(stagedErr.error).not.toBeNull();
    expect(stagedErr.findings).toEqual([]);

    const historyErr = await scanGitHistorySecrets(missingDir);
    expect(historyErr.error).not.toBeNull();
    expect(historyErr.commitsScanned).toBe(0);

    const emptyGit = await makeFixture({});
    try {
      await execFileAsync("git", ["init"], { cwd: emptyGit });
      const historyEmpty = await scanGitHistorySecrets(emptyGit, { maxCommits: 5 });
      expect(historyEmpty.error).not.toBeNull();
    } finally {
      await removeFixture(emptyGit);
    }
  });

  it("scans binary/large files safely and populates standardized diagnostic metadata", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "meta-test", version: "1.0.0" }),
      "src/valid.ts": "export const ok = true;\n",
      "src/huge.ts": "a".repeat(2048),
      "src/bin.ts": Buffer.from([0x00, 0x01, 0x02, 0x03]).toString("utf8"),
      ".repodoctorignore": "bad[unclosed\n",
      "repodoctor.config.json": JSON.stringify({ typoKey: true }),
    });

    try {
      const sec = await scanSecrets(root, null, { maxFileSize: 512 });
      expect(sec.skippedReasons.tooLarge).toBeGreaterThanOrEqual(1);

      const res = await scanProject(root, {
        online: true,
        onlineOptions: {
          useCache: false,
          fetchFn: async () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
        },
        baseline: {
          schemaVersion: 1,
          toolVersion: "0.8.2",
          root: ".",
          createdAt: new Date().toISOString(),
          findings: [{ id: "old.fixed", fingerprint: "deadbeefdeadbeef", title: "Gone" }],
        },
      });

      expect(res.diagnostics.some((d) => d.id === "ignore.syntax-error")).toBe(true);
      expect(res.diagnostics.some((d) => d.id === "config.invalid")).toBe(true);
      expect(res.diagnostics.some((d) => d.id === "baseline.stale")).toBe(true);
      for (const d of res.diagnostics) {
        expect(d.category).toBeDefined();
        expect(d.confidence).toBeDefined();
        expect(d.fingerprint).toBeDefined();
      }

      // Verify renderJson writes valid redacted JSON to stdout
      const origWrite = process.stdout.write.bind(process.stdout);
      let captured = "";
      process.stdout.write = ((chunk: string | Uint8Array) => {
        captured += String(chunk);
        return true;
      }) as typeof process.stdout.write;
      try {
        renderJson(res);
      } finally {
        process.stdout.write = origWrite;
      }
      expect(JSON.parse(captured).packageJson.content).toBeUndefined();
    } finally {
      await removeFixture(root);
    }
  });

  it("reports circular workspace dependencies and Docker/TS config issues", () => {
    const wsDiags = checkWorkspaces({
      isMonorepo: true,
      tool: "pnpm",
      packages: [],
      versionDrifts: [{ packageName: "zod", versions: [{ workspaceName: "a", version: "3.22.0" }, { workspaceName: "b", version: "3.23.0" }] }],
      circularDependencies: [["@app/a", "@app/b", "@app/a"]],
    });
    expect(wsDiags.some((d) => d.id.startsWith("monorepo.circular-dependency:"))).toBe(true);
    expect(wsDiags.some((d) => d.id === "monorepo.version-drift:zod")).toBe(true);

    const cfgDiags = checkConfigs({
      typescript: {
        exists: false,
        valid: false,
        parseError: null,
        strict: false,
        skipLibCheck: false,
        hasTsFiles: true,
      },
      docker: {
        hasDockerfile: true,
        dockerfileNames: ["Dockerfile"],
        hasDockerignore: false,
        ignoresNodeModules: false,
        ignoresEnv: false,
        ignoresGit: false,
      },
      exposedFiles: [{ name: "id_rsa", reason: "Private SSH key", severity: "critical" }],
    });
    expect(cfgDiags.some((d) => d.id === "typescript.missing-config")).toBe(true);
    expect(cfgDiags.some((d) => d.id === "docker.missing-dockerignore")).toBe(true);
    expect(cfgDiags.some((d) => d.id === "security.exposed-file:id_rsa")).toBe(true);

    // Custom rule match cap + secret scan error resilience on missing dir
    const customPattern = { id: "secret.custom.tok", name: "Tok", pattern: /TOK_[0-9]{4}/g, severity: "warning" as const };
    const many = Array.from({ length: 60 }, (_, i) => `TOK_${String(1000 + i)}`).join(" ");
    expect(scanSecretsFromText(many, "src/many.ts", [customPattern]).length).toBeLessThanOrEqual(50);
  });
});
