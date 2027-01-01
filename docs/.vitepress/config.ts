// docs/.vitepress/config.ts
import { defineConfig } from "vitepress";
import type { HeadConfig } from "vitepress";

const CANONICAL_BASE = "https://bunway.jointops.dev/";
const SITE_TITLE = "bunWay";
const SITE_DESCRIPTION =
  "Express-style routing and middleware on Bun 1.4.0 or later, with TypeScript support and no runtime dependencies.";

function createCanonicalUrl(relativePath?: string): string {
  const base = CANONICAL_BASE.endsWith("/") ? CANONICAL_BASE : `${CANONICAL_BASE}/`;
  if (!relativePath) return base;
  let normalized = relativePath.replace(/\\/g, "/");
  normalized = normalized.replace(/(^|\/)index\.md$/, "$1");
  if (normalized && normalized.endsWith(".md")) {
    normalized = normalized.replace(/\.md$/, "");
  }
  return new URL(normalized, base).toString();
}

export default defineConfig({
  base: "/",
  title: SITE_TITLE,
  titleTemplate: ":title | bunWay",
  description: SITE_DESCRIPTION,
  appearance: "force-dark",
  cleanUrls: true,
  router: { prefetchLinks: false },
  lastUpdated: true,
  head: [
    ["link", { rel: "preload", href: "/fonts/space-grotesk.woff2", as: "font", type: "font/woff2", crossorigin: "" }],
    /* ── Meta ─────────────────────────────────────────────────── */
    ["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    ["meta", { name: "theme-color", content: "#3fc5b7" }],
    ["meta", { name: "author", content: "JointOps" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:locale", content: "en_US" }],
    ["meta", { property: "og:site_name", content: "bunWay" }],
    ["meta", { property: "og:image:width", content: "1200" }],
    ["meta", { property: "og:image:height", content: "630" }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { name: "twitter:site", content: "@JointOps_" }],
    ["meta", { name: "google-site-verification", content: "MfUtITfQjC9X52HpWU_55nMEkiQTpunoH2pMPqg6unM" }],
    ["script", { type: "application/ld+json" }, JSON.stringify({
      "@context": "https://schema.org",
      "@type": "SoftwareSourceCode",
      "name": "bunWay",
      "alternateName": "bunway",
      "description": SITE_DESCRIPTION,
      "url": "https://bunway.jointops.dev",
      "codeRepository": "https://github.com/JointOps/bunway",
      "programmingLanguage": ["TypeScript", "JavaScript"],
      "runtimePlatform": "Bun",
      "applicationCategory": "Web Framework",
      "operatingSystem": "Cross-platform",
      "license": "https://opensource.org/licenses/MIT",
      "author": { "@type": "Organization", "name": "JointOps", "url": "https://jointops.dev" },
      "offers": { "@type": "Offer", "price": "0", "priceCurrency": "USD" },
    })],
    ["script", { type: "application/ld+json" }, JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebSite",
      "name": "bunWay Documentation",
      "alternateName": "bunway docs",
      "url": "https://bunway.jointops.dev",
    })],
  ],
  sitemap: { hostname: CANONICAL_BASE },
  transformHead({ pageData, head: tags }) {
    // VitePress 1.6 includes dynamic page imports in its preload list.
    // shouldPreload(false) would still prefetch the walkthrough.
    for (let i = tags.length - 1; i >= 0; i--) {
      const [tag, attrs] = tags[i];
      if (pageData.relativePath === "index.md" && tag === "link" && attrs.href === "/fonts/space-grotesk.woff2") {
        // The landing page uses Inter. Let the stylesheet and hero load first.
        tags.splice(i, 1);
        continue;
      }
      if (tag === "link" && /\/requestScene[.-]/.test(attrs.href ?? "")) tags.splice(i, 1);
    }
    const canonical = createCanonicalUrl(pageData.relativePath);
    const head: HeadConfig[] = [["link", { rel: "canonical", href: canonical }]];
    const pageTitle = pageData.title
      ? `${pageData.title} | bunWay`
      : "bunWay — Express-compatible web framework for Bun";
    const pageDescription = pageData.description || SITE_DESCRIPTION;

    head.push(["meta", { name: "description", content: pageDescription }]);
    head.push(["meta", { property: "og:title", content: pageTitle }]);
    head.push(["meta", { property: "og:description", content: pageDescription }]);
    head.push(["meta", { property: "og:url", content: canonical }]);
    head.push(["meta", { name: "twitter:title", content: pageTitle }]);
    head.push(["meta", { name: "twitter:description", content: pageDescription }]);

    const ogImage = CANONICAL_BASE + "og-image.png";
    head.push(["meta", { property: "og:image", content: ogImage }]);
    head.push(["meta", { property: "og:image:alt", content: "bunWay — Express API. Bun speed. Zero dependencies." }]);
    head.push(["meta", { name: "twitter:image", content: ogImage }]);

    // TechArticle schema for guide and middleware pages
    const isDocPage =
      pageData.relativePath.startsWith("guide/") ||
      pageData.relativePath.startsWith("middleware/");
    if (isDocPage && pageData.title) {
      head.push(["script", { type: "application/ld+json" }, JSON.stringify({
        "@context": "https://schema.org",
        "@type": "TechArticle",
        "name": pageData.title,
        "description": pageData.description || SITE_DESCRIPTION,
        "url": canonical,
        "inLanguage": "en-US",
        "author": { "@type": "Organization", "name": "JointOps", "url": "https://jointops.dev" },
        "about": { "@type": "SoftwareApplication", "name": "bunWay" },
      })]);
    }

    // BreadcrumbList schema
    const pathParts = pageData.relativePath
      .replace(/\.md$/, "")
      .replace(/(^|\/)index$/, "")
      .split("/")
      .filter(Boolean);
    if (pathParts.length > 0) {
      const crumbs = [
        { "@type": "ListItem", position: 1, name: "bunWay", item: "https://bunway.jointops.dev" },
        ...pathParts.map((part, i) => ({
          "@type": "ListItem",
          position: i + 2,
          name: part.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
          item: `https://bunway.jointops.dev/${pathParts.slice(0, i + 1).join("/")}`,
        })),
      ];
      head.push(["script", { type: "application/ld+json" }, JSON.stringify({
        "@context": "https://schema.org",
        "@type": "BreadcrumbList",
        "itemListElement": crumbs,
      })]);
    }

    return head;
  },
  themeConfig: {
    search: { provider: "local" },
    nav: [
      { text: "Docs",       link: "/guide/overview" },
      { text: "Middleware", link: "/middleware/" },
      { text: "Roadmap",    link: "/community/build-together" },
      { text: "API",        link: "/api/", target: "_blank" },
    ],
    outline: [2, 3],
    docFooter: { prev: "Previous", next: "Next" },
    sidebar: [
      {
        text: "Start here",
        items: [
          { text: "First server", link: "/guide/getting-started" },
          { text: "Framework overview", link: "/guide/overview" },
          { text: "Upgrade from 1.x", link: "/guide/upgrade" },
        ],
      },
      {
        text: "Build an API",
        items: [
          { text: "Routes & mounts", link: "/guide/router" },
          { text: "Request & response", link: "/guide/core-primitives" },
          { text: "Caching, ranges & streams", link: "/guide/request-response" },
          { text: "Server lifecycle", link: "/guide/server-lifecycle" },
          { text: "WebSockets", link: "/guide/websockets" },
        ],
      },
      {
        text: "Migration & evidence",
        items: [
          { text: "Move from Express", link: "/guide/express-migration" },
          { text: "Compatibility tests", link: "/guide/compatibility" },
          { text: "Benchmarks", link: "/guide/performance" },
        ],
      },
      {
        text: "Middleware",
        items: [
          { text: "All middleware", link: "/middleware/" },
          {
            text: "Parse & validate",
            collapsed: true,
            items: [
              { text: "Body parsers", link: "/middleware/body-parsing" },
              { text: "Cookies", link: "/middleware/cookies" },
              { text: "File uploads", link: "/middleware/file-uploads" },
              { text: "Validation", link: "/middleware/validation" },
              { text: "Parameter pollution", link: "/middleware/hpp" },
            ],
          },
          {
            text: "Identity & sessions",
            collapsed: true,
            items: [
              { text: "Choose an auth strategy", link: "/middleware/auth" },
              { text: "Sessions", link: "/middleware/session" },
              { text: "Passport", link: "/middleware/passport" },
              { text: "JWT", link: "/middleware/jwt" },
              { text: "Token vault", link: "/middleware/token-vault" },
            ],
          },
          {
            text: "Protect routes",
            collapsed: true,
            items: [
              { text: "CORS", link: "/middleware/cors" },
              { text: "Helmet headers", link: "/middleware/security" },
              { text: "CSRF tokens", link: "/middleware/csrf" },
              { text: "Origin checks", link: "/middleware/origin-check" },
              { text: "IP filtering", link: "/middleware/ip-filter" },
              { text: "Rate limits", link: "/middleware/rate-limit" },
            ],
          },
          {
            text: "Handle requests",
            collapsed: true,
            items: [
              { text: "Method override", link: "/middleware/method-override" },
              { text: "Trailing slashes", link: "/middleware/trailing-slash" },
              { text: "Language detection", link: "/middleware/detect-language" },
              { text: "Timeouts", link: "/middleware/timeout" },
              { text: "Error handling", link: "/middleware/error-handler" },
            ],
          },
          {
            text: "Serve content",
            collapsed: true,
            items: [
              { text: "Static files", link: "/middleware/static" },
              { text: "Compression", link: "/middleware/compression" },
              { text: "Favicon", link: "/middleware/favicon" },
              { text: "Server-sent events", link: "/middleware/sse" },
            ],
          },
          {
            text: "Observe requests",
            collapsed: true,
            items: [
              { text: "Logging", link: "/middleware/logger" },
              { text: "Request IDs", link: "/middleware/request-id" },
              { text: "Response time", link: "/middleware/response-time" },
              { text: "Server timing", link: "/middleware/server-timing" },
            ],
          },
        ],
      },
      {
        text: "Project",
        items: [
          { text: "Roadmap & contributions", link: "/community/build-together" },
          { text: "API reference ↗", link: "/api/", target: "_blank" },
        ],
      },
    ],
    socialLinks: [
      { icon: "github",  link: "https://github.com/JointOps/bunway" },
      { icon: "npm",     link: "https://www.npmjs.com/package/bunway" },
      { icon: "discord", link: "https://discord.gg/fTF4qjaMFT" },
    ],
  },
  markdown: {
    theme: "github-dark-dimmed",
    lineNumbers: false,
  },
});
