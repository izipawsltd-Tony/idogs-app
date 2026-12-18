import { describe, expect, it } from 'vitest'
import { checkBreederText, findMicrochip } from './breederNumber'

describe('checkBreederText', () => {
  it('detects an SA DACO number', () => {
    const r = checkBreederText('Cavoodle pups, DACO 123456, Adelaide')
    expect(r).toMatchObject({ kind: 'found', numbers: [{ state: 'SA', number: 'DACO123456' }] })
  })

  it('detects VIC source numbers', () => {
    const r = checkBreederText('Melbourne litter, source number RB123456')
    expect(r).toMatchObject({ kind: 'found', numbers: [{ state: 'VIC', number: 'RB123456' }] })
  })

  it('detects a NSW BIN', () => {
    const r = checkBreederText('BIN: B000123456')
    expect(r).toMatchObject({ kind: 'found', numbers: [{ state: 'NSW', number: 'B000123456' }] })
  })

  it('detects QLD BIN/BEN supply numbers', () => {
    const r = checkBreederText('Supply number BIN0001234567, Brisbane')
    expect(r).toMatchObject({ kind: 'found', numbers: [{ state: 'QLD', number: 'BIN0001234567' }] })
  })

  it('flags a missing number when only the state is known', () => {
    expect(checkBreederText('Puppies in Sydney, $800')).toMatchObject({ kind: 'missing', state: 'NSW' })
  })

  it('uses the picked state over words in the text', () => {
    expect(checkBreederText('no number here', 'QLD')).toMatchObject({ kind: 'missing', state: 'QLD' })
  })

  it('explains states without a public register', () => {
    expect(checkBreederText('Perth puppies')).toMatchObject({ kind: 'no-register', state: 'WA' })
  })

  it('returns unknown when nothing matches', () => {
    expect(checkBreederText('cute puppies')).toMatchObject({ kind: 'unknown', microchip: null })
  })

  it('de-duplicates repeated numbers', () => {
    const r = checkBreederText('DACO123456 ... DACO 123456')
    expect(r.kind === 'found' && r.numbers.length).toBe(1)
  })
})

describe('findMicrochip', () => {
  it('finds a 15-digit microchip', () => {
    expect(findMicrochip('chip 956000012345678')).toBe('956000012345678')
  })
  it('ignores shorter numbers', () => {
    expect(findMicrochip('call 0412345678')).toBeNull()
  })
})
