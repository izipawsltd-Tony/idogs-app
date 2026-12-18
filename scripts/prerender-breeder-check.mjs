// Writes dist/breeder-check.html after `vite build`: the normal app shell
// with the Breeder Check guide's title, description, canonical, Open Graph,
// schema.org JSON-LD (Article, FAQPage, BreadcrumbList) and the full guide
// as plain HTML inside #root. Crawlers and AI search bots that don't run
// JavaScript read that HTML; for visitors React replaces it on load.
// vercel.json rewrites /breeder-check to this file.
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { GUIDE_META, GUIDE_URL, breederGuideJsonLd, breederGuideStaticHtml } from '../shared/breeder-guide.js'

const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export function prerenderBreederCheck(shell) {
  let html = shell
  const swap = (re, value) => {
    if (!re.test(html)) throw new Error(`prerender-breeder-check: pattern not found ${re}`)
    html = html.replace(re, value)
  }
  swap(/<title>[^<]*<\/title>/, `<title>${esc(GUIDE_META.title)}</title>`)
  swap(/<meta name="description" content="[^"]*"\s*\/?>/, `<meta name="description" content="${esc(GUIDE_META.description)}" />`)
  swap(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${GUIDE_URL}" />`)
  swap(/<meta property="og:type" content="[^"]*"\s*\/?>/, '<meta property="og:type" content="article" />')
  swap(/<meta property="og:title" content="[^"]*"\s*\/?>/, `<meta property="og:title" content="${esc(GUIDE_META.headline)}" />`)
  swap(/<meta property="og:description" content="[^"]*"\s*\/?>/, `<meta property="og:description" content="${esc(GUIDE_META.description)}" />`)
  swap(/<meta property="og:url" content="[^"]*"\s*\/?>/, `<meta property="og:url" content="${GUIDE_URL}" />`)
  const ld = breederGuideJsonLd().map(o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('\n    ')
  swap(/<\/head>/, `    ${ld}\n    <style>.bg-static{max-width:760px;margin:0 auto;padding:32px 20px;font-family:Inter,system-ui,sans-serif;line-height:1.6;color:#14231F}.bg-static h1,.bg-static h2{font-family:Fraunces,Georgia,serif}</style>\n  </head>`)
  swap(/<div id="root"><\/div>/, `<div id="root">${breederGuideStaticHtml()}</div>`)
  return html
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url))
  writeFileSync(dist + 'breeder-check.html', prerenderBreederCheck(readFileSync(dist + 'index.html', 'utf8')))
  console.log('prerender-breeder-check: wrote dist/breeder-check.html')
}
