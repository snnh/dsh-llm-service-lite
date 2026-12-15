/**
 * The provider page as the Plugins page renders it: the collapsed summary line
 * and the editable page body.
 *
 * Server rendering keeps the test away from a browser: `SettingsForm` is
 * replaced with a pass-through because the real primitive loads a CSS module,
 * while every other client primitive import in the component graph is type-only.
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

vi.mock('@deepseek-ai/dsh-client-ui-primitives', () => ({
  SettingsForm: (props: { readonly children?: unknown }) => props.children,
}))

import { ServiceLitePage, type ServiceLitePageProps } from '../src/client/ServiceLitePage.tsx'
import { ensurePageStyle } from '../src/client/ui.tsx'
import type { ClientConfig, ServiceLitePageSnapshot } from '../src/client/types.ts'

/** A ready page snapshot with the given overrides. */
function pageState(overrides: Partial<ServiceLitePageSnapshot> = {}): ServiceLitePageSnapshot {
  const draft = overrides.draft ?? { providers: {} }
  return {
    available: true,
    writable: true,
    dirty: false,
    invalid: false,
    saving: false,
    failed: false,
    draft,
    problems: [],
    conflicted: false,
    removableRoutes: Object.keys(draft.providers),
    ...overrides,
  }
}

/** The one dictionary entry the summary assertion reads; every other key renders as itself. */
function translate(key: string, params?: Record<string, unknown>): string {
  switch (key) {
    case 'summary': return `${String(params?.['providers'] ?? 0)}, ${String(params?.['models'] ?? 0)}`
    case 'summaryProviderMany': return `${String(params?.['count'] ?? 0)} providers`
    case 'summaryModelMany': return `${String(params?.['count'] ?? 0)} models`
    case 'summaryProviderOne': return '1 provider'
    case 'summaryModelOne': return '1 model'
    case 'summaryNoModels': return `${String(params?.['providers'] ?? 0)}, no models declared yet`
    default: return key
  }
}

/** Props the Plugins page would inject, with the page snapshot bound as the hook. */
function pageProps(state: ServiceLitePageSnapshot, view: 'summary' | 'page'): ServiceLitePageProps {
  return {
    view,
    t: translate,
    useServiceLitePage: selector => selector(state),
    edit: () => {},
    save: () => {},
    discard: () => {},
    storeKey: async () => undefined,
    discover: async () => ({ kind: 'found', models: [] }),
    // The renderer's standard kit: a page this plugin declares receives these
    // from the mount, and the summary and page need neither.
    useDocumentPortal: () => props => createElement('div', null, props.children),
    useDocumentViewport: () => ({ width: 1024, height: 768 }),
  }
}

/** Render the page through the mocked `SettingsForm` frame. */
function render(state: ServiceLitePageSnapshot, view: 'summary' | 'page'): string {
  return renderToStaticMarkup(<ServiceLitePage {...pageProps(state, view)} />)
}

describe('ServiceLitePage', () => {
  it('summarizes the configured provider and model totals for two providers and three models', () => {
    const config: ClientConfig = {
      providers: {
        alpha: { models: [{ id: 'alpha-chat' }, { id: 'alpha-reasoner' }] },
        beta: { models: [{ id: 'beta-chat' }] },
      },
    }
    const html = render(pageState({ draft: config }), 'summary')
    expect(html).toContain('2 providers')
    expect(html).toContain('3 models')
  })

  it('renders each provider route, its display name, and the add-provider control', () => {
    const config: ClientConfig = {
      providers: {
        'alpha-route': {
          displayName: 'Alpha Gateway',
          interfaceType: 'openai-chat-completions',
          baseURL: 'https://alpha.example.com/v1',
          models: [{ id: 'alpha-chat' }],
        },
      },
    }
    const html = render(pageState({ draft: config }), 'page')
    expect(html).toContain('alpha-route')
    expect(html).toContain('Alpha Gateway')
    expect(html).toContain('addProvider')
    expect(html).toContain('providersTitle')
  })

  it('renders every provider card without repeating the stylesheet per card', () => {
    // The sheet is ~15 kB of rules and is inserted into the document once during
    // commit, so a page with many cards does not emit or parse a copy per card.
    const config: ClientConfig = {
      providers: {
        alpha: { interfaceType: 'openai-chat-completions', models: [{ id: 'a' }] },
        beta: { interfaceType: 'openai-chat-completions', models: [{ id: 'b' }] },
        gamma: { interfaceType: 'openai-chat-completions', models: [{ id: 'c' }] },
      },
    }
    const html = render(pageState({ draft: config }), 'page')
    expect(html).toContain('alpha')
    expect(html).toContain('beta')
    expect(html).toContain('gamma')
    expect(html).not.toContain('<style')
  })

  it('inserts the shared stylesheet once per document', () => {
    const appended: { textContent: string; setAttribute: (name: string, value: string) => void }[] = []
    const doc = {
      querySelector: () => appended[0] ?? null,
      createElement: () => ({
        textContent: '',
        setAttribute: (_name: string, _value: string) => {},
      }),
      head: {
        appendChild: (node: { textContent: string; setAttribute: (name: string, value: string) => void }) => {
          appended.push(node)
        },
      },
    } as unknown as Document
    ensurePageStyle(doc)
    ensurePageStyle(doc)
    expect(appended).toHaveLength(1)
    expect(appended[0]?.textContent).toContain('.dsl-root')
  })

  it('lists a validation problem with its path and message before a save', () => {
    const html = render(pageState({
      invalid: true,
      draft: { providers: { alpha: {} } },
      problems: [{ path: 'providers.alpha.interfaceType', key: 'protocolRequired' }],
    }), 'page')
    expect(html).toContain('problemsTitle')
    expect(html).toContain('providers.alpha.interfaceType')
    expect(html).toContain('protocolRequired')
  })
})
