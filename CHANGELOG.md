# Changelog

All notable changes to `@metasearch/ai-readiness` are documented here.

## 0.2.0 — 2026-12-15

### Breaking Changes
- **v2.0 Dual-Score Model (`overallScore` / `searchReadinessScore` recalculation):** `overallScore` now equals the 4-axis weighted **AI Search Readiness** score (`AI Crawler & WAF 30%`, `Travel Structured Data 30%`, `SSR & HTML Readability 20%`, `Technical AEO & Trust 20%`), while **AI & Agent Discovery** (`/llms.txt`, MCP Server Card, Markdown negotiation) moved to a separate `weight: 0` bonus (`agenticReadinessScore`) so missing `/llms.txt` no longer penalizes a site's main score or triggers `--fail-on`.

### Added
- **1:1 engine parity with `metasearch.com.tr` & MCP v1.5.0.**
- **Travel Vertical Profiles (`--vertical hotel|ota|airline|travel-tech`):** Tailors entity schema evaluation, `businessImpact`, `platformAccess` (ChatGPT, Perplexity, Claude Search, Google AI Overviews), and copy-paste developer fix snippets (`buildDeveloperFixSnippets`, using explicit placeholder `sameAs` handles).
- **SARIF 2.1.0 output (`--output sarif` / `--sarif` / `formatAiReadinessSarif`)** for GitHub Code Scanning.
- **Expanded SSRF CIDR protection:** Added multicast (`224.0.0.0/4`, `ff00::/8`), reserved (`240.0.0.0/4`), documentation CIDRs, NAT64 (`64:ff9b::/96`), 6to4 (`2002::/16`), Teredo (`2001:0::/32`), and IPv4-compatible IPv6 (`::7f00:1`).
- **CLI improvements:** Added `-v` / `--version`, strict unknown-flag rejection, and lowered Node engine support to `>=20.11.0`.
- **Deterministic lockfile & CI:** Included `package-lock.json`, Node 20/22 test matrix, tarball `npx` smoke test and `npm ci` in GitHub Actions.

### Fixed
- `--fail-on fail|warn` now evaluates only core weighted categories (`weight > 0`), ignoring the weight-0 `agent-discovery` bonus axis.
- Aligned README category weights (`20%` SSR / `20%` Technical AEO) with engine weights.

## 0.1.0

- Initial public release with 25-signal Travel AI readiness scoring, CLI and Node.js SDK.
