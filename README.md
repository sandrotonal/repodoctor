<p align="center">
  <img src="https://img.shields.io/badge/TypeScript-3178C6.svg?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript">
  <img src="https://img.shields.io/badge/Node.js-339933.svg?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js">
  <img src="https://img.shields.io/badge/Next.js-000000.svg?style=for-the-badge&logo=nextdotjs&logoColor=white" alt="Next.js">
  <img src="https://img.shields.io/badge/Vite-646CFF.svg?style=for-the-badge&logo=vite&logoColor=white" alt="Vite">
  <img src="https://img.shields.io/badge/Monorepo-pnpm%20%7C%20Turbo-F69220.svg?style=for-the-badge&logo=pnpm&logoColor=white" alt="Monorepo">
  <img src="https://img.shields.io/badge/Security-Secret%20Scanner-red.svg?style=for-the-badge&logo=securityscorecard&logoColor=white" alt="Security">
  <img src="https://img.shields.io/badge/SARIF-GitHub%20Code%20Scanning-blue.svg?style=for-the-badge&logo=githubactions&logoColor=white" alt="SARIF">
  <img src="https://img.shields.io/badge/Version-0.8.3-0ea5e9?style=for-the-badge" alt="Version">
  <img src="https://img.shields.io/badge/License-MIT-8A2BE2?style=for-the-badge&logo=opensourceinitiative&logoColor=white" alt="License">
</p>

# RepoDoctor

**English** · [Türkçe](README.tr.md) · [Deutsch](README.de.md)

> **Local-first repository health, security, framework, and monorepo diagnostic engine.**  
> Diagnose why your project fails to install, build, or deploy — and catch leaked secrets before you push.

RepoDoctor inspects your codebase locally. Source code and secrets **never leave your machine** (in `--online` mode, only package names and semver strings are sent to OSV.dev and the npm registry).

---

## Measured Benchmarks (Node.js v22, Windows)

| Repo Size | Mode | Duration | Throughput | Peak RSS | RSS Delta | Limit Reached |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **1,001 files** | Default | `1,009 ms` | `992 files/s` | `94.7 MB` | `+7.6 MB` | No |
| **5,000 files** (10k repo) | Default cap | `4,602 ms` | `1,086 files/s` | `109.5 MB` | `+23.1 MB` | Yes |
| **10,001 files** | `--max-files 12000` | `8,277 ms` | `1,208 files/s` | `111.5 MB` | `+24.6 MB` | No |

*(Bounded-memory single-pass walker: doubling from 5,000 to 10,001 files increased peak RSS by only **+2.0 MB**.)*

---

## Screenshots

### Interactive HTML Dashboard (English & Türkçe)

![RepoDoctor HTML Dashboard (English)](assets/html-dashboard-en.png)

![RepoDoctor HTML Dashboard (Türkçe)](assets/html-dashboard-tr.png)

### Terminal Panel UI & Localized Guide (`--style panel` / `guide --lang tr`)

![RepoDoctor Terminal Panel UI](assets/terminal-panel.png)

![RepoDoctor Turkish Guide](assets/guide-tr.png)

---

## Multi-Language Support (`--lang en|tr|de`)

RepoDoctor supports **English (`en`)**, **Turkish (`tr`)**, and **German (`de`)** across terminal output, HTML reports, Markdown reports, benchmark metrics, and the built-in `guide` command:

```bash
repodoctor --lang tr               # Turkish scan output
repodoctor --lang de               # German scan output
repodoctor --lang tr --html r.html # Turkish interactive HTML dashboard
repodoctor guide --lang tr         # Full command/flag/exit-code guide in Turkish
```

Locale resolution order: `--lang` flag → `repodoctor.config.json` (`"lang"`) → `REPODOCTOR_LANG` / `LC_ALL` / `LC_MESSAGES` / `LANG` → default `en`.

---

## What's New in v0.8.3 (Production Security Hardening)

- **Zero Raw Secret Leakage Across All Exporters**: Raw `packageJson.content` is strictly stripped from `ScanResult` and replaced with a safe `PackageJsonSummary` (script names only, never commands). A unified `redactSensitiveData()` layer masks tokens, URL credentials, query secrets, Bearer headers, private key bodies, and dangerous script commands across JSON, HTML, Markdown, SARIF, and terminal outputs.
- **Expanded Secret & Infrastructure Coverage**: Added detection for AWS session/secret keys, Azure keys, GCP service accounts, npm tokens, `.npmrc` `_authToken`, PyPI, Docker Hub, GitLab, Bitbucket, Sentry DSN, SendGrid, Twilio, Cloudflare, Firebase, Stripe webhooks, `Authorization: Bearer`, context+entropy generic secrets, Kubernetes `Secret` YAML, Terraform `.tfstate`, `.docker/config.json`, and Docker Compose hardcoded passwords.
- **Strict Config & Custom Regex Safety**: Rejects unknown config properties, `Infinity`/`NaN`/overflow values, path traversal in `config.ignore`, duplicate custom rule IDs, symlinked config files, invalid regex flags (no longer silently stripped), and expanded ReDoS patterns.
- **Zero Production Vulnerabilities**: Upgraded `semver` to `^7.8.6` (`GHSA-rfgr-cjwv-66j6` resolved) — `npm audit --omit=dev` reports **0 vulnerabilities**.
- **Hardened Online Audit & Auto-Fix**: Exponential backoff retry for HTTP `429`/5xx, SHA-256 versioned cache integrity checks (schema v2), `ALLOWED_FIX_FILES` allowlist, TOCTOU hash checks, and opt-in `--backup` (`.repodoctor.bak`) support.
- **Production CI Matrix & Coverage Gate**: Node `18/20/22` (Linux) + Node `22` (Windows), production audit, `npm pack` clean consumer smoke test, Dependabot, and `v8` coverage thresholds (`vitest run --coverage`).

---

## What's New in v0.8.0

- **Single-Pass Bounded-Memory File Walker**: Unified repository traversal reads each eligible file once for both AST import analysis and secret scanning, applies global `.repodoctorignore` rules before disk reads, skips symlinks safely, and emits a visible `scan.limit-reached` warning when `--max-files` is hit.
- **Configuration & Rule Engine (`repodoctor.config.json`)**: Strictly validated project config supporting `maxFiles`, `maxFileSizeKb`, `includeTests`, `online`, `failOn`, `ignore`, rule overrides (`"off" | "info" | "warning" | "critical"`), and custom secret regex rules (`repodoctor init-config`).
- **Live Supply-Chain & CVE Auditing (`--online` / `--offline`)**: Privacy-preserving checks against **OSV.dev** and the **npm registry** for real CVEs, live deprecation notices, and stale packages with disk caching, strict timeouts, and honest failure reporting (never treats network failures as clean). Only package names and semver versions are transmitted.
- **Git Staged & Commit History Secret Scanning (`--staged` / `--history`)**: Scans staged changes instantaneously in pre-commit hooks (`init-hook` now runs `--ci --staged`) and inspects recent commit history (`--history --history-depth 100`) to catch deleted leaked credentials.
- **Real Monorepo Workspace Globs & Cycle Detection**: Parses real `pnpm-workspace.yaml`, `lerna.json`, and `package.json` `workspaces` globs (including negation patterns) and detects circular internal workspace dependencies.
- **Programmatic TypeScript/Node.js SDK**: Published ESM library export (`import { scanProject, applyFixes, ... } from "@gucluyumhe/repodoctor"`) with generated `.d.ts` declarations.
- **Composite GitHub Action (`action.yml`)**: Plug-and-play CI integration with optional OSV.dev auditing, history scanning, SARIF uploads, and Markdown step summaries.
- **Core Hardening & Accuracy Fixes**: Proper LCS-based unified diffs for `--fix --dry-run`, `suppressed` diagnostic filtering in `shouldFailScan()`, strict numeric validation on CLI limit flags, single-source version synchronization, shared category grouping, SARIF `partialFingerprints`, and opt-in `--include-tests`.

---

## What's New in v0.6.0 / v0.7.0 (Enterprise Hardening)

- **Large Repo Benchmark Engine**: Measure scanning performance, memory footprint, throughput (files/sec and MB/sec), and detailed skip reasons (`repodoctor benchmark [dir] [--json]`).
- **Deep Supply-Chain Security**: Flags dangerous lifecycle install scripts (`curl | sh`, `wget | sh`, `powershell -enc`, `base64 -d | sh`), unencrypted HTTP/git dependencies, wildcard/latest versions, and typosquatting attacks against top npm packages using Levenshtein distance metrics.
- **Deterministic Exit Codes Contract**: Guaranteed status codes for CI/CD pipelines (0: SUCCESS, 1: FINDINGS_THRESHOLD, 2: CLI_USAGE_ERROR, 3: SCAN_ABORTED_IO, 4: EXPORT_FAILED) with `--fail-on <critical|warning|info>` and `--strict` options.
- **GitHub Action SHA Pinning**: `repodoctor init-ci --pin-actions` generates CI workflows with immutable 40-character commit SHAs instead of mutable tags.
- **Zero Raw Secret Leakage & Anti-Injection**: In-memory secret masking (`AKIA****PLE`), strict HTML escaping, Markdown sanitization, ANSI control character stripping, and path traversal guards.
- **Stale Baseline & Ignore Syntax Diagnostics**: Emits actionable warnings for invalid syntax in `.repodoctorignore` and flags stale entries in `.repodoctor-baseline.json`.
- **Shannon Entropy Confidence Scoring**: Eliminates false positives by evaluating mathematical entropy for high-entropy tokens, while suppressing dummy & documentation keys (`AKIAIOSFODNN7EXAMPLE`, `sk_test_...`).
- **Decoupled Dual Scoring**: Separate **Security Health (0–100)** and **Reliability Health (0–100)** scoring so non-critical lints never mask active security leaks.
- **TypeScript Compiler API AST Parser**: Source import scanning uses true AST parsing, completely eliminating false positives from code comments and string literals.
- **Multi-Package Manager CI Generation**: Command `init-ci -p <npm|pnpm|yarn|bun>` tailors GitHub Actions pipelines with respective setup actions and execution tools (`npx`, `pnpm dlx`, `yarn dlx`, `bunx`).
- **Safe Auto-Fix with Dry-Run**: Preview configuration fixes as unified diffs (`repodoctor --fix --dry-run`) protected by strict symlink and path traversal guards.

---

## Quick Start

No installation required:

```bash
npx @gucluyumhe/repodoctor
```

Run benchmark metrics on your repository:

```bash
npx @gucluyumhe/repodoctor benchmark
```

Generate a `.repodoctorignore` template:

```bash
npx @gucluyumhe/repodoctor init-ignore
```

Install automated CI workflow with pinned actions (supports npm, pnpm, yarn, bun):

```bash
npx @gucluyumhe/repodoctor init-ci --pin-actions
```

Install git pre-commit protection in 1 second:

```bash
npx @gucluyumhe/repodoctor init-hook
```

---

## Features & Diagnostic Modules

| Module | What RepoDoctor Detects |
| :--- | :--- |
| **Security & Secrets** | Real-time scanner for **hardcoded API keys** (Google Gemini, Anthropic Claude, OpenAI, AWS, HuggingFace, GitHub, Stripe, Slack, Discord, Telegram, JWTs, Private RSA/SSH Keys, Database credentials with passwords) with **Shannon entropy analysis**, dummy credential suppression, and **zero raw secret leakage** (strict in-memory masking). |
| **Package Supply Chain** | Detects **dangerous lifecycle scripts** (`curl\|sh`, `base64\|sh`, `powershell`), unencrypted git/http dependencies, wildcard versions, **typosquatting attacks** via Levenshtein distance (`cross-env.js`, `lodashs`, `axois`), deprecated packages, and missing licenses. |
| **Benchmark & Performance** | Benchmarks repository scanning throughput (files/sec, MB/sec), peak memory RSS delta, and granular skip telemetry (`ignored`, `binary`, `tooLarge`, `permissionDenied`, `unsupportedExtension`, `scanLimit`). |
| **CI/CD Workflow Health** | Scans `.github/workflows/` for missing checkouts, missing Node.js setup, unpinned action versions, missing node-version declarations, and unmonitored pull requests. Generates hardened CI with `--pin-actions`. |
| **Framework Health** | Deep checks for **Next.js** (`"use client"` components leaking `server-only` or database clients), **Vite & Next.js Env Prefix Mismatches** (e.g. using `NEXT_PUBLIC_` in Vite or `VITE_` in Next.js), and missing **TailwindCSS / PostCSS** configurations. |
| **Monorepo & Workspaces** | Inspects **pnpm workspaces**, **Turborepo**, **Lerna**, and **npm/yarn workspaces**. Flags **dependency version drift** across workspace sub-packages (`packages/*`, `apps/*`). |
| **TypeScript Health** | Validates `tsconfig.json`, flags disabled `strict` mode, missing `skipLibCheck`, and orphan `.ts` files without a configuration. |
| **Docker & DevOps** | Detects `Dockerfile` without `.dockerignore`, ensuring `node_modules`, `.env`, and `.git` are not accidentally leaked into image build contexts. |
| **Dependencies & Lockfiles** | Detects package managers (`npm`, `yarn`, `pnpm`, `bun`), ambiguous lockfiles, lockfile desyncs, plus **unused** & **undeclared** packages via **true TypeScript Compiler AST parsing** (ignoring code comments). |
| **Environment & Git** | Validates `.env` against `.env.example` key mismatches, checks unignored `.env` files (values are **never** logged or exported), and monitors git tree status. |
| **Live Port Conflicts** | Binds live TCP sockets to detect if ports declared in `.env` (`PORT=3000`) or `package.json` are already in use. |
| **Deterministic Baselines** | SHA-256 fingerprint snapshotting (`--baseline`, `--update-baseline`, `--new-only`) to suppress legacy findings on brownfield repositories with stale findings detection. |
| **Deterministic Exit Codes** | Strict exit code contract (0–4) with configurable threshold flags (`--fail-on <critical\|warning\|info>`, `--strict`). |
| **Multi-Format Export** | Beautiful terminal panel UI with animations, pure JSON (`--json`), **Interactive Dark-mode HTML Dashboard** (`--html`), **SARIF 2.1.0** for GitHub Code Scanning, and **GitHub Flavored Markdown** (`--markdown`) for Step Summaries. |
| **Smart Auto-Fix & Dry-Run** | Safely repairs configuration drift (`--fix`) with **path traversal guards**, **symlink guards**, and unified diff previews (`--fix --dry-run`). |

---

## Usage & CLI Options

```bash
repodoctor                             # Run diagnosis on current directory
repodoctor ./path/to/project           # Run diagnosis on a specific repository
repodoctor benchmark                   # Benchmark scanning throughput and memory usage
repodoctor benchmark --json            # Output benchmark telemetry as pure JSON
repodoctor init-ignore                 # Create a default .repodoctorignore template
repodoctor init-ci                     # Generate GitHub Actions CI workflow (auto-detects npm, pnpm, yarn, bun)
repodoctor init-ci --pin-actions       # Generate CI workflow with immutable action commit SHAs
repodoctor init-hook                   # Install git pre-commit hook to block secret leaks
repodoctor --lang tr                    # Output in Turkish (supported: en, tr, de)
repodoctor --lang de                    # Output in German (supported: en, tr, de)
repodoctor guide --lang tr              # Quick-reference guide of commands, flags, and exit codes
repodoctor --config repodoctor.config.json # Load custom config and rule overrides
repodoctor init-config                 # Generate a default repodoctor.config.json
repodoctor --online                    # Live CVE & npm registry audit via OSV.dev
repodoctor --offline                   # Force offline mode (skip live registry checks)
repodoctor --staged                    # Scan staged git changes for leaked secrets
repodoctor --history --history-depth 200 # Scan recent git commit history for leaked secrets
repodoctor --include-tests             # Include test/fixture folders in secret scanning
repodoctor --baseline .baseline.json   # Suppress known issues recorded in baseline snapshot
repodoctor --baseline .baseline.json --update-baseline # Generate or refresh baseline snapshot
repodoctor --ci --new-only             # CI mode: exit non-zero only on new issues not in baseline
repodoctor --fail-on warning           # Configure failure threshold (critical, warning, info)
repodoctor --strict                    # Strict mode: fail on any warnings or critical issues
repodoctor --html report.html          # Generate interactive standalone HTML dashboard
repodoctor --markdown summary.md       # Generate GitHub Flavored Markdown summary for CI
repodoctor --sarif results.sarif       # Export SARIF 2.1.0 for GitHub Security tab
repodoctor --fix                       # Apply safe automated fixes
repodoctor --fix --dry-run             # Preview automated fixes as unified diffs without touching files
repodoctor --fix --backup              # Create .repodoctor.bak backups before applying fixes
repodoctor --max-files 2000            # Limit scan to 2,000 files for high-speed audits
repodoctor --max-file-size 512         # Skip files larger than 512 KB
repodoctor --ci                        # Non-zero exit code on warnings or critical errors
repodoctor --json                      # Machine-readable JSON output
repodoctor --style plain               # Plain text mode (default in non-TTY/CI)
repodoctor --style panel               # Rich gradient panel UI with health gauge
```

---

## Deterministic Exit Codes Contract

RepoDoctor provides deterministic exit codes for predictable pipeline integration:

| Exit Code | Constant | Meaning |
| :---: | :--- | :--- |
| **0** | `SUCCESS` | Scan completed and no configured threshold was exceeded. |
| **1** | `FINDINGS_THRESHOLD` | Findings exceeded the configured threshold (e.g. critical issues in default mode, or warnings in `--ci` / `--strict` / `--fail-on warning`). |
| **2** | `CLI_USAGE_ERROR` | Invalid CLI arguments, unrecognized flags, or malformed options. |
| **3** | `SCAN_ABORTED_IO` | Target directory does not exist or critical filesystem I/O error aborted the scan. |
| **4** | `EXPORT_FAILED` | Failed to write output report (`--html`, `--sarif`, `--markdown`) due to permission or filesystem error. |

---

## Suppressions via `.repodoctorignore`

Ignore specific files or fine-grained rules by creating a `.repodoctorignore` in your project root:

```gitignore
# Exclude entire directories from all scans
tests/fixtures/**
examples/**
docs/**

# Rule-specific suppression: <rule-id>:<file-pattern>
secret.aws-key:examples/aws-demo.ts
framework.tailwind.missing-config:packages/legacy-app/**
```

---

## Deterministic Baseline Snapshotting

Adopt RepoDoctor on large brownfield repositories without failing existing builds:

```bash
# 1. Snapshot all existing legacy findings
npx @gucluyumhe/repodoctor --baseline .repodoctor-baseline.json --update-baseline

# 2. In CI, only fail pull requests that introduce NEW issues
npx @gucluyumhe/repodoctor --ci --baseline .repodoctor-baseline.json --new-only
```

---

## Safe Auto-Fix Engine & Dry-Run (`--fix`, `--dry-run`)

RepoDoctor can safely repair configuration drift without touching your core application logic. Test changes safely before applying them:

```bash
# Preview what would change via unified diffs (0 files modified)
npx @gucluyumhe/repodoctor --fix --dry-run

# Apply verified fixes
npx @gucluyumhe/repodoctor --fix
```

- **Symlink & Path Traversal Protected**: Prevents attacks targeting symlinks or malicious rule filenames.
- **Generates minimal `tsconfig.json`** if TypeScript files exist without a configuration.
- **Creates `tailwind.config.js`** if Tailwind is installed in dependencies but unconfigured.
- **Generates `.env.example`** from `.env` keys with placeholder values.
- **Creates optimized `.dockerignore`** excluding `node_modules`, `.env`, and `.git`.
- **Adds unignored `.env`, `.env.local`, and sensitive certificate/key files** (`.pem`, `.key`, `id_rsa`) to `.gitignore`.

---

## Interactive HTML Dashboard (`--html report.html`)

Generate a standalone, zero-dependency HTML report to review with your team or attach to CI artifacts:

```bash
npx @gucluyumhe/repodoctor --html ./repodoctor-report.html
```

- **Sleek Dark Theme UI** with responsive layout.
- **Dual Score Gauges**: Overall Health, Security Health, and Reliability Health (0–100).
- **Scan Coverage Metrics**: Files scanned, files skipped, and duration in milliseconds.
- **Interactive Filtering** by severity (Critical, Warning, Info, Passed).
- **Hardened Security**: Complete HTML escaping preventing XSS injection.

---

## GitHub Actions CI/CD Integration

Set up automated pull request scanning in 1 second:

```bash
npx @gucluyumhe/repodoctor init-ci
```

Or tailor it for your package manager (`pnpm`, `yarn`, `bun`, `npm`):

```bash
npx @gucluyumhe/repodoctor init-ci -p pnpm
```

Generated `.github/workflows/repodoctor.yml`:

```yaml
name: RepoDoctor Health & Security Scan

on:
  push:
    branches: [main, master]
  pull_request:
    branches: [main, master]

jobs:
  repodoctor:
    name: RepoDoctor Health & Security Scan
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write

    steps:
      - name: Checkout Code
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm

      - name: Run RepoDoctor Diagnostic Scan
        run: npx @gucluyumhe/repodoctor --ci --sarif repodoctor.sarif --markdown $GITHUB_STEP_SUMMARY

      - name: Upload Security SARIF to GitHub Code Scanning
        uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: repodoctor.sarif
```

---

## Local Development

```bash
# Clone the repository
git clone https://github.com/sandrotonal/repodoctor.git
cd repodoctor

# Install dependencies
npm install

# Run typecheck
npm run typecheck

# Build with tsup
npm run build

# Run test suite with Vitest
npm test
```

## Programmatic Usage (SDK)

```ts
import { scanProject, shouldFailScan, generateSarifReport } from "@gucluyumhe/repodoctor";

const result = await scanProject("./my-app", {
  online: true,
  staged: true,
  includeTests: false,
});

console.log(result.health.score, result.health.securityScore, result.health.reliabilityScore);

if (shouldFailScan(result.diagnostics, { failOn: "warning" })) {
  console.log(generateSarifReport(result));
  process.exit(1);
}
```

---

## Project Links

- Article & Deep Dive: [gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics](https://gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics)
- Author & Engineering Blog: [gucluyumhe.dev](https://gucluyumhe.dev/)

## License

MIT © [Ömer Özbay](https://gucluyumhe.dev/)
