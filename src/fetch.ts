import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { stdin } from "node:process";
import { analyzeTravelAiReadiness, type AiReadinessReport } from "./engine.js";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (compatible; MetasearchAiReadinessCLI/0.1; +https://metasearch.com.tr/en/tools/travel-ai-readiness-checker)";
const DEFAULT_HTML_MAX_BYTES = 1_500_000;
const DEFAULT_TEXT_MAX_BYTES = 262_144;
const DEFAULT_MAIN_TIMEOUT_MS = 8_000;
const DEFAULT_AUX_TIMEOUT_MS = 4_000;
const DEFAULT_MAX_REDIRECTS = 3;

export type HostResolver = (hostname: string) => Promise<string[]>;

export type ScanOptions = {
  timeoutMs?: number;
  auxTimeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  userAgent?: string;
  allowPrivateHosts?: boolean;
  resolver?: HostResolver;
};

type FetchResult = {
  status: number | null;
  finalUrl: string;
  redirectCount: number;
  ttfbMs: number | null;
  headers: Record<string, string>;
  text: string;
  error?: string;
};

function mappedIpv4FromIpv6(host: string): string | null {
  const normalized = host.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  const prefix = normalized.startsWith("::ffff:")
    ? "::ffff:"
    : normalized.startsWith("0:0:0:0:0:ffff:")
      ? "0:0:0:0:0:ffff:"
      : null;
  if (!prefix) return null;
  const suffix = normalized.slice(prefix.length);
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(suffix)) return suffix;
  const hex = suffix.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex || !hex[1] || !hex[2]) return null;
  const high = Number.parseInt(hex[1], 16);
  const low = Number.parseInt(hex[2], 16);
  return `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`;
}

function isBlockedIpv6(host: string): boolean {
  const normalized = host.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (!normalized.includes(":")) return false;
  if (normalized === "::1" || normalized === "::") return true;
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
  const mapped = mappedIpv4FromIpv6(normalized);
  if (mapped) return isBlockedHost(mapped);
  return false;
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "169.254.169.254" || host === "0.0.0.0" || host === "::1") return true;
  if (isBlockedIpv6(host)) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const octets = ipv4.slice(1).map(Number);
  if (octets.some((value) => value < 0 || value > 255)) return true;
  const a = octets[0] ?? -1;
  const b = octets[1] ?? -1;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[/, "").replace(/\]$/, "");
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

async function defaultNodeResolver(hostname: string): Promise<string[]> {
  const records = await lookup(hostname, { all: true, verbatim: true });
  return records.map((entry) => entry.address);
}

export async function assertPublicHostname(
  hostname: string,
  resolver: HostResolver = defaultNodeResolver,
): Promise<void> {
  if (isBlockedHost(hostname)) throw new Error("invalid_url");
  if (isIpLiteral(hostname)) return;
  let addresses: string[];
  try {
    addresses = await resolver(hostname);
  } catch (error) {
    if (error instanceof Error && error.message === "invalid_url") throw error;
    throw new Error("dns_error");
  }
  if (!addresses.length) throw new Error("dns_error");
  if (addresses.some(isBlockedHost)) throw new Error("invalid_url");
}

export function normalizeAiReadinessUrl(
  raw: unknown,
  { allowPrivateHosts = false }: { allowPrivateHosts?: boolean } = {},
): URL {
  if (typeof raw !== "string") throw new Error("invalid_url");
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2000) throw new Error("invalid_url");
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error("invalid_url");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("invalid_url");
  }
  if (!allowPrivateHosts) {
    if (!url.hostname.includes(".") || isBlockedHost(url.hostname)) {
      throw new Error("invalid_url");
    }
  }
  return url;
}

async function readStreamCapped(response: Response, maxBytes: number): Promise<string> {
  if (!response.body || maxBytes <= 0) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel("capped");
        break;
      }
      if (value.byteLength > remaining) {
        out += decoder.decode(value.subarray(0, remaining), { stream: true });
        total += remaining;
        await reader.cancel("capped");
        break;
      }
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return out;
  } finally {
    reader.releaseLock();
  }
}

async function safeFetch(
  initial: URL,
  options: {
    method?: "GET" | "HEAD";
    accept?: string;
    maxBytes?: number;
    timeoutMs?: number;
    maxRedirects?: number;
    userAgent: string;
    allowPrivateHosts: boolean;
    resolver?: HostResolver;
  },
): Promise<FetchResult> {
  const {
    method = "GET",
    accept = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    maxBytes = DEFAULT_HTML_MAX_BYTES,
    timeoutMs = DEFAULT_MAIN_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    userAgent,
    allowPrivateHosts,
    resolver,
  } = options;

  let current = initial;
  let redirectCount = 0;
  const started = performance.now();

  for (let i = 0; i <= maxRedirects; i++) {
    if (!allowPrivateHosts) {
      await assertPublicHostname(current.hostname, resolver);
    }
    let response: Response;
    try {
      response = await fetch(current, {
        method,
        redirect: "manual",
        headers: {
          "User-Agent": userAgent,
          Accept: accept,
          "Accept-Language": "en-US,en;q=0.9,tr;q=0.8",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError") {
        return {
          status: null,
          finalUrl: current.toString(),
          redirectCount,
          ttfbMs: null,
          headers: {},
          text: "",
          error: "timeout",
        };
      }
      return {
        status: null,
        finalUrl: current.toString(),
        redirectCount,
        ttfbMs: null,
        headers: {},
        text: "",
        error: "fetch_failed",
      };
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location || i === maxRedirects) {
        return {
          status: response.status,
          finalUrl: current.toString(),
          redirectCount,
          ttfbMs: Math.round(performance.now() - started),
          headers: Object.fromEntries(response.headers.entries()),
          text: "",
          error: "redirect_error",
        };
      }
      try {
        current = normalizeAiReadinessUrl(new URL(location, current).toString(), {
          allowPrivateHosts,
        });
      } catch {
        return {
          status: response.status,
          finalUrl: current.toString(),
          redirectCount,
          ttfbMs: Math.round(performance.now() - started),
          headers: {},
          text: "",
          error: "invalid_redirect",
        };
      }
      redirectCount += 1;
      continue;
    }

    const ttfbMs = Math.round(performance.now() - started);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    const text = method === "HEAD" ? "" : await readStreamCapped(response, maxBytes);
    return {
      status: response.status,
      finalUrl: current.toString(),
      redirectCount,
      ttfbMs,
      headers,
      text,
    };
  }

  return {
    status: null,
    finalUrl: current.toString(),
    redirectCount,
    ttfbMs: null,
    headers: {},
    text: "",
    error: "redirect_error",
  };
}

async function probeHeadOrGet(
  url: URL,
  accept: string,
  shared: {
    timeoutMs: number;
    userAgent: string;
    allowPrivateHosts: boolean;
    resolver?: HostResolver;
  },
): Promise<FetchResult> {
  const head = await safeFetch(url, {
    method: "HEAD",
    accept,
    maxBytes: 0,
    timeoutMs: shared.timeoutMs,
    maxRedirects: 2,
    userAgent: shared.userAgent,
    allowPrivateHosts: shared.allowPrivateHosts,
    resolver: shared.resolver,
  });
  if (head.status === 405 || head.status === 501) {
    return safeFetch(url, {
      method: "GET",
      accept,
      maxBytes: 4_096,
      timeoutMs: shared.timeoutMs,
      maxRedirects: 2,
      userAgent: shared.userAgent,
      allowPrivateHosts: shared.allowPrivateHosts,
      resolver: shared.resolver,
    });
  }
  return head;
}

export async function scanTravelAiReadiness(
  rawUrl: string,
  options: ScanOptions = {},
): Promise<AiReadinessReport> {
  const allowPrivateHosts = Boolean(options.allowPrivateHosts);
  const timeoutMs = options.timeoutMs ?? DEFAULT_MAIN_TIMEOUT_MS;
  const auxTimeoutMs = options.auxTimeoutMs ?? Math.min(timeoutMs, DEFAULT_AUX_TIMEOUT_MS);
  const maxBytes = options.maxBytes ?? DEFAULT_HTML_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const resolver = options.resolver;

  const initialUrl = normalizeAiReadinessUrl(rawUrl, { allowPrivateHosts });
  if (!allowPrivateHosts) {
    await assertPublicHostname(initialUrl.hostname, resolver);
  }

  const main = await safeFetch(initialUrl, {
    method: "GET",
    accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    maxBytes,
    timeoutMs,
    maxRedirects,
    userAgent,
    allowPrivateHosts,
    resolver,
  });

  if (main.status === null && main.error) {
    throw new Error(main.error);
  }

  const finalParsed = normalizeAiReadinessUrl(main.finalUrl, { allowPrivateHosts });
  const origin = finalParsed.origin;
  const auxShared = { timeoutMs: auxTimeoutMs, userAgent, allowPrivateHosts, resolver };

  const [robots, llms, sitemapDefault, markdownProbe, catalogProbe, mcpCardProbe, agentCardProbe] =
    await Promise.all([
      safeFetch(new URL("/robots.txt", origin), {
        method: "GET",
        accept: "text/plain,*/*;q=0.5",
        maxBytes: DEFAULT_TEXT_MAX_BYTES,
        timeoutMs: auxTimeoutMs,
        maxRedirects: 2,
        userAgent,
        allowPrivateHosts,
        resolver,
      }).catch(() => null),
      safeFetch(new URL("/llms.txt", origin), {
        method: "GET",
        accept: "text/plain,text/markdown,*/*;q=0.5",
        maxBytes: DEFAULT_TEXT_MAX_BYTES,
        timeoutMs: auxTimeoutMs,
        maxRedirects: 2,
        userAgent,
        allowPrivateHosts,
        resolver,
      }).catch(() => null),
      probeHeadOrGet(
        new URL("/sitemap.xml", origin),
        "application/xml,text/xml,*/*;q=0.5",
        auxShared,
      ).catch(() => null),
      probeHeadOrGet(finalParsed, "text/markdown, text/plain;q=0.8", auxShared).catch(() => null),
      probeHeadOrGet(
        new URL("/.well-known/ai-catalog.json", origin),
        "application/json,*/*;q=0.5",
        auxShared,
      ).catch(() => null),
      probeHeadOrGet(
        new URL("/.well-known/mcp/server-card.json", origin),
        "application/json,*/*;q=0.5",
        auxShared,
      ).catch(() => null),
      probeHeadOrGet(
        new URL("/.well-known/agent-card.json", origin),
        "application/json,*/*;q=0.5",
        auxShared,
      ).catch(() => null),
    ]);

  const mcpHit =
    catalogProbe?.status && catalogProbe.status >= 200 && catalogProbe.status < 300
      ? { status: catalogProbe.status, endpoint: "/.well-known/ai-catalog.json" }
      : mcpCardProbe?.status && mcpCardProbe.status >= 200 && mcpCardProbe.status < 300
        ? { status: mcpCardProbe.status, endpoint: "/.well-known/mcp/server-card.json" }
        : agentCardProbe?.status && agentCardProbe.status >= 200 && agentCardProbe.status < 300
          ? { status: agentCardProbe.status, endpoint: "/.well-known/agent-card.json" }
          : { status: catalogProbe?.status ?? null };

  const mdContentType = markdownProbe?.headers["content-type"] || "";
  const markdownSupported = Boolean(
    markdownProbe?.status &&
      markdownProbe.status >= 200 &&
      markdownProbe.status < 300 &&
      /text\/markdown/i.test(mdContentType),
  );

  let sitemapStatus = sitemapDefault?.status ?? null;
  let sitemapUrl = `${origin}/sitemap.xml`;
  let sitemapContentType = sitemapDefault?.headers["content-type"] || "";
  if ((!sitemapStatus || sitemapStatus >= 400) && robots?.text) {
    const sitemapMatch = robots.text.match(/^\s*sitemap\s*:\s*(\S+)/im);
    if (sitemapMatch?.[1]) {
      try {
        const declared = normalizeAiReadinessUrl(sitemapMatch[1], { allowPrivateHosts });
        if (declared.hostname === finalParsed.hostname) {
          const customProbe = await probeHeadOrGet(
            declared,
            "application/xml,text/xml,*/*;q=0.5",
            auxShared,
          );
          if (customProbe.status) {
            sitemapStatus = customProbe.status;
            sitemapUrl = declared.toString();
            sitemapContentType = customProbe.headers["content-type"] || "";
          }
        }
      } catch {
        // Ignore invalid sitemap URL declared in robots.txt
      }
    }
  }

  return analyzeTravelAiReadiness({
    url: initialUrl.toString(),
    finalUrl: main.finalUrl,
    mode: "live",
    status: main.status,
    ttfbMs: main.ttfbMs,
    redirectCount: main.redirectCount,
    html: main.text,
    responseHeaders: main.headers,
    robotsTxt: robots
      ? { status: robots.status, content: robots.text }
      : { status: null, content: "" },
    llmsTxt: llms ? { status: llms.status, content: llms.text } : { status: null, content: "" },
    sitemap: {
      url: sitemapUrl,
      status: sitemapStatus,
      contentType: sitemapContentType,
    },
    mcpDiscovery: mcpHit,
    markdownNegotiation: {
      supported: markdownSupported,
      contentType: mdContentType,
    },
  });
}

export async function loadHtmlInput(
  source: string,
  maxBytes = DEFAULT_HTML_MAX_BYTES,
): Promise<string> {
  if (source === "-") {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of stdin) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.length;
      if (total > maxBytes) throw new Error(`HTML input exceeds the ${maxBytes} byte limit.`);
      chunks.push(buffer);
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  const data = await readFile(source);
  if (data.byteLength > maxBytes) {
    throw new Error(`HTML input exceeds the ${maxBytes} byte limit.`);
  }
  return data.toString("utf8");
}
