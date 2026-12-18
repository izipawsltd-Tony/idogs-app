// Breeder number checker — pure helpers for the public "Check a breeder"
// tool on the landing page and /puppy-scam-guide.
//
// The tool never looks numbers up itself and never scrapes government
// sites: it only recognises the state from the number's format and sends
// the buyer to the official register with instructions.
//
// Formats marked verified:false still need confirming against real ads
// before they are described as definitive in user-facing copy.

export type AuState = 'SA' | 'NSW' | 'VIC' | 'QLD' | 'WA' | 'TAS' | 'ACT' | 'NT'

export interface StateRegister {
  state: AuState
  name: string
  numberLabel: string
  formatHint: string
  registerName: string
  url: string
  steps: string[]
  verified: boolean
}

export const STATE_REGISTERS: Record<'SA' | 'NSW' | 'VIC' | 'QLD', StateRegister> = {
  SA: {
    state: 'SA',
    name: 'South Australia',
    numberLabel: 'DACO breeder registration number',
    formatHint: 'DACO + 6 digits',
    registerName: 'Dogs and Cats Online breeder search',
    url: 'https://dogsandcatsonline.com.au/App/Breeder/SearchBreeders',
    steps: [
      'Open the Dogs and Cats Online breeder search.',
      'Enter the number exactly as written: DACO followed by 6 digits, no spaces.',
      'Check that the breeder name and suburb match the seller and the ad.',
    ],
    verified: true,
  },
  NSW: {
    state: 'NSW',
    name: 'New South Wales',
    numberLabel: 'breeder identification number (BIN)',
    formatHint: 'B + 9 digits',
    registerName: 'NSW Pet Registry Buyer Search',
    url: 'https://www.petregistry.nsw.gov.au/',
    steps: [
      'Open the NSW Pet Registry and choose Buyer Search.',
      'Enter the breeder identification number (BIN) from the ad.',
      'Confirm the breeder is listed with active dog breeder eligibility and the name matches the seller.',
      'Check the puppy’s microchip number is also shown in the ad.',
    ],
    verified: false,
  },
  VIC: {
    state: 'VIC',
    name: 'Victoria',
    numberLabel: 'source number',
    formatHint: 'RB, MB or FC + 6 digits',
    registerName: 'Pet Exchange Register search',
    url: 'https://per.animalwelfare.vic.gov.au/search/',
    steps: [
      'Open the Pet Exchange Register search.',
      'Enter the source number: two letters followed by 6 digits.',
      'Check the seller type (RB recreational breeder, MB microbreeder, FC foster carer) and that the details match the seller.',
    ],
    verified: true,
  },
  QLD: {
    state: 'QLD',
    name: 'Queensland',
    numberLabel: 'supply number',
    formatHint: 'BIN, BEN or an accreditation number',
    registerName: 'Queensland Dog Breeder Register',
    url: 'https://qdbr.dpi.qld.gov.au/',
    steps: [
      'Open the Queensland Dog Breeder Register.',
      'Search the supply number from the ad.',
      'Confirm the name and location match the seller. If it is an accreditation number, check it with the body that issued it.',
    ],
    verified: false,
  },
}

export const NO_PUBLIC_REGISTER: Record<'WA' | 'TAS' | 'ACT' | 'NT', string> = {
  WA: 'Western Australia',
  TAS: 'Tasmania',
  ACT: 'the ACT',
  NT: 'the Northern Territory',
}

const NUMBER_PATTERNS: Array<{ state: keyof typeof STATE_REGISTERS; re: RegExp }> = [
  { state: 'SA', re: /\bDACO\s?\d{6}\b/gi },
  { state: 'VIC', re: /\b(?:RB|MB|FC)\s?\d{6}\b/gi },
  { state: 'QLD', re: /\bB[IE]N\s?\d{4,}\b/gi },
  { state: 'NSW', re: /\bB\d{9}\b/gi },
]

const STATE_WORDS: Array<[AuState, RegExp]> = [
  ['SA', /\b(?:SA|South Australia|Adelaide)\b/i],
  ['NSW', /\b(?:NSW|New South Wales|Sydney)\b/i],
  ['VIC', /\b(?:VIC|Victoria|Melbourne)\b/i],
  ['QLD', /\b(?:QLD|Queensland|Brisbane|Gold Coast)\b/i],
  ['WA', /\b(?:WA|Western Australia|Perth)\b/i],
  ['TAS', /\b(?:TAS|Tasmania|Hobart)\b/i],
  ['ACT', /\b(?:ACT|Canberra)\b/i],
  ['NT', /\b(?:NT|Northern Territory|Darwin)\b/i],
]

export interface FoundNumber {
  state: keyof typeof STATE_REGISTERS
  number: string
}

export type CheckResult =
  | { kind: 'found'; numbers: FoundNumber[]; microchip: string | null }
  | { kind: 'missing'; state: keyof typeof STATE_REGISTERS; microchip: string | null }
  | { kind: 'no-register'; state: keyof typeof NO_PUBLIC_REGISTER; microchip: string | null }
  | { kind: 'unknown'; microchip: string | null }

const normalise = (n: string) => n.toUpperCase().replace(/\s+/g, '')

export function findMicrochip(text: string): string | null {
  const m = text.match(/\b\d{15}\b/)
  return m ? m[0] : null
}

export function checkBreederText(text: string, pickedState: AuState | '' = ''): CheckResult {
  const microchip = findMicrochip(text)
  const numbers: FoundNumber[] = []
  const seen = new Set<string>()
  for (const { state, re } of NUMBER_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const number = normalise(m[0])
      if (seen.has(number)) continue
      seen.add(number)
      numbers.push({ state, number })
    }
  }
  if (numbers.length) return { kind: 'found', numbers, microchip }

  const state = pickedState || STATE_WORDS.find(([, re]) => re.test(text))?.[0] || ''
  if (state && state in STATE_REGISTERS) return { kind: 'missing', state: state as keyof typeof STATE_REGISTERS, microchip }
  if (state && state in NO_PUBLIC_REGISTER) return { kind: 'no-register', state: state as keyof typeof NO_PUBLIC_REGISTER, microchip }
  return { kind: 'unknown', microchip }
}

export const PUPPY_SCAM_CHECKLIST: Array<{ title: string; detail: string }> = [
  { title: 'Breeder number checked on the official register', detail: 'The name and suburb on the register match the seller.' },
  { title: 'Microchip number shown in the ad', detail: 'Most states require it before a puppy is advertised or sold.' },
  { title: 'Seen the puppy with its mother', detail: 'In person, or on a live video call you started, not pre-recorded clips.' },
  { title: 'Price is normal for the breed', detail: 'A price far below other ads is the most common scam sign.' },
  { title: 'No pressure to pay today', detail: 'Scammers invent other buyers or “last puppy” deadlines.' },
  { title: 'No gift cards, crypto or transfers to a stranger', detail: 'Use a traceable payment, and never pay a deposit before you have verified the breeder.' },
  { title: 'No surprise fees for transport, crates or insurance', detail: 'Fake pet transport companies add fees after the first payment.' },
  { title: 'Photos are not copied from elsewhere', detail: 'Run a reverse image search on the ad photos.' },
  { title: 'Vet check, vaccination record and contract offered', detail: 'Ask for them in writing before you pay.' },
  { title: 'Seller answers questions and gives a real address', detail: 'Refusing a visit or a call is a warning sign.' },
]
