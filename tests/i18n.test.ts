import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  formatGuide,
  getMessages,
  normalizeLocale,
  resolveLocale,
  translateDiagnostic,
} from "../src/core/i18n.js";
import { scanProject } from "../src/core/scanner.js";
import { formatScan } from "../src/output/terminal.js";
import { generateHtmlReport } from "../src/output/html.js";
import { generateMarkdownReport } from "../src/output/markdown.js";
import { EXIT_CODES } from "../src/core/exit-codes.js";
import { makeFixture, removeFixture } from "./helpers/fixtures.js";

const execFileAsync = promisify(execFile);
const distEntry = fileURLToPath(new URL("../dist/index.js", import.meta.url));

describe("Multi-language (i18n) Support", () => {
  it("normalizes and resolves supported locales", () => {
    expect(normalizeLocale("tr_TR.UTF-8")).toBe("tr");
    expect(normalizeLocale("de-DE")).toBe("de");
    expect(normalizeLocale("EN")).toBe("en");
    expect(normalizeLocale("xx")).toBeNull();
    expect(resolveLocale("de")).toBe("de");
    expect(resolveLocale(undefined, "tr")).toBe("tr");
  });

  it("translates known diagnostics and leaves custom ones untouched", () => {
    const tr = translateDiagnostic(
      { id: "project.directory", severity: "success", title: "Project directory detected" },
      "tr",
    );
    expect(tr.title).toBe("Proje dizini algılandı");

    const de = translateDiagnostic(
      { id: "security.clean", severity: "success", title: "No hardcoded secrets" },
      "de",
    );
    expect(de.title).toContain("Keine fest codierten Secrets");

    const custom = translateDiagnostic(
      { id: "secret.custom.corp", severity: "critical", title: "Custom leak" },
      "tr",
    );
    expect(custom.title).toBe("Custom leak");
  });

  it("localizes terminal, HTML, Markdown, and guide output in tr/de/en", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "i18n-demo" }),
    });
    try {
      const scanTr = await scanProject(root, { lang: "tr" });
      expect(scanTr.locale).toBe("tr");
      expect(formatScan(scanTr, "plain")).toContain("Proje taranıyor...");
      expect(generateHtmlReport(scanTr)).toContain('<html lang="tr">');
      expect(generateMarkdownReport(scanTr)).toContain("RepoDoctor Tanı Raporu");

      const scanDe = await scanProject(root, { lang: "de" });
      expect(formatScan(scanDe, "plain")).toContain("Projekt wird gescannt...");
      expect(generateHtmlReport(scanDe)).toContain('<html lang="de">');
      expect(generateMarkdownReport(scanDe)).toContain("RepoDoctor Diagnosebericht");

      expect(getMessages("tr").grades.excellent).toBe("MÜKEMMEL");
      expect(getMessages("de").grades.excellent).toBe("EXZELLENT");
      expect(formatGuide("tr")).toContain("RepoDoctor Komut ve Özellik Rehberi");
      expect(formatGuide("de")).toContain("RepoDoctor Befehls- und Funktionsübersicht");
    } finally {
      await removeFixture(root);
    }
  });

  it("supports CLI --lang and guide command, and rejects invalid locales with exit code 2", async () => {
    const { stdout } = await execFileAsync(process.execPath, [distEntry, "guide", "--lang", "tr"]);
    expect(stdout).toContain("Komutlar");
    expect(stdout).toContain("--lang <en|tr|de>");

    let code = 0;
    try {
      await execFileAsync(process.execPath, [distEntry, "guide", "--lang", "jp"]);
    } catch (err) {
      code = (err as { code?: number }).code ?? 0;
    }
    expect(code).toBe(EXIT_CODES.CLI_USAGE_ERROR);
  });
});
