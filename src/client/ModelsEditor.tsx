/**
 * One provider's model catalog: a compact filterable list, one expanded model
 * editor, endpoint discovery, and the documented family defaults that make a
 * bare model id usable without hand-writing capability declarations.
 *
 * @module @snnh/dsh-llm-service-lite/client/ModelsEditor
 */

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { ServiceLiteKey } from './locales.ts'
import type { ServiceLiteTranslate } from './types.ts'
import { applyModelDefaults, applyModelDefaultsToModel, type ModelDefaultApplication } from './family-defaults.ts'
import { declaredDefaultsOf, type DeclaredModelDefault } from '../model-defaults.ts'
import { applyPatch, capabilitiesOf, modelsOf, toggleListValue } from './model.ts'
import {
  EFFORT_LEVELS,
  MODALITIES,
  THINKING_MODES,
  THINKING_STYLES,
  type CapabilitiesPatch,
  type ClientModel,
  type ClientProvider,
  type DiscoveryOutcome,
  type DiscoveryRequest,
  type EffortLevel,
  type InterfaceType,
  type ModelCapabilities,
  type ModelPatch,
  type Modality,
  type ProviderPatch,
  type ThinkingMode,
  type ThinkingStyle,
} from './types.ts'
import {
  ActionButton,
  Chip,
  ChoiceChip,
  Field,
  IntegerField,
  TextInput,
  Toggle,
} from './ui.tsx'

/** The label each effort level is shown under. */
const EFFORT_LABEL: Readonly<Record<EffortLevel, ServiceLiteKey>> = {
  minimal: 'effortMinimal',
  low: 'effortLow',
  medium: 'effortMedium',
  high: 'effortHigh',
  xhigh: 'effortXhigh',
  max: 'effortMax',
  ultra: 'effortUltra',
}

/** The label each thinking mode is shown under. */
const THINKING_LABEL: Readonly<Record<ThinkingMode, 'thinkingAdaptive' | 'thinkingEnabled' | 'thinkingDisabled'>> = {
  adaptive: 'thinkingAdaptive',
  enabled: 'thinkingEnabled',
  disabled: 'thinkingDisabled',
}

/** The label each thinking-switch spelling is shown under. */
const THINKING_STYLE_LABEL: Readonly<Record<ThinkingStyle, ServiceLiteKey>> = {
  thinking: 'thinkingStyleThinking',
  fixed: 'thinkingStyleFixed',
  enable_thinking: 'thinkingStyleEnableThinking',
  effort_only: 'thinkingStyleEffortOnly',
  adaptive: 'thinkingStyleAdaptive',
}

/** Props one provider's model editor receives. */
export interface ModelsEditorProps {
  /** Route id the models belong to. */
  readonly route: string
  /** The staged profile. */
  readonly provider: ClientProvider
  /** Page dictionary. */
  readonly t: ServiceLiteTranslate
  /** Whether the form accepts edits. */
  readonly disabled: boolean
  /** Stage a patch onto this profile. */
  readonly onPatch: (patch: ProviderPatch) => void
  /** Ask the endpoint for its models, with the draft's endpoint facts. */
  readonly onDiscover: (request: DiscoveryRequest) => Promise<DiscoveryOutcome>
}

/** Format a token capacity compactly for a summary chip. */
function compactTokens(value: number): string {
  if (value >= 1_000_000) return `${String(Number((value / 1_000_000).toFixed(1)))}M`
  if (value >= 1_000) return `${String(Math.round(value / 1_000))}K`
  return String(value)
}

/** The label a model is shown under in notices and headings. */
function modelLabel(model: ClientModel, t: ServiceLiteTranslate): string {
  return model.id.trim().length === 0 ? t('modelUntitled') : model.id
}

/**
 * The documented values one model's recommended configuration carries, as
 * compact translated items for the detail editor.
 * @param declared - the family rule's declarations, when it has an entry.
 * @param t - page dictionary.
 * @returns the summary items, empty when the rule documents nothing.
 */
function recommendationItems(declared: DeclaredModelDefault, t: ServiceLiteTranslate): string[] {
  const items: string[] = []
  if (declared.contextWindow !== undefined) {
    items.push(`${t('contextWindow')}: ${compactTokens(declared.contextWindow)}`)
  }
  if (declared.maxTokens !== undefined) {
    items.push(`${t('maxTokens')}: ${compactTokens(declared.maxTokens)}`)
  }
  const capabilities = (declared.capabilities ?? {}) as ModelCapabilities
  if ((capabilities.modalities ?? []).length > 0) {
    const modalities = (capabilities.modalities ?? [])
      .map(modality => t(modality === 'text' ? 'modalityText' : modality === 'image' ? 'modalityImage' : 'modalityVideo'))
      .join(' / ')
    items.push(`${t('modalities')}: ${modalities}`)
  }
  if ((capabilities.effort ?? []).length > 0) {
    const effort = (capabilities.effort ?? []).map(level => t(EFFORT_LABEL[level])).join(' / ')
    items.push(`${t('effort')}: ${effort}`)
  }
  if ((capabilities.thinking ?? []).length > 0) {
    const thinking = (capabilities.thinking ?? []).map(mode => t(THINKING_LABEL[mode])).join(' / ')
    items.push(`${t('thinking')}: ${thinking}`)
  }
  if (capabilities.thinkingStyle !== undefined) {
    items.push(`${t('thinkingStyle')}: ${t(THINKING_STYLE_LABEL[capabilities.thinkingStyle])}`)
  }
  if (capabilities.reasoningContent === true) items.push(t('reasoningContent'))
  if (capabilities.replayReasoning === true) items.push(t('replayReasoning'))
  else if (capabilities.replayReasoning === false) items.push(t('replayReasoningOff'))
  const defaults = declared.defaults ?? {}
  if (Object.keys(defaults).length > 0) {
    const values = Object.entries(defaults).map(([key, value]) =>
      `${key}: ${typeof value === 'number' ? compactTokens(value) : String(value)}`)
    items.push(`${t('requestDefaults')}: ${values.join(', ')}`)
  }
  return items
}

/**
 * Render one provider's model catalog.
 * @param props - the staged profile and its staging callbacks.
 * @returns the catalog, discovery panel, and selected model editor.
 */
export function ModelsEditor(props: ModelsEditorProps): ReactNode {
  const { provider, t, disabled } = props
  const models = modelsOf(provider)
  const protocol = provider.interfaceType
  const headingId = useId()
  const searchId = useId()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<number | undefined>(undefined)
  const [discovered, setDiscovered] = useState<readonly ClientModel[] | undefined>(undefined)
  const [message, setMessage] = useState<{ readonly kind: 'status' | 'error'; readonly text: string } | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [defaultsNotice, setDefaultsNotice] = useState<string | undefined>(undefined)
  const detailRef = useRef<HTMLDivElement>(null)
  const write = (next: ClientModel[]): void => { props.onPatch({ models: next }) }
  const patchModel = (index: number, patch: ModelPatch): void => {
    write(models.map((model, position) => (position === index ? applyPatch(model, patch) : model)))
  }
  const normalizedQuery = query.trim().toLocaleLowerCase()
  const visible = models
    .map((model, index) => ({ model, index }))
    .filter(({ model }) => normalizedQuery.length === 0
      || model.id.toLocaleLowerCase().includes(normalizedQuery)
      || (model.name ?? '').toLocaleLowerCase().includes(normalizedQuery))
  const selectedModel = selected === undefined ? undefined : models[selected]
  // The documented defaults are a rule-table scan per model, so the whole
  // catalog is read once and every reader shares the answer: the selected
  // editor, the per-row recommendation, and the pending count. A search
  // keystroke reuses it, because the model list itself did not change.
  const declaredList = useMemo(
    () => models.map((model) => {
      const id = model.id.trim()
      return id.length === 0 ? undefined : declaredDefaultsOf(id, protocol)
    }),
    [models, protocol],
  )
  const recommendations = useMemo(
    () => models.map(model => applyModelDefaultsToModel(model, protocol)),
    [models, protocol],
  )
  const selectedDeclared = selected === undefined ? undefined : declaredList[selected]
  const selectedRecommendation = selected === undefined ? undefined : recommendations[selected]
  const pendingDefaults = recommendations.filter(entry => entry.fields.length > 0).length
  const pendingLabel = pendingDefaults === 1
    ? t('modelDefaultsPendingOne')
    : t('modelDefaultsPending', { count: String(pendingDefaults) })
  // A row below the fold would otherwise require a manual scroll to the editor
  // it just opened.
  useEffect(() => {
    if (selected !== undefined) detailRef.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  const candidates = (discovered ?? []).filter(candidate => !models.some(model => model.id === candidate.id))
  const discover = async (): Promise<void> => {
    setBusy(true)
    setMessage(undefined)
    setDiscovered(undefined)
    try {
      const request: DiscoveryRequest = {
        provider: props.route,
        ...provider.baseURL === undefined ? {} : { baseURL: provider.baseURL },
        ...provider.interfaceType === undefined ? {} : { api: provider.interfaceType },
      }
      const outcome = await props.onDiscover(request)
      if (outcome.kind === 'refused') {
        setMessage({ kind: 'error', text: t('discoveryRefused', { message: outcome.message }) })
      } else if (outcome.models.length === 0) {
        setMessage({ kind: 'status', text: t('discoveryEmpty') })
      } else {
        setDiscovered(outcome.models.map(model => ({
          id: model.id,
          ...model.name === undefined ? {} : { name: model.name },
          ...model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow },
          ...model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens },
        })))
      }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      setMessage({ kind: 'error', text: t('discoveryRefused', { message: detail }) })
    } finally {
      setBusy(false)
    }
  }
  const add = (candidate: ClientModel): void => {
    setSelected(models.length)
    write([...models, candidate])
  }
  const addBlank = (): void => {
    setSelected(models.length)
    write([...models, { id: '' }])
  }
  const applyDefaults = (): void => {
    const outcome = applyModelDefaults(provider)
    const filled = outcome.applied.filter(item => item.fields.length > 0).length
    if (filled === 0) {
      setDefaultsNotice(t('modelDefaultsNone'))
      return
    }
    props.onPatch({ models: outcome.models })
    setDefaultsNotice(outcome.unmatched.length === 0
      ? t('modelDefaultsApplied', { count: String(filled) })
      : t('modelDefaultsAppliedSome', { count: String(filled), unmatched: String(outcome.unmatched.length) }))
  }
  const applyRecommended = (index: number): void => {
    const outcome = recommendations[index]
    if (outcome === undefined || !outcome.matched) return
    if (outcome.fields.length === 0) {
      setDefaultsNotice(t('modelDefaultsNone'))
      return
    }
    write(models.map((entry, position) => position === index ? outcome.model : entry))
    setDefaultsNotice(t('modelDefaultsAppliedOne', { model: modelLabel(outcome.model, t) }))
  }
  const remove = (index: number): void => {
    write(models.filter((_entry, position) => position !== index))
    if (selected === index) setSelected(undefined)
    else if (selected !== undefined && selected > index) setSelected(selected - 1)
  }
  return (
    <div className="dsl-root dsl-models">
      <div className="dsl-card-head">
        <div>
          <div className="dsl-section-head">
            <h5 id={headingId} className="dsl-section-title">{t('modelsTitle')}</h5>
            <Chip>{t('modelCount', { count: String(models.length) })}</Chip>
            {pendingDefaults === 0
              ? null
              : <Chip>{pendingLabel}</Chip>}
          </div>
          <p className="dsl-card-sub">{t('modelsHint')}</p>
        </div>
        <div className="dsl-row">
          <ActionButton small outline disabled={disabled} onClick={addBlank}>{t('addModel')}</ActionButton>
          <ActionButton small outline disabled={disabled || busy} onClick={() => { void discover() }}>
            {busy ? t('discoveryFetching') : t('discoveryTitle')}
          </ActionButton>
        </div>
      </div>

      <div className="dsl-toolbar">
        <div className="dsl-search">
          <label htmlFor={searchId} className="dsl-hint">{t('searchModels')}</label>
          <input
            id={searchId}
            className="dsl-input"
            value={query}
            placeholder={t('searchModelsPlaceholder')}
            disabled={disabled}
            onChange={(event) => { setQuery(event.target.value) }}
          />
        </div>
        <ActionButton small outline disabled={disabled} onClick={applyDefaults}>
          {t('modelDefaults')}
        </ActionButton>
      </div>
      <p className="dsl-hint">{t('modelDefaultsHint')}</p>
      {defaultsNotice === undefined ? null : <div className="dsl-note dsl-note--info" role="status">{defaultsNotice}</div>}
      {pendingDefaults === 0
        ? null
        : (
          <div className="dsl-note dsl-note--info">
            <div>
              <strong>{pendingLabel}</strong>
            </div>
          </div>
        )}

      {models.length === 0
        ? (
          <div className="dsl-empty">
            <span className="dsl-empty-title">{t('modelsEmptyTitle')}</span>
            <span className="dsl-empty-hint">{t('modelsEmpty')}</span>
            <div className="dsl-row">
              <ActionButton small primary disabled={disabled} onClick={addBlank}>{t('addModel')}</ActionButton>
              <ActionButton small outline disabled={disabled || busy} onClick={() => { void discover() }}>
                {t('discoveryFetch')}
              </ActionButton>
            </div>
          </div>
        )
        : visible.length === 0
          ? <div className="dsl-note">{t('modelsFilteredEmpty')}</div>
          : (
            <div className="dsl-model-list" aria-labelledby={headingId}>
              {visible.map(({ model, index }) => {
                const capabilities = capabilitiesOf(model)
                const recommendation = recommendations[index]
                const pending = recommendation !== undefined && recommendation.fields.length > 0
                const recommendedEffort = (declaredList[index]?.capabilities as ModelCapabilities | undefined)?.effort
                const matched = recommendation?.matched === true
                return (
                  <div key={index} className="dsl-model-row" data-selected={selected === index}>
                    <button
                      type="button"
                      className="dsl-model"
                      aria-expanded={selected === index}
                      onClick={() => { setSelected(selected === index ? undefined : index) }}
                    >
                      <span className="dsl-model-main">
                        <span className="dsl-model-id">{modelLabel(model, t)}</span>
                        {model.name === undefined || model.name.trim().length === 0
                          ? null
                          : <span className="dsl-model-name">{model.name}</span>}
                      </span>
                      <span className="dsl-model-facts">
                        {model.contextWindow === undefined ? null : <Chip>{compactTokens(model.contextWindow)}</Chip>}
                        {(capabilities.effort ?? []).length === 0
                          ? null
                          : <Chip on>{t('reasoningCount', { count: String(capabilities.effort?.length ?? 0) })}</Chip>}
                        {capabilities.tools === false ? <Chip>{t('toolsOff')}</Chip> : null}
                        {(capabilities.effort ?? []).length === 0 && recommendedEffort === undefined
                          ? <Chip>{t('effortUnsetShort')}</Chip>
                          : null}
                      </span>
                      <span className="dsl-chevron" aria-hidden="true">{selected === index ? '−' : '›'}</span>
                    </button>
                    {pending || matched
                      ? (
                        <div className="dsl-model-actions">
                          {pending
                            ? (
                              <ActionButton
                                small
                                outline
                                disabled={disabled}
                                ariaLabel={`${t('useRecommended')}: ${modelLabel(model, t)}`}
                                onClick={() => { applyRecommended(index) }}
                              >
                                {t('useRecommended')}
                              </ActionButton>
                            )
                            : <Chip tone="success">{t('recommendedApplied')}</Chip>}
                        </div>
                      )
                      : null}
                  </div>
                )
              })}
            </div>
          )}

      {discovered === undefined
        ? null
        : (
          <section className="dsl-discovery" aria-busy={busy}>
            <div className="dsl-card-head">
              <div>
                <strong className="dsl-section-title">{t('discoveryFound', { count: String(discovered.length) })}</strong>
                <p className="dsl-card-sub">{t('discoveryHint')}</p>
              </div>
              <div className="dsl-row">
                {candidates.length === 0
                  ? null
                  : (
                    <ActionButton
                      small
                      primary
                      disabled={disabled || busy}
                      onClick={() => { write([...models, ...candidates]) }}
                    >
                      {t('discoveryAddAll')}
                    </ActionButton>
                  )}
                <ActionButton small quiet onClick={() => { setDiscovered(undefined); setMessage(undefined) }}>
                  {t('close')}
                </ActionButton>
              </div>
            </div>
            {message === undefined ? null : (
              <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'dsl-error' : 'dsl-hint'}>
                {message.text}
              </p>
            )}
            {candidates.length === 0
              ? <p className="dsl-hint" role="status">{t('discoveryAllAdded')}</p>
              : (
                <div className="dsl-candidates">
                  {candidates.map((candidate, position) => (
                    <div key={`${candidate.id}:${String(position)}`} className="dsl-candidate">
                      <span className="dsl-candidate-id">{candidate.id}</span>
                      {candidate.contextWindow === undefined
                        ? null
                        : <span className="dsl-candidate-meta">{compactTokens(candidate.contextWindow)}</span>}
                      <ActionButton small outline disabled={disabled || busy} onClick={() => { add(candidate) }}>
                        {t('discoveryAdd')}
                      </ActionButton>
                    </div>
                  ))}
                </div>
              )}
          </section>
        )}

      {message !== undefined && discovered === undefined
        ? <p role={message.kind === 'error' ? 'alert' : 'status'} className={message.kind === 'error' ? 'dsl-error' : 'dsl-hint'}>{message.text}</p>
        : null}

      <div ref={detailRef}>
        {selectedModel === undefined
          ? null
          : (
            <ModelDetail
              model={selectedModel}
              models={models}
              index={selected ?? 0}
              protocol={protocol}
              declared={selectedDeclared}
              recommendation={selectedRecommendation}
              t={t}
              disabled={disabled}
              onPatch={(patch) => { patchModel(selected ?? 0, patch) }}
              onApplyRecommended={() => { applyRecommended(selected ?? 0) }}
              onRemove={() => { remove(selected ?? 0) }}
              onClose={() => { setSelected(undefined) }}
            />
          )}
      </div>
    </div>
  )
}

/** One selected model's full editor. */
function ModelDetail(props: {
  readonly model: ClientModel
  readonly models: readonly ClientModel[]
  readonly index: number
  readonly protocol: InterfaceType | undefined
  readonly declared: DeclaredModelDefault | undefined
  readonly recommendation: ModelDefaultApplication | undefined
  readonly t: ServiceLiteTranslate
  readonly disabled: boolean
  readonly onPatch: (patch: ModelPatch) => void
  readonly onApplyRecommended: () => void
  readonly onRemove: () => void
  readonly onClose: () => void
}): ReactNode {
  const { model, t, disabled, declared, recommendation } = props
  const capabilities = capabilitiesOf(model)
  const recommendedCapabilities = (declared?.capabilities ?? {}) as ModelCapabilities
  const recommendedEffort = recommendedCapabilities.effort
  const duplicate = model.id.length > 0
    && props.models.some((other, position) => position !== props.index && other.id === model.id)
  const idError = model.id.length === 0
    ? t('modelIdRequired')
    : duplicate ? t('modelDuplicate', { model: model.id }) : undefined
  const setCapabilities = (patch: CapabilitiesPatch): void => {
    const next = applyPatch(capabilities, patch)
    for (const key of ['modalities', 'effort', 'thinking'] as const) {
      if (next[key] !== undefined && next[key]?.length === 0) delete next[key]
    }
    props.onPatch({ capabilities: next })
  }
  const summary = declared === undefined ? [] : recommendationItems(declared, t)
  const pendingRecommended = recommendation?.matched === true && recommendation.fields.length > 0
  return (
    <section className="dsl-editor" aria-label={t('editModel')}>
      <div className="dsl-editor-head">
        <div className="dsl-editor-title">
          <strong className="dsl-editor-id">{modelLabel(model, t)}</strong>
          <span className="dsl-hint">{t('editModel')}</span>
        </div>
        <div className="dsl-row">
          <ActionButton small quiet disabled={disabled} onClick={props.onClose}>{t('close')}</ActionButton>
          <ActionButton small danger disabled={disabled} onClick={props.onRemove}>{t('removeModel')}</ActionButton>
        </div>
      </div>

      <div className="dsl-grid">
        <Field label={t('modelId')} error={idError}>
          <TextInput
            value={model.id}
            placeholder={t('modelIdPlaceholder')}
            disabled={disabled}
            onChange={(value) => { props.onPatch({ id: value }) }}
          />
        </Field>
        <Field label={t('modelName')}>
          <TextInput
            value={model.name ?? ''}
            disabled={disabled}
            onChange={(value) => { props.onPatch({ name: value === '' ? undefined : value }) }}
          />
        </Field>
        <IntegerField
          label={t('contextWindow')}
          value={model.contextWindow}
          hint={t('modelBudgetHint')}
          disabled={disabled}
          onChange={(value) => { props.onPatch({ contextWindow: value }) }}
        />
        <IntegerField
          label={t('maxTokens')}
          value={model.maxTokens}
          disabled={disabled}
          onChange={(value) => { props.onPatch({ maxTokens: value }) }}
        />
      </div>

      {declared === undefined
        ? null
        : (
          <div className="dsl-recommendation">
            <div className="dsl-recommendation-head">
              <div className="dsl-recommendation-copy">
                <strong className="dsl-recommendation-title">{t('recommendedConfig')}</strong>
                {declared.note === undefined ? null : <span className="dsl-hint">{declared.note}</span>}
              </div>
              {pendingRecommended
                ? (
                  <ActionButton small outline disabled={disabled} onClick={props.onApplyRecommended}>
                    {t('useRecommended')}
                  </ActionButton>
                )
                : <Chip tone="success">{t('recommendedApplied')}</Chip>}
            </div>
            {summary.length === 0
              ? null
              : (
                <div className="dsl-recommendation-items">
                  {summary.map(item => (
                    <span key={item} className="dsl-recommendation-item">{item}</span>
                  ))}
                </div>
              )}
          </div>
        )}

      <div className="dsl-cap">
        <div className="dsl-cap-head">
          <strong className="dsl-cap-title">{t('capabilities')}</strong>
        </div>

        <div className="dsl-cap-field">
          <div className="dsl-cap-row">
            <span className="dsl-cap-label">{t('modalities')}</span>
            <div className="dsl-cap-options">
              {MODALITIES.map((modality: Modality) => (
                <ChoiceChip
                  key={modality}
                  label={t(modality === 'text' ? 'modalityText' : modality === 'image' ? 'modalityImage' : 'modalityVideo')}
                  selected={(capabilities.modalities ?? []).includes(modality)}
                  disabled={disabled}
                  onToggle={() => { setCapabilities({ modalities: toggleListValue(capabilities.modalities, modality, MODALITIES) }) }}
                />
              ))}
            </div>
          </div>
        </div>

        <div className="dsl-cap-field">
          <div className="dsl-cap-row">
            <span className="dsl-cap-label">{t('effort')}</span>
            <div className="dsl-cap-options">
              {EFFORT_LEVELS.map((level: EffortLevel) => (
                <ChoiceChip
                  key={level}
                  label={t(EFFORT_LABEL[level])}
                  selected={(capabilities.effort ?? []).includes(level)}
                  disabled={disabled}
                  title={level}
                  onToggle={() => { setCapabilities({ effort: toggleListValue(capabilities.effort, level, EFFORT_LEVELS) }) }}
                />
              ))}
            </div>
          </div>
          <span className="dsl-cap-hint">{t('effortHint')}</span>
          {(capabilities.effort ?? []).length === 0
            ? (
              <span className="dsl-hint">
                {recommendedEffort === undefined
                  ? t('effortEmptyHint')
                  : t('effortRecommendation', { levels: recommendedEffort.map(level => t(EFFORT_LABEL[level])).join(' / ') })}
              </span>
            )
            : null}
        </div>

        <div className="dsl-cap-field">
          <div className="dsl-cap-row">
            <span className="dsl-cap-label">{t('thinking')}</span>
            <div className="dsl-cap-options">
              {THINKING_MODES.map((mode: ThinkingMode) => (
                <ChoiceChip
                  key={mode}
                  label={t(THINKING_LABEL[mode])}
                  selected={(capabilities.thinking ?? []).includes(mode)}
                  disabled={disabled}
                  onToggle={() => { setCapabilities({ thinking: toggleListValue(capabilities.thinking, mode, THINKING_MODES) }) }}
                />
              ))}
            </div>
          </div>
          <span className="dsl-cap-hint">{t('thinkingHint')}</span>
        </div>

        <div className="dsl-cap-field">
          <div className="dsl-cap-row">
            <span className="dsl-cap-label">{t('thinkingStyle')}</span>
            <div className="dsl-cap-options">
              <select
                className="dsl-select dsl-cap-select"
                aria-label={t('thinkingStyle')}
                value={capabilities.thinkingStyle ?? ''}
                disabled={disabled}
                onChange={(event) => {
                  const value = event.target.value
                  setCapabilities({ thinkingStyle: value === '' ? undefined : (value as ThinkingStyle) })
                }}
              >
                <option value="">{t('thinkingStyleDefault')}</option>
                {THINKING_STYLES.map(style => (
                  <option key={style} value={style}>{t(THINKING_STYLE_LABEL[style])}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <div className="dsl-cap-toggles">
          <Toggle
            label={t('reasoningContent')}
            checked={capabilities.reasoningContent === true}
            disabled={disabled}
            onChange={(checked) => { setCapabilities({ reasoningContent: checked ? true : undefined }) }}
          />
          <Toggle
            label={t('tools')}
            checked={capabilities.tools !== false}
            disabled={disabled}
            onChange={(checked) => { setCapabilities({ tools: checked ? undefined : false }) }}
          />
          {props.protocol === 'openai-responses'
            ? (
              <Toggle
                label={t('responsesEncryptedReplay')}
                checked={capabilities.responsesEncryptedReplay === true}
                disabled={disabled}
                onChange={(checked) => { setCapabilities({ responsesEncryptedReplay: checked ? true : undefined }) }}
              />
            )
            : null}
        </div>
      </div>
    </section>
  )
}
