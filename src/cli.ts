#!/usr/bin/env node
import {
  analyzeTravelAiReadiness,
  formatAiReadinessMarkdown,
  type AiReadinessReport,
} from "./engine.js";
import { loadHtmlInput, scanTravelAiReadiness } from "./fetch.js";

type ParsedArgs = {
  target?: string;
  flags: Map<string, string | boolean>;
};

const BOOLEAN_FLAGS = new Set(["help", "h", "allow-private", "json", "markdown"]);

function parseArgs(argv: string[]): ParsedArgs {
  let target: string | undefined;
  const flags = new Map<string, string | boolean>();

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token) continue;
    if (token === "-h" || token === "--help") {
      flags.set("help", true);
      continue;
    }
    if (token.startsWith("--")) {
      const [name, inline] = token.slice(2).split("=", 2);
      if (!name) continue;
      if (inline !== undefined) {
        flags.set(name, inline);
        continue;
      }
      if (BOOLEAN_FLAGS.has(name)) {
        flags.set(name, true);
        continue;
      }
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        flags.set(name, next);
        i += 1;
      } else {
        flags.set(name, true);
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
  --html <file|->        Audit a local HTML file or '-' for stdin (offline mode)
  --url <url>            Optional canonical URL label when using --html
  --output pretty|json|markdown   Output format (default: pretty)
  --json                 Shortcut for --output json
  --markdown             Shortcut for --output markdown
  --locale en|tr         Report language (default: en)
  --min-score <0-100>    Exit with code 1 when overall score is below threshold
  --fail-on fail|warn|none        Exit with code 1 on failing/warning checks (default: none)
  --timeout <ms>         HTTP timeout in milliseconds (default: 8000)
  --max-bytes <bytes>    Maximum HTML size in bytes (default: 1500000)
  --allow-private        Allow scanning localhost / private network URLs
  -h, --help             Show this help message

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
    `${tr ? "Skor" : "Score"}:     ${report.overallScore}/100 (${report.grade} — ${report.tier.label[locale]})`,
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
  if (failOn === "fail") {
    return report.categories.some((cat) => cat.failCount > 0);
  }
  if (failOn === "warn") {
    return report.categories.some((cat) => cat.failCount > 0 || cat.warnCount > 0);
  }
  return false;
}

async function main(): Promise<number> {
  const { target, flags } = parseArgs(process.argv.slice(2));
  if (flags.has("help") || (!target && !flags.has("html"))) {
    printHelp();
    return 0;
  }

  const localeRaw = (strFlag(flags, "locale", "en") || "en").toLowerCase();
  if (localeRaw !== "en" && localeRaw !== "tr") {
    throw new Error("--locale must be en or tr.");
  }
  const locale: "en" | "tr" = localeRaw;

  const outputRaw = flags.get("json") === true
    ? "json"
    : flags.get("markdown") === true
      ? "markdown"
      : (strFlag(flags, "output", "pretty") || "pretty").toLowerCase();
  if (!["pretty", "json", "markdown"].includes(outputRaw)) {
    throw new Error("--output must be pretty, json or markdown.");
  }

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
  if (timeoutMs !== undefined && timeoutMs <= 0) {
    throw new Error("--timeout must be a positive number.");
  }

  const maxBytes = numFlag(flags, "max-bytes");
  if (maxBytes !== undefined && maxBytes <= 0) {
    throw new Error("--max-bytes must be a positive number.");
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
      html,
    });
  } else {
    if (!target) {
      throw new Error("Provide a URL to scan or --html <file|-> for offline mode.");
    }
    report = await scanTravelAiReadiness(target, {
      timeoutMs,
      maxBytes,
      allowPrivateHosts: flags.get("allow-private") === true,
    });
  }

  if (outputRaw === "json") {
    console.log(JSON.stringify(report, null, 2));
  } else if (outputRaw === "markdown") {
    console.log(formatAiReadinessMarkdown(report, locale));
  } else {
    printPretty(report, locale);
  }

  return shouldFailGate(report, minScore, failOn) ? 1 : 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    console.error(
      `ai-readiness: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 2;
  });
