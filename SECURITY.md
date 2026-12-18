# Security policy

Do not include credentials, internal staging URLs, private HTML snapshots, or sensitive customer data in public issues.

## SSRF and network protections

Live URL scanning (`scanTravelAiReadiness` and CLI URL mode) is designed for public HTTP/HTTPS websites and enforces:

- HTTP and HTTPS protocols only (no credentials in URLs),
- DNS resolution checks that block loopback, RFC1918 private networks, CGNAT, link-local / cloud metadata (`169.254.169.254`), documentation CIDRs (`2001:db8::/32`), and IPv6 loopback/ULA/SIIT/mapped-IPv4 addresses,
- Re-validation of every redirect hop (capped at 3 redirects),
- Strict request timeouts, total scan deadline, and streaming response byte caps.

Note that DNS validation is performed prior to `fetch()` (check-then-use; Node's `fetch()` resolves the hostname independently without IP pinning). For multi-tenant or internet-facing server deployments, always pair `scanTravelAiReadiness` with network-level egress controls or an isolated egress proxy.

The `--allow-private` flag / `allowPrivateHosts: true` option is intended strictly for trusted local development or self-hosted CI pipelines auditing a local preview server. Never enable `allowPrivateHosts` in multi-tenant or public web services.

## Reporting a vulnerability

If you discover a security vulnerability, please report it privately to `hello@metasearch.com.tr` instead of opening a public issue.
