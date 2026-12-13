/**
 * Prefix reuse: how much of the previous turn's prefix came back, and the
 * running totals a display surface reads instead of re-deriving them.
 */
import { describe, expect, it } from 'vitest'
import type { TokenUsage } from '@deepseek-ai/dsh-llm'
import { PrefixReuseLedger, prefixReuseOf } from '../src/reuse.ts'

/** One turn's accounting; `inputTokens` is what the route read in full. */
function usage(inputTokens: number, cached: number | undefined, outputTokens = 0): TokenUsage {
  return {
    inputTokens,
    outputTokens,
    totalTokens: inputTokens + (cached ?? 0) + outputTokens,
    ...cached === undefined ? {} : { cacheReadTokens: cached },
  }
}

describe('prefix reuse of one turn', () => {
  it('measures the cached prefix against the prompt that preceded it', () => {
    expect(prefixReuseOf(usage(200, 800), 1000)).toEqual({
      cachedTokens: 800,
      freshTokens: 200,
      promptTokens: 1000,
      reusableTokens: 1000,
      rate: 0.8,
      // 200 of the previous prefix did not come back.
      difference: -200,
      share: 0.8,
    })
  })

  it('separates the two ratios a long turn exposes', () => {
    // The previous prompt was 1000 tokens and every one of them came back; this
    // turn then added 4000. Reuse is complete, the share of this prompt is not.
    const reuse = prefixReuseOf(usage(4000, 1000), 1000)
    expect(reuse.rate).toBe(1)
    expect(reuse.difference).toBe(0)
    expect(reuse.share).toBe(0.2)
  })

  it('states no rate without a preceding prompt', () => {
    // A first turn can hit a cache warmed by another session, so a share exists
    // while there is nothing to measure reuse against.
    const reuse = prefixReuseOf(usage(200, 800))
    expect(reuse.rate).toBeUndefined()
    expect(reuse.reusableTokens).toBeUndefined()
    expect(reuse.share).toBe(0.8)
  })

  it('states no rate when the preceding turn carried no prompt', () => {
    expect(prefixReuseOf(usage(200, 800), 0).rate).toBeUndefined()
  })

  it('reports no share for a turn that carried no prompt', () => {
    expect(prefixReuseOf(usage(0, undefined, 12)).share).toBe(0)
  })
})

describe('the prefix reuse ledger', () => {
  it('measures a route turn over turn as the conversation grows', () => {
    const ledger = new PrefixReuseLedger()
    // Turn one: nothing preceded it, so no rate.
    expect(ledger.record('gateway', 'm', usage(1000, 0)).rate).toBeUndefined()
    // Turn two: prompt grew to 1500, 900 of the previous 1000 came back.
    expect(ledger.record('gateway', 'm', usage(600, 900)).rate).toBe(0.9)
    // Turn three: 1500 preceded it, 1400 of that came back.
    expect(ledger.record('gateway', 'm', usage(600, 1400)).rate).toBeCloseTo(1400 / 1500)
    expect(ledger.of('gateway', 'm')).toMatchObject({ turns: 3, promptTokens: 4500, cachedTokens: 2300 })
    // Cumulative reuse measures the two measurable turns over the prompts that
    // preceded them: (900 + 1400) / (1000 + 1500).
    expect(ledger.of('gateway', 'm')?.rate).toBeCloseTo(2300 / 2500)
    expect(ledger.of('gateway', 'm')?.reusableTokens).toBe(2500)
    expect(ledger.of('gateway', 'm')?.difference).toBe(-200)
    expect(ledger.of('gateway', 'm')?.lastRate).toBeCloseTo(1400 / 1500)
    expect(ledger.of('gateway', 'm')?.share).toBeCloseTo(2300 / 4500)
  })

  it('states a positive difference when a longer shared prefix answered', () => {
    const ledger = new PrefixReuseLedger()
    ledger.record('gateway', 'm', usage(1000, 0))
    // Another session warmed a longer identical prefix, so more came back than
    // the previous turn had sent: the rate passes 1 and the difference is
    // positive, which is a fact about the cache, not an error.
    const second = ledger.record('gateway', 'm', usage(300, 1200))
    expect(second.rate).toBe(1.2)
    expect(second.difference).toBe(200)
    expect(ledger.of('gateway', 'm')?.difference).toBe(200)
  })

  it('keeps a first turn on a model from inheriting another model’s prefix', () => {
    const ledger = new PrefixReuseLedger()
    ledger.record('gateway', 'a', usage(200, 800))
    expect(ledger.record('gateway', 'b', usage(200, 800)).rate).toBeUndefined()
    expect(ledger.of('gateway')).toMatchObject({ turns: 2, reusableTokens: 0 })
    expect(ledger.of('gateway')?.rate).toBeUndefined()
    expect(ledger.of('gateway')?.difference).toBeUndefined()
  })

  it('folds a route’s models into one row while keeping each model’s own', () => {
    const ledger = new PrefixReuseLedger()
    ledger.record('gateway', 'fast', usage(1000, 0))
    ledger.record('gateway', 'fast', usage(500, 500))
    ledger.record('gateway', 'slow', usage(1000, 0))
    ledger.record('gateway', 'slow', usage(800, 200))
    expect(ledger.of('gateway')).toMatchObject({
      turns: 4,
      promptTokens: 4000,
      cachedTokens: 700,
      reusableTokens: 2000,
    })
    expect(ledger.of('gateway')?.rate).toBeCloseTo(700 / 2000)
    expect(ledger.of('gateway', 'slow')?.rate).toBeCloseTo(0.2)
  })

  it('renders a route row and a model row per recorded route', () => {
    const ledger = new PrefixReuseLedger()
    ledger.record('zulu', 'm', usage(100, 0))
    ledger.record('alpha', 'a', usage(0, 100))
    ledger.record('alpha', 'b', usage(50, 50))
    expect(ledger.snapshot().map(row => [row.provider, row.model ?? '*'])).toEqual([
      ['alpha', '*'],
      ['alpha', 'a'],
      ['alpha', 'b'],
      ['zulu', '*'],
      ['zulu', 'm'],
    ])
  })

  it('answers nothing for a route it never saw, and forgets on clear', () => {
    const ledger = new PrefixReuseLedger()
    expect(ledger.of('absent')).toBeUndefined()
    expect(ledger.of('absent', 'm')).toBeUndefined()
    ledger.record('gateway', 'm', usage(10, 10))
    ledger.clear('gateway')
    expect(ledger.of('gateway')).toBeUndefined()
    ledger.record('gateway', 'm', usage(10, 10))
    ledger.clear()
    expect(ledger.snapshot()).toEqual([])
  })
})
