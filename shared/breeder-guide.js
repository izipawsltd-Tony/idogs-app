// Breeder Check tab (/breeder-check) — single source of the guide's words.
//
// Used twice: by the React tab (src/components/landing/BreederCheckTab.tsx)
// and by scripts/prerender-breeder-check.mjs, which writes the same words
// as plain HTML + schema.org JSON-LD into dist/breeder-check.html so search
// engines and AI crawlers that don't run JavaScript can read the page.
// Edit the words here only.

export const GUIDE_URL = 'https://idogs.com.au/breeder-check'
export const GUIDE_PUBLISHED = '2026-12-18'
export const GUIDE_UPDATED = '2026-12-18'

export const GUIDE_META = {
  title: 'Breeder Check: avoid puppy scams and find a good breeder in Australia | iDogs',
  description: 'Free tool to check a dog breeder’s registration number in SA, NSW, VIC and QLD, plus a puppy scam checklist and how to find a good breeder in Australia.',
  headline: 'How to avoid puppy scams and find a good breeder in Australia',
}

export const GUIDE_INTRO = 'Most puppy scams follow the same pattern: a cheap ad, no way to see the puppy, and pressure to pay by bank transfer. Before you pay anything, check the breeder’s number on the official state register, see the puppy live with its mother, and get the paperwork in writing.'

export const GUIDE_REGISTERS = [
  { state: 'South Australia', number: 'DACO breeder registration number (DACO + 6 digits)', register: 'Dogs and Cats Online breeder search', url: 'https://dogsandcatsonline.com.au/App/Breeder/SearchBreeders' },
  { state: 'New South Wales', number: 'Breeder identification number (BIN)', register: 'NSW Pet Registry Buyer Search', url: 'https://www.petregistry.nsw.gov.au/' },
  { state: 'Victoria', number: 'Source number (RB, MB or FC + 6 digits)', register: 'Pet Exchange Register search', url: 'https://per.animalwelfare.vic.gov.au/search/' },
  { state: 'Queensland', number: 'Supply number (BIN, BEN or accreditation number)', register: 'Queensland Dog Breeder Register', url: 'https://qdbr.dpi.qld.gov.au/' },
]

export const GUIDE_SCAM_SIGNS = [
  ['The price is too good', 'Scam ads price popular breeds well below other sellers so you act before you think.'],
  ['You can’t see the puppy', 'Excuses about distance, illness or a busy schedule stop you from visiting or calling live.'],
  ['Payment by gift card, crypto or bank transfer', 'These are hard to trace or reverse. Genuine breeders accept traceable payment and give a receipt.'],
  ['Extra fees keep appearing', 'After the deposit, a “pet transport company” asks for crate, insurance or quarantine fees.'],
  ['No breeder or microchip number', 'In SA, NSW, VIC and QLD sellers must show an identifying number in every ad.'],
  ['The same photos appear elsewhere', 'Scammers reuse photos from real breeders’ websites and social media.'],
]

export const GUIDE_GOOD_BREEDER = [
  ['Registered and easy to check', 'Their number is in the ad and matches the official register. If they say they are a Dogs Australia (ANKC) member, ask for the member number and check it with the state body.'],
  ['Health-tests the parents', 'They can show hip and elbow scores and the DNA tests that matter for the breed, and explain the results.'],
  ['Lets you meet the puppy and its mother', 'You can visit, or join a live video call you start, and see where the puppies are raised.'],
  ['Asks you questions too', 'A good breeder wants to know about your home and lifestyle, and may keep a waitlist.'],
  ['Gives you the paperwork', 'Microchip number, vaccination and worming record, a vet check and a written contract. The puppy should be at least 8 weeks old, the minimum in most states.'],
  ['Stays in touch', 'They offer advice after you take the puppy home and will take the dog back if things don’t work out.'],
]

export const GUIDE_STEPS = [
  ['Check the number', 'Use Breeder Check to open the official register for the seller’s state and confirm the name and suburb match.'],
  ['Talk live and visit', 'Start a video call yourself, or visit, and ask to see the puppy with its mother.'],
  ['Get it in writing', 'Ask for the vet check, vaccination and worming record, microchip number and a sale contract before paying.'],
  ['Pay safely', 'Use a traceable method, and pay the balance when you collect the puppy.'],
]

export const GUIDE_CHECKLIST = [
  ['Breeder number checked on the official register', 'The name and suburb on the register match the seller.'],
  ['Microchip number shown in the ad', 'Most states require it before a puppy is advertised or sold.'],
  ['Seen the puppy with its mother', 'In person, or on a live video call you started, not pre-recorded clips.'],
  ['Price is normal for the breed', 'A price far below other ads is the most common scam sign.'],
  ['No pressure to pay today', 'Scammers invent other buyers or “last puppy” deadlines.'],
  ['No gift cards, crypto or transfers to a stranger', 'Use a traceable payment, and never pay a deposit before you have verified the breeder.'],
  ['No surprise fees for transport, crates or insurance', 'Fake pet transport companies add fees after the first payment.'],
  ['Photos are not copied from elsewhere', 'Run a reverse image search on the ad photos.'],
  ['Vet check, vaccination record and contract offered', 'Ask for them in writing before you pay.'],
  ['Seller answers questions and gives a real address', 'Refusing a visit or a call is a warning sign.'],
]

export const GUIDE_FAQ = [
  ['How do I check if a dog breeder is registered in Australia?', 'Find the breeder, source or supply number in the ad, then search it on the official register for the seller’s state: Dogs and Cats Online in South Australia, the NSW Pet Registry Buyer Search, the Victorian Pet Exchange Register, or the Queensland Dog Breeder Register. Check that the name and suburb match the seller. iDogs Breeder Check recognises the state from the number and links you to the right register.'],
  ['What is a DACO number?', 'In South Australia, breeders who sell dogs must register on Dogs and Cats Online (DACO) and show their breeder registration number, which starts with DACO followed by 6 digits, in their ads.'],
  ['What is a source number in Victoria?', 'Anyone in Victoria who sells or gives away a puppy must show a source number from the Pet Exchange Register. It is two letters and 6 digits: RB for a recreational breeder, MB for a microbreeder or FC for a foster carer.'],
  ['What is a breeder identification number in NSW?', 'Since 1 December 2025 anyone in New South Wales whose dog has a litter needs a breeder identification number (BIN). Buyers can check it on the NSW Pet Registry Buyer Search.'],
  ['What is a supply number in Queensland?', 'Queensland breeders must quote a supply number when they advertise or sell a dog. It can be a breeder identification number (BIN), a breeder exemption number (BEN) or an approved accreditation number, and is linked to the Queensland Dog Breeder Register.'],
  ['Do WA, Tasmania, the ACT and the NT have a public breeder register?', 'Not a public online register like SA, NSW, VIC and QLD. Ask for the puppy’s microchip number and the seller’s council registration, visit in person, and use the full scam checklist.'],
  ['How can I tell if a puppy ad is a scam?', 'Common signs are a price far below other ads, no breeder or microchip number, refusing a visit or live video call, asking for payment by gift card, crypto or bank transfer, extra transport or insurance fees after a deposit, and photos copied from other websites.'],
  ['How do I find a good dog breeder?', 'Look for a breeder whose number checks out on the official register, who health-tests the parents, lets you meet the puppy and its mother, asks about your home, gives you a microchip number, vaccination record, vet check and written contract, and stays in touch after you take the puppy home.'],
  ['What should I do if I have been scammed buying a puppy?', 'Contact your bank straight away to try to stop or recover the payment. Report it to Scamwatch and ReportCyber, and report the ad to the website where you saw it.'],
]

export const GUIDE_REPORT_LINKS = [
  ['Scamwatch: report a scam', 'https://www.scamwatch.gov.au/report-a-scam'],
  ['ReportCyber', 'https://www.cyber.gov.au/report-and-recover/report'],
]

// schema.org: Article + FAQPage + BreadcrumbList, for search and AI answers.
export function breederGuideJsonLd() {
  const org = { '@type': 'Organization', name: 'iDogs', url: 'https://idogs.com.au/' }
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: GUIDE_META.headline,
      description: GUIDE_META.description,
      url: GUIDE_URL,
      mainEntityOfPage: GUIDE_URL,
      datePublished: GUIDE_PUBLISHED,
      dateModified: GUIDE_UPDATED,
      inLanguage: 'en-AU',
      author: org,
      publisher: org,
      about: ['Puppy scams', 'Dog breeder registration in Australia', 'Finding a good dog breeder'],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: GUIDE_FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'iDogs', item: 'https://idogs.com.au/' },
        { '@type': 'ListItem', position: 2, name: 'Breeder Check', item: GUIDE_URL },
      ],
    },
  ]
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const pairs = (items, tag = 'h3') => items.map(([t, d]) => `<${tag}>${esc(t)}</${tag}><p>${esc(d)}</p>`).join('')

// Plain, readable HTML of the whole guide (no tool UI), for the prerendered
// page. React replaces it on load for visitors with JavaScript.
export function breederGuideStaticHtml() {
  return `<main class="bg-static">
<nav><a href="/">iDogs</a> › Breeder Check</nav>
<article>
<h1>${esc(GUIDE_META.headline)}</h1>
<p>${esc(GUIDE_INTRO)}</p>
<h2>Check a breeder’s number on the official register</h2>
<ul>${GUIDE_REGISTERS.map(r => `<li><strong>${esc(r.state)}</strong>: ${esc(r.number)}. Check it on the <a href="${esc(r.url)}">${esc(r.register)}</a>.</li>`).join('')}</ul>
<p>Western Australia, Tasmania, the ACT and the Northern Territory have no public online breeder register.</p>
<h2>Six warning signs of a puppy scam</h2>${pairs(GUIDE_SCAM_SIGNS)}
<h2>How to find a good breeder</h2>${pairs(GUIDE_GOOD_BREEDER)}
<h2>Four steps before you pay</h2><ol>${GUIDE_STEPS.map(([t, d]) => `<li><strong>${esc(t)}</strong>: ${esc(d)}</li>`).join('')}</ol>
<h2>Puppy scam checklist</h2><ul>${GUIDE_CHECKLIST.map(([t, d]) => `<li><strong>${esc(t)}</strong>. ${esc(d)}</li>`).join('')}</ul>
<h2>Frequently asked questions</h2>${pairs(GUIDE_FAQ)}
<h2>If you think you’ve been scammed</h2><p>${esc(GUIDE_FAQ[GUIDE_FAQ.length - 1][1])}</p>
<ul>${GUIDE_REPORT_LINKS.map(([t, u]) => `<li><a href="${esc(u)}">${esc(t)}</a></li>`).join('')}</ul>
<p>Bought a puppy? <a href="/signup">Keep its records in iDogs, free for up to two dogs</a>.</p>
<p><small>General information, not legal advice. Last updated ${GUIDE_UPDATED}.</small></p>
</article>
</main>`
}
