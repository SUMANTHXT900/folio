// Only run against a deployment the operator is authorized to inspect.
const input = process.argv[2];
if (!input)
  throw new Error(
    "Usage: node scripts/check-headers.mjs https://authorized-host/",
  );
const url = new URL(input);
if (
  url.protocol !== "https:" ||
  url.username ||
  url.password ||
  url.pathname !== "/" ||
  url.search ||
  url.hash
) {
  throw new Error(
    "Provide an HTTPS origin ending in /, without credentials, path, query, or fragment.",
  );
}
const response = await fetch(url, {
  redirect: "manual",
  signal: AbortSignal.timeout(15000),
});
if (!response.ok) throw new Error(`Unexpected HTTP status: ${response.status}`);
const required = {
  "content-security-policy": /(?:^|;)\s*frame-ancestors\s+'none'\s*(?:;|$)/i,
  "x-frame-options": /^deny$/i,
  "x-content-type-options": /^nosniff$/i,
  "referrer-policy": /\S/,
  "permissions-policy": /camera\s*=\s*\(self\)/i,
  "strict-transport-security": /max-age\s*=\s*\d+/i,
};
for (const [name, pattern] of Object.entries(required)) {
  if (!pattern.test(response.headers.get(name) ?? ""))
    throw new Error(`Missing or unexpected ${name}`);
  console.log(`Verified ${name}`);
}

const csp = response.headers.get("content-security-policy") ?? "";
for (const [directive, requiredValue] of [
  ["default-src", "'self'"],
  ["object-src", "'none'"],
  ["base-uri", "'self'"],
  ["form-action", "'self'"],
]) {
  const match = csp
    .split(";")
    .map((part) => part.trim().split(/\s+/))
    .find((parts) => parts[0]?.toLowerCase() === directive);
  if (!match || match.length !== 2 || match[1] !== requiredValue) {
    throw new Error(`Unexpected CSP ${directive}`);
  }
  console.log(`Verified CSP ${directive}`);
}

// Cookieless analytics allowlist: exactly these two Cloudflare hosts, nothing
// broader. If either disappears from the served CSP, the beacon silently dies.
for (const host of [
  "https://static.cloudflareinsights.com",
  "https://cloudflareinsights.com",
]) {
  if (!csp.includes(host)) throw new Error(`CSP missing analytics host ${host}`);
  console.log(`Verified CSP analytics host ${host}`);
}

const hasAllTokens = (header, tokens) => {
  const lower = (header ?? "").toLowerCase();
  return tokens.every((t) => lower.includes(t));
};

// Wave 2 cache-control contract: never freeze app shell / SW / manifest,
// and serve hashed /assets/* (excluding unhashed scanic-ml) as immutable.
const html = await response.text();
if (!hasAllTokens(response.headers.get("cache-control"), ["no-cache", "no-store", "must-revalidate"])) {
  throw new Error(`Unexpected Cache-Control on /: ${response.headers.get("cache-control")}`);
}
console.log("Verified Cache-Control on /");

for (const assetPath of ["/sw.js", "/manifest.webmanifest"]) {
  const assetUrl = new URL(assetPath, url);
  const res = await fetch(assetUrl, {
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Unexpected HTTP status on ${assetPath}: ${res.status}`);
  const cc = res.headers.get("cache-control") ?? "";
  if (!hasAllTokens(cc, ["no-cache", "no-store", "must-revalidate"])) {
    throw new Error(`Unexpected Cache-Control on ${assetPath}: ${cc}`);
  }
  console.log(`Verified Cache-Control on ${assetPath}`);
}

const hashedMatch = html.match(/\/assets\/(?!scanic-ml\/)[A-Za-z0-9._-]+\.(?:js|css)/);
if (!hashedMatch) {
  throw new Error("Could not locate a hashed /assets/*.js|css reference in / HTML");
}
const hashedAssetUrl = new URL(hashedMatch[0], url);
const hashedRes = await fetch(hashedAssetUrl, {
  redirect: "manual",
  signal: AbortSignal.timeout(15000),
});
if (!hashedRes.ok) {
  throw new Error(`Unexpected HTTP status on ${hashedMatch[0]}: ${hashedRes.status}`);
}
const hashedCc = hashedRes.headers.get("cache-control") ?? "";
if (!hasAllTokens(hashedCc, ["immutable", "max-age=31536000"])) {
  throw new Error(`Unexpected Cache-Control on ${hashedMatch[0]}: ${hashedCc}`);
}
console.log(`Verified Cache-Control on ${hashedMatch[0]}`);
