/**
 * Prefix reuse: how much of a turn's prompt the endpoint answered from its own
 * prefix cache.
 *
 * The harness reports the split and leaves the ratio to whoever displays it —
 * `inputTokens` is what the route had to read in full, `cacheReadTokens` is
 * what the provider served from cache. This module computes the ratio once and
 * keeps the running totals, so a configuration surface, a status line, or
 * another plugin reads one number instead of re-deriving it from the event
 * stream.
 *
 * @module
 */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'

/** One turn's prefix reuse, computed from its usage report. */
export interface PrefixReuse {
  /** Prompt tokens the endpoint served from its prefix cache. */
  readonly cachedTokens: number
  /** Prompt tokens the endpoint had to read in full. */
  readonly freshTokens: number
  /** Prompt tokens in total: `cachedTokens + freshTokens`. */
  readonly promptTokens: number
  /** `cachedTokens / promptTokens`; 0 when the turn reported no prompt at all. */
  readonly rate: number
}

/** Reuse one or many turns accumulated to, as a display surface reads it. */
export interface PrefixReuseSnapshot {
  /** Route the figures belong to. */
  readonly provider: string
  /** Model id, or absent for the route's total across its models. */
  readonly model?: string
  /** Turns counted. */
  readonly turns: number
  /** Prompt tokens those turns carried. */
  readonly promptTokens: number
  /** Prompt tokens the endpoint served from cache. */
  readonly cachedTokens: number
  /** Prompt tokens the endpoint had to read in full. */
  readonly freshTokens: number
  /** Cumulative ratio: `cachedTokens / promptTokens`; 0 with no prompt at all. */
  readonly rate: number
  /** The most recent turn's own ratio — what a live readout shows. */
  readonly lastRate: number
}

/**
 * The prefix reuse of one turn.
 * @param usage - the token accounting one turn reported.
 * @returns the split and its ratio.
 */
export function prefixReuseOf(usage: TokenUsage): PrefixReuse {
  const cachedTokens = usage.cacheReadTokens ?? 0
  const freshTokens = usage.inputTokens
  const promptTokens = cachedTokens + freshTokens
  return {
    cachedTokens,
    freshTokens,
    promptTokens,
    rate: promptTokens === 0 ? 0 : cachedTokens / promptTokens,
  }
}

/** One model's running totals, kept private to the ledger. */
interface Totals {
  turns: number
  promptTokens: number
  cachedTokens: number
  freshTokens: number
  lastRate: number
  /** Arrival order of the latest turn, so a route's `lastRate` is the newest one across its models. */
  lastArrival: number
}

/**
 * Every turn this adapter has streamed, per route and model.
 *
 * A route's figures fold its models together, and the same route name cannot be
 * claimed twice on the harness registry — so one ledger describes every route a
 * process serves, whichever plugin instance mounted it.
 */
export class PrefixReuseLedger {
  /** Totals by route, then by model. */
  private readonly routes = new Map<string, Map<string, Totals>>()

  /** Arrival counter that orders `lastRate` across models. */
  private arrivals = 0

  /**
   * Count one turn.
   * @param provider - the route that served it.
   * @param model - the model id the turn ran on.
   * @param usage - the token accounting the turn reported.
   * @returns this turn's own reuse, for a caller that wants it immediately.
   */
  record(provider: string, model: string, usage: TokenUsage): PrefixReuse {
    const reuse = prefixReuseOf(usage)
    let models = this.routes.get(provider)
    if (models === undefined) {
      models = new Map()
      this.routes.set(provider, models)
    }
    let totals = models.get(model)
    if (totals === undefined) {
      totals = { turns: 0, promptTokens: 0, cachedTokens: 0, freshTokens: 0, lastRate: 0, lastArrival: -1 }
      models.set(model, totals)
    }
    this.arrivals += 1
    totals.turns += 1
    totals.promptTokens += reuse.promptTokens
    totals.cachedTokens += reuse.cachedTokens
    totals.freshTokens += reuse.freshTokens
    totals.lastRate = reuse.rate
    totals.lastArrival = this.arrivals
    return reuse
  }

  /**
   * The figures of one route, or of one model on it.
   * @param provider - the route to read.
   * @param model - the model to read; omitted folds every model of the route.
   * @returns the snapshot, or undefined when nothing was recorded yet.
   */
  of(provider: string, model?: string): PrefixReuseSnapshot | undefined {
    const models = this.routes.get(provider)
    if (models === undefined) return undefined
    if (model !== undefined) {
      const totals = models.get(model)
      return totals === undefined ? undefined : snapshotOf(provider, model, totals)
    }
    const all = [...models.values()]
    if (all.length === 0) return undefined
    const folded = all.reduce<Totals>((sum, totals) => ({
      turns: sum.turns + totals.turns,
      promptTokens: sum.promptTokens + totals.promptTokens,
      cachedTokens: sum.cachedTokens + totals.cachedTokens,
      freshTokens: sum.freshTokens + totals.freshTokens,
      lastRate: totals.lastArrival > sum.lastArrival ? totals.lastRate : sum.lastRate,
      lastArrival: Math.max(sum.lastArrival, totals.lastArrival),
    }), { turns: 0, promptTokens: 0, cachedTokens: 0, freshTokens: 0, lastRate: 0, lastArrival: -1 })
    return snapshotOf(provider, undefined, folded)
  }

  /**
   * Every route's total, then every model's, in a stable order — the shape a
   * table or a status line renders directly.
   * @returns one row per route and one per model, providers and models sorted.
   */
  snapshot(): readonly PrefixReuseSnapshot[] {
    const rows: PrefixReuseSnapshot[] = []
    for (const provider of [...this.routes.keys()].sort()) {
      const route = this.of(provider)
      if (route !== undefined) rows.push(route)
      const models = this.routes.get(provider)
      for (const model of [...(models?.keys() ?? [])].sort()) {
        const row = this.of(provider, model)
        if (row !== undefined) rows.push(row)
      }
    }
    return rows
  }

  /**
   * Forget every figure.
   * @param provider - the route to forget; omitted clears all of them.
   */
  clear(provider?: string): void {
    if (provider === undefined) this.routes.clear()
    else this.routes.delete(provider)
  }
}

/**
 * One set of totals as a display surface reads it.
 * @param provider - the route.
 * @param model - the model, or undefined for the route's total.
 * @param totals - the accumulated figures.
 * @returns the snapshot.
 */
function snapshotOf(provider: string, model: string | undefined, totals: Totals): PrefixReuseSnapshot {
  return {
    provider,
    ...model === undefined ? {} : { model },
    turns: totals.turns,
    promptTokens: totals.promptTokens,
    cachedTokens: totals.cachedTokens,
    freshTokens: totals.freshTokens,
    rate: totals.promptTokens === 0 ? 0 : totals.cachedTokens / totals.promptTokens,
    lastRate: totals.lastRate,
  }
}
