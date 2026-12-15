/**
 * The provider-configuration page's controller: one staged draft over the
 * `llm-service-lite` settings section, the derived validation findings, and
 * the write the save control performs.
 *
 * Only a save writes. The draft is seeded from the Host's accepted value, every
 * edit stages detachably, and the save sends the minimal path operations that
 * move the stored user layer from what the page read to what it shows — so a
 * profile declared in a `cordis.patch.yml` layer stays inherited where the
 * person did not override it.
 *
 * @module @snnh/dsh-llm-service-lite/client/controller
 */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SettingsFormPathOp, SettingsFormScope } from '@deepseek-ai/dsh-client-ui-primitives'
import { providersOf, sameConfig, validateConfig } from './model.ts'
import { providerOps, removeProviderOps } from './provider-ops.ts'
import {
  emptyConfig,
  type ClientConfig,
  type DiscoveryOutcome,
  type DiscoveryRequest,
  type ProfileProblem,
  type ServiceLitePageFace,
  type ServiceLitePageSnapshot,
} from './types.ts'

/** Host operations the page invokes outside the settings write. */
export interface ServiceLiteHostOperations {
  /** Store one credential literal; resolves to the refusal message. */
  storeCredential: (ref: string, value: string) => Promise<string | undefined>
  /** Ask an endpoint for the models it serves. */
  discover: (request: DiscoveryRequest) => Promise<DiscoveryOutcome>
}

/** The snapshot one settings read reports. */
interface ConfigSnapshot {
  readonly status: 'loading' | 'ready' | 'unavailable'
  readonly value: ClientConfig | undefined
  readonly base: unknown
  readonly user: unknown
  readonly writable: boolean
  readonly revision: number | undefined
}

/**
 * The minimal path operations moving the stored user layer from the read
 * document to the staged one.
 *
 * Each route goes through the same per-route rules the Models page's card uses
 * (`providerOps`): a field untouched against the user layer needs no write, a
 * field put back to the value the composition layer already supplies clears
 * its redundant user-layer entry, and a route may only be dropped when the
 * user layer is its sole declaration. A field the page never shows (headers,
 * extraBody, catalog, ...) is left as stored.
 * @param current - section value the draft was seeded from.
 * @param base - composition layer under the user layer.
 * @param user - raw user layer as stored.
 * @param draft - the staged document.
 * @returns ordered path operations; empty when the draft stores what is stored.
 */
export function diffConfigOps(
  current: ClientConfig,
  base: unknown,
  user: unknown,
  draft: ClientConfig,
): SettingsFormPathOp[] {
  const ops: SettingsFormPathOp[] = []
  const baseProviders = providersOf(base)
  const userProviders = providersOf(user)
  const routes = new Set([
    ...Object.keys(current.providers),
    ...Object.keys(draft.providers),
    ...Object.keys(userProviders),
  ])
  for (const route of routes) {
    const next = draft.providers[route]
    if (next === undefined) {
      ops.push(...removeProviderOps(route, base, user))
      continue
    }
    ops.push(...providerOps(route, current.providers[route], baseProviders[route], userProviders[route], next))
  }
  return ops
}

/** The controller behind the Plugins page row configuration. */
export class ServiceLitePageController {
  private draft: ClientConfig | undefined
  private draftRevision: number | undefined
  private saving = false
  private failed = false
  private conflicted = false
  private disposed = false
  private saveGeneration = 0
  private cachedProblems: { readonly draft: ClientConfig; readonly problems: readonly ProfileProblem[] } | undefined
  private cachedStored: { readonly value: ClientConfig | undefined; readonly text: string | undefined } | undefined
  private readonly store: SnapshotStore<ServiceLitePageSnapshot>
  private readonly unsubscribe: () => void

  /**
   * @param scope - the bound `llm-service-lite` settings form.
   * @param operations - Host calls made outside the settings write.
   */
  constructor(
    private readonly scope: SettingsFormScope<ClientConfig>,
    private readonly operations: ServiceLiteHostOperations,
  ) {
    this.store = createSnapshotStore(this.projection())
    this.unsubscribe = scope.subscribe(() => {
      const snapshot = this.snapshot()
      if (!this.saving && this.draft !== undefined && snapshot.revision !== this.draftRevision) {
        if (snapshot.value !== undefined && sameConfig(snapshot.value, this.draft)) {
          this.draft = undefined
          this.draftRevision = undefined
          this.conflicted = false
        } else {
          this.conflicted = true
        }
      }
      this.publish()
    })
  }

  /** Stop observing settings and suppress late settlements. */
  dispose(): void {
    this.disposed = true
    this.saveGeneration += 1
    this.unsubscribe()
  }

  /** The renderer face for this page. */
  inject(): ServiceLitePageFace {
    return {
      hooks: { serviceLitePage: this.store },
      edit: (update) => { this.edit(update) },
      save: () => { void this.save() },
      discard: () => { this.discard() },
      storeKey: (ref, value) => this.operations.storeCredential(ref, value),
      discover: (request) => this.operations.discover(request),
    }
  }

  private snapshot(): ConfigSnapshot {
    return this.scope.getSnapshot() as ConfigSnapshot
  }

  private current(): ClientConfig {
    return this.snapshot().value ?? emptyConfig()
  }

  private edit(update: (draft: ClientConfig) => ClientConfig): void {
    const snapshot = this.snapshot()
    if (this.disposed || !snapshot.writable || this.saving) return
    // Staging needs a value to stage over: seeding from a form that has not
    // loaded yet would freeze the page on a draft the Host never sent.
    if (snapshot.value === undefined) return
    this.failed = false
    // One clone per edit, handed to the update so it stages detachably.
    this.draft = update(structuredClone(this.draft ?? this.current()))
    this.draftRevision ??= snapshot.revision
    this.publish()
  }

  private discard(): void {
    if (this.saving) return
    this.draft = undefined
    this.draftRevision = undefined
    this.conflicted = false
    this.failed = false
    this.publish()
  }

  private async save(): Promise<void> {
    const snapshot = this.snapshot()
    if (this.disposed || this.draft === undefined || !snapshot.writable || this.saving) return
    if (this.conflicted) return
    const draft = this.draft
    const problems = validateConfig(draft)
    if (problems.length > 0) {
      this.publish()
      return
    }
    if (snapshot.revision !== this.draftRevision) {
      this.conflicted = true
      this.publish()
      return
    }
    const generation = ++this.saveGeneration
    this.saving = true
    this.failed = false
    this.publish()
    const ops = diffConfigOps(this.current(), snapshot.base, snapshot.user, draft)
    try {
      if (ops.length === 0) {
        this.draft = undefined
        this.draftRevision = undefined
        return
      }
      const ok = await this.scope.mutate(ops, this.draftRevision)
      if (this.disposed || generation !== this.saveGeneration) return
      if (ok) {
        this.draft = undefined
        this.draftRevision = undefined
        this.conflicted = false
      } else {
        const after = this.snapshot()
        this.failed = true
        this.conflicted = after.revision !== this.draftRevision
      }
    } finally {
      if (!this.disposed && generation === this.saveGeneration) {
        this.saving = false
        this.publish()
      }
    }
  }

  /** validateConfig memoized by draft identity: publishing also runs on save state, not only on edits. */
  private problemsOf(draft: ClientConfig): readonly ProfileProblem[] {
    if (this.cachedProblems?.draft !== draft) {
      this.cachedProblems = { draft, problems: validateConfig(draft) }
    }
    return this.cachedProblems.problems
  }

  /** Whether the staged document equals the stored value; the stored side's JSON is reused across edits. */
  private sameAsStored(draft: ClientConfig, stored: ClientConfig | undefined): boolean {
    const storedText = this.cachedStored !== undefined && this.cachedStored.value === stored
      ? this.cachedStored.text
      : JSON.stringify(stored)
    this.cachedStored = { value: stored, text: storedText }
    return JSON.stringify(draft) === storedText
  }

  private projection(): ServiceLitePageSnapshot {
    const snapshot = this.snapshot()
    const draft = this.draft ?? snapshot.value ?? emptyConfig()
    const problems = this.problemsOf(draft)
    const baseProviders = providersOf(snapshot.base)
    return {
      available: snapshot.status === 'ready',
      writable: snapshot.writable,
      dirty: this.draft !== undefined && !this.sameAsStored(this.draft, snapshot.value),
      invalid: problems.length > 0,
      saving: this.saving,
      failed: this.failed,
      draft,
      problems,
      conflicted: this.conflicted,
      // A route the composition layer declares is not the user's to drop here.
      removableRoutes: Object.keys(draft.providers).filter(route => baseProviders[route] === undefined),
    }
  }

  private publish(): void {
    if (this.disposed) return
    this.store.update((state) => { Object.assign(state, this.projection()) })
  }
}
