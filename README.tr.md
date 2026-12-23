# RepoDoctor (Türkçe Dokümantasyon)

[English](README.md) · **Türkçe** · [Deutsch](README.de.md)

> **Yerel öncelikli (local-first) proje sağlığı, secret sızıntısı, tedarik zinciri (supply-chain), framework ve monorepo tanı motoru.**

RepoDoctor kod tabanınızı bilgisayarınızda yerel olarak analiz eder. Kaynak kodunuz ve secret değerleriniz **asla makinenizden çıkmaz**. (`--online` modunda yalnızca paket adı ve semver sürüm bilgisi OSV.dev ve npm registry'ye gönderilir.)

---

## Ekran Görüntüleri

### Etkileşimli HTML Raporu (Türkçe & İngilizce)

![RepoDoctor Türkçe HTML Raporu](assets/html-dashboard-tr.png)

![RepoDoctor İngilizce HTML Raporu](assets/html-dashboard-en.png)

### Terminal Panel Arayüzü & Komut Rehberi (`--style panel` / `guide --lang tr`)

![RepoDoctor Terminal Panel UI](assets/terminal-panel.png)

![RepoDoctor Türkçe Rehber](assets/guide-tr.png)

---

## Hızlı Başlangıç

Kurulum gerektirmeden çalıştırın:

```bash
# Türkçe çıktı ile tarama
npx @gucluyumhe/repodoctor --lang tr

# Tüm komut, bayrak ve çıkış kodlarının Türkçe özeti
npx @gucluyumhe/repodoctor guide --lang tr
```

Desteklenen diller:
- **`en`** — English (varsayılan)
- **`tr`** — Türkçe
- **`de`** — Deutsch

Dil seçimi öncelik sırası:
1. `--lang <en|tr|de>` CLI bayrağı
2. `repodoctor.config.json` içindeki `"lang": "tr"` alanı
3. Ortam değişkenleri: `REPODOCTOR_LANG`, `LC_ALL`, `LC_MESSAGES`, `LANG`

---

## Ne Ne İşe Yarar? (Komutlar)

| Komut | Açıklama |
| :--- | :--- |
| `repodoctor [dizin]` | Proje dizinini tarar ve sağlık/güvenlik raporunu üretir. |
| `repodoctor benchmark [dizin]` | Tarama hızını (dosya/sn, MB/sn), bellek kullanımını ve atlanan dosya dağılımını ölçer. |
| `repodoctor init-config` | Varsayılan `repodoctor.config.json` yapılandırma dosyasını oluşturur. |
| `repodoctor init-ignore` | Varsayılan `.repodoctorignore` şablon dosyasını oluşturur. |
| `repodoctor init-ci [--pin-actions]` | `npm`, `pnpm`, `yarn` veya `bun` için GitHub Actions CI iş akışını oluşturur. |
| `repodoctor init-hook` | Commit öncesi `--ci --staged` çalıştıran git `pre-commit` hook kurar. |
| `repodoctor guide [--lang tr]` | Tüm komut, bayrak, çıkış kodu ve tanı kategorilerinin hızlı özetini gösterir. |

---

## Önemli Bayraklar (Flags)

| Bayrak | Ne İşe Yarar? |
| :--- | :--- |
| `--lang <en\|tr\|de>` | Terminal, HTML, Markdown, Benchmark ve Guide çıktı dilini belirler. |
| `--config <dosya>` | Özel `repodoctor.config.json` dosyası yükler. |
| `--online` / `--offline` | Canlı **OSV.dev CVE** ve **npm registry** (deprecated / eski paket) kontrolünü açar veya kapatır. |
| `--staged` | Yalnızca git staged değişikliklerini secret sızıntısına karşı tarar. |
| `--history --history-depth 100` | Son commit geçmişinde sızıp silinmiş secret anahtarlarını maskelenmiş şekilde yakalar. |
| `--include-tests` | Varsayılan olarak atlanan `tests/` / `fixtures/` klasörlerini secret taramasına dahil eder. |
| `--fix` / `--fix --dry-run` / `--backup` | Güvenli yapılandırma düzeltmelerini uygular, LCS diff önizler veya `.repodoctor.bak` yedeği alır. |
| `--html <dosya>` | Etkileşimli, koyu temalı, dil destekli HTML raporu üretir. |
| `--markdown <dosya>` | CI özeti için GitHub Flavored Markdown raporu üretir. |
| `--sarif <dosya>` | GitHub Code Scanning için SARIF 2.1.0 (`partialFingerprints` dahil) üretir. |
| `--baseline <dosya> --update-baseline` | Mevcut bulguları kaydeder; `--new-only` ile sadece yeni bulgularda hata verir. |
| `--fail-on <critical\|warning\|info>` | Deterministik CI hata eşiğini belirler. |
| `--json` | Makine tarafından okunabilir saf JSON çıktı verir. |

---

## Deterministik Çıkış Kodları

| Kod | İsim | Anlamı |
| :---: | :--- | :--- |
| `0` | `SUCCESS` | Tarama tamamlandı, belirlenen eşik aşılmadı. |
| `1` | `FINDINGS_THRESHOLD` | Bulgular belirlenen hata eşiğini aştı. |
| `2` | `CLI_USAGE_ERROR` | Geçersiz bayrak veya parametre değeri (`--lang`, `--max-files`, `--fail-on` vb.). |
| `3` | `SCAN_ABORTED_IO` | Hedef dizin bulunamadı veya kritik I/O hatası oluştu. |
| `4` | `EXPORT_FAILED` | HTML, SARIF veya Markdown raporu diske yazılamadı. |

---

## Proje Bağlantıları

- Teknik Yazı & İnceleme: [gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics](https://gucluyumhe.dev/blog/repodoctor-nodejs-repository-health-check-security-diagnostics)
- Yazar & Blog: [gucluyumhe.dev](https://gucluyumhe.dev/)

## Lisans

MIT © [Ömer Özbay](https://gucluyumhe.dev/)
