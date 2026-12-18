import { lookup } from "node:dns/promises";
import { readFile, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { stdin } from "node:process";
import {
  analyzeTravelAiReadiness,
  normalizeAiReadinessVertical,
  type AiReadinessReport,
  type AiReadinessVertical,
} from "./engine.js";

const require = createRequire(import.meta.url);
function readPackageVersion(): string {
  for (const rel of ["../package.json", "../../package.json"]) {
    try {
      const pkg = require(rel) as { version?: string };
      if (pkg?.version) return pkg.version;
    } catch {}
  }
  return "0.2.0";
}
const PKG_VERSION = readPackageVersion();

const DEFAULT_USER_AGENT =
  `Mozilla/5.0 (compatible; MetasearchAiReadinessCLI/${PKG_VERSION}; +https://metasearch.com.tr/en/tools/travel-ai-readiness-checker)`;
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
  vertical?: AiReadinessVertical;
  resolver?: HostResolver;
};

type FetchResult = {
  status: number | null;
  finalUrl: string;
  redirectCount: number;
  ttfbMs: number | null;
  headers: Record<string, string>;
  text: string;
  truncated?: boolean;
  error?: string;
};

function isPrivateIpv4Octets(octets: number[]): boolean {
  if (
    octets.length !== 4 ||
    octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)
  )
    return true;
  const a = octets[0] ?? -1;
  const b = octets[1] ?? -1;
  const c = octets[2] ?? -1;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

function parseIpv6Groups(raw: string): number[] | null {
  let normalized = raw.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (!normalized.includes(":")) return null;
  if (normalized.includes("%")) return null;

  const lastColon = normalized.lastIndexOf(":");
  const tail = normalized.slice(lastColon + 1);
  if (tail.includes(".")) {
    const ipv4 = tail.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (!ipv4) return null;
    const octets = ipv4.slice(1).map(Number);
    if (octets.some((v) => v < 0 || v > 255)) return null;
    const hi = (((octets[0] ?? 0) << 8) | (octets[1] ?? 0)).toString(16);
    const lo = (((octets[2] ?? 0) << 8) | (octets[3] ?? 0)).toString(16);
    normalized = `${normalized.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = normalized.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":") : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(":") : [];
  if (parts.length === 1 && left.length !== 8) return null;
  const missing = parts.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0) return null;
  const rawGroups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (rawGroups.length !== 8) return null;

  const groups: number[] = [];
  for (const g of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    groups.push(Number.parseInt(g, 16));
  }
  return groups;
}

function isBlockedIpv6(host: string): boolean {
  const trimmed = host.replace(/^\[/, "").replace(/\]$/, "").toLowerCase();
  if (!trimmed.includes(":")) return false;
  if (trimmed.includes("%")) return true;
  const g = parseIpv6Groups(trimmed);
  if (!g) return true;

  const g0 = g[0] ?? 0;
  const g1 = g[1] ?? 0;
  const g2 = g[2] ?? 0;
  const g3 = g[3] ?? 0;
  const g4 = g[4] ?? 0;
  const g5 = g[5] ?? 0;
  const g6 = g[6] ?? 0;
  const g7 = g[7] ?? 0;

  const allZeroPrefix6 = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (allZeroPrefix6 && g6 === 0 && (g7 === 0 || g7 === 1)) return true;
  if (allZeroPrefix6) {
    return isPrivateIpv4Octets([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return isPrivateIpv4Octets([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
    return isPrivateIpv4Octets([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  if ((g0 & 0xfe00) === 0xfc00) return true;
  if ((g0 & 0xffc0) === 0xfe80) return true;
  if ((g0 & 0xffc0) === 0xfec0) return true;
  if ((g0 & 0xff00) === 0xff00) return true;
  if (g0 === 0x0064 && g1 === 0xff9b) {
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return true;
    if (g2 === 1) return true;
  }
  if (g0 === 0x2002) return true;
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8 || (g1 === 0x0002 && g2 === 0))) return true;
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;
  return false;
}

export function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return true;
  if (host === "169.254.169.254" || host === "0.0.0.0" || host === "::1") return true;
  if (isBlockedIpv6(host)) return true;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  return isPrivateIpv4Octets(ipv4.slice(1).map(Number));
}

function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[/, "").replace(/\]$/, "");
  return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.includes(":");
}

const DNS_TIMEOUT_MS = 3_000;

async function defaultNodeResolver(hostname: string): Promise<string[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const records = await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("dns_error")), DNS_TIMEOUT_MS);
      }),
    ]);
    return records.map((entry) => entry.address);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function createCachedResolver(base: HostResolver): HostResolver {
  const cache = new Map<string, Promise<string[]>>();
  return (hostname: string) => {
    const key = hostname.toLowerCase();
    let pending = cache.get(key);
    if (!pending) {
      pending = base(key);
      cache.set(key, pending);
    }
    return pending;
  };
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
    const isIpv6Literal = url.hostname.startsWith("[") && url.hostname.endsWith("]");
    if ((!isIpv6Literal && !url.hostname.includes(".")) || isBlockedHost(url.hostname)) {
      throw new Error("invalid_url");
    }
  }
  return url;
}

function createDecoderFromContentType(contentType: string): TextDecoder {
  const match = contentType.match(/charset\s*=\s*["']?([^"';\s]+)/i);
  const label = match?.[1]?.trim();
  if (label) {
    try {
      return new TextDecoder(label);
    } catch {
      // Unsupported charset label — fall back to UTF-8.
    }
  }
  return new TextDecoder();
}

function isAbortOrTimeout(error: unknown): boolean {
  return (
    (error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError")) ||
    (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError"))
  );
}

async function readChunkWithDeadline(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  deadlineMs: number,
): Promise<ReadableStreamReadResult<Uint8Array>> {
  const remaining = deadlineMs - Date.now();
  if (remaining <= 0) {
    await reader.cancel("timeout").catch(() => {});
    throw new Error("timeout");
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const result = await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new Error("timeout"));
          void reader.cancel("timeout").catch(() => {});
        }, remaining);
      }),
    ]);
    if (timedOut) throw new Error("timeout");
    return result;
  } catch (error) {
    if (timedOut || (error instanceof Error && error.message === "timeout")) {
      throw new Error("timeout");
    }
    if (isAbortOrTimeout(error)) throw new Error("timeout");
    throw new Error("fetch_failed");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

async function readStreamCapped(
  response: Response,
  maxBytes: number,
  deadlineMs: number,
): Promise<{ text: string; truncated: boolean }> {
  if (!response.body || maxBytes <= 0) return { text: "", truncated: false };
  const reader = response.body.getReader();
  const decoder = createDecoderFromContentType(response.headers.get("content-type") || "");
  let total = 0;
  let out = "";
  let truncated = false;
  try {
    while (true) {
      const { done, value } = await readChunkWithDeadline(reader, deadlineMs);
      if (done) break;
      if (!value) continue;
      const remaining = maxBytes - total;
      if (remaining <= 0) {
        await reader.cancel("capped");
        truncated = true;
        break;
      }
      if (value.byteLength > remaining) {
        out += decoder.decode(value.subarray(0, remaining), { stream: true });
        total += remaining;
        await reader.cancel("capped");
        truncated = true;
        break;
      }
      total += value.byteLength;
      out += decoder.decode(value, { stream: true });
    }
    out += decoder.decode();
    return { text: out, truncated };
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
    deadlineMs?: number;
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
  const deadlineMs = options.deadlineMs ?? Date.now() + timeoutMs;

  let current = initial;
  let redirectCount = 0;

  for (let i = 0; i <= maxRedirects; i++) {
    if (Date.now() >= deadlineMs) {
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
    if (!allowPrivateHosts) {
      await assertPublicHostname(current.hostname, resolver);
    }
    const hopBudgetMs = Math.min(timeoutMs, deadlineMs - Date.now());
    if (hopBudgetMs <= 0) {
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
    const hopStarted = performance.now();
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
        signal: AbortSignal.timeout(hopBudgetMs),
      });
    } catch (error) {
      if (isAbortOrTimeout(error)) {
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
      void response.body?.cancel().catch(() => {});
      if (!location || i === maxRedirects) {
        return {
          status: response.status,
          finalUrl: current.toString(),
          redirectCount,
          ttfbMs: Math.round(performance.now() - hopStarted),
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
          ttfbMs: Math.round(performance.now() - hopStarted),
          headers: {},
          text: "",
          error: "invalid_redirect",
        };
      }
      redirectCount += 1;
      continue;
    }

    const ttfbMs = Math.round(performance.now() - hopStarted);
    const headers: Record<string, string> = {};
    response.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
    let body: { text: string; truncated: boolean };
    try {
      if (method === "HEAD") {
        void response.body?.cancel().catch(() => {});
        body = { text: "", truncated: false };
      } else {
        body = await readStreamCapped(response, maxBytes, deadlineMs);
      }
    } catch (error) {
      return {
        status: null,
        finalUrl: current.toString(),
        redirectCount,
        ttfbMs,
        headers,
        text: "",
        error: error instanceof Error && error.message === "timeout" ? "timeout" : "fetch_failed",
      };
    }
    return {
      status: response.status,
      finalUrl: current.toString(),
      redirectCount,
      ttfbMs,
      headers,
      text: body.text,
      truncated: body.truncated,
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

const JSON_PROBE_MAX_BYTES = 16_384;

function isValidJsonProbe(probe: FetchResult | null): boolean {
  if (!probe || !probe.status || probe.status < 200 || probe.status >= 300) return false;
  const ct = (probe.headers["content-type"] || "").toLowerCase();
  if (!ct.includes("json")) return false;
  const trimmed = probe.text.trim();
  if (!trimmed || trimmed.startsWith("<")) return false;
  try {
    const parsed = JSON.parse(trimmed);
    return typeof parsed === "object" && parsed !== null;
  } catch {
    return false;
  }
}

async function probeJsonDiscovery(
  url: URL,
  shared: {
    timeoutMs: number;
    deadlineMs: number;
    userAgent: string;
    allowPrivateHosts: boolean;
    resolver?: HostResolver;
  },
): Promise<FetchResult> {
  return safeFetch(url, {
    method: "GET",
    accept: "application/json,application/problem+json;q=0.5",
    maxBytes: JSON_PROBE_MAX_BYTES,
    timeoutMs: shared.timeoutMs,
    deadlineMs: shared.deadlineMs,
    maxRedirects: 2,
    userAgent: shared.userAgent,
    allowPrivateHosts: shared.allowPrivateHosts,
    resolver: shared.resolver,
  });
}

async function probeHeadOrGet(
  url: URL,
  accept: string,
  shared: {
    timeoutMs: number;
    deadlineMs: number;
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
    deadlineMs: shared.deadlineMs,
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
      deadlineMs: shared.deadlineMs,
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
  const totalScanTimeoutMs = Math.max(timeoutMs * 2 + auxTimeoutMs, 20_000);
  const scanDeadlineMs = Date.now() + totalScanTimeoutMs;
  const maxBytes = options.maxBytes ?? DEFAULT_HTML_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  const resolver = createCachedResolver(options.resolver ?? defaultNodeResolver);

  const initialUrl = normalizeAiReadinessUrl(rawUrl, { allowPrivateHosts });
  if (!allowPrivateHosts) {
    await assertPublicHostname(initialUrl.hostname, resolver);
  }

  const main = await safeFetch(initialUrl, {
    method: "GET",
    accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
    maxBytes,
    timeoutMs,
    deadlineMs: Math.min(Date.now() + timeoutMs, scanDeadlineMs),
    maxRedirects,
    userAgent,
    allowPrivateHosts,
    resolver,
  });

  if (main.status === null || (main.error && main.status >= 300 && main.status < 400)) {
    throw new Error(main.error || "fetch_failed");
  }

  const finalParsed = normalizeAiReadinessUrl(main.finalUrl, { allowPrivateHosts });
  const origin = finalParsed.origin;
  const auxShared = {
    timeoutMs: auxTimeoutMs,
    deadlineMs: scanDeadlineMs,
    userAgent,
    allowPrivateHosts,
    resolver,
  };

  const [robots, llms, sitemapDefault, markdownProbe, catalogProbe, mcpCardProbe, agentCardProbe] =
    await Promise.all([
      safeFetch(new URL("/robots.txt", origin), {
        method: "GET",
        accept: "text/plain,*/*;q=0.5",
        maxBytes: DEFAULT_TEXT_MAX_BYTES,
        timeoutMs: auxTimeoutMs,
        deadlineMs: scanDeadlineMs,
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
        deadlineMs: scanDeadlineMs,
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
      probeJsonDiscovery(new URL("/.well-known/ai-catalog.json", origin), auxShared).catch(
        () => null,
      ),
      probeJsonDiscovery(new URL("/.well-known/mcp/server-card.json", origin), auxShared).catch(
        () => null,
      ),
      probeJsonDiscovery(new URL("/.well-known/agent-card.json", origin), auxShared).catch(
        () => null,
      ),
    ]);

  const mcpHit = isValidJsonProbe(catalogProbe)
    ? { status: catalogProbe!.status, endpoint: "/.well-known/ai-catalog.json" }
    : isValidJsonProbe(mcpCardProbe)
      ? { status: mcpCardProbe!.status, endpoint: "/.well-known/mcp/server-card.json" }
      : isValidJsonProbe(agentCardProbe)
        ? { status: agentCardProbe!.status, endpoint: "/.well-known/agent-card.json" }
        : { status: null };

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
        if (declared.origin === finalParsed.origin) {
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
    vertical: normalizeAiReadinessVertical(options.vertical),
    status: main.status,
    ttfbMs: main.ttfbMs,
    redirectCount: main.redirectCount,
    htmlTruncated: main.truncated,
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
  const info = await stat(source);
  if (info.size > maxBytes) {
    throw new Error(`HTML input exceeds the ${maxBytes} byte limit.`);
  }
  const data = await readFile(source);
  if (data.byteLength > maxBytes) {
    throw new Error(`HTML input exceeds the ${maxBytes} byte limit.`);
  }
  return data.toString("utf8");
}
