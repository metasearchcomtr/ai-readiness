export type LocaleText = { tr: string; en: string };

export type AiReadinessCategoryId =
  "ai-access" | "travel-schema" | "ssr-content" | "agent-discovery" | "technical-aeo";

export type CheckStatus = "pass" | "warn" | "fail" | "info";
export type BotAccessState = "allowed" | "blocked" | "unknown";

export type AiBotVerdict = {
  bot: string;
  role: "search" | "training";
  state: BotAccessState;
};

export type AiReadinessCheck = {
  id: string;
  category: AiReadinessCategoryId;
  status: CheckStatus;
  score: number | null;
  title: LocaleText;
  evidence: LocaleText;
  fix: LocaleText | null;
};

export type AiReadinessCategoryReport = {
  id: AiReadinessCategoryId;
  label: LocaleText;
  shortLabel: LocaleText;
  weight: number;
  score: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  checks: AiReadinessCheck[];
};

export type AiReadinessReport = {
  url: string;
  finalUrl: string;
  targetHost: string;
  mode: "live" | "html";
  scannedAt: string;
  httpStatus: number | null;
  ttfbMs: number | null;
  redirectCount: number;
  wafBlocked: boolean;
  overallScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  tier: { tone: "success" | "warning" | "danger"; label: LocaleText };
  wordCount: number;
  detectedSchemas: string[];
  botMatrix: AiBotVerdict[];
  categories: AiReadinessCategoryReport[];
  topFixes: Array<{
    id: string;
    category: AiReadinessCategoryId;
    categoryLabel: LocaleText;
    status: "fail" | "warn";
    title: LocaleText;
    fix: LocaleText;
  }>;
};

export type AiReadinessArtifacts = {
  url: string;
  finalUrl?: string;
  mode: "live" | "html";
  status?: number | null;
  ttfbMs?: number | null;
  redirectCount?: number;
  html: string;
  responseHeaders?: Record<string, string>;
  robotsTxt?: {
    status: number | null;
    content: string;
  };
  llmsTxt?: {
    status: number | null;
    content: string;
  };
  sitemap?: {
    url: string;
    status: number | null;
    contentType?: string;
  };
  mcpDiscovery?: {
    status: number | null;
    endpoint?: string;
  };
  markdownNegotiation?: {
    supported: boolean;
    contentType?: string;
  };
};

const AI_BOTS: ReadonlyArray<{ bot: string; role: "search" | "training" }> = [
  { bot: "OAI-SearchBot", role: "search" },
  { bot: "ChatGPT-User", role: "search" },
  { bot: "PerplexityBot", role: "search" },
  { bot: "Claude-SearchBot", role: "search" },
  { bot: "GPTBot", role: "training" },
  { bot: "ClaudeBot", role: "training" },
  { bot: "Google-Extended", role: "training" },
];

const TRAVEL_SCHEMA_TYPES = new Set([
  "Hotel",
  "LodgingBusiness",
  "Resort",
  "Motel",
  "Hostel",
  "BedAndBreakfast",
  "VacationRental",
  "Campground",
  "TravelAgency",
  "Airline",
  "Flight",
  "TouristAttraction",
  "TouristDestination",
  "TouristTrip",
  "Trip",
  "Event",
  "HotelRoom",
  "Suite",
  "Accommodation",
  "CarRental",
  "AutoRental",
]);

const GENERAL_CONTENT_SCHEMA_TYPES = new Set([
  "Organization",
  "Corporation",
  "WebSite",
  "WebPage",
  "Article",
  "TechArticle",
  "BlogPosting",
  "NewsArticle",
  "Report",
  "Product",
  "WebApplication",
  "SoftwareApplication",
  "CollectionPage",
  "LocalBusiness",
  "Service",
  "Dataset",
]);

const AEO_SCHEMA_TYPES = new Set([
  "FAQPage",
  "HowTo",
  "BreadcrumbList",
  "ItemList",
  "Dataset",
  "QAPage",
]);

const CATEGORY_META: Record<
  AiReadinessCategoryId,
  { label: LocaleText; shortLabel: LocaleText; weight: number }
> = {
  "ai-access": {
    label: { tr: "AI Bot ve Tarama Erişimi", en: "AI Bot & Crawl Access" },
    shortLabel: { tr: "AI Erişim", en: "AI Access" },
    weight: 0.25,
  },
  "travel-schema": {
    label: { tr: "Seyahat Şeması ve Varlıklar", en: "Travel Schema & Entities" },
    shortLabel: { tr: "Şema", en: "Schema" },
    weight: 0.25,
  },
  "ssr-content": {
    label: { tr: "SSR ve İçerik Okunabilirliği", en: "SSR & Content Readability" },
    shortLabel: { tr: "SSR / İçerik", en: "SSR / Content" },
    weight: 0.2,
  },
  "agent-discovery": {
    label: { tr: "AI ve Agent Keşif Yüzeyi", en: "AI & Agent Discovery" },
    shortLabel: { tr: "Agent Keşfi", en: "Agent Ready" },
    weight: 0.15,
  },
  "technical-aeo": {
    label: { tr: "Teknik SEO ve Güven", en: "Technical SEO & Trust" },
    shortLabel: { tr: "Teknik / Güven", en: "Technical" },
    weight: 0.15,
  },
};

type RobotsRule = { type: "allow" | "disallow"; path: string };
type RobotsGroup = { agents: string[]; rules: RobotsRule[] };

function parseRobotsTxt(raw: string) {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];
  const contentSignals: string[] = [];
  let current: RobotsGroup | null = null;
  let seenRule = false;

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;
    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "sitemap" && value) {
      sitemaps.push(value);
      continue;
    }
    if (field === "content-signal" && value) {
      contentSignals.push(value);
      continue;
    }
    if (field === "user-agent") {
      if (!current || seenRule) {
        current = { agents: [], rules: [] };
        groups.push(current);
        seenRule = false;
      }
      if (value) current.agents.push(value.toLowerCase());
      continue;
    }
    if ((field === "disallow" || field === "allow") && current) {
      seenRule = true;
      current.rules.push({ type: field, path: value });
    }
  }

  return { groups, sitemaps, contentSignals };
}

function evaluateBotOnRoot(
  parsed: ReturnType<typeof parseRobotsTxt>,
  botName: string,
): BotAccessState {
  const target = botName.toLowerCase();
  const specific = parsed.groups.filter((g) => g.agents.some((a) => a === target));
  const wildcard = parsed.groups.filter((g) => g.agents.some((a) => a === "*"));
  const matchedGroups = specific.length > 0 ? specific : wildcard;
  if (matchedGroups.length === 0) return "allowed";

  const rules = matchedGroups.flatMap((g) => g.rules).filter((r) => r.path.length > 0);
  if (rules.length === 0) return "allowed";

  let bestLen = -1;
  let allowed = true;
  for (const rule of rules) {
    const normalized = rule.path.replace(/\*.*$/, "");
    if (normalized === "/" || normalized === "" || "/".startsWith(normalized)) {
      const len = rule.path.length;
      if (len > bestLen || (len === bestLen && rule.type === "allow")) {
        bestLen = len;
        allowed = rule.type === "allow";
      }
    }
  }
  return allowed ? "allowed" : "blocked";
}

function decodeHtmlEntities(text: string) {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) && code >= 32 && code <= 126 ? String.fromCharCode(code) : " ";
    });
}

function parseAttributes(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const rx = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(tag)) !== null) {
    if (!match[1]) continue;
    const key = match[1].toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = decodeHtmlEntities(val.trim());
  }
  return attrs;
}

function extractTagMatches(html: string, tagName: string): string[] {
  const rx = new RegExp(`<${tagName}\\b[^>]*>`, "gi");
  return html.match(rx) || [];
}

function extractTitle(html: string): string {
  const match = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!match?.[1]) return "";
  return decodeHtmlEntities(match[1].replace(/\s+/g, " ").trim());
}

function extractMeta(html: string, key: string, attr: "name" | "property" = "name"): string {
  const metas = extractTagMatches(html, "meta");
  const target = key.toLowerCase();
  for (const tag of metas) {
    const attrs = parseAttributes(tag);
    if ((attrs[attr] || "").toLowerCase() === target && attrs.content) {
      return attrs.content;
    }
  }
  return "";
}

function extractVisibleText(html: string): string {
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(cleaned).replace(/\s+/g, " ").trim();
}

function detectWafChallenge(
  status: number | null | undefined,
  html: string,
  headers: Record<string, string>,
): boolean {
  if (status === 403 || status === 429 || status === 503) return true;
  if (headers["cf-mitigated"] === "challenge") return true;
  const head = html.slice(0, 12_000).toLowerCase();
  if (
    head.includes("just a moment...") ||
    head.includes("cf-browser-verification") ||
    head.includes("challenge-platform") ||
    head.includes("attention required! | cloudflare") ||
    (head.includes("access denied") && head.includes("akamai")) ||
    head.includes("perimeterx") ||
    head.includes("datadome") ||
    head.includes("verify you are human")
  ) {
    return true;
  }
  return false;
}

type JsonLdSummary = {
  blockCount: number;
  invalidBlocks: number;
  types: Set<string>;
  hasCommercialSignal: boolean;
  hasSameAs: boolean;
  hasOrgOrPlace: boolean;
  commercialHits: Set<string>;
};

function collectJsonLdNode(node: unknown, summary: JsonLdSummary, depth = 0) {
  if (depth > 16 || !node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdNode(item, summary, depth + 1);
    return;
  }
  if (typeof node !== "object") return;
  const obj = node as Record<string, unknown>;

  const rawType = obj["@type"];
  const typeList = Array.isArray(rawType)
    ? rawType.filter((t): t is string => typeof t === "string")
    : typeof rawType === "string"
      ? [rawType]
      : [];

  for (const t of typeList) {
    const clean = t.replace(/^https?:\/\/schema\.org\//i, "").trim();
    if (!clean) continue;
    summary.types.add(clean);
    if (
      clean === "Organization" ||
      clean === "Corporation" ||
      clean === "LocalBusiness" ||
      clean === "TravelAgency" ||
      clean === "Hotel" ||
      clean === "LodgingBusiness" ||
      clean === "Airline" ||
      clean === "Resort"
    ) {
      summary.hasOrgOrPlace = true;
    }
    if (clean === "Offer" || clean === "AggregateOffer" || clean === "AggregateRating") {
      summary.hasCommercialSignal = true;
      summary.commercialHits.add(clean);
    }
  }

  if (
    obj.sameAs &&
    (typeof obj.sameAs === "string" || (Array.isArray(obj.sameAs) && obj.sameAs.length > 0))
  ) {
    summary.hasSameAs = true;
  }

  for (const key of [
    "price",
    "priceCurrency",
    "priceRange",
    "aggregateRating",
    "starRating",
    "offers",
    "checkinTime",
    "checkoutTime",
    "geo",
    "address",
  ]) {
    if (obj[key] !== undefined && obj[key] !== null && obj[key] !== "") {
      summary.hasCommercialSignal = true;
      summary.commercialHits.add(key);
    }
  }

  if (Array.isArray(obj["@graph"])) {
    collectJsonLdNode(obj["@graph"], summary, depth + 1);
  }
  for (const [k, val] of Object.entries(obj)) {
    if (k === "@graph" || k === "@context" || k === "@type") continue;
    if (val && typeof val === "object") {
      collectJsonLdNode(val, summary, depth + 1);
    }
  }
}

function parseJsonLdBlocks(html: string): JsonLdSummary {
  const summary: JsonLdSummary = {
    blockCount: 0,
    invalidBlocks: 0,
    types: new Set(),
    hasCommercialSignal: false,
    hasSameAs: false,
    hasOrgOrPlace: false,
    commercialHits: new Set(),
  };

  const rx = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = rx.exec(html)) !== null) {
    summary.blockCount += 1;
    const raw = (match[1] ?? "").trim();
    if (!raw) {
      summary.invalidBlocks += 1;
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      collectJsonLdNode(parsed, summary, 0);
    } catch {
      summary.invalidBlocks += 1;
    }
  }
  return summary;
}

function safeHostname(url: string) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return url.replace(/^https?:\/\//i, "").split("/")[0] || "unknown";
  }
}

function computeGrade(score: number): {
  grade: "A" | "B" | "C" | "D" | "F";
  tone: "success" | "warning" | "danger";
  label: LocaleText;
} {
  if (score >= 85) {
    return {
      grade: "A",
      tone: "success",
      label: { tr: "AI aramalarına güçlü hazırlık", en: "Strong AI search readiness" },
    };
  }
  if (score >= 70) {
    return {
      grade: "B",
      tone: "success",
      label: { tr: "İyi temel, seçili iyileştirmeler var", en: "Good baseline with targeted gaps" },
    };
  }
  if (score >= 55) {
    return {
      grade: "C",
      tone: "warning",
      label: { tr: "Kısmi hazırlık — geliştirilmeli", en: "Partial readiness — needs hardening" },
    };
  }
  if (score >= 40) {
    return {
      grade: "D",
      tone: "warning",
      label: { tr: "Zayıf AI görünürlüğü", en: "Weak AI search visibility" },
    };
  }
  return {
    grade: "F",
    tone: "danger",
    label: { tr: "Kritik AI görünürlük engelleri", en: "Critical AI visibility blockers" },
  };
}

export function analyzeTravelAiReadiness(artifacts: AiReadinessArtifacts): AiReadinessReport {
  const finalUrl = artifacts.finalUrl || artifacts.url;
  const targetHost = safeHostname(finalUrl);
  const html = artifacts.html || "";
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(artifacts.responseHeaders || {})) {
    headers[k.toLowerCase()] = v;
  }

  const isLive = artifacts.mode === "live";
  const httpStatus = artifacts.status ?? null;
  const ttfbMs = typeof artifacts.ttfbMs === "number" ? Math.round(artifacts.ttfbMs) : null;
  const redirectCount = artifacts.redirectCount ?? 0;
  const wafBlocked = isLive && detectWafChallenge(httpStatus, html, headers);

  const robotsAvailable = Boolean(
    isLive &&
    artifacts.robotsTxt?.status &&
    artifacts.robotsTxt.status >= 200 &&
    artifacts.robotsTxt.status < 300 &&
    artifacts.robotsTxt.content.trim().length > 0 &&
    !/^\s*<!doctype html|^\s*<html/i.test(artifacts.robotsTxt.content),
  );
  const parsedRobots = robotsAvailable
    ? parseRobotsTxt(artifacts.robotsTxt!.content)
    : { groups: [], sitemaps: [], contentSignals: [] };

  const botMatrix: AiBotVerdict[] = AI_BOTS.map(({ bot, role }) => ({
    bot,
    role,
    state: !isLive ? "unknown" : robotsAvailable ? evaluateBotOnRoot(parsedRobots, bot) : "allowed",
  }));

  const searchBots = botMatrix.filter((b) => b.role === "search");
  const blockedSearchBots = searchBots.filter((b) => b.state === "blocked");
  const trainingBots = botMatrix.filter((b) => b.role === "training");
  const blockedTrainingBots = trainingBots.filter((b) => b.state === "blocked");

  const metaRobots = extractMeta(html, "robots").toLowerCase();
  const xRobotsTag = (headers["x-robots-tag"] || "").toLowerCase();
  const hasNoIndex = /\bnoindex\b/.test(metaRobots) || /\bnoindex\b/.test(xRobotsTag);
  const hasNoAi =
    /\bnoai\b|\bnoimageai\b/.test(metaRobots) || /\bnoai\b|\bnoimageai\b/.test(xRobotsTag);

  const aiAccessChecks: AiReadinessCheck[] = [
    {
      id: "waf-challenge",
      category: "ai-access",
      status: !isLive
        ? "info"
        : wafBlocked
          ? "fail"
          : httpStatus && httpStatus < 400
            ? "pass"
            : "fail",
      score: !isLive ? null : wafBlocked ? 0 : httpStatus && httpStatus < 400 ? 100 : 0,
      title: {
        tr: "HTTP erişilebilirliği ve WAF / bot koruması",
        en: "HTTP reachability & WAF / bot challenge",
      },
      evidence: !isLive
        ? {
            tr: "Yapıştırılan HTML modunda canlı WAF/HTTP kontrolü atlandı.",
            en: "Live WAF/HTTP check skipped in pasted-HTML mode.",
          }
        : wafBlocked
          ? {
              tr: `Sayfa HTTP ${httpStatus ?? "?"} veya bot/CAPTCHA engeli döndürdü; AI tarayıcıları içeriği okuyamayabilir.`,
              en: `Page returned HTTP ${httpStatus ?? "?"} or a bot/CAPTCHA challenge; AI crawlers may fail to read content.`,
            }
          : {
              tr: `HTTP ${httpStatus ?? 200} ile doğrudan HTML alındı, bot engeli veya CAPTCHA duvarı görülmedi.`,
              en: `Returned HTTP ${httpStatus ?? 200} directly with no bot wall or CAPTCHA challenge detected.`,
            },
      fix: wafBlocked
        ? {
            tr: "WAF/CDN kurallarında doğrulanmış AI arama botlarına (OAI-SearchBot, PerplexityBot, Claude-SearchBot) izin verin ve JS challenge duvarından muaf tutun.",
            en: "Allow verified AI search bots (OAI-SearchBot, PerplexityBot, Claude-SearchBot) in your WAF/CDN rules and exempt public pages from JS challenges.",
          }
        : null,
    },
    {
      id: "robots-txt",
      category: "ai-access",
      status: !isLive ? "info" : robotsAvailable ? "pass" : "warn",
      score: !isLive ? null : robotsAvailable ? 100 : 40,
      title: { tr: "robots.txt politikası", en: "robots.txt policy" },
      evidence: !isLive
        ? { tr: "HTML modunda robots.txt alınmadı.", en: "robots.txt not fetched in HTML mode." }
        : robotsAvailable
          ? {
              tr: `/robots.txt erişilebilir (${parsedRobots.groups.length} kural grubu, ${parsedRobots.sitemaps.length} sitemap bildirimi).`,
              en: `/robots.txt reachable (${parsedRobots.groups.length} rule group(s), ${parsedRobots.sitemaps.length} sitemap declaration(s)).`,
            }
          : {
              tr: `/robots.txt bulunamadı veya geçerli metin döndürmedi (HTTP ${artifacts.robotsTxt?.status ?? "yok"}).`,
              en: `/robots.txt missing or did not return valid text (HTTP ${artifacts.robotsTxt?.status ?? "none"}).`,
            },
      fix:
        isLive && !robotsAvailable
          ? {
              tr: "Kök dizinde açık kurallar ve Sitemap satırı içeren geçerli bir /robots.txt dosyası yayınlayın.",
              en: "Publish a valid /robots.txt at the domain root with explicit crawler rules and a Sitemap directive.",
            }
          : null,
    },
    {
      id: "ai-search-bots",
      category: "ai-access",
      status: !isLive
        ? "info"
        : blockedSearchBots.length === 0
          ? "pass"
          : blockedSearchBots.length < searchBots.length
            ? "warn"
            : "fail",
      score: !isLive
        ? null
        : Math.round(((searchBots.length - blockedSearchBots.length) / searchBots.length) * 100),
      title: {
        tr: "AI arama botları erişimi (ChatGPT, Perplexity, Claude Search)",
        en: "AI search bot access (ChatGPT, Perplexity, Claude Search)",
      },
      evidence: !isLive
        ? {
            tr: "HTML modunda robots.txt bot matrisi kontrol edilmedi.",
            en: "robots.txt bot matrix not checked in HTML mode.",
          }
        : blockedSearchBots.length === 0
          ? {
              tr: "Canlı AI arama botlarının tamamı (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot) izinli.",
              en: "All live AI search bots (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot) are allowed.",
            }
          : {
              tr: `Engellenen AI arama botları: ${blockedSearchBots.map((b) => b.bot).join(", ")}.`,
              en: `Blocked AI search bots: ${blockedSearchBots.map((b) => b.bot).join(", ")}.`,
            },
      fix:
        isLive && blockedSearchBots.length > 0
          ? {
              tr: "Model eğitim botlarını (GPTBot/ClaudeBot) isteseniz bile canlı AI arama botlarına (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot) robots.txt içinde Allow: / verin.",
              en: "Even if you block training crawlers, explicitly allow live AI search bots (OAI-SearchBot, ChatGPT-User, PerplexityBot, Claude-SearchBot) in robots.txt.",
            }
          : null,
    },
    {
      id: "ai-training-bots",
      category: "ai-access",
      status: !isLive ? "info" : blockedTrainingBots.length === 0 ? "pass" : "info",
      score: !isLive ? null : blockedTrainingBots.length === 0 ? 100 : 80,
      title: {
        tr: "AI eğitim ve grounding botları (GPTBot, ClaudeBot, Google-Extended)",
        en: "AI training & grounding crawlers (GPTBot, ClaudeBot, Google-Extended)",
      },
      evidence: !isLive
        ? { tr: "HTML modunda atlandı.", en: "Skipped in HTML mode." }
        : blockedTrainingBots.length === 0
          ? {
              tr: "GPTBot, ClaudeBot ve Google-Extended kök dizinde engellenmemiş.",
              en: "GPTBot, ClaudeBot and Google-Extended are allowed at root.",
            }
          : {
              tr: `Kısıtlanan eğitim botları: ${blockedTrainingBots.map((b) => b.bot).join(", ")} (bilinçli tercih olabilir; arama botlarından ayrı yönetilmelidir).`,
              en: `Restricted training bots: ${blockedTrainingBots.map((b) => b.bot).join(", ")} (valid policy choice if search bots remain allowed).`,
            },
      fix: null,
    },
    {
      id: "meta-robots",
      category: "ai-access",
      status: hasNoIndex ? "fail" : hasNoAi ? "warn" : "pass",
      score: hasNoIndex ? 0 : hasNoAi ? 65 : 100,
      title: { tr: "Meta robots ve X-Robots-Tag", en: "Meta robots & X-Robots-Tag" },
      evidence: hasNoIndex
        ? {
            tr: `Sayfada noindex sinyali tespit edildi (${metaRobots || xRobotsTag}).`,
            en: `noindex directive detected (${metaRobots || xRobotsTag}).`,
          }
        : hasNoAi
          ? {
              tr: `Sayfada noai/noimageai kısıtlaması var (${metaRobots || xRobotsTag}).`,
              en: `noai/noimageai restriction present (${metaRobots || xRobotsTag}).`,
            }
          : {
              tr: "İndekslemeyi veya AI özetlemeyi engelleyen noindex/noai etiketi yok.",
              en: "No noindex or noai directives blocking indexing or AI citation.",
            },
      fix:
        hasNoIndex || hasNoAi
          ? {
              tr: "Kamuya açık otel, destinasyon ve kategori sayfalarında noindex/noai etiketlerini kaldırın.",
              en: "Remove noindex/noai directives from public hotel, destination and category landing pages.",
            }
          : null,
    },
  ];

  const jsonLd = parseJsonLdBlocks(html);
  const detectedSchemas = [...jsonLd.types].sort();
  const travelHits = detectedSchemas.filter((t) => TRAVEL_SCHEMA_TYPES.has(t));
  const generalHits = detectedSchemas.filter((t) => GENERAL_CONTENT_SCHEMA_TYPES.has(t));
  const aeoHits = detectedSchemas.filter((t) => AEO_SCHEMA_TYPES.has(t));

  const schemaChecks: AiReadinessCheck[] = [
    {
      id: "jsonld-present",
      category: "travel-schema",
      status: jsonLd.blockCount === 0 ? "fail" : jsonLd.invalidBlocks > 0 ? "warn" : "pass",
      score: jsonLd.blockCount === 0 ? 0 : jsonLd.invalidBlocks > 0 ? 60 : 100,
      title: { tr: "JSON-LD yapısal veri blokları", en: "JSON-LD structured data blocks" },
      evidence:
        jsonLd.blockCount === 0
          ? {
              tr: 'Sayfada hiçbir <script type="application/ld+json"> bloğu bulunamadı.',
              en: 'No <script type="application/ld+json"> blocks found in HTML.',
            }
          : jsonLd.invalidBlocks > 0
            ? {
                tr: `${jsonLd.blockCount} JSON-LD bloğu bulundu ancak ${jsonLd.invalidBlocks} tanesi geçersiz JSON içeriyor.`,
                en: `Found ${jsonLd.blockCount} JSON-LD block(s), but ${jsonLd.invalidBlocks} failed JSON parsing.`,
              }
            : {
                tr: `${jsonLd.blockCount} geçerli JSON-LD bloğu ve ${detectedSchemas.length} benzersiz @type (${detectedSchemas.slice(0, 6).join(", ") || "-"}) tespit edildi.`,
                en: `Found ${jsonLd.blockCount} valid JSON-LD block(s) with ${detectedSchemas.length} @type value(s) (${detectedSchemas.slice(0, 6).join(", ") || "-"}).`,
              },
      fix:
        jsonLd.blockCount === 0 || jsonLd.invalidBlocks > 0
          ? {
              tr: "Sayfanın ilk HTML çıktısına sunucu tarafında üretilen geçerli Schema.org JSON-LD blokları ekleyin ve JSON sözdizimini doğrulayın.",
              en: "Emit valid server-rendered Schema.org JSON-LD in the initial HTML and fix any malformed JSON syntax.",
            }
          : null,
    },
    {
      id: "travel-entity-schema",
      category: "travel-schema",
      status: travelHits.length > 0 ? "pass" : generalHits.length > 0 ? "warn" : "fail",
      score: travelHits.length > 0 ? 100 : generalHits.length > 0 ? 65 : 0,
      title: {
        tr: "Seyahat varlık şeması (Hotel, TravelAgency, Flight, Resort)",
        en: "Travel entity schema (Hotel, TravelAgency, Flight, Resort)",
      },
      evidence:
        travelHits.length > 0
          ? {
              tr: `Seyahat odaklı şema türleri bulundu: ${travelHits.join(", ")}.`,
              en: `Travel-specific schema types detected: ${travelHits.join(", ")}.`,
            }
          : generalHits.length > 0
            ? {
                tr: `Genel şemalar var (${generalHits.slice(0, 5).join(", ")}), ancak Hotel/LodgingBusiness/TravelAgency/Flight gibi seyahat varlık şeması yok.`,
                en: `Generic schemas present (${generalHits.slice(0, 5).join(", ")}), but no travel-specific entity type (Hotel, LodgingBusiness, TravelAgency, Flight).`,
              }
            : {
                tr: "Ne seyahat ne de temel içerik varlık şeması tespit edildi.",
                en: "Neither travel-specific nor core entity schemas were detected.",
              },
      fix:
        travelHits.length === 0
          ? {
              tr: "Otel sayfalarında Hotel / LodgingBusiness, OTA/acente sayfalarında TravelAgency, uçuş/tur sayfalarında Flight veya TouristTrip JSON-LD şeması ekleyin.",
              en: "Add Hotel / LodgingBusiness on property pages, TravelAgency on OTA/agency pages, or Flight / TouristTrip on transport and tour pages.",
            }
          : null,
    },
    {
      id: "commercial-signals",
      category: "travel-schema",
      status: jsonLd.hasCommercialSignal ? "pass" : "warn",
      score: jsonLd.hasCommercialSignal ? 100 : 35,
      title: {
        tr: "Fiyat, konum ve değerlendirme sinyalleri (Offer, Rating, Geo)",
        en: "Price, location & rating signals (Offer, Rating, Geo)",
      },
      evidence: jsonLd.hasCommercialSignal
        ? {
            tr: `Yapısal ticari/konum alanları bulundu: ${[...jsonLd.commercialHits].slice(0, 6).join(", ")}.`,
            en: `Structured commercial/location fields found: ${[...jsonLd.commercialHits].slice(0, 6).join(", ")}.`,
          }
        : {
            tr: "JSON-LD içinde Offer, priceCurrency, AggregateRating, address veya geo alanı görülmedi.",
            en: "No Offer, priceCurrency, AggregateRating, address or geo properties found in JSON-LD.",
          },
      fix: !jsonLd.hasCommercialSignal
        ? {
            tr: "AI asistanların fiyat, konum ve puan karşılaştırması yapabilmesi için JSON-LD'ye priceCurrency, priceRange/Offer, address, geo ve AggregateRating ekleyin.",
            en: "Include priceCurrency, Offer/priceRange, address, geo coordinates and AggregateRating in JSON-LD so AI assistants can cite pricing and ratings.",
          }
        : null,
    },
    {
      id: "aeo-schema",
      category: "travel-schema",
      status: aeoHits.length > 0 ? "pass" : "warn",
      score: aeoHits.length > 0 ? 100 : 40,
      title: {
        tr: "Yanıt motoru şemaları (FAQPage, BreadcrumbList, Dataset)",
        en: "Answer-engine schemas (FAQPage, BreadcrumbList, Dataset)",
      },
      evidence:
        aeoHits.length > 0
          ? {
              tr: `AEO destekleyici şemalar mevcut: ${aeoHits.join(", ")}.`,
              en: `AEO-supporting schemas detected: ${aeoHits.join(", ")}.`,
            }
          : {
              tr: "FAQPage, BreadcrumbList, ItemList veya Dataset şeması bulunamadı.",
              en: "No FAQPage, BreadcrumbList, ItemList or Dataset schema detected.",
            },
      fix:
        aeoHits.length === 0
          ? {
              tr: "Sık sorulan seyahat/iptal/check-in soruları için FAQPage ve sayfa hiyerarşisi için BreadcrumbList JSON-LD ekleyin.",
              en: "Add FAQPage for high-intent policy/check-in questions and BreadcrumbList to clarify destination and property hierarchy.",
            }
          : null,
    },
    {
      id: "org-identity",
      category: "travel-schema",
      status:
        jsonLd.hasOrgOrPlace && jsonLd.hasSameAs ? "pass" : jsonLd.hasOrgOrPlace ? "warn" : "fail",
      score: jsonLd.hasOrgOrPlace && jsonLd.hasSameAs ? 100 : jsonLd.hasOrgOrPlace ? 60 : 0,
      title: {
        tr: "Marka kimliği ve sameAs varlık grafiği",
        en: "Brand identity & sameAs entity graph",
      },
      evidence:
        jsonLd.hasOrgOrPlace && jsonLd.hasSameAs
          ? {
              tr: "Organization/işletme varlığı ve sameAs dış profil bağlantıları tanımlı.",
              en: "Organization/entity schema includes sameAs external profile links.",
            }
          : jsonLd.hasOrgOrPlace
            ? {
                tr: "Organization/işletme şeması var ancak sameAs bağlantıları eksik.",
                en: "Organization/entity schema exists, but sameAs links are missing.",
              }
            : {
                tr: "Organization / TravelAgency / Hotel ana marka varlık şeması bulunamadı.",
                en: "No Organization / TravelAgency / Hotel brand entity schema found.",
              },
      fix: !(jsonLd.hasOrgOrPlace && jsonLd.hasSameAs)
        ? {
            tr: "Marka varlığını LLM bilgi grafiklerine bağlamak için Organization şemasına resmi Wikipedia/Wikidata, LinkedIn, Instagram ve Google İşletme Profili sameAs URL'lerini ekleyin.",
            en: "Connect your brand entity to LLM knowledge graphs by adding Organization JSON-LD with official sameAs links (LinkedIn, Wikidata, social profiles).",
          }
        : null,
    },
  ];

  const visibleText = extractVisibleText(html);
  const words = visibleText ? visibleText.split(/\s+/).filter((w) => w.length > 1) : [];
  const wordCount = words.length;
  const hasSpaShellMarker =
    /<div\s+id=["'](?:root|app|__next|__nuxt)["'][^>]*>\s*<\/div>/i.test(html) ||
    /enable javascript|javascript is required|javascript'i etkinleştir/i.test(visibleText);

  const h1Matches = html.match(/<h1\b[^>]*>[\s\S]*?<\/h1>/gi) || [];
  const h2Matches = html.match(/<h2\b[^>]*>[\s\S]*?<\/h2>/gi) || [];
  const h3Matches = html.match(/<h3\b[^>]*>[\s\S]*?<\/h3>/gi) || [];
  const h1Count = h1Matches.length;

  const hasMain = /<main\b/i.test(html);
  const hasArticleOrSection = /<(?:article|section)\b/i.test(html);
  const hasHeaderOrNav = /<(?:header|nav)\b/i.test(html);
  const hasFooter = /<footer\b/i.test(html);
  const landmarkScore =
    (hasMain ? 35 : 0) +
    (hasArticleOrSection ? 25 : 0) +
    (hasHeaderOrNav ? 20 : 0) +
    (hasFooter ? 20 : 0);

  const hasList = /<(?:ul|ol|dl)\b/i.test(html);
  const hasTable = /<table\b/i.test(html);
  const allHeadingsText = [...h1Matches, ...h2Matches, ...h3Matches]
    .map((h) => decodeHtmlEntities(h.replace(/<[^>]+>/g, " ").trim()))
    .join(" ");
  const hasQuestionHeading =
    /\?/.test(allHeadingsText) ||
    /\b(?:nedir|nasıl|ne zaman|hangisi|what|how|why|when|which)\b/i.test(allHeadingsText);
  const answerFormatCount = (hasList ? 1 : 0) + (hasTable ? 1 : 0) + (hasQuestionHeading ? 1 : 0);

  const imgTags = extractTagMatches(html, "img");
  let imgWithAlt = 0;
  let decorativeOrCounted = 0;
  for (const tag of imgTags) {
    const attrs = parseAttributes(tag);
    if (attrs["aria-hidden"] === "true" || attrs.role === "presentation") continue;
    decorativeOrCounted += 1;
    if (attrs.alt && attrs.alt.trim().length > 0) imgWithAlt += 1;
  }
  const altRatio =
    decorativeOrCounted === 0 ? 100 : Math.round((imgWithAlt / decorativeOrCounted) * 100);

  const ssrChecks: AiReadinessCheck[] = [
    {
      id: "ssr-text-volume",
      category: "ssr-content",
      status:
        wafBlocked || (hasSpaShellMarker && wordCount < 120) || wordCount < 80
          ? "fail"
          : wordCount < 220
            ? "warn"
            : "pass",
      score:
        wafBlocked || (hasSpaShellMarker && wordCount < 120) || wordCount < 80
          ? 15
          : wordCount < 220
            ? 65
            : 100,
      title: {
        tr: "JavaScript olmadan ilk HTML okunabilirliği (SSR)",
        en: "First-HTML readability without JavaScript (SSR)",
      },
      evidence:
        wordCount < 80 || (hasSpaShellMarker && wordCount < 120)
          ? {
              tr: `İlk HTML içinde yalnızca ${wordCount} görünür kelime var${hasSpaShellMarker ? " ve boş CSR/SPA kabuğu tespit edildi" : ""}. Birçok AI tarayıcı JS çalıştırmaz.`,
              en: `Only ${wordCount} visible words in initial HTML${hasSpaShellMarker ? " with an empty CSR/SPA root shell" : ""}. Most AI crawlers do not execute JS.`,
            }
          : {
              tr: `İlk HTML yanıtında JavaScript çalıştırmadan okunabilen ${wordCount} kelime bulundu.`,
              en: `Found ${wordCount} readable words directly in the initial HTML without JS execution.`,
            },
      fix:
        wordCount < 220 || hasSpaShellMarker
          ? {
              tr: "Otel açıklamaları, oda özellikleri, başlangıç fiyatları ve SSS içeriklerini istemci tarafı (CSR) yerine SSR/SSG ile doğrudan ilk HTML'de sunun.",
              en: "Render hotel descriptions, room features, starting rates and FAQs via SSR/SSG in the initial HTML rather than client-side JavaScript.",
            }
          : null,
    },
    {
      id: "heading-structure",
      category: "ssr-content",
      status: h1Count === 1 && h2Matches.length >= 1 ? "pass" : h1Count === 1 ? "warn" : "fail",
      score:
        h1Count === 1 && h2Matches.length >= 1 ? 100 : h1Count === 1 ? 70 : h1Count > 1 ? 45 : 0,
      title: { tr: "Tekil H1 ve başlık hiyerarşisi", en: "Single H1 & heading hierarchy" },
      evidence: {
        tr: `Tespit edilen başlıklar: ${h1Count} adet H1, ${h2Matches.length} adet H2, ${h3Matches.length} adet H3.`,
        en: `Detected headings: ${h1Count} H1, ${h2Matches.length} H2, ${h3Matches.length} H3.`,
      },
      fix:
        h1Count !== 1 || h2Matches.length === 0
          ? {
              tr: "Her sayfada ana konuyu net tanımlayan tek bir H1 kullanın ve içeriği taranabilir H2/H3 alt başlıklarıyla bölün.",
              en: "Use exactly one descriptive H1 per page and break core details into scannable H2/H3 subheadings.",
            }
          : null,
    },
    {
      id: "semantic-landmarks",
      category: "ssr-content",
      status: landmarkScore >= 80 ? "pass" : landmarkScore >= 40 ? "warn" : "fail",
      score: landmarkScore,
      title: { tr: "Semantik HTML5 yapı taşları", en: "Semantic HTML5 landmarks" },
      evidence: {
        tr: `Bulunan etiketler: ${
          [
            hasMain ? "<main>" : null,
            hasArticleOrSection ? "<article>/<section>" : null,
            hasHeaderOrNav ? "<header>/<nav>" : null,
            hasFooter ? "<footer>" : null,
          ]
            .filter(Boolean)
            .join(", ") || "hiçbiri"
        }.`,
        en: `Found landmarks: ${
          [
            hasMain ? "<main>" : null,
            hasArticleOrSection ? "<article>/<section>" : null,
            hasHeaderOrNav ? "<header>/<nav>" : null,
            hasFooter ? "<footer>" : null,
          ]
            .filter(Boolean)
            .join(", ") || "none"
        }.`,
      },
      fix:
        landmarkScore < 80
          ? {
              tr: "Ana içeriği <main> ve <article>/<section> etiketleri içine alarak AI çıkarıcıların menü/footer gürültüsünü ana içerikten ayırmasını kolaylaştırın.",
              en: "Wrap primary content in <main> and <article>/<section> tags so AI extractors can separate core copy from navigation chrome.",
            }
          : null,
    },
    {
      id: "answer-formats",
      category: "ssr-content",
      status: answerFormatCount >= 2 ? "pass" : answerFormatCount === 1 ? "warn" : "fail",
      score: answerFormatCount >= 2 ? 100 : answerFormatCount === 1 ? 60 : 20,
      title: {
        tr: "AI alıntılamasına uygun içerik blokları (liste, tablo, soru başlığı)",
        en: "AI-citable content formats (lists, tables, Q&A headings)",
      },
      evidence: {
        tr: `Liste: ${hasList ? "var" : "yok"} · Tablo: ${hasTable ? "var" : "yok"} · Soru/rehber başlığı: ${hasQuestionHeading ? "var" : "yok"}.`,
        en: `Lists: ${hasList ? "yes" : "no"} · Tables: ${hasTable ? "yes" : "no"} · Question/how-to headings: ${hasQuestionHeading ? "yes" : "no"}.`,
      },
      fix:
        answerFormatCount < 2
          ? {
              tr: "Oda karşılaştırma tabloları, madde işaretli öne çıkan olanaklar ve gerçek kullanıcı sorularına doğrudan yanıt veren SSS başlıkları ekleyin.",
              en: "Add structured comparison tables, bulleted amenity/policy lists and question-style headings with direct first-sentence answers.",
            }
          : null,
    },
    {
      id: "image-alt-coverage",
      category: "ssr-content",
      status: altRatio >= 85 ? "pass" : altRatio >= 50 ? "warn" : "fail",
      score: altRatio,
      title: { tr: "Görsel alt metin kapsamı", en: "Image alt-text coverage" },
      evidence:
        decorativeOrCounted === 0
          ? {
              tr: "İlk HTML'de içerik görseli (<img>) tespit edilmedi.",
              en: "No content <img> tags detected in initial HTML.",
            }
          : {
              tr: `${decorativeOrCounted} görselin ${imgWithAlt} tanesinde açıklayıcı alt metni var (%${altRatio}).`,
              en: `${imgWithAlt} of ${decorativeOrCounted} images include descriptive alt text (${altRatio}%).`,
            },
      fix:
        altRatio < 85 && decorativeOrCounted > 0
          ? {
              tr: "Otel odaları, tesis alanları ve destinasyon görsellerine konumu ve oda tipini belirten açıklayıcı alt metinleri ekleyin.",
              en: "Add descriptive alt attributes naming property, room type or destination for key hospitality images.",
            }
          : null,
    },
  ];

  const llmsAvailable = Boolean(
    isLive &&
    artifacts.llmsTxt?.status &&
    artifacts.llmsTxt.status >= 200 &&
    artifacts.llmsTxt.status < 300 &&
    artifacts.llmsTxt.content.trim().length >= 40 &&
    !/^\s*<!doctype html|^\s*<html/i.test(artifacts.llmsTxt.content),
  );
  const linkHeader = headers["link"] || "";
  const hasLinkDescribedBy = /llms\.txt|rel=["']?describedby/i.test(linkHeader);
  const hasContentSignal = parsedRobots.contentSignals.length > 0;
  const hasMarkdownLinkAlt = /<link\b[^>]*type=["']text\/markdown["']/i.test(html);
  const markdownSupported = Boolean(artifacts.markdownNegotiation?.supported || hasMarkdownLinkAlt);
  const mcpDiscoveryFound = Boolean(
    isLive &&
    artifacts.mcpDiscovery?.status &&
    artifacts.mcpDiscovery.status >= 200 &&
    artifacts.mcpDiscovery.status < 300,
  );
  const sitemapAvailable = Boolean(
    isLive &&
    artifacts.sitemap?.status &&
    artifacts.sitemap.status >= 200 &&
    artifacts.sitemap.status < 300,
  );
  const hasSitemapInRobots = parsedRobots.sitemaps.length > 0;

  const agentChecks: AiReadinessCheck[] = [
    {
      id: "llms-txt",
      category: "agent-discovery",
      status: !isLive ? "info" : llmsAvailable ? "pass" : "fail",
      score: !isLive ? null : llmsAvailable ? 100 : 0,
      title: { tr: "/llms.txt AI dizin dosyası", en: "/llms.txt AI directory file" },
      evidence: !isLive
        ? {
            tr: "HTML modunda /llms.txt kontrol edilmedi.",
            en: "/llms.txt not checked in HTML mode.",
          }
        : llmsAvailable
          ? {
              tr: `/llms.txt yayında (${artifacts.llmsTxt!.content.trim().length} karakter Markdown özeti).`,
              en: `/llms.txt is live (${artifacts.llmsTxt!.content.trim().length} chars of Markdown index).`,
            }
          : {
              tr: `/llms.txt bulunamadı (HTTP ${artifacts.llmsTxt?.status ?? "yok"}).`,
              en: `/llms.txt not found (HTTP ${artifacts.llmsTxt?.status ?? "none"}).`,
            },
      fix:
        isLive && !llmsAvailable
          ? {
              tr: "Kök dizinde ana otel/destinasyon sayfalarınızı, politikalarınızı ve veri kaynaklarınızı özetleyen bir /llms.txt dosyası yayınlayın.",
              en: "Publish a /llms.txt file at the root summarizing your canonical property, destination, policy and API pages.",
            }
          : null,
    },
    {
      id: "sitemap-discovery",
      category: "agent-discovery",
      status: !isLive
        ? "info"
        : sitemapAvailable && hasSitemapInRobots
          ? "pass"
          : sitemapAvailable || hasSitemapInRobots
            ? "warn"
            : "fail",
      score: !isLive
        ? null
        : sitemapAvailable && hasSitemapInRobots
          ? 100
          : sitemapAvailable || hasSitemapInRobots
            ? 60
            : 0,
      title: {
        tr: "XML Sitemap ve robots.txt bildirimi",
        en: "XML Sitemap & robots.txt declaration",
      },
      evidence: !isLive
        ? { tr: "HTML modunda sitemap kontrol edilmedi.", en: "Sitemap not checked in HTML mode." }
        : {
            tr: `Sitemap erişimi: ${sitemapAvailable ? "HTTP 200" : `HTTP ${artifacts.sitemap?.status ?? "yok"}`} · robots.txt Sitemap satırı: ${hasSitemapInRobots ? "var" : "yok"}.`,
            en: `Sitemap status: ${sitemapAvailable ? "HTTP 200" : `HTTP ${artifacts.sitemap?.status ?? "none"}`} · robots.txt Sitemap line: ${hasSitemapInRobots ? "present" : "missing"}.`,
          },
      fix:
        isLive && !(sitemapAvailable && hasSitemapInRobots)
          ? {
              tr: "Güncel lastmod tarihli /sitemap.xml yayınlayın ve tam URL'sini /robots.txt içine Sitemap: satırıyla ekleyin.",
              en: "Serve an up-to-date /sitemap.xml with lastmod dates and declare its full URL via Sitemap: in /robots.txt.",
            }
          : null,
    },
    {
      id: "content-signal",
      category: "agent-discovery",
      status: !isLive ? "info" : hasContentSignal || hasLinkDescribedBy ? "pass" : "warn",
      score: !isLive
        ? null
        : hasContentSignal && hasLinkDescribedBy
          ? 100
          : hasContentSignal || hasLinkDescribedBy
            ? 80
            : 30,
      title: {
        tr: "Content-Signal politikası ve AI keşif başlığı (Link)",
        en: "Content-Signal policy & AI Link header",
      },
      evidence: !isLive
        ? {
            tr: "HTML modunda başlıklar kontrol edilmedi.",
            en: "Headers not checked in HTML mode.",
          }
        : {
            tr: `robots.txt Content-Signal: ${hasContentSignal ? (parsedRobots.contentSignals[0] ?? "") : "yok"} · Link describedby/llms: ${hasLinkDescribedBy ? "var" : "yok"}.`,
            en: `robots.txt Content-Signal: ${hasContentSignal ? (parsedRobots.contentSignals[0] ?? "") : "none"} · Link describedby/llms: ${hasLinkDescribedBy ? "present" : "none"}.`,
          },
      fix:
        isLive && !(hasContentSignal || hasLinkDescribedBy)
          ? {
              tr: 'robots.txt içine Content-Signal: search=yes, ai-input=yes satırı ve HTTP yanıtına Link: </llms.txt>; rel="describedby" başlığı ekleyin.',
              en: 'Add Content-Signal: search=yes, ai-input=yes in robots.txt and a Link: </llms.txt>; rel="describedby" response header.',
            }
          : null,
    },
    {
      id: "markdown-negotiation",
      category: "agent-discovery",
      status: markdownSupported ? "pass" : "warn",
      score: markdownSupported ? 100 : 35,
      title: {
        tr: "Markdown sürümü / içerik pazarlığı (text/markdown)",
        en: "Markdown representation / Accept: text/markdown",
      },
      evidence: markdownSupported
        ? {
            tr: hasMarkdownLinkAlt
              ? 'HTML içinde <link rel="alternate" type="text/markdown"> tanımlı.'
              : "Sunucu Accept: text/markdown isteğine doğrudan Markdown yanıt veriyor.",
            en: hasMarkdownLinkAlt
              ? 'HTML advertises <link rel="alternate" type="text/markdown">.'
              : "Server negotiates Accept: text/markdown directly.",
          }
        : {
            tr: "Ne Accept: text/markdown içerik pazarlığı ne de alternatif Markdown linki tespit edildi.",
            en: "Neither Accept: text/markdown negotiation nor an alternate Markdown link was found.",
          },
      fix: !markdownSupported
        ? {
            tr: "Yüksek değerli rehber ve ürün sayfaları için temiz .md sürümleri veya Accept: text/markdown desteği sunarak AI token maliyetini ve çıkarım hatalarını azaltın.",
            en: "Expose clean Markdown versions or Accept: text/markdown negotiation on core guide and property pages to improve AI extraction accuracy.",
          }
        : null,
    },
    {
      id: "agent-card-mcp",
      category: "agent-discovery",
      status: !isLive ? "info" : mcpDiscoveryFound ? "pass" : "warn",
      score: !isLive ? null : mcpDiscoveryFound ? 100 : 30,
      title: {
        tr: "Agentic keşif kartı (MCP Server Card / AI Catalog / A2A)",
        en: "Agentic discovery card (MCP Server Card / AI Catalog / A2A)",
      },
      evidence: !isLive
        ? {
            tr: "HTML modunda .well-known uçları kontrol edilmedi.",
            en: ".well-known endpoints not checked in HTML mode.",
          }
        : mcpDiscoveryFound
          ? {
              tr: `Agent keşif ucu aktif: ${artifacts.mcpDiscovery?.endpoint || "/.well-known/ai-catalog.json"}.`,
              en: `Agent discovery endpoint active: ${artifacts.mcpDiscovery?.endpoint || "/.well-known/ai-catalog.json"}.`,
            }
          : {
              tr: "/.well-known/ai-catalog.json, /.well-known/mcp/server-card.json veya /.well-known/agent-card.json bulunamadı.",
              en: "No /.well-known/ai-catalog.json, /.well-known/mcp/server-card.json or /.well-known/agent-card.json found.",
            },
      fix:
        isLive && !mcpDiscoveryFound
          ? {
              tr: "AI ajanlarının müsaitlik/arama uçlarınızı keşfetmesi için /.well-known/mcp/server-card.json veya /.well-known/ai-catalog.json yayınlamayı planlayın.",
              en: "Publish a /.well-known/mcp/server-card.json or /.well-known/ai-catalog.json manifest so AI travel agents can discover your endpoints.",
            }
          : null,
    },
  ];

  const isHttps = /^https:\/\//i.test(finalUrl);
  const title = extractTitle(html);
  const metaDesc = extractMeta(html, "description");
  const titleGood = title.length >= 25 && title.length <= 70;
  const descGood = metaDesc.length >= 110 && metaDesc.length <= 170;
  const titleDescScore =
    (titleGood ? 50 : title.length > 0 ? 25 : 0) + (descGood ? 50 : metaDesc.length > 0 ? 25 : 0);

  const linkTags = extractTagMatches(html, "link");
  let hasCanonical = false;
  let hreflangCount = 0;
  for (const tag of linkTags) {
    const attrs = parseAttributes(tag);
    const rel = (attrs.rel || "").toLowerCase();
    if (rel === "canonical" && attrs.href) hasCanonical = true;
    if (rel === "alternate" && attrs.hreflang) hreflangCount += 1;
  }
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0] || "";
  const htmlLang = parseAttributes(htmlTag).lang || "";
  const hasViewport = Boolean(extractMeta(html, "viewport"));
  const metaHygieneScore = (hasCanonical ? 40 : 0) + (htmlLang ? 35 : 0) + (hasViewport ? 25 : 0);

  const ogTitle = extractMeta(html, "og:title", "property");
  const ogImage = extractMeta(html, "og:image", "property");
  const hasPrivacyOrLegal =
    /href=["'][^"']*(?:privacy|gizlilik|kvkk|terms|kosul|cookie|cerez|legal)/i.test(html);
  const hasAboutOrContact =
    /href=["'][^"']*(?:about|hakkimizda|contact|iletisim|support|destek|yardim|help)/i.test(html) ||
    /href=["'](?:tel:|mailto:)/i.test(html);
  const trustScore =
    (hasAboutOrContact ? 40 : 0) +
    (hasPrivacyOrLegal ? 35 : 0) +
    (ogTitle && ogImage ? 25 : ogTitle || ogImage ? 15 : 0);

  const technicalChecks: AiReadinessCheck[] = [
    {
      id: "https-and-redirects",
      category: "technical-aeo",
      status: !isLive
        ? isHttps
          ? "pass"
          : "warn"
        : isHttps && redirectCount <= 1
          ? "pass"
          : isHttps && redirectCount <= 2
            ? "warn"
            : "fail",
      score: !isLive
        ? isHttps
          ? 100
          : 50
        : !isHttps
          ? 0
          : redirectCount <= 1
            ? 100
            : redirectCount === 2
              ? 70
              : 35,
      title: { tr: "HTTPS ve yönlendirme zinciri", en: "HTTPS & redirect chain" },
      evidence: {
        tr: `Protokol: ${isHttps ? "HTTPS" : "HTTP"} · Yönlendirme sayısı: ${redirectCount}.`,
        en: `Protocol: ${isHttps ? "HTTPS" : "HTTP"} · Redirect hops: ${redirectCount}.`,
      },
      fix:
        !isHttps || redirectCount > 1
          ? {
              tr: "Tüm kanonik URL'leri HTTPS üzerinden ve en fazla 1 yönlendirme (ör. non-www → www) ile tek seferde açılacak şekilde yapılandırın.",
              en: "Serve canonical URLs over HTTPS with at most 1 redirect hop so crawlers do not drop or waste crawl budget.",
            }
          : null,
    },
    {
      id: "response-speed",
      category: "technical-aeo",
      status: ttfbMs === null ? "info" : ttfbMs <= 800 ? "pass" : ttfbMs <= 1800 ? "warn" : "fail",
      score: ttfbMs === null ? null : ttfbMs <= 800 ? 100 : ttfbMs <= 1800 ? 65 : 25,
      title: { tr: "Sunucu yanıt süresi (TTFB)", en: "Server response time (TTFB)" },
      evidence:
        ttfbMs === null
          ? { tr: "HTML modunda TTFB ölçülmedi.", en: "TTFB not measured in HTML mode." }
          : {
              tr: `İlk yanıt süresi: ${ttfbMs} ms (hedef: ≤ 800 ms).`,
              en: `Initial response time: ${ttfbMs} ms (target: ≤ 800 ms).`,
            },
      fix:
        ttfbMs !== null && ttfbMs > 800
          ? {
              tr: "Otel ve kategori sayfalarında CDN/edge önbellekleme (Cache-Control / stale-while-revalidate) kullanarak AI bot zaman aşımı riskini azaltın.",
              en: "Add CDN/edge caching for public property and destination pages to avoid AI crawler timeouts.",
            }
          : null,
    },
    {
      id: "title-meta-hygiene",
      category: "technical-aeo",
      status: titleDescScore >= 90 ? "pass" : titleDescScore >= 50 ? "warn" : "fail",
      score: titleDescScore,
      title: { tr: "Title ve Meta Description kalitesi", en: "Title & Meta Description hygiene" },
      evidence: {
        tr: `Title: ${title.length} karakter (ideal 25–70) · Meta description: ${metaDesc.length} karakter (ideal 110–170).`,
        en: `Title: ${title.length} chars (ideal 25–70) · Meta description: ${metaDesc.length} chars (ideal 110–170).`,
      },
      fix:
        titleDescScore < 90
          ? {
              tr: "Sayfa başlığını 30–65 karakter, meta açıklamasını ise AI alıntısına uygun somut özetle 120–160 karakter aralığında yazın.",
              en: "Keep <title> between 30–65 chars and write a concrete 120–160 char meta description suitable for search and AI snippets.",
            }
          : null,
    },
    {
      id: "canonical-hreflang-lang",
      category: "technical-aeo",
      status: metaHygieneScore >= 85 ? "pass" : metaHygieneScore >= 55 ? "warn" : "fail",
      score: metaHygieneScore,
      title: {
        tr: "Canonical, dil bildirimi (lang/hreflang) ve viewport",
        en: "Canonical, language tags (lang/hreflang) & viewport",
      },
      evidence: {
        tr: `Canonical: ${hasCanonical ? "var" : "yok"} · html lang: ${htmlLang || "yok"} · hreflang: ${hreflangCount} · viewport: ${hasViewport ? "var" : "yok"}.`,
        en: `Canonical: ${hasCanonical ? "yes" : "no"} · html lang: ${htmlLang || "missing"} · hreflang: ${hreflangCount} · viewport: ${hasViewport ? "yes" : "no"}.`,
      },
      fix:
        metaHygieneScore < 85
          ? {
              tr: 'Tekil URL için <link rel="canonical">, doğru <html lang> ve çok dilli seyahat sayfalarında karşılıklı hreflang etiketleri tanımlayın.',
              en: 'Add a self-referencing <link rel="canonical">, explicit <html lang> and reciprocal hreflang links on multi-locale pages.',
            }
          : null,
    },
    {
      id: "eeat-trust-signals",
      category: "technical-aeo",
      status: trustScore >= 80 ? "pass" : trustScore >= 45 ? "warn" : "fail",
      score: trustScore,
      title: {
        tr: "Güven (E-E-A-T) bağlantıları ve Open Graph sinyalleri",
        en: "Trust (E-E-A-T) links & Open Graph metadata",
      },
      evidence: {
        tr: `Hakkımızda/İletişim: ${hasAboutOrContact ? "var" : "yok"} · Gizlilik/KVKK: ${hasPrivacyOrLegal ? "var" : "yok"} · Open Graph: ${ogTitle && ogImage ? "tam" : ogTitle || ogImage ? "kısmi" : "yok"}.`,
        en: `About/Contact: ${hasAboutOrContact ? "yes" : "no"} · Privacy/Terms: ${hasPrivacyOrLegal ? "yes" : "no"} · Open Graph: ${ogTitle && ogImage ? "complete" : ogTitle || ogImage ? "partial" : "none"}.`,
      },
      fix:
        trustScore < 80
          ? {
              tr: "İlk HTML içinde görünür İletişim/Hakkımızda, Gizlilik/KVKK/İptal politikası bağlantıları ve tam og:title/og:image etiketleri bulundurun.",
              en: "Expose visible About/Contact and Privacy/Cancellation links plus complete og:title and og:image tags in the initial HTML.",
            }
          : null,
    },
  ];

  const grouped: Record<AiReadinessCategoryId, AiReadinessCheck[]> = {
    "ai-access": aiAccessChecks,
    "travel-schema": schemaChecks,
    "ssr-content": ssrChecks,
    "agent-discovery": agentChecks,
    "technical-aeo": technicalChecks,
  };

  const categories: AiReadinessCategoryReport[] = (
    Object.keys(CATEGORY_META) as AiReadinessCategoryId[]
  ).map((id) => {
    const checks = grouped[id];
    const scored = checks.filter((c) => typeof c.score === "number");
    const score =
      scored.length > 0
        ? Math.round(scored.reduce((sum, c) => sum + (c.score as number), 0) / scored.length)
        : 0;
    return {
      id,
      label: CATEGORY_META[id].label,
      shortLabel: CATEGORY_META[id].shortLabel,
      weight: CATEGORY_META[id].weight,
      score,
      passCount: checks.filter((c) => c.status === "pass").length,
      warnCount: checks.filter((c) => c.status === "warn").length,
      failCount: checks.filter((c) => c.status === "fail").length,
      checks,
    };
  });

  const activeCategories = categories.filter((cat) =>
    cat.checks.some((check) => typeof check.score === "number"),
  );
  const weightSum = activeCategories.reduce((sum, cat) => sum + cat.weight, 0) || 1;
  const overallScore = Math.round(
    activeCategories.reduce((sum, cat) => sum + cat.score * (cat.weight / weightSum), 0),
  );
  const gradeInfo = computeGrade(overallScore);

  const topFixes = categories
    .flatMap((cat) =>
      cat.checks
        .filter(
          (c): c is AiReadinessCheck & { status: "fail" | "warn"; fix: LocaleText } =>
            (c.status === "fail" || c.status === "warn") && Boolean(c.fix),
        )
        .map((c) => ({
          id: c.id,
          category: cat.id,
          categoryLabel: cat.label,
          status: c.status,
          title: c.title,
          fix: c.fix,
        })),
    )
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "fail" ? -1 : 1))
    .slice(0, 6);

  return {
    url: artifacts.url,
    finalUrl,
    targetHost,
    mode: artifacts.mode,
    scannedAt: new Date().toISOString(),
    httpStatus,
    ttfbMs,
    redirectCount,
    wafBlocked,
    overallScore,
    grade: gradeInfo.grade,
    tier: { tone: gradeInfo.tone, label: gradeInfo.label },
    wordCount,
    detectedSchemas,
    botMatrix,
    categories,
    topFixes,
  };
}

export function formatAiReadinessMarkdown(report: AiReadinessReport, locale: "tr" | "en"): string {
  const tr = locale === "tr";
  const lines = [
    `# ${tr ? "Seyahat AI / GEO-AEO Hazırlık Raporu" : "Travel AI / GEO-AEO Readiness Report"} — ${report.targetHost}`,
    "",
    `- **URL:** ${report.finalUrl}`,
    `- **${tr ? "Genel Skor" : "Overall Score"}:** ${report.overallScore}/100 (${report.grade} — ${report.tier.label[locale]})`,
    `- **${tr ? "Mod" : "Mode"}:** ${report.mode === "live" ? (tr ? "Canlı URL taraması" : "Live URL scan") : tr ? "HTML analizi" : "HTML analysis"}`,
    report.httpStatus !== null
      ? `- **HTTP:** ${report.httpStatus}${report.ttfbMs !== null ? ` · ${report.ttfbMs} ms` : ""}`
      : null,
    `- **${tr ? "İlk HTML Kelime Sayısı" : "Initial HTML Words"}:** ${report.wordCount}`,
    `- **JSON-LD @type:** ${report.detectedSchemas.length ? report.detectedSchemas.join(", ") : tr ? "Yok" : "None"}`,
    "",
    `## ${tr ? "Kategori Skorları" : "Category Scores"}`,
    ...report.categories.map(
      (cat) =>
        `- **${cat.label[locale]}:** ${cat.score}/100 (${cat.passCount} pass · ${cat.warnCount} warn · ${cat.failCount} fail)`,
    ),
  ].filter((line): line is string => line !== null);

  if (report.topFixes.length > 0) {
    lines.push("", `## ${tr ? "Öncelikli Düzeltmeler" : "Priority Fixes"}`);
    report.topFixes.forEach((item, index) => {
      lines.push(
        `${index + 1}. **[${item.status.toUpperCase()} · ${item.categoryLabel[locale]}]** ${item.title[locale]} — ${item.fix[locale]}`,
      );
    });
  }

  lines.push(
    "",
    `> ${tr ? "Üreten" : "Generated by"}: https://metasearch.com.tr/${locale}/tools/travel-ai-readiness-checker`,
  );

  return lines.join("\n");
}
