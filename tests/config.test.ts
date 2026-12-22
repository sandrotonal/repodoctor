import { describe, expect, it } from "vitest";
import path from "node:path";
import { readFile } from "node:fs/promises";
import {
  applyRuleOverrides,
  createDefaultConfigFile,
  loadRepoDoctorConfig,
  validateConfig,
} from "../src/core/config.js";
import { scanProject } from "../src/core/scanner.js";
import { makeFixture, removeFixture } from "./helpers/fixtures.js";

describe("Config & Rule Engine", () => {
  it("validates valid config and compiles custom secret rules", () => {
    const res = validateConfig({
      maxFiles: 2500,
      maxFileSizeKb: 512,
      includeTests: true,
      online: false,
      failOn: "critical",
      ignore: ["vendor/**"],
      rules: { "env.example-missing": "off", "typescript.missing-config": "info" },
      customSecretRules: [
        {
          id: "internal-token",
          name: "Internal API Token",
          pattern: "INT_[A-Z0-9]{16}",
          severity: "critical",
        },
      ],
    });

    expect(res.errors).toEqual([]);
    expect(res.config.maxFiles).toBe(2500);
    expect(res.config.includeTests).toBe(true);
    expect(res.compiledSecretRules.length).toBe(1);
    expect(res.compiledSecretRules[0]?.id).toBe("secret.custom.internal-token");
  });

  it("reports validation errors for bad fields and unsafe regexes", () => {
    const res = validateConfig({
      maxFiles: -10,
      failOn: "fatal",
      ignore: "not-an-array",
      rules: { foo: "banana" },
      customSecretRules: [
        { id: "bad", name: "Bad", pattern: "(a+)+$" },
        { id: "broken", name: "Broken", pattern: "[unclosed" },
      ],
    });

    expect(res.errors.length).toBeGreaterThanOrEqual(5);
    expect(res.compiledSecretRules).toHaveLength(0);
  });

  it("applies rule disable and severity overrides", () => {
    const updated = applyRuleOverrides(
      [
        { id: "env.example-missing", severity: "info", title: "Missing example" },
        { id: "secret.aws-key:src/a.ts:1", severity: "critical", title: "AWS leak" },
        { id: "project.directory", severity: "success", title: "OK" },
      ],
      {
        "env.example-missing": "off",
        "secret.aws-key": "warning",
      },
    );

    expect(updated.find((d) => d.id === "env.example-missing")).toBeUndefined();
    expect(updated.find((d) => d.id === "secret.aws-key:src/a.ts:1")?.severity).toBe("warning");
    expect(updated.find((d) => d.id === "project.directory")?.severity).toBe("success");
  });

  it("integrates custom secret rules and config errors into scanProject", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "cfg-test" }),
      "repodoctor.config.json": JSON.stringify({
        customSecretRules: [
          {
            id: "corp-key",
            name: "Corp Secret Key",
            pattern: "(CORP_SECRET_[A-Za-z0-9]{12,})",
            severity: "critical",
          },
        ],
        rules: { "env.example-missing": "off" },
      }),
      "src/app.ts": 'export const k = "CORP_SECRET_98xK2pLmQ4zW";\n',
    });

    try {
      const res = await scanProject(root);
      const custom = res.diagnostics.find((d) => d.id.startsWith("secret.custom.corp-key:"));
      expect(custom).toBeDefined();
      expect(custom?.severity).toBe("critical");
      expect(JSON.stringify(res)).not.toContain("CORP_SECRET_98xK2pLmQ4zW");
    } finally {
      await removeFixture(root);
    }
  });

  it("creates default repodoctor.config.json without overwriting existing", async () => {
    const root = await makeFixture({});
    try {
      const first = await createDefaultConfigFile(root);
      expect(first.created).toBe(true);
      const loaded = await loadRepoDoctorConfig(root);
      expect(loaded.errors).toEqual([]);
      expect(loaded.config.maxFiles).toBe(5000);

      const content = await readFile(path.join(root, "repodoctor.config.json"), "utf8");
      expect(content).toContain("customSecretRules");

      const second = await createDefaultConfigFile(root);
      expect(second.created).toBe(false);
    } finally {
      await removeFixture(root);
    }
  });
});
