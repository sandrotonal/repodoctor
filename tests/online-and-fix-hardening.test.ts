import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { runOnlineSupplyChainAudit } from "../src/detectors/online-audit.js";
import { applyFixes } from "../src/fixes.js";
import { makeFixture, removeFixture } from "./helpers/fixtures.js";

describe("P1: Online Audit Privacy/Retry & Auto-Fix Backup Guards", () => {
  it("retries transient 429 and sends only package names and versions (no source/secrets)", async () => {
    let osvCalls = 0;
    const capturedBodies: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes("api.osv.dev")) {
        osvCalls += 1;
        if (init?.body) capturedBodies.push(String(init.body));
        if (osvCalls === 1) {
          return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } });
        }
        return new Response(JSON.stringify({ results: [{}] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ repository: { url: "https://github.com/chalk/chalk" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const res = await runOnlineSupplyChainAudit(
      {
        dependencies: { chalk: "^5.4.1" },
        scripts: { start: "SECRET=TOP_SECRET_VALUE node index.js" },
      },
      { fetchFn: mockFetch, useCache: false },
    );

    expect(osvCalls).toBe(2);
    expect(res.osvError).toBeNull();
    expect(capturedBodies.join(" ")).not.toContain("TOP_SECRET_VALUE");
    expect(capturedBodies.join(" ")).toContain("chalk");
  });

  it("creates .repodoctor.bak backup when backup option is enabled during auto-fix", async () => {
    const root = await makeFixture({
      ".gitignore": "node_modules\n",
      ".env": "FOO=bar\n",
    });

    try {
      const report = await applyFixes(
        root,
        [{ id: "env.not-gitignored", severity: "warning", title: ".env not gitignored" }],
        { backup: true },
      );

      expect(report.applied.length).toBe(1);
      const backup = await readFile(path.join(root, ".gitignore.repodoctor.bak"), "utf8");
      const updated = await readFile(path.join(root, ".gitignore"), "utf8");
      expect(backup).toBe("node_modules\n");
      expect(updated).toContain(".env");
    } finally {
      await removeFixture(root);
    }
  });
});
