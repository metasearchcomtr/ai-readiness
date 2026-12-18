import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import {
  analyzeTravelAiReadiness,
  buildDeveloperFixSnippets,
  formatAiReadinessSarif,
} from "../src/engine.js";
import { isBlockedHost, scanTravelAiReadiness } from "../src/fetch.js";

const execFileAsync = promisify(execFile);
const CLI_PATH = path.resolve(process.cwd(), "dist/cli.js");

test("SSRF host guard blocks IPv4-compatible IPv6 ::7f00:1", () => {
  assert.equal(isBlockedHost("::7f00:1"), true);
  assert.equal(isBlockedHost("::127.0.0.1"), true);
  assert.equal(isBlockedHost("1.1.1.1"), false);
});

test("buildDeveloperFixSnippets uses explicit placeholder sameAs handles", () => {
  const report = analyzeTravelAiReadiness({
    url: "https://example-hotel.com",
    mode: "html",
    vertical: "hotel",
    html: "<html><head><title>Hotel</title></head><body><h1>Hotel</h1></body></html>",
  });
  const snippets = buildDeveloperFixSnippets(report, "en");
  assert.match(snippets.jsonLd, /REPLACE-WITH-OFFICIAL-/);
  assert.doesNotMatch(snippets.jsonLd, /linkedin\.com\/company\/example-hotel/);
});

test("CLI supports --version, rejects unknown flags, and --fail-on ignores weight-0 bonus axis", async () => {
  const ver = await execFileAsync(process.execPath, [CLI_PATH, "--version"]);
  assert.match(ver.stdout.trim(), /^\d+\.\d+\.\d+$/);

  await assert.rejects(
    execFileAsync(process.execPath, [CLI_PATH, "--unknown-flag"]),
    (err: { code?: number; stderr?: string }) =>
      err.code === 2 && Boolean(err.stderr?.includes("Unknown flag")),
  );

  // Clean HTML page with full Hotel JSON-LD, meta, headings, canonical, trust links,
  // but offline mode has no /llms.txt (weight-0 bonus axis). --fail-on fail must pass with exit 0!
  const dir = await mkdtemp(path.join(tmpdir(), "ar-cli-"));
  try {
    const htmlPath = path.join(dir, "clean-hotel.html");
    const words = "Direct beachfront luxury rooms and breakfast booking in Izmir Turkey. ".repeat(45);
    await writeFile(
      htmlPath,
      `<!doctype html>
      <html lang="en">
      <head>
        <title>Aegean Grand Hotel — Official Direct Booking in Izmir</title>
        <meta name="description" content="Book direct at Aegean Grand Hotel Izmir for transparent rates, flexible cancellation, sea-view suites, breakfast and instant confirmation." />
        <link rel="canonical" href="https://aegean-grand.example/" />
        <link rel="alternate" hreflang="en" href="https://aegean-grand.example/" />
        <meta property="og:title" content="Aegean Grand Hotel" />
        <meta property="og:description" content="Direct hotel booking in Izmir." />
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Hotel",
            "name": "Aegean Grand Hotel",
            "url": "https://aegean-grand.example/",
            "telephone": "+90-232-555-0100",
            "priceRange": "$$",
            "address": {"@type": "PostalAddress", "addressLocality": "Izmir", "addressCountry": "TR"},
            "geo": {"@type": "GeoCoordinates", "latitude": 38.42, "longitude": 27.14},
            "sameAs": ["https://www.wikidata.org/wiki/Q123"]
          }
        </script>
      </head>
      <body>
        <header><nav><a href="/about">About</a><a href="/contact">Contact</a></nav></header>
        <main>
          <article>
            <h1>Aegean Grand Hotel Izmir</h1>
            <section>
              <h2>Rooms and Direct Rates</h2>
              <p>${words}</p>
            </section>
            <section>
              <h2>Location, Check-In and Amenities</h2>
              <p>Located on the Izmir waterfront with flexible cancellation, sea-view suites, restaurant, spa and airport transfer services.</p>
              <ul>
                <li>Check-in: 14:00 · Check-out: 12:00</li>
                <li>Free cancellation up to 48 hours before arrival</li>
                <li>Direct booking includes breakfast and Wi-Fi</li>
              </ul>
              <img src="/hero.jpg" alt="Aegean Grand Hotel waterfront pool" />
            </section>
          </article>
        </main>
        <footer><a href="/privacy">Privacy Policy</a><a href="/terms">Terms</a></footer>
      </body>
      </html>`,
    );
    const res = await execFileAsync(process.execPath, [
      CLI_PATH,
      "--html",
      htmlPath,
      "--url",
      "https://aegean-grand.example/",
      "--vertical",
      "hotel",
      "--fail-on",
      "fail",
      "--json",
    ]);
    const parsed = JSON.parse(res.stdout) as { overallScore: number };
    assert.ok(parsed.overallScore >= 80);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SARIF 2.1.0 includes package driver.version, region, partialFingerprints and stable rule levels (#32)", () => {
  const report = analyzeTravelAiReadiness({
    url: "https://example-hotel.com/",
    mode: "html",
    vertical: "hotel",
    html: "<html><head><title>Short</title></head><body><p>Minimal</p></body></html>",
  });
  const sarif = formatAiReadinessSarif(report, "en", "0.2.0") as {
    runs: Array<{
      tool: { driver: { version: string; rules: Array<{ defaultConfiguration: { level: string } }> } };
      results: Array<{
        partialFingerprints?: { primaryLocationLineHash?: string };
        locations: Array<{ physicalLocation: { region?: { startLine: number } } }>;
      }>;
    }>;
  };
  const run = sarif.runs[0]!;
  assert.equal(run.tool.driver.version, "0.2.0");
  assert.ok(run.results.length > 0);
  assert.equal(run.results[0]!.locations[0]!.physicalLocation.region?.startLine, 1);
  assert.match(run.results[0]!.partialFingerprints?.primaryLocationLineHash || "", /^ai-readiness:/);
  assert.ok(run.tool.driver.rules.every((r) => ["warning", "note"].includes(r.defaultConfiguration.level)));
});

test("scanTravelAiReadiness blocks redirect to private IP, enforces redirect limit, byte cap and total timeout (#33)", async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Redirect to private IP blocked
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url).startsWith("https://public-site.example/")) {
        return new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/secret" } });
      }
      return new Response("unexpected", { status: 200 });
    }) as typeof fetch;
    await assert.rejects(
      () =>
        scanTravelAiReadiness("https://public-site.example/", {
          resolver: async () => ["93.184.216.34"],
        }),
      /invalid_redirect/,
    );

    // 2. Redirect limit enforced
    globalThis.fetch = (async () =>
      new Response(null, { status: 302, headers: { Location: "https://loop.example/next" } })) as typeof fetch;
    await assert.rejects(
      () =>
        scanTravelAiReadiness("https://loop.example/", {
          maxRedirects: 1,
          resolver: async () => ["93.184.216.34"],
        }),
      /redirect_error/,
    );

    // 3. Total timeout enforced across slow fetch
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const keepAlive = setTimeout(() => {
          reject(new Error("fallback_timeout"));
        }, 500);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          reject(new DOMException("The operation was aborted", "TimeoutError"));
        });
      })) as typeof fetch;
    await assert.rejects(
      () =>
        scanTravelAiReadiness("https://slow.example/", {
          timeoutMs: 60,
          resolver: async () => ["93.184.216.34"],
        }),
      /timeout/,
    );

    // 4. Truncation flag and windows-1254 charset decoding (#87, #91)
    const trHtmlPrefix = "<!doctype html><html lang='tr'><head><title>İstanbul Şişli</title></head><body><h1>";
    // Encode Turkish chars in windows-1254: İ=0xDD, Ş=0xDE, ş=0xFE, ğ=0xF0
    const win1254Bytes = Uint8Array.from([
      ...Buffer.from("<!doctype html><html><head><title>", "latin1"),
      0xdd, 0x73, 0x74, 0x61, 0x6e, 0x62, 0x75, 0x6c, 0x20, 0xde, 0x69, 0xfe, 0x6c, 0x69,
      ...Buffer.from("</title></head><body><h1>", "latin1"),
      0xdd, 0x73, 0x74, 0x61, 0x6e, 0x62, 0x75, 0x6c, 0x20, 0x4f, 0x74, 0x65, 0x6c,
      ...Buffer.from("</h1><p>" + "x".repeat(400) + "</p></body></html>", "latin1"),
    ]);
    assert.ok(trHtmlPrefix.length > 0);
    globalThis.fetch = (async (url: string | URL) => {
      if (String(url) === "https://tr-charset.example/") {
        return new Response(win1254Bytes, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=windows-1254" },
        });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const truncReport = await scanTravelAiReadiness("https://tr-charset.example/", {
      maxBytes: 180,
      resolver: async () => ["93.184.216.34"],
    });
    assert.equal(truncReport.truncated, true);
    const fullReport = await scanTravelAiReadiness("https://tr-charset.example/", {
      maxBytes: 20_000,
      resolver: async () => ["93.184.216.34"],
    });
    assert.equal(fullReport.truncated, undefined);
    const titleCheck = fullReport.categories
      .flatMap((c) => c.checks)
      .find((c) => c.id === "title-meta-hygiene");
    assert.ok(titleCheck, "Expected title-meta-hygiene check");
    assert.equal(titleCheck.evidence.en.includes("\uFFFD"), false, "Expected clean windows-1254 decoding");

    // 5. Body-read timeout throws clean 'timeout' error instead of DOMException (#87)
    globalThis.fetch = (async (_url: string | URL, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("<html><body>"));
          init?.signal?.addEventListener("abort", () => {
            controller.error(new DOMException("Aborted", "AbortError"));
          });
        },
      });
      return new Response(stream, { status: 200, headers: { "Content-Type": "text/html" } });
    }) as typeof fetch;
    await assert.rejects(
      () =>
        scanTravelAiReadiness("https://slow-body.example/", {
          timeoutMs: 60,
          resolver: async () => ["93.184.216.34"],
        }),
      /^Error: timeout$/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("CLI exits with code 2 when invoked without arguments or with empty URL (#86, #91)", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [CLI_PATH]),
    (err: { code?: number }) => err.code === 2,
  );
  await assert.rejects(
    execFileAsync(process.execPath, [CLI_PATH, ""]),
    (err: { code?: number }) => err.code === 2,
  );
});

test("rejects SPA HTML catch-all on /.well-known/ai-catalog.json and scores empty/blocked/decorative-alt accurately (#7, #10, #11, #12, #13)", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (url: string | URL) => {
      const s = String(url);
      if (s.endsWith("/robots.txt")) {
        return new Response(
          "User-agent: OAI-SearchBot\nDisallow: /\nUser-agent: PerplexityBot\nDisallow: /\nUser-agent: Claude-SearchBot\nDisallow: /\n",
          { status: 200, headers: { "Content-Type": "text/plain" } },
        );
      }
      // Catch-all SPA returning 200 text/html for /.well-known/ai-catalog.json
      if (s.includes("/.well-known/")) {
        return new Response("<!doctype html><html><body><div id='root'></div></body></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (s === "https://spa-false-positive.example/") {
        return new Response(
          '<!doctype html><html><head><title>Hotel</title></head><body><img src="/logo.svg" alt="" /><img src="/room.jpg" alt="Sea view room" /><h1>Grand Hotel</h1><p>' +
            "Direct hotel booking details. ".repeat(40) +
            "</p></body></html>",
          { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } },
        );
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    const report = await scanTravelAiReadiness("https://spa-false-positive.example/", {
      resolver: async () => ["93.184.216.34"],
    });
    const allChecks = report.categories.flatMap((c) => c.checks);
    // #10: HTML catch-all on .well-known must NOT pass
    assert.notEqual(allChecks.find((c) => c.id === "agent-card-mcp")?.status, "pass");
    // #12: 3/4 live AI search bots blocked -> fail, capped ai-access, #1 priority
    assert.equal(allChecks.find((c) => c.id === "ai-search-bots")?.status, "fail");
    assert.ok((report.categories.find((c) => c.id === "ai-access")?.score ?? 100) <= 45);
    assert.equal(report.topFixes[0]?.id, "ai-search-bots");
    // #13: explicit decorative alt="" must NOT penalize image-alt-coverage
    assert.equal(allChecks.find((c) => c.id === "image-alt-coverage")?.status, "pass");
    // #11: empty HTML gets realistic F grade
    const emptyReport = analyzeTravelAiReadiness({
      url: "https://empty.example/",
      mode: "html",
      html: "<html></html>",
    });
    assert.equal(emptyReport.grade, "F");
    assert.ok(emptyReport.overallScore < 20);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
