import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { scanGitHistorySecrets, scanGitStagedSecrets } from "../src/detectors/git-secrets.js";
import { makeFixture, removeFixture } from "./helpers/fixtures.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

describe("Git Staged & History Secret Scanner", () => {
  it("detects leaked secrets in staged changes and commit history without exposing raw secrets", async () => {
    const root = await makeFixture({
      "package.json": JSON.stringify({ name: "git-sec-test" }),
    });
    const fakeToken = ["ghp_", "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789"].join("");

    try {
      await git(root, ["init"]);
      await git(root, ["config", "user.email", "test@example.com"]);
      await git(root, ["config", "user.name", "RepoDoctor Test"]);

      await writeFile(path.join(root, "config.ts"), `export const gh = "${fakeToken}";\n`, "utf8");
      await git(root, ["add", "config.ts"]);

      const staged = await scanGitStagedSecrets(root);
      expect(staged.error).toBeNull();
      expect(staged.findings.length).toBe(1);
      expect(staged.findings[0]?.ruleId).toBe("secret.github-token");
      expect(JSON.stringify(staged)).not.toContain(fakeToken);

      await git(root, ["commit", "-m", "add config"]);

      // Remove secret in a follow-up commit
      await writeFile(path.join(root, "config.ts"), `export const gh = process.env.GH_TOKEN;\n`, "utf8");
      await git(root, ["add", "config.ts"]);
      await git(root, ["commit", "-m", "remove hardcoded token"]);

      const history = await scanGitHistorySecrets(root, { maxCommits: 10 });
      expect(history.error).toBeNull();
      expect(history.commitsScanned).toBeGreaterThanOrEqual(2);
      expect(history.findings.length).toBe(1);
      expect(history.findings[0]?.ruleId).toBe("secret.github-token");
      expect(history.findings[0]?.commitHash).toMatch(/^[0-9a-f]{7,12}$/i);
      expect(JSON.stringify(history)).not.toContain(fakeToken);
    } finally {
      await removeFixture(root);
    }
  });
});
