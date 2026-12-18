# @metasearch/ai-readiness

[![npm version](https://img.shields.io/npm/v/%40metasearch%2Fai-readiness)](https://www.npmjs.com/package/@metasearch/ai-readiness)
[![CI](https://github.com/metasearchcomtr/ai-readiness/actions/workflows/ci.yml/badge.svg)](https://github.com/metasearchcomtr/ai-readiness/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

Zero-dependency CLI and Node.js SDK that audits hotel, OTA, airline and travel websites across **25 technical signals** using the **v2.0 Dual-Score model** for AI Search (GEO/AEO) readiness — ChatGPT, Gemini, Claude and Perplexity.

- **Web tool:** https://metasearch.com.tr/en/tools/travel-ai-readiness-checker
- **MCP server (`audit_travel_ai_readiness`):** https://metasearch.com.tr/en/mcp
- **Companion hotel feed validator:** https://github.com/metasearchcomtr/feed-validator

## Install

Requires **Node.js 20.11+** (tested on Node 20 and 22).

Run directly with `npx`:

```bash
npx @metasearch/ai-readiness https://example-hotel.com --vertical hotel
```

Or install in a project:

```bash
npm install @metasearch/ai-readiness
```

## Quick start (CLI)

Scan a live public URL (optional `audit` subcommand and vertical profile: `hotel`, `ota`, `airline`, `travel-tech`):

```bash
npx @metasearch/ai-readiness https://example-hotel.com --vertical hotel
npx @metasearch/ai-readiness audit https://example-hotel.com --output json --timeout 10000 --max-bytes 1500000
```

JSON, Markdown or SARIF 2.1.0 output for CI / GitHub Code Scanning (`--output pretty|json|markdown|sarif` or shorthand flags):

```bash
npx @metasearch/ai-readiness https://example-hotel.com --json
npx @metasearch/ai-readiness https://example-hotel.com --output markdown --locale tr
npx @metasearch/ai-readiness https://example-hotel.com --output sarif > ai-readiness.sarif
```

CLI options: `--vertical hotel|ota|airline|travel-tech`, `--locale en|tr`, `--output pretty|json|markdown|sarif` (or `--json` / `--markdown` / `--sarif`), `--html <file|->`, `--url <url>`, `--min-score <0-100>`, `--fail-on fail|warn|none`, `--timeout <ms>` (1–300000, default 8000), `--max-bytes <bytes>` (1–20000000, default 1500000), `--allow-private`, `-v`/`--version`, `-h`/`--help`.

Offline audit from a local HTML snapshot or stdin (no outbound HTTP requests):

```bash
npx @metasearch/ai-readiness --html ./dist/index.html --url https://example-hotel.com --vertical ota
curl -s https://example-hotel.com | npx @metasearch/ai-readiness --html -
```

Scanning local / staging hosts (SSRF protection is enabled by default):

```bash
npx @metasearch/ai-readiness http://localhost:3000 --allow-private
```

> By default, `localhost`, loopback, RFC1918, link-local, CGNAT, multicast, NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`), Teredo, IPv4-mapped/compatible IPv6 (`::ffff:127.0.0.1`, `::7f00:1`) and hostnames resolving to private IPs are blocked prior to `fetch()` (check-then-use). Pass `--allow-private` (or `{ allowPrivateHosts: true }`) **only** for trusted local/staging targets. For multi-tenant server deployments, pair with network-level egress rules.

CI quality gate:

```bash
npx @metasearch/ai-readiness https://example-hotel.com --min-score 75
npx @metasearch/ai-readiness https://example-hotel.com --fail-on fail
```

Exit codes: `0` pass, `1` threshold/gate failed, `2` CLI/network/input error.

## v2.0 Dual-Score Methodology (25 signals across 5 axes)

| Axis | Main Score Weight | Verifiable signals |
| --- | :---: | --- |
| **AI Crawler & WAF Access** | 30% | Live AI search bots (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`), WAF/bot-challenge walls, HTTP 200 status. *(Blocking training-only bots like `GPTBot` is neutral.)* |
| **Travel Structured Data** | 30% | Vertical-aware JSON-LD (`Hotel`, `TravelAgency`, `Airline`, `SoftwareApplication`, `Offer`, `FAQPage`, `BreadcrumbList`), pricing currency, address/geo & `Organization.sameAs` |
| **SSR & HTML Readability** | 20% | Initial non-JS word density, single clear H1 & H2/H3 hierarchy, semantic landmarks, SPA empty-shell detection, image alt coverage |
| **Technical AEO & Trust** | 20% | `title`, meta description length, canonical, `hreflang`, `html lang`, HTTPS, redirect hops, TTFB, OpenGraph & institutional trust links |
| **AI & Agent Discovery (Bonus)** | 0% *(separate score; excluded from `--fail-on`)* | `/llms.txt` (emerging proposal), `sitemap.xml`, `/.well-known/mcp/server-card.json` / `ai-catalog.json`, `Accept: text/markdown` negotiation |

## Node.js SDK

Pure offline analysis (works in Node.js, browsers and Cloudflare Workers):

```ts
import {
  analyzeTravelAiReadiness,
  buildDeveloperFixSnippets,
  formatAiReadinessMarkdown,
  formatAiReadinessSarif,
} from "@metasearch/ai-readiness";

const report = analyzeTravelAiReadiness({
  url: "https://example-hotel.com",
  mode: "html",
  vertical: "hotel",
  html,
});

console.log(report.searchReadinessScore, report.agenticReadinessScore, report.potentialScore);
console.log(buildDeveloperFixSnippets(report, "en").jsonLd);
console.log(formatAiReadinessMarkdown(report, "en"));
console.log(JSON.stringify(formatAiReadinessSarif(report, "en")));
```

Live Node.js scanner (with pre-fetch SSRF check-then-use protections):

```ts
import { scanTravelAiReadiness } from "@metasearch/ai-readiness/node";

const report = await scanTravelAiReadiness("https://example-hotel.com", { vertical: "ota" });
console.log(report.searchReadinessScore, report.platformAccess, report.topFixes);
```

## GitHub Actions CI example (with SARIF upload)

```yaml
- name: Travel AI Search (GEO/AEO) Readiness Gate
  run: npx @metasearch/ai-readiness https://example-hotel.com --vertical hotel --min-score 75 --sarif > ai-readiness.sarif
- name: Upload SARIF to GitHub Code Scanning
  if: always()
  uses: github/codeql-action/upload-sarif@v3
  with:
    sarif_file: ai-readiness.sarif
```

## License

MIT
