# RepoDoctor (Deutsche Dokumentation)

[English](README.md) · [Türkçe](README.tr.md) · **Deutsch**

> **Lokale (local-first) Diagnose-Engine für Projektzustand, Secret-Lecks, Supply-Chain-Risiken, Frameworks und Monorepos.**

RepoDoctor prüft Ihr Repository lokal auf Ihrem Rechner. Quellcode und Secrets **verlassen niemals Ihre Maschine**. (Im `--online`-Modus werden ausschließlich Paketnamen und Semver-Versionen an OSV.dev und die npm-Registry gesendet.)

---

## Screenshots

### Interaktiver HTML-Bericht

![RepoDoctor HTML Dashboard](assets/html-dashboard-en.png)

### Terminal-Panel-UI & Kurzreferenz

![RepoDoctor Terminal Panel UI](assets/terminal-panel.png)

---

## Schnellstart

Ohne Installation direkt ausführen:

```bash
# Scan mit deutscher Ausgabe
npx @gucluyumhe/repodoctor --lang de

# Kurzreferenz aller Befehle, Optionen und Exit-Codes auf Deutsch
npx @gucluyumhe/repodoctor guide --lang de
```

Unterstützte Sprachen:
- **`en`** — English (Standard)
- **`tr`** — Türkçe
- **`de`** — Deutsch

Reihenfolge der Spracherkennung:
1. CLI-Option `--lang <en|tr|de>`
2. Feld `"lang": "de"` in `repodoctor.config.json`
3. Umgebungsvariablen: `REPODOCTOR_LANG`, `LC_ALL`, `LC_MESSAGES`, `LANG`

---

## Befehlsübersicht

| Befehl | Beschreibung |
| :--- | :--- |
| `repodoctor [verzeichnis]` | Scannt ein Projektverzeichnis und erzeugt den Diagnosebericht. |
| `repodoctor benchmark [verzeichnis]` | Misst Durchsatz (Dateien/Sek, MB/Sek), Speicherverbrauch und Skip-Gründe. |
| `repodoctor init-config` | Erstellt eine Standard-`repodoctor.config.json`. |
| `repodoctor init-ignore` | Erstellt eine Standard-`.repodoctorignore`. |
| `repodoctor init-ci [--pin-actions]` | Generiert einen GitHub-Actions-Workflow (`npm`, `pnpm`, `yarn`, `bun`). |
| `repodoctor init-hook` | Installiert einen Git-Pre-Commit-Hook mit `--ci --staged`. |
| `repodoctor guide [--lang de]` | Zeigt die Kurzreferenz für Befehle, Optionen und Exit-Codes. |

---

## Wichtige Optionen (Flags)

| Option | Zweck |
| :--- | :--- |
| `--lang <en\|tr\|de>` | Sprache für Terminal, HTML, Markdown, Benchmark und Guide. |
| `--config <datei>` | Lädt eine benutzerdefinierte `repodoctor.config.json`. |
| `--online` / `--offline` | Live-CVE-Prüfung via **OSV.dev** und **npm-Registry** ein-/ausschalten. |
| `--staged` | Scannt nur gestagte Git-Änderungen auf geleakte Secrets. |
| `--history --history-depth 100` | Durchsucht die letzten Commits nach früher geleakten und gelöschten Secrets. |
| `--include-tests` | Bezieht `tests/`- und `fixtures/`-Ordner in den Secret-Scan ein. |
| `--fix` / `--fix --dry-run` / `--backup` | Wendet sichere Korrekturen an, zeigt eine LCS-Diff-Vorschau oder erstellt `.repodoctor.bak`-Backups. |
| `--html <datei>` | Exportiert einen interaktiven HTML-Bericht in der gewählten Sprache. |
| `--markdown <datei>` | Exportiert eine Markdown-Zusammenfassung für CI-Pipelines. |
| `--sarif <datei>` | Exportiert SARIF 2.1.0 inkl. `partialFingerprints` für GitHub Code Scanning. |
| `--baseline <datei> --update-baseline` | Speichert bekannte Altbefunde und meldet mit `--new-only` nur neue Probleme. |
| `--fail-on <critical\|warning\|info>` | Setzt den deterministischen CI-Fehlerschwellenwert. |
| `--json` | Gibt maschinenlesbares reines JSON aus. |

---

## Deterministische Exit-Codes

| Code | Name | Bedeutung |
| :---: | :--- | :--- |
| `0` | `SUCCESS` | Scan erfolgreich, kein Schwellenwert überschritten. |
| `1` | `FINDINGS_THRESHOLD` | Befunde überschritten den konfigurierten Schwellenwert. |
| `2` | `CLI_USAGE_ERROR` | Ungültige Option oder ungültiger Parameterwert. |
| `3` | `SCAN_ABORTED_IO` | Zielverzeichnis fehlt oder kritischer I/O-Fehler. |
| `4` | `EXPORT_FAILED` | HTML-, SARIF- oder Markdown-Datei konnte nicht geschrieben werden. |

---

## Projektlinks

- Artikel & Deep Dive: [gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics](https://gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics)
- Autor & Blog: [gucluyumhe.dev](https://gucluyumhe.dev/)

## Lizenz

MIT © [Ömer Özbay](https://gucluyumhe.dev/)
