import { describe, expect, it } from 'vitest'
import {
  buildDuckDuckGoSearchUrl,
  currentInfoSearchQuery,
  parseDuckDuckGoResults
} from '../src/main/services/web-search'
import { selectAutomaticWebResearchModel } from '../src/main/services/web-research-model'
import { IPC_SCHEMAS } from '../src/main/ipc/schemas'

describe('web search', () => {
  it('detects explicit requests for current information without searching ordinary prompts', () => {
    expect(currentInfoSearchQuery('What is the latest version of Node.js?')).toBe(
      'What is the latest version of Node.js?'
    )
    expect(currentInfoSearchQuery('Search online for recent news about Ollama')).toBe(
      'Search online for recent news about Ollama'
    )
    expect(currentInfoSearchQuery('Explain how a closure works')).toBeNull()
    expect(
      currentInfoSearchQuery("What's the fastest car in 2026?", new Date(2026, 11, 19))
    ).toBe("What's the fastest car in 2026?")
    expect(
      currentInfoSearchQuery('What happened in 1999?', new Date(2026, 11, 19))
    ).toBeNull()
  })

  it('filters freshness searches to recent results and includes the current year', () => {
    const url = buildDuckDuckGoSearchUrl(
      'What is the latest Node.js LTS version?',
      new Date(2026, 11, 18)
    )
    expect(url.searchParams.get('q')).toBe('What is the latest Node.js LTS version? 2026')
    expect(url.searchParams.get('df')).toBe('y')

    const currentYearQuestion = buildDuckDuckGoSearchUrl(
      "What's the fastest car in 2026?",
      new Date(2026, 11, 19)
    )
    expect(currentYearQuestion.searchParams.get('q')).toBe(
      "What's the fastest car in 2026? 2026"
    )
    expect(currentYearQuestion.searchParams.get('df')).toBe('y')

    const forcedSearch = buildDuckDuckGoSearchUrl(
      'Who is the current CEO?',
      new Date(2026, 11, 19),
      true
    )
    expect(forcedSearch.searchParams.get('q')).toBe('Who is the current CEO? 2026')
    expect(forcedSearch.searchParams.get('df')).toBe('y')

    const historicalUrl = buildDuckDuckGoSearchUrl(
      'Search online for the Node.js 20 release date',
      new Date(2026, 11, 18)
    )
    expect(historicalUrl.searchParams.get('q')).toBe(
      'Search online for the Node.js 20 release date'
    )
    expect(historicalUrl.searchParams.has('df')).toBe(false)
  })

  it('accepts a configured web research model in settings updates', () => {
    expect(
      IPC_SCHEMAS['settings:update'].safeParse({
        webResearchConfigId: '00000000-0000-4000-8000-000000000001',
        webResearchModelId: 'nvidia/nemotron'
      }).success
    ).toBe(true)
    expect(
      IPC_SCHEMAS['settings:update'].safeParse({
        webResearchConfigId: 'not-a-provider-id',
        webResearchModelId: 'nvidia/nemotron'
      }).success
    ).toBe(false)
  })

  it('prefers an enabled local Nemotron model for automatic web research', () => {
    const models: Parameters<typeof selectAutomaticWebResearchModel>[0] = [
      {
        configId: 'cloud',
        modelId: 'nvidia/nemotron-cloud',
        displayName: 'Nemotron Cloud',
        type: 'chat',
        hidden: false,
        providerEnabled: true,
        locality: 'cloud'
      },
      {
        configId: 'local-disabled',
        modelId: 'nemotron-disabled',
        displayName: 'Nemotron Disabled',
        type: 'chat',
        hidden: false,
        providerEnabled: false,
        locality: 'local'
      },
      {
        configId: 'local',
        modelId: 'nemotron-local',
        displayName: 'Nemotron Local',
        type: 'chat',
        hidden: false,
        providerEnabled: true,
        locality: 'local'
      }
    ]

    expect(selectAutomaticWebResearchModel(models)?.configId).toBe('local')
    expect(selectAutomaticWebResearchModel(models.slice(0, 2))?.configId).toBe('cloud')
  })

  it('parses and limits DuckDuckGo results, including redirect URLs and HTML entities', () => {
    const html = `
      <div class="result">
        <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fdocs%3Fa%3D1%26b%3D2">
          Docs &amp; Guides
        </a>
        <a class="result__snippet">Current &lt;stable&gt; release.</a>
      </div>
      <div class="result">
        <a class="result__a" href="https://example.org/release">Release notes</a>
        <a class="result__snippet">New features.</a>
      </div>
    `

    expect(parseDuckDuckGoResults(html)).toEqual([
      {
        title: 'Docs & Guides',
        url: 'https://example.com/docs?a=1&b=2',
        snippet: 'Current <stable> release.'
      },
      {
        title: 'Release notes',
        url: 'https://example.org/release',
        snippet: 'New features.'
      }
    ])
  })
})
