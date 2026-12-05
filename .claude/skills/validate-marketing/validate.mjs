#!/usr/bin/env node
// Validate the static marketing site (apps/marketing) the way a search crawler
// or LLM answer engine sees it: parse the *built* HTML and assert the SEO /
// discoverability invariants. The browser-driver path (mcp__claude-in-chrome)
// is often unavailable in agent sessions, and a build/typecheck pass proves
// nothing about whether the title, meta tags, or JSON-LD actually emitted — so
// this drives the real output instead.
//
// Dependency-free (node built-ins only). Grow it by adding commands.
//
// Usage:
//   node validate.mjs check [file]      run the full invariant suite (default file: dist/index.html)
//   node validate.mjs meta  <file> <name>   print a <meta name|property="..."> content
//   node validate.mjs jsonld <file>     parse + print the JSON-LD @graph node types
//
// Build first so dist/ is current:  pnpm --filter @notegruva/marketing build
// Then:  node .claude/skills/validate-marketing/validate.mjs check apps/marketing/dist/index.html

import { readFileSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"

const [, , cmd, ...rest] = process.argv

function read(file) {
  if (!existsSync(file)) {
    console.error(`✗ file not found: ${file} — did you run the build?`)
    process.exit(2)
  }
  return readFileSync(file, "utf8")
}

function extractJsonLd(html) {
  const m = html.match(
    /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/,
  )
  if (!m) return null
  return JSON.parse(m[1]) // throws on malformed → surfaced as a failure
}

function metaContent(html, name) {
  // matches name="..." or property="..." in either attribute order
  const patterns = [
    new RegExp(`<meta[^>]*(?:name|property)="${name}"[^>]*content="([^"]*)"`, "i"),
    new RegExp(`<meta[^>]*content="([^"]*)"[^>]*(?:name|property)="${name}"`, "i"),
  ]
  for (const p of patterns) {
    const m = html.match(p)
    if (m) return m[1]
  }
  return null
}

function check(file) {
  const html = read(file)
  const distDir = dirname(file)
  const fails = []
  const oks = []
  const want = (label, cond) => (cond ? oks : fails).push(label)

  // Required head metadata for crawlers + LLMs.
  want("title present", /<title>[^<]+<\/title>/.test(html))
  want("meta description", !!metaContent(html, "description"))
  want("meta keywords", !!metaContent(html, "keywords"))
  want(
    "robots index,follow",
    /follow/i.test(metaContent(html, "robots") ?? "") &&
      /index/i.test(metaContent(html, "robots") ?? ""),
  )
  want("canonical link", /<link[^>]*rel="canonical"/.test(html))
  want("og:title", !!metaContent(html, "og:title"))
  want("og:description", !!metaContent(html, "og:description"))
  want("og:url", !!metaContent(html, "og:url"))
  want("twitter:card", !!metaContent(html, "twitter:card"))

  // Structured data — the machine-readable value prop.
  let graph = null
  try {
    graph = extractJsonLd(html)
  } catch (e) {
    fails.push(`JSON-LD parse error: ${e.message}`)
  }
  if (graph) {
    const types = (graph["@graph"] ?? [graph]).map((n) => n["@type"])
    for (const t of [
      "WebSite",
      "Organization",
      "SoftwareApplication",
      "HowTo",
      "FAQPage",
    ]) {
      want(`JSON-LD ${t}`, types.includes(t))
    }
    const org = (graph["@graph"] ?? []).find((n) => n["@type"] === "Organization")
    want("Organization has contact email", !!org?.email)
    const faq = (graph["@graph"] ?? []).find((n) => n["@type"] === "FAQPage")
    want("FAQPage has questions", (faq?.mainEntity?.length ?? 0) > 0)
    const howto = (graph["@graph"] ?? []).find((n) => n["@type"] === "HowTo")
    want("HowTo has steps", (howto?.step?.length ?? 0) > 0)
    // Styreportalen is a named supported destination, not the positioning — but
    // the compatibility claim must still be a fact in the graph, not only prose
    // a crawler might skip.
    const app = (graph["@graph"] ?? []).find(
      (n) => n["@type"] === "SoftwareApplication",
    )
    want(
      "SoftwareApplication links Styreportalen",
      /styreportalen/i.test(JSON.stringify(app?.isRelatedTo ?? "")),
    )
    want(
      "featureList names Styreportalen as a supported destination",
      (app?.featureList ?? []).some((f) => /styreportalen/i.test(f)),
    )
    // …and the swappable connector must survive alongside it, so the page never
    // reads as locked to one archive.
    want(
      "featureList keeps the archive swappable",
      (app?.featureList ?? []).some((f) => /utskiftbar|annet notearkiv/i.test(f)),
    )
  } else if (!fails.some((f) => f.startsWith("JSON-LD parse"))) {
    fails.push("JSON-LD block present")
  }

  // Styreportalen is discoverable without the page being positioned around it:
  // its own section + FAQ answer the compatibility question in the words people
  // search, while the hero and title stay archive-neutral.
  want(
    "visible copy answers the compatibility question",
    /Fungerer med Styreportalen/i.test(html),
  )
  want(
    "FAQ answers it as a question",
    /Fungerer Notegruva med Styreportalen\?/i.test(html),
  )
  want(
    "hero stays archive-neutral",
    /Fra papir til arkiv/.test(html) &&
      !/<title>[^<]*styreportalen/i.test(html),
  )

  // Static crawler assets ship alongside the page.
  want("robots.txt shipped", existsSync(join(distDir, "robots.txt")))
  want("sitemap.xml shipped", existsSync(join(distDir, "sitemap.xml")))
  const llms = join(distDir, "llms.txt")
  want("llms.txt shipped", existsSync(llms))
  want(
    "llms.txt names Styreportalen",
    existsSync(llms) && /styreportalen/i.test(readFileSync(llms, "utf8")),
  )

  // CTAs: the app login (free demo) + the full-access mailto.
  want("access mailto present", /href="mailto:[^"]+"/.test(html))
  want("login link present", /\/login"/.test(html))

  for (const o of oks) console.log(`  ok   ${o}`)
  for (const f of fails) console.log(`  FAIL ${f}`)
  console.log(`\n${oks.length} ok, ${fails.length} failed`)
  process.exit(fails.length ? 1 : 0)
}

switch (cmd) {
  case "check":
    check(rest[0] ?? "apps/marketing/dist/index.html")
    break
  case "meta":
    console.log(metaContent(read(rest[0]), rest[1]) ?? "(not found)")
    break
  case "jsonld": {
    const g = extractJsonLd(read(rest[0]))
    if (!g) {
      console.error("no JSON-LD block found")
      process.exit(1)
    }
    console.log(JSON.stringify(g["@graph"]?.map((n) => n["@type"]) ?? g["@type"], null, 2))
    break
  }
  default:
    console.error(
      "usage: validate.mjs <check [file] | meta <file> <name> | jsonld <file>>",
    )
    process.exit(2)
}
