import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { scanSecretsFromText, type CustomSecretRule, type SecretFinding } from "./secrets.js";

const execFileAsync = promisify(execFile);

export interface GitHistorySecretFinding extends SecretFinding {
  commitHash: string;
}

export interface GitSecretScanResult {
  mode: "staged" | "history";
  findings: GitHistorySecretFinding[];
  error: string | null;
  commitsScanned?: number;
}

export interface GitHistoryScanOptions {
  maxCommits?: number;
  extraRules?: CustomSecretRule[];
}

const MAX_GIT_BUFFER_BYTES = 16 * 1024 * 1024; // 16 MB

function parseUnifiedDiffAdditions(
  diffOutput: string,
  extraRules: CustomSecretRule[],
  trackCommits: boolean,
): { findings: GitHistorySecretFinding[]; commitsSeen: number } {
  const findings: GitHistorySecretFinding[] = [];
  const seen = new Set<string>();
  const lines = diffOutput.split(/\r?\n/);

  let currentCommit = "staged";
  let commitsSeen = 0;
  let currentFile = "";
  let currentNewLine = 0;

  for (const rawLine of lines) {
    if (trackCommits && rawLine.startsWith("commit ")) {
      const sha = rawLine.slice(7).trim().slice(0, 12);
      if (/^[0-9a-f]{7,12}$/i.test(sha)) {
        currentCommit = sha;
        commitsSeen += 1;
        currentFile = "";
        currentNewLine = 0;
        continue;
      }
    }

    if (rawLine.startsWith("+++ b/")) {
      currentFile = rawLine.slice(6).replace(/\\/g, "/");
      continue;
    }

    if (rawLine.startsWith("+++ /dev/null")) {
      currentFile = "";
      continue;
    }

    if (rawLine.startsWith("@@ ")) {
      const match = /\+(\d+)/.exec(rawLine);
      currentNewLine = match ? parseInt(match[1]!, 10) : 1;
      continue;
    }

    if (!currentFile) continue;

    if (rawLine.startsWith("+") && !rawLine.startsWith("+++")) {
      const addedContent = rawLine.slice(1);
      const lineFindings = scanSecretsFromText(addedContent, currentFile, extraRules);
      for (const f of lineFindings) {
        if (f.suppressed) continue;
        const dedupeKey = `${f.ruleId}::${currentFile}::${f.maskedMatch}::${currentCommit}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        findings.push({
          ...f,
          line: currentNewLine > 0 ? currentNewLine : f.line,
          commitHash: currentCommit,
        });
      }
      currentNewLine += 1;
    } else if (!rawLine.startsWith("-")) {
      currentNewLine += 1;
    }
  }

  return { findings, commitsSeen };
}

export async function scanGitStagedSecrets(
  root: string,
  extraRules: CustomSecretRule[] = [],
): Promise<GitSecretScanResult> {
  try {
    const { stdout } = await execFileAsync(
      "git",
      ["diff", "--cached", "-U0", "--no-color", "--diff-filter=ACMR"],
      {
        cwd: root,
        maxBuffer: MAX_GIT_BUFFER_BYTES,
      },
    );

    const { findings } = parseUnifiedDiffAdditions(stdout, extraRules, false);
    return { mode: "staged", findings, error: null };
  } catch (err) {
    return {
      mode: "staged",
      findings: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function scanGitHistorySecrets(
  root: string,
  options: GitHistoryScanOptions = {},
): Promise<GitSecretScanResult> {
  const maxCommits = options.maxCommits ?? 100;
  const extraRules = options.extraRules ?? [];

  try {
    const { stdout } = await execFileAsync(
      "git",
      ["log", `-n`, String(maxCommits), "-p", "-U0", "--no-color", "--pretty=format:commit %H"],
      {
        cwd: root,
        maxBuffer: MAX_GIT_BUFFER_BYTES,
      },
    );

    const { findings, commitsSeen } = parseUnifiedDiffAdditions(stdout, extraRules, true);
    return {
      mode: "history",
      findings,
      error: null,
      commitsScanned: commitsSeen,
    };
  } catch (err) {
    return {
      mode: "history",
      findings: [],
      error: err instanceof Error ? err.message : String(err),
      commitsScanned: 0,
    };
  }
}
