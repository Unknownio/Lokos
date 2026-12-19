import { describe, expect, it } from 'vitest'
import type { HttpClient, HttpResponse } from '../src/main/net/http'
import {
  buildDuckDuckGoSearchUrl,
  buildWebSearchQueries,
  currentInfoSearchQuery,
  parseDuckDuckGoResults,
  searchWeb
} from '../src/main/services/web-search'
import { selectAutomaticWebResearchModel } from '../src/main/services/web-research-model'
import { IPC_SCHEMAS } from '../src/main/ipc/schemas'

function mockResponse(body: string, contentType = 'text/html'): HttpResponse {
  const bytes = new TextEncoder().encode(body)
  return {
    status: 200,
    headers: new Headers({ 'content-type': contentType }),
    addressClass: 'public',
    text: async () => body,
    json: async <T,>() => JSON.parse(body) as T,
    async *chunks() {
      yield bytes
    }
  }
}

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
    expect(currentYearQuestion.searchParams.get('q')).toBe("What's the fastest car in 2026?")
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

  it('creates focused query variants without dropping the original meaning', () => {
    expect(buildWebSearchQueries("What's the fastest car in 2026?", new Date(2026, 11, 19))).toEqual([
      "What's the fastest car in 2026",
      'fastest car 2026',
      'fastest car 2026 official'
    ])
    expect(
      buildWebSearchQueries(
        'Search online for recent news about Ollama',
        new Date(2026, 11, 19)
      )
    ).toEqual([
      'recent news about Ollama 2026',
      'recent news Ollama 2026',
      'recent news Ollama official 2026'
    ])
    expect(buildWebSearchQueries('Search online')).toEqual(['Search online'])
  })

  it('merges multi-query results and adds fetched source text and publication dates', async () => {
    const calls: string[] = []
    const http: Pick<HttpClient, 'request'> = {
      async request(request) {
        calls.push(request.url)
        if (request.url.includes('html.duckduckgo.com')) {
          const query = new URL(request.url).searchParams.get('q') ?? ''
          const key = query.endsWith(' official')
            ? 'official'
            : query.startsWith('fastest car')
              ? 'keywords'
              : 'natural'
          return mockResponse(`
            <div class="result">
              <a class="result__a" href="https://example.com/${key}">Source ${key}</a>
              <a class="result__snippet">Search engine summary.</a>
            </div>
          `)
        }
        return mockResponse(`
          <html>
            <head>
              <title>Primary source</title>
              <meta property="article:published_time" content="2026-12-19">
              <script>Ignore this unrelated page script.</script>
            </head>
            <body>
              <nav>Ignore navigation.</nav>
              <article><p>The independently verified result is 300 km/h.</p></article>
            </body>
          </html>
        `)
      }
    }

    const context = await searchWeb(http, "What's the fastest car in 2026?")

    expect(calls.filter((url) => url.includes('html.duckduckgo.com'))).toHaveLength(3)
    expect(calls.filter((url) => url.startsWith('https://example.com/'))).toHaveLength(3)
    expect(context).toContain('The independently verified result is 300 km/h.')
    expect(context).toContain('Published/updated: 2026-12-19')
    expect(context).not.toContain('Ignore this unrelated page script.')
    expect(context).not.toContain('Ignore navigation.')
    expect(context).toContain('URL: https://example.com/official')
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
