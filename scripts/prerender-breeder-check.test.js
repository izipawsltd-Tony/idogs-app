import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { prerenderBreederCheck } from './prerender-breeder-check.mjs'
import { GUIDE_FAQ } from '../shared/breeder-guide.js'

const shell = readFileSync(new URL('../index.html', import.meta.url), 'utf8')

it('prerenders crawlable guide HTML with meta and schema.org JSON-LD', () => {
  const html = prerenderBreederCheck(shell)
  expect(html).toContain('<title>Breeder Check: avoid puppy scams')
  expect(html).toContain('<link rel="canonical" href="https://idogs.com.au/breeder-check" />')
  expect(html).toContain('<h1>How to avoid puppy scams and find a good breeder in Australia</h1>')
  expect(html).toContain('How to find a good breeder</h2>')
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)].map(m => JSON.parse(m[1]))
  expect(blocks.map(b => b['@type'])).toEqual(['Article', 'FAQPage', 'BreadcrumbList'])
  expect(blocks[1].mainEntity).toHaveLength(GUIDE_FAQ.length)
  expect(html).toContain('<script type="module" src="/src/main.tsx"></script>')
})
