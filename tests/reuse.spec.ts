/**
 * Prefix reuse: the ratio the harness leaves unstated, and the running totals a
 * display surface reads instead of re-deriving them from the event stream.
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
  it('splits a cached prompt and states the ratio', () => {
    expect(prefixReuseOf(usage(200, 800))).toEqual({
      cachedTokens: 800,
      freshTokens: 200,
      promptTokens: 1000,
      rate: 0.8,
    })
  })

  it('reads a route that reports no cache as no reuse', () => {
    expect(prefixReuseOf(usage(500, undefined))).toEqual({
      cachedTokens: 0,
      freshTokens: 500,
      promptTokens: 500,
      rate: 0,
    })
  })

  it('reports no ratio for a turn that carried no prompt', () => {
    // A turn can report output only; a division by zero would poison every
    // average the ledger folds it into.
    expect(prefixReuseOf(usage(0, undefined, 12)).rate).toBe(0)
  })
})

describe('the prefix reuse ledger', () => {
  it('folds a route’s models together and keeps each model’s own figures', () => {
    const ledger = new PrefixReuseLedger()
    ledger.record('gateway', 'fast', usage(200, 800))
    ledger.record('gateway', 'fast', usage(500, 500))
    ledger.record('gateway', 'slow', usage(900, 100))
    expect(ledger.of('gateway', 'fast')).toMatchObject({ turns: 2, promptTokens: 2000, cachedTokens: 1300, rate: 0.65 })
    expect(ledger.of('gateway', 'slow')).toMatchObject({ turns: 1, promptTokens: 1000, cachedTokens: 100, rate: 0.1 })
    expect(ledger.of('gateway')).toMatchObject({
      turns: 3,
      promptTokens: 3000,
      cachedTokens: 1400,
      freshTokens: 1600,
      rate: 1400 / 3000,
      lastRate: 0.1,
    })
  })

  it('returns the turn it just counted', () => {
    const ledger = new PrefixReuseLedger()
    expect(ledger.record('gateway', 'm', usage(250, 750))).toEqual({
      cachedTokens: 750,
      freshTokens: 250,
      promptTokens: 1000,
      rate: 0.75,
    })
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
