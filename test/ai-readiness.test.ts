import assert from "node:assert/strict";
import test from "node:test";
import { analyzeTravelAiReadiness, formatAiReadinessMarkdown } from "../src/index.js";
import { assertPublicHostname, isBlockedHost, normalizeAiReadinessUrl } from "../src/node.js";

const HEALTHY_HOTEL_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Aegean Grand Hotel Bodrum | Direct Rates &amp; Rooms</title>
  <meta name="description" content="Book Aegean Grand Hotel in Bodrum directly with instant confirmation, beachfront suites, transparent pricing and free cancellation." />
  <link rel="canonical" href="https://example-hotel.com/en" />
  <link rel="alternate" hreflang="en" href="https://example-hotel.com/en" />
  <link rel="alternate" type="text/markdown" href="https://example-hotel.com/en.md" />
  <meta property="og:title" content="Aegean Grand Hotel Bodrum" />
  <meta property="og:image" content="https://example-hotel.com/hero.jpg" />
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Hotel",
        "name": "Aegean Grand Hotel Bodrum",
        "priceRange": "$$$",
        "address": { "@type": "PostalAddress", "addressLocality": "Bodrum", "addressCountry": "TR" },
        "geo": { "@type": "GeoCoordinates", "latitude": 37.0344, "longitude": 27.4305 },
        "aggregateRating": { "@type": "AggregateRating", "ratingValue": 4.8, "reviewCount": 412 },
        "offers": { "@type": "Offer", "price": "240", "priceCurrency": "EUR" },
        "sameAs": ["https://www.instagram.com/examplehotel", "https://www.linkedin.com/company/examplehotel"]
      },
      {
        "@type": "FAQPage",
        "mainEntity": [
          { "@type": "Question", "name": "What time is check-in?", "acceptedAnswer": { "@type": "Answer", "text": "Check-in starts at 14:00." } }
        ]
      }
    ]
  }
  </script>
</head>
<body>
  <header><nav><a href="/about">About</a><a href="/contact">Contact</a></nav></header>
  <main>
    <article>
      <h1>Aegean Grand Hotel Bodrum</h1>
      <p>${"Beachfront suites, direct hotel booking rates, airport transfer, breakfast buffet and transparent cancellation policies for international and domestic travelers in Bodrum. ".repeat(20)}</p>
      <h2>What room types are available?</h2>
      <ul><li>Sea View Deluxe Room</li><li>Family Pool Suite</li></ul>
      <table><tr><th>Room</th><th>Rate</th></tr><tr><td>Deluxe</td><td>240 EUR</td></tr></table>
      <img src="/room.jpg" alt="Sea view deluxe suite at Aegean Grand Hotel Bodrum" />
    </article>
  </main>
  <footer><a href="/privacy">Privacy Policy</a></footer>
</body>
</html>`;

test("scores a well-prepared hotel site highly across all 5 categories", () => {
  const report = analyzeTravelAiReadiness({
    url: "https://example-hotel.com/en",
    finalUrl: "https://example-hotel.com/en",
    mode: "live",
    status: 200,
    ttfbMs: 240,
    redirectCount: 0,
    html: HEALTHY_HOTEL_HTML,
    responseHeaders: {
      "content-type": "text/html; charset=utf-8",
      link: '</llms.txt>; rel="describedby"',
    },
    robotsTxt: {
      status: 200,
      content:
        "User-agent: *\nAllow: /\nContent-Signal: search=yes, ai-input=yes\nSitemap: https://example-hotel.com/sitemap.xml\n",
    },
    llmsTxt: {
      status: 200,
      content:
        "# Aegean Grand Hotel\n\nOfficial hotel rooms, direct rates, policies and booking guide.\n",
    },
    sitemap: { url: "https://example-hotel.com/sitemap.xml", status: 200 },
    mcpDiscovery: { status: 200, endpoint: "/.well-known/mcp/server-card.json" },
    markdownNegotiation: { supported: true, contentType: "text/markdown" },
  });

  assert.ok(report.overallScore >= 95, `Expected score >= 95, got ${report.overallScore}`);
  assert.equal(report.grade, "A");
  assert.equal(report.wafBlocked, false);
  assert.ok(report.detectedSchemas.includes("Hotel"));
  assert.ok(report.detectedSchemas.includes("FAQPage"));
});

test("detects WAF challenge walls and SPA shells", () => {
  const report = analyzeTravelAiReadiness({
    url: "https://waf.example.com",
    finalUrl: "https://waf.example.com",
    mode: "live",
    status: 403,
    ttfbMs: 120,
    redirectCount: 0,
    html: "<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>",
    responseHeaders: { "cf-mitigated": "challenge" },
  });

  assert.equal(report.wafBlocked, true);
  assert.ok(report.overallScore < 40);
});

test("formats bilingual markdown summaries", () => {
  const report = analyzeTravelAiReadiness({
    url: "https://example-hotel.com/en",
    mode: "html",
    html: HEALTHY_HOTEL_HTML,
  });

  const mdEn = formatAiReadinessMarkdown(report, "en");
  const mdTr = formatAiReadinessMarkdown(report, "tr");
  assert.match(mdEn, /Travel AI \/ GEO-AEO Readiness Report/);
  assert.match(mdTr, /Seyahat AI \/ GEO-AEO Hazırlık Raporu/);
});

test("enforces SSRF protection on private hosts and resolves public hosts", async () => {
  assert.equal(normalizeAiReadinessUrl("example-hotel.com").toString(), "https://example-hotel.com/");
  for (const bad of [
    "http://localhost:3000",
    "http://127.0.0.1",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.1",
    "http://[::1]/",
    "https://user:pass@example.com",
    "file:///etc/passwd",
  ]) {
    assert.throws(() => normalizeAiReadinessUrl(bad), /invalid_url/);
  }
  assert.equal(isBlockedHost("192.168.1.1"), true);
  assert.equal(isBlockedHost("93.184.216.34"), false);
  await assert.doesNotReject(() => assertPublicHostname("example.com", async () => ["93.184.216.34"]));
  await assert.rejects(
    () => assertPublicHostname("rebind.example.com", async () => ["127.0.0.1"]),
    /invalid_url/,
  );
  assert.equal(
    normalizeAiReadinessUrl("http://localhost:3000", { allowPrivateHosts: true }).toString(),
    "http://localhost:3000/",
  );
});
