# @metasearch/ai-readiness

Zero-dependency CLI and Node.js SDK that audits hotel, OTA, airline and travel websites across **25 technical signals** for AI Search (GEO/AEO) readiness — ChatGPT, Gemini, Claude and Perplexity.

- **Web tool:** https://metasearch.com.tr/en/tools/travel-ai-readiness-checker
- **MCP server (`audit_travel_ai_readiness`):** https://metasearch.com.tr/en/mcp
- **Companion hotel feed validator:** https://github.com/metasearchcomtr/feed-validator

## Quick start (CLI)

Scan a live public URL:

```bash
npx @metasearch/ai-readiness https://example-hotel.com
```

JSON output for CI / pipelines:

```bash
npx @metasearch/ai-readiness https://example-hotel.com --json
```

Markdown summary (English or Turkish):

```bash
npx @metasearch/ai-readiness https://example-hotel.com --markdown --locale tr
```

Offline audit from a local HTML snapshot or stdin (no outbound HTTP requests):

```bash
npx @metasearch/ai-readiness --html ./dist/index.html --url https://example-hotel.com
curl -s https://example-hotel.com | npx @metasearch/ai-readiness --html -
```

CI quality gate:

```bash
npx @metasearch/ai-readiness https://example-hotel.com --min-score 75
npx @metasearch/ai-readiness https://example-hotel.com --fail-on fail
```

Exit codes: `0` pass, `1` threshold/gate failed, `2` CLI/network/input error.

## What it checks (25 signals across 5 axes)

| Axis | Weight | Verifiable signals |
| --- | :---: | --- |
| **AI Crawler & WAF Access** | 25% | `robots.txt` directives (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`, `GPTBot`, `ClaudeBot`, `Google-Extended`), WAF/bot-challenge walls, HTTP 200 status |
| **Travel Structured Data** | 25% | JSON-LD validity, travel types (`Hotel`, `LodgingBusiness`, `TravelAgency`, `Airline`, `Offer`, `AggregateRating`, `FAQPage`, `BreadcrumbList`), pricing currency, address/geo & `Organization.sameAs` |
| **SSR & HTML Readability** | 20% | Initial non-JS word density, single clear H1 & H2/H3 hierarchy, SPA empty-shell detection |
| **AI Agent Discovery Surface** | 15% | `/llms.txt`, `sitemap.xml`, `/.well-known/mcp/server-card.json` / `ai-catalog.json` / `agent-card.json`, `Accept: text/markdown` negotiation |
| **Technical AEO & Trust** | 15% | `title`, meta description length, canonical, `hreflang`, `html lang`, HTTPS, redirect chain count, TTFB, OpenGraph & institutional trust links |

## Node.js SDK

Pure offline analysis (works in Node.js, browsers and Cloudflare Workers):

```ts
import { analyzeTravelAiReadiness, formatAiReadinessMarkdown } from "@metasearch/ai-readiness";

const report = analyzeTravelAiReadiness({
  url: "https://example-hotel.com",
  mode: "html",
  html,
});

console.log(report.overallScore, report.grade);
console.log(formatAiReadinessMarkdown(report, "en"));
```

Live SSRF-safe Node.js scanner:

```ts
import { scanTravelAiReadiness } from "@metasearch/ai-readiness/node";

const report = await scanTravelAiReadiness("https://example-hotel.com");
console.log(report.overallScore, report.topFixes);
```

## GitHub Actions CI example

```yaml
- name: Travel AI Search (GEO/AEO) Readiness Gate
  run: npx @metasearch/ai-readiness https://example-hotel.com --min-score 75
```

## License

MIT
