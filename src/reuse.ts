/**
 * Prefix reuse: how much of the *previous* turn's prefix an endpoint served
 * from its cache on this one.
 *
 * A prefix cache can only answer for text it has already seen, so the most a
 * turn can reuse is the prompt the previous turn on the same route and model
 * sent — the assistant's own reply from that turn was generated afterwards and
 * was never part of any request, so it cannot come back from cache. The ratio
 * is therefore `cacheReadTokens(n) / promptTokens(n-1)`, not a share of the
 * current prompt: a long turn that reuses a short prefix has a low *share* and
 * a high *reuse rate*, and only the second one answers "was the prefix picked
 * up again?".
 *
 * The share of the current prompt is carried alongside, because a display may
 * want "how much of this request was free" instead.
 *
 * @module
 */
import type { TokenUsage } from '@deepseek-ai/dsh-llm'

/** One turn's prefix reuse, computed against the previous turn on the same route and model. */
export interface PrefixReuse {
  /** Prompt tokens the endpoint served from its prefix cache. */
  readonly cachedTokens: number
  /** Prompt tokens the turn had to send in full. */
  readonly freshTokens: number
  /** Prompt tokens the turn carried: `cachedTokens + freshTokens`. */
  readonly promptTokens: number
  /** The previous turn's prompt on this route and model: the most this turn could reuse. */
  readonly reusableTokens?: number
  /**
   * `cachedTokens / reusableTokens` — how much of the previous prefix came back.
   * Absent on a first turn, and when the previous turn carried no prompt. It can
   * exceed 1 when the endpoint answered this turn from a longer prefix another
   * session warmed, which is the cache saying the previous turn was not the
   * longest match it held.
   */
  readonly rate?: number
  /**
   * `cachedTokens - reusableTokens` — the gap between the two numbers the rate
   * divides. Absent wherever the rate is: a negative value is the part of the
   * previous prefix that did not come back, and a positive one means a longer
   * shared prefix answered this turn than the previous turn had sent.
   */
  readonly difference?: number
  /** `cachedTokens / promptTokens` — how much of this turn's own prompt was free. */
  readonly share: number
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
  /** Preceding prompt tokens the measured turns could have reused. */
  readonly reusableTokens: number
  /** Cumulative reuse rate; absent when no turn had a preceding prompt to measure against. */
  readonly rate?: number
  /** The most recent measurable turn's rate — what a live readout shows. */
  readonly lastRate?: number
  /** Cumulative `cachedTokens - reusableTokens`; absent when nothing was measurable. */
  readonly difference?: number
  /** Cumulative share of the prompt that came from cache. */
  readonly share: number
  /** The most recent turn's own share. */
  readonly lastShare: number
}

/**
 * The prefix reuse of one turn.
 * @param usage - the token accounting the turn reported.
 * @param previousPromptTokens - the prompt tokens the previous turn on the same
 *   route and model sent; omitted on a first turn.
 * @returns the split, its share, and the reuse rate when a prefix preceded it.
 */
export function prefixReuseOf(usage: TokenUsage, previousPromptTokens?: number): PrefixReuse {
  const cachedTokens = usage.cacheReadTokens ?? 0
  const freshTokens = usage.inputTokens
  const promptTokens = cachedTokens + freshTokens
  const measurable = previousPromptTokens !== undefined && previousPromptTokens > 0
  return {
    cachedTokens,
    freshTokens,
    promptTokens,
    ...measurable
      ? {
          reusableTokens: previousPromptTokens,
          rate: cachedTokens / previousPromptTokens,
          difference: cachedTokens - previousPromptTokens,
        }
      : {},
    share: promptTokens === 0 ? 0 : cachedTokens / promptTokens,
  }
}

/** One model's running totals, kept private to the ledger. */
interface Totals {
  turns: number
  promptTokens: number
  cachedTokens: number
  freshTokens: number
  /** Prompt the previous turn sent; the base the next turn's reuse is measured against. */
  previousPromptTokens?: number
  /** Cached tokens of the turns that had a preceding prompt to measure. */
  measuredCachedTokens: number
  /** Preceding prompts of those same turns. */
  measuredReusableTokens: number
  /** The latest measurable turn's rate, kept for a live readout. */
  lastRate?: number
  lastShare: number
  /** Arrival order of the latest turn, so a route's `lastRate` is the newest one across its models. */
  lastArrival: number
}

/**
 * Every turn this adapter has streamed, per route and model.
 *
 * Reuse is measured per model: a prefix cache answers for one model's tokenizer
 * and weights, so a route that switched models has no prefix to carry over.
 * Route names are unique on the harness registry, so one ledger describes every
 * route a process serves, whichever plugin instance mounted it.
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
   * The previous prompt is the last turn recorded for this route and model, not
   * the caller's previous turn in a conversation: the harness hands an adapter
   * no session identity, so two conversations interleaved on one route and model
   * share the slot.
   * @param usage - the token accounting the turn reported.
   * @returns this turn's own reuse, measured against the same model's last turn.
   */
  record(provider: string, model: string, usage: TokenUsage): PrefixReuse {
    let models = this.routes.get(provider)
    if (models === undefined) {
      models = new Map()
      this.routes.set(provider, models)
    }
    let totals = models.get(model)
    if (totals === undefined) {
      totals = {
        turns: 0,
        promptTokens: 0,
        cachedTokens: 0,
        freshTokens: 0,
        measuredCachedTokens: 0,
        measuredReusableTokens: 0,
        lastShare: 0,
        lastArrival: -1,
      }
      models.set(model, totals)
    }
    const reuse = prefixReuseOf(usage, totals.previousPromptTokens)
    this.arrivals += 1
    totals.turns += 1
    totals.promptTokens += reuse.promptTokens
    totals.cachedTokens += reuse.cachedTokens
    totals.freshTokens += reuse.freshTokens
    totals.lastShare = reuse.share
    totals.lastArrival = this.arrivals
    if (reuse.reusableTokens !== undefined && reuse.rate !== undefined) {
      totals.measuredCachedTokens += reuse.cachedTokens
      totals.measuredReusableTokens += reuse.reusableTokens
      totals.lastRate = reuse.rate
    }
    // The prefix the next turn can reuse is this turn's whole prompt.
    totals.previousPromptTokens = reuse.promptTokens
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
      measuredCachedTokens: sum.measuredCachedTokens + totals.measuredCachedTokens,
      measuredReusableTokens: sum.measuredReusableTokens + totals.measuredReusableTokens,
      ...totals.lastRate !== undefined && totals.lastArrival > sum.lastArrival ? { lastRate: totals.lastRate } : {},
      lastShare: totals.lastArrival > sum.lastArrival ? totals.lastShare : sum.lastShare,
      lastArrival: Math.max(sum.lastArrival, totals.lastArrival),
    }), {
      turns: 0,
      promptTokens: 0,
      cachedTokens: 0,
      freshTokens: 0,
      measuredCachedTokens: 0,
      measuredReusableTokens: 0,
      lastShare: 0,
      lastArrival: -1,
    })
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
      for (const model of [...(this.routes.get(provider)?.keys() ?? [])].sort()) {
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
  const measurable = totals.measuredReusableTokens > 0
  return {
    provider,
    ...model === undefined ? {} : { model },
    turns: totals.turns,
    promptTokens: totals.promptTokens,
    cachedTokens: totals.cachedTokens,
    freshTokens: totals.freshTokens,
    reusableTokens: totals.measuredReusableTokens,
    ...measurable
      ? {
          rate: totals.measuredCachedTokens / totals.measuredReusableTokens,
          difference: totals.measuredCachedTokens - totals.measuredReusableTokens,
        }
      : {},
    ...totals.lastRate === undefined ? {} : { lastRate: totals.lastRate },
    share: totals.promptTokens === 0 ? 0 : totals.cachedTokens / totals.promptTokens,
    lastShare: totals.lastShare,
  }
}
