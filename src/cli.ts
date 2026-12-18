#!/usr/bin/env node
import { createRequire } from "node:module";
import {
  analyzeTravelAiReadiness,
  formatAiReadinessMarkdown,
  formatAiReadinessSarif,
  normalizeAiReadinessVertical,
  type AiReadinessReport,
} from "./engine.js";
import { loadHtmlInput, scanTravelAiReadiness } from "./fetch.js";

const require = createRequire(import.meta.url);
const PKG_VERSION: string = (require("../package.json") as { version: string }).version;

type ParsedArgs = {
  target?: string;
  flags: Map<string, string | boolean>;
};

const BOOLEAN_FLAGS = new Set([
  "help",
  "h",
  "version",
  "v",
  "allow-private",
  "json",
  "markdown",
  "sarif",
]);
const KNOWN_FLAGS = new Set([
  "help",
  "h",
  "version",
  "v",
  "allow-private",
  "json",
  "markdown",
  "sarif",
  "html",
  "url",
  "vertical",
  "output",
  "locale",
  "min-score",
  "fail-on",
  "timeout",
  "max-bytes",
]);

function parseArgs(argv: string[]): ParsedArgs {
  let target: string | undefined;
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === undefined) continue;
    if (token.trim() === "") {
      throw new Error("Empty argument provided. Pass a public URL or --html <file|->.");
    }
    if (token === "-h" || token === "--help") {
      flags.set("help", true);
      continue;
    }
    if (token === "-v" || token === "--version") {
      flags.set("version", true);
      continue;
    }
    if (token.startsWith("--")) {
      const rest = token.slice(2);
      const eqIdx = rest.indexOf("=");
      const name = eqIdx === -1 ? rest : rest.slice(0, eqIdx);
      const inline = eqIdx === -1 ? undefined : rest.slice(eqIdx + 1);
      if (!name) continue;
      if (!KNOWN_FLAGS.has(name)) {
        throw new Error(`Unknown flag '--${name}'. Run with --help to see supported options.`);
      }
      if (BOOLEAN_FLAGS.has(name)) {
        if (inline === undefined) {
          flags.set(name, true);
        } else if (inline.toLowerCase() === "true" || inline === "1") {
          flags.set(name, true);
        } else if (inline.toLowerCase() === "false" || inline === "0") {
          flags.set(name, false);
        } else {
          throw new Error(`Invalid boolean value '${inline}' for flag '--${name}'.`);
        }
        continue;
      }
      if (inline !== undefined) {
        flags.set(name, inline);
        continue;
      }
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags.set(name, next);
        i += 1;
      } else {
        throw new Error(`Missing value for flag '--${name}'.`);
      }
      continue;
    }
    if (token === "audit" && target === undefined && i === 0) {
      continue;
    }
    if (token === "help" && target === undefined && i === 0) {
      flags.set("help", true);
      continue;
    }
    if (target === undefined) {
      target = token;
    } else {
      throw new Error(`Unexpected argument: ${token}`);
    }
  }

  return { target, flags };
}

function strFlag(flags: Map<string, string | boolean>, name: string, fallback?: string): string | undefined {
  const value = flags.get(name);
  return typeof value === "string" ? value : fallback;
}

function numFlag(flags: Map<string, string | boolean>, name: string): number | undefined {
  const raw = strFlag(flags, name);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new Error(`--${name} must be a valid number.`);
  return parsed;
}

function printHelp(): void {
  console.log(`@metasearch/ai-readiness

Travel AI Search (GEO/AEO) Readiness Checker CLI (25-signal audit)

Usage:
  npx @metasearch/ai-readiness <url> [options]
  npx @metasearch/ai-readiness audit <url> [options]
  npx @metasearch/ai-readiness --html <file|-> [--url <https://...>] [options]

Options:
  --html <file|->                  Audit a local HTML file or '-' for stdin (offline mode)
  --url <url>                      Optional canonical URL label when using --html
  --vertical hotel|ota|airline|travel-tech  Travel vertical profile (default: hotel)
  --output pretty|json|markdown|sarif       Output format (default: pretty)
  --json                           Shortcut for --output json
  --markdown                       Shortcut for --output markdown
  --sarif                          Shortcut for --output sarif
  --locale en|tr                   Report language (default: en)
  --min-score <0-100>              Exit with code 1 when AI Search Readiness score is below threshold
  --fail-on fail|warn|none         Exit with code 1 on failing/warning checks (default: none)
  --timeout <ms>                   HTTP timeout in milliseconds (default: 8000)
  --max-bytes <bytes>              Maximum HTML size in bytes (default: 1500000)
  --allow-private                  Allow scanning localhost / private network URLs
  -v, --version                    Print CLI version
  -h, --help                       Show this help message

Exit codes:
  0  Audit completed and passed all configured CI gates
  1  Audit completed but failed --min-score or --fail-on gate
  2  CLI argument, network, DNS or input error
`);
}

function printPretty(report: AiReadinessReport, locale: "tr" | "en"): void {
  const tr = locale === "tr";
  const badge = report.wafBlocked ? " [WAF BLOCKED]" : "";
  console.log(
    `${tr ? "Travel AI Hazırlık Raporu" : "Travel AI Readiness Report"} — ${report.targetHost}${badge}`,
  );
  console.log("=".repeat(64));
  console.log(
    `${tr ? "AI Arama Skoru" : "AI Search Score"}: ${report.searchReadinessScore}/100 (${report.grade} — ${report.tier.label[locale]})  |  ${tr ? "Potansiyel" : "Potential"}: ~${report.potentialScore}/100`,
  );
  console.log(
    `${tr ? "Agentic (Bonus)" : "Agentic (Bonus)"}: ${report.agenticReadinessScore}/100  |  ${tr ? "Dikey" : "Vertical"}: ${report.vertical}  |  v${report.methodologyVersion}`,
  );
  console.log(`URL:       ${report.finalUrl}`);
  console.log(
    `${tr ? "Mod" : "Mode"}:      ${report.mode}  |  HTTP: ${report.httpStatus ?? "—"}  |  TTFB: ${report.ttfbMs !== null ? `${report.ttfbMs} ms` : "—"}  |  ${tr ? "Kelime" : "Words"}: ${report.wordCount}`,
  );
  console.log(
    `JSON-LD:   ${report.detectedSchemas.length ? report.detectedSchemas.join(", ") : tr ? "Bulunamadı" : "None detected"}`,
  );

  console.log(`\n${tr ? "Kategori Skorları" : "Category Scores"}`);
  console.log("-".repeat(64));
  for (const cat of report.categories) {
    const label = cat.label[locale].slice(0, 34).padEnd(34);
    const score = `${cat.score}/100`.padStart(7);
    const counts = `pass:${cat.passCount} warn:${cat.warnCount} fail:${cat.failCount}`;
    console.log(`${label} ${score}  (${Math.round(cat.weight * 100)}%)  ${counts}`);
  }

  if (report.mode === "live") {
    console.log(`\n${tr ? "AI Bot Erişim Matrisi" : "AI Crawler Matrix"}`);
    console.log("-".repeat(64));
    for (const bot of report.botMatrix) {
      console.log(
        `${bot.bot.padEnd(18)} ${bot.role.padEnd(10)} ${bot.state.toUpperCase()}`,
      );
    }
  }

  if (report.topFixes.length) {
    console.log(`\n${tr ? "Öncelikli Düzeltmeler" : "Top Priority Fixes"}`);
    console.log("-".repeat(64));
    for (const item of report.topFixes.slice(0, 8)) {
      console.log(`[${item.status.toUpperCase()}] ${item.title[locale]} (${item.categoryLabel[locale]})`);
      console.log(`       -> ${item.fix[locale]}`);
    }
  } else {
    console.log(`\n${tr ? "Kritik engel tespit edilmedi." : "No critical issues detected."}`);
  }
}

function shouldFailGate(
  report: AiReadinessReport,
  minScore: number | undefined,
  failOn: "fail" | "warn" | "none",
): boolean {
  if (minScore !== undefined && report.overallScore < minScore) return true;
  // Evaluate --fail-on only on core weighted search axes (weight > 0), not the weight-0 agent-discovery bonus.
  const coreCategories = report.categories.filter((cat) => cat.weight > 0);
  if (failOn === "fail") {
    return coreCategories.some((cat) => cat.failCount > 0);
  }
  if (failOn === "warn") {
    return coreCategories.some((cat) => cat.failCount > 0 || cat.warnCount > 0);
  }
  return false;
}

async function main(): Promise<number> {
  const { target, flags } = parseArgs(process.argv.slice(2));
  if (flags.has("version")) {
    console.log(PKG_VERSION);
    return 0;
  }
  if (flags.has("help")) {
    printHelp();
    return 0;
  }
  if (!target && !flags.has("html")) {
    throw new Error("Provide a URL to scan or --html <file|-> for offline mode. Run with --help for usage.");
  }

  const localeRaw = (strFlag(flags, "locale", "en") || "en").toLowerCase();
  if (localeRaw !== "en" && localeRaw !== "tr") {
    throw new Error("--locale must be en or tr.");
  }
  const locale: "en" | "tr" = localeRaw;

  const outputRaw =
    flags.get("json") === true
      ? "json"
      : flags.get("markdown") === true
        ? "markdown"
        : flags.get("sarif") === true
          ? "sarif"
          : (strFlag(flags, "output", "pretty") || "pretty").toLowerCase();
  if (!["pretty", "json", "markdown", "sarif"].includes(outputRaw)) {
    throw new Error("--output must be pretty, json, markdown or sarif.");
  }

  const verticalRaw = strFlag(flags, "vertical");
  if (verticalRaw && !["hotel", "ota", "airline", "travel-tech"].includes(verticalRaw.toLowerCase())) {
    throw new Error("--vertical must be hotel, ota, airline or travel-tech.");
  }
  const vertical = normalizeAiReadinessVertical(verticalRaw);

  const failOnRaw = (strFlag(flags, "fail-on", "none") || "none").toLowerCase();
  if (!["fail", "warn", "none"].includes(failOnRaw)) {
    throw new Error("--fail-on must be fail, warn or none.");
  }
  const failOn = failOnRaw as "fail" | "warn" | "none";

  const minScore = numFlag(flags, "min-score");
  if (minScore !== undefined && (minScore < 0 || minScore > 100)) {
    throw new Error("--min-score must be between 0 and 100.");
  }

  const timeoutMs = numFlag(flags, "timeout");
  if (timeoutMs !== undefined && (timeoutMs <= 0 || timeoutMs > 300_000)) {
    throw new Error("--timeout must be between 1 and 300000 ms.");
  }

  const maxBytes = numFlag(flags, "max-bytes");
  if (maxBytes !== undefined && (maxBytes <= 0 || maxBytes > 20_000_000)) {
    throw new Error("--max-bytes must be between 1 and 20000000 bytes.");
  }

  const htmlSource = strFlag(flags, "html");
  let report: AiReadinessReport;

  if (htmlSource) {
    const html = await loadHtmlInput(htmlSource, maxBytes);
    const labelUrl = strFlag(flags, "url", target || "https://html-snapshot.local/")!;
    report = analyzeTravelAiReadiness({
      url: labelUrl,
      finalUrl: labelUrl,
      mode: "html",
      vertical,
      html,
    });
  } else {
    if (!target) {
      throw new Error("Provide a URL to scan or --html <file|-> for offline mode.");
    }
    report = await scanTravelAiReadiness(target, {
      timeoutMs,
      maxBytes,
      vertical,
      allowPrivateHosts: flags.get("allow-private") === true,
    });
  }

  if (outputRaw === "json") {
    console.log(JSON.stringify(report, null, 2));
  } else if (outputRaw === "markdown") {
    console.log(formatAiReadinessMarkdown(report, locale));
  } else if (outputRaw === "sarif") {
    console.log(JSON.stringify(formatAiReadinessSarif(report, locale, PKG_VERSION), null, 2));
  } else {
    printPretty(report, locale);
  }

  return shouldFailGate(report, minScore, failOn) ? 1 : 0;
}

const CLI_ERROR_HINTS: Record<string, string> = {
  invalid_url:
    "Provide a public http(s) URL (localhost, private IPs and credentials are blocked by default; pass --allow-private only for trusted local staging).",
  dns_error: "DNS resolution failed for the host. Check the hostname and network connectivity.",
  timeout:
    "The target server did not respond before --timeout elapsed. Retry with a larger --timeout or run offline via --html ./page.html.",
  redirect_error: "Too many HTTP redirects or missing Location header.",
  invalid_redirect:
    "Redirect pointed to a blocked/private or non-HTTP(S) target. Pass --allow-private only for trusted local endpoints.",
  fetch_failed:
    "Network request failed (TLS, connection refused or blocked). Try offline analysis with --html ./page.html.",
};

function wantsJsonError(argv: string[]): boolean {
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "--json" || token === "--json=true" || token === "--output=json") return true;
    if (token === "--output" && argv[i + 1]?.toLowerCase() === "json") return true;
  }
  return false;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    const raw = error instanceof Error ? error.message : String(error);
    const hint = CLI_ERROR_HINTS[raw];
    if (wantsJsonError(process.argv.slice(2))) {
      console.error(JSON.stringify({ ok: false, error: raw, ...(hint ? { hint } : {}) }));
    } else {
      console.error(`ai-readiness: ${hint ? `${raw} — ${hint}` : raw}`);
    }
    process.exitCode = 2;
  });
