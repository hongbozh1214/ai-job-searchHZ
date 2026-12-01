import { decodeHtmlEntities, robotsCheckPyGate, UA, type GuardedFetchDeps as Deps, type ListedPosting, type NormalizedJob, type RegistryEntry } from './helpers.js'

const sites = new Map([
  ['neste', 'https://jobs.neste.com/search/'],
  ['kemira', 'https://careers.kemira.com/search/?createNewAlert=false&locationsearch=&q='],
])
const idPattern = /^[1-9]\d{0,19}$/
const maxBytes = 2 * 1024 * 1024
const maxPages = 2
type Coverage = { status: string; reason: string; requests: number; retry_after: string | null }
type Listing = { jobs: NormalizedJob[]; page: number; pages: number; first: number; last: number; total: number; next: string | null; invalid: boolean }
const plain = (text: string) => decodeHtmlEntities(text).replace(/\s+/g, ' ').trim()

function board(entry: RegistryEntry): string {
  const url = sites.get(entry.ats_id)
  if (!url || entry.name.trim().toLowerCase() !== entry.ats_id || entry.careers_url !== url) throw Error('successfactors_board_unverified')
  return url
}

function jobLink(href: string, base: string) {
  const url = new URL(href, base)
  const id = /^\/job\/[^/]+\/([1-9]\d{0,19})\/$/.exec(url.pathname)?.[1]
  return url.origin === new URL(base).origin && !url.search && !url.hash && !url.username && !url.password && id
    ? { url: url.href, id } : null
}

export async function parseSuccessFactorsList(html: string, company: string, url: string): Promise<Listing> {
  let label: RegExpMatchArray | null = null, row: { links: Map<string, string>; location: string } | null = null
  let tables = 0, invalid = false
  let activeTitle: ((text: string) => void) | undefined
  const jobs: NormalizedJob[] = [], pages = new Map<number, Set<string>>()
  await new HTMLRewriter()
    .on('table#searchresults', { element(e) {
      tables++
      label = e.getAttribute('aria-label')?.match(/\bPage (\d+) of (\d+), Results (\d+) to (\d+) of (\d+)\s*$/i) ?? null
    } })
    .on('table#searchresults tbody tr.data-row', { element(e) {
      const current = row = { links: new Map(), location: '' }
      e.onEndTag(() => {
        row = null
        if (current.links.size !== 1) { invalid = true; return }
        const [href, title] = [...current.links][0]
        const link = jobLink(href, url)
        if (!link || !title) { invalid = true; return }
        const job: NormalizedJob & { needs_detail: boolean } = { ...link, company, title, location: plain(current.location) || null, date: null, source_ats: 'successfactors', needs_detail: true }
        jobs.push(job)
      })
    } })
    .on('table#searchresults tr.data-row a.jobTitle-link[href]', { element(e) {
      const current = row, href = decodeHtmlEntities(e.getAttribute('href') ?? '')
      if (!current || !href) return
      let title = ''
      e.onEndTag(() => {
        activeTitle = undefined
        const value = plain(title), prior = current.links.get(href)
        if (prior !== undefined && prior !== value) invalid = true
        current.links.set(href, value)
      })
      // Text is captured by the matching selector below into the active anchor.
      activeTitle = (text: string) => { title += text }
    }, text(t) { activeTitle?.(t.text) } })
    .on('table#searchresults tr.data-row td.colLocation span.jobLocation', { text(t) { if (row) row.location += t.text } })
    .on('a[title][href]', { element(e) {
      const index = /^Page ([1-9]\d*)$/.exec(e.getAttribute('title') ?? '')?.[1]
      if (!index) return
      const key = Number(index), links = pages.get(key) ?? new Set<string>()
      links.add(decodeHtmlEntities(e.getAttribute('href')!)); pages.set(key, links)
    } })
    .transform(new Response(html)).text()
  const counts = label as RegExpMatchArray | null
  if (!counts || tables !== 1) throw Error('successfactors_list_structure_unconfirmed')
  const [page, lastPage, first, last, total] = counts.slice(1).map(Number)
  if (![page, lastPage, first, last, total].every(Number.isSafeInteger) || page < 1 || page > lastPage || first < 1 || last < first || last > total) throw Error('successfactors_list_range_unconfirmed')
  const hrefs = pages.get(page + 1), base = new URL(url)
  const candidate = hrefs?.size === 1 ? new URL([...hrefs][0], url) : null
  const next = candidate && candidate.origin === base.origin && candidate.pathname === base.pathname && !candidate.username && !candidate.password && !candidate.hash && [...candidate.searchParams.keys()].every(key => ['q', 'sortColumn', 'sortDirection', 'startrow'].includes(key)) && candidate.searchParams.getAll('startrow').length === 1 && candidate.searchParams.get('startrow') === String(last) && (candidate.searchParams.get('q') ?? '') === (base.searchParams.get('q') ?? '') ? candidate.href : null
  return { jobs, page, pages: lastPage, first, last, total, next, invalid: invalid || jobs.length !== last - first + 1 }
}

export async function parseSuccessFactorsDetail(html: string, listed: NormalizedJob) {
  let title = '', text = '', employer = '', dateRaw = ''
  const canonicals: string[] = []
  const item = '[itemscope][itemtype$="schema.org/JobPosting"]'
  const description = item + ' [itemprop="description"]'
  const clean = await new HTMLRewriter().on('script,style,noscript,[hidden],[aria-hidden="true"]', { element(e) { e.remove() } }).transform(new Response(html)).text()
  let descriptions = 0
  await new HTMLRewriter()
    .on('head link[rel~="canonical"]', { element(e) { canonicals.push(decodeHtmlEntities(e.getAttribute('href') ?? '')) } })
    .on(`${item} [itemprop="title"]`, { text(t) { title += t.text } })
    .on(`${item} meta[itemprop="hiringOrganization"]`, { element(e) { employer = e.getAttribute('content') ?? '' } })
    .on(`${item} meta[itemprop="datePosted"]`, { element(e) { dateRaw = e.getAttribute('content') ?? '' } })
    .on(description, { element() { descriptions++ }, text(t) { text += t.text } })
    .on(['p', 'li', 'br', 'h2', 'h3', 'h4'].map(tag => `${description} ${tag}`).join(', '), { element(e) { text += '\n'; if (e.tagName !== 'br') e.onEndTag(() => { text += '\n' }) } })
    .transform(new Response(clean)).text()
  if (canonicals.length !== 1 || canonicals[0] !== listed.url || jobLink(listed.url, listed.url)?.id !== listed.id || plain(title) !== listed.title || plain(employer).toLowerCase() !== listed.company.toLowerCase()) throw Error('successfactors_detail_identity_unconfirmed')
  const body = text.split('\n').map(plain).filter(Boolean).join('\n')
  if (descriptions !== 1 || !body) throw Error('successfactors_description_missing')
  const stamp = /^(?:\w{3} \w{3} \d{1,2} \d{2}:\d{2}:\d{2} UTC \d{4}|\d{4}-\d{2}-\d{2})$/.test(dateRaw) ? Date.parse(dateRaw) : NaN
  const date = Number.isFinite(stamp) ? new Date(stamp).toISOString().slice(0, 10) : null
  const validDate = date && (/^\d/.test(dateRaw) ? date === dateRaw : Number(date.slice(-2)) === Number(dateRaw.split(' ')[2])) ? date : null
  return { ...listed, canonical_url: listed.url, description: body, description_format: 'text', needs_detail: false,
    detail_coverage: 'original_jobposting_description_read', date: validDate,
    date_source: validDate ? 'datePosted' : null, observed_at: new Date().toISOString() }
}

async function read(url: string, deps: Deps): Promise<{ html: string } | Coverage> {
  const failure = (status: string, reason: string, requests: number, retry_after: string | null = null) => ({ status, reason, requests, retry_after })
  try {
    if (await (deps.gate ?? (u => robotsCheckPyGate(u, undefined, undefined, true)))(url) !== true) return failure('unknown', 'robots_permission_unconfirmed', 0)
  } catch { return failure('unknown', 'robots_permission_unconfirmed', 0) }
  try {
    const response = await (deps.fetchImpl ?? fetch)(url, { method: 'GET', headers: { 'User-Agent': UA, Accept: 'text/html' }, redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(15000) })
    if (response.status !== 200 || (response.url && response.url !== url)) {
      await response.body?.cancel()
      return failure(response.status === 429 ? 'rate_limited' : [401, 403].includes(response.status) ? 'blocked' : 'unknown', response.status === 200 ? 'response_url_unconfirmed' : `http_${response.status}`, 1, response.headers.get('retry-after'))
    }
    if (!/\btext\/html\b/i.test(response.headers.get('content-type') ?? '') || !response.body) { await response.body?.cancel(); return failure('parse_failed', 'response_not_html', 1) }
    const reader = response.body.getReader(), decoder = new TextDecoder()
    let bytes = 0, html = ''
    while (true) {
      const part = await reader.read()
      if (part.done) break
      bytes += part.value.byteLength
      if (bytes > maxBytes) { await reader.cancel(); return failure('unknown', 'body_budget_exhausted', 1) }
      html += decoder.decode(part.value, { stream: true })
    }
    html += decoder.decode()
    return /<title[^>]*>[^<]*(?:captcha|access denied|just a moment|forbidden)/i.test(html) ? failure('blocked', 'challenge', 1) : { html }
  } catch { return failure('unknown', 'request_or_body_read_failed', 1) }
}

export async function fetchSuccessFactorsList(entry: RegistryEntry, deps: Deps = {}, selectedId?: string) {
  let url = board(entry), requests = 0, total: number | null = null
  let previousLast = 0
  const jobs = new Map<string, NormalizedJob>()
  const result = (status: string, reason: string, retry_after: string | null = null) => ({ jobs: [...jobs.values()], coverage: { status, reason, requests, retry_after, scope: 'bounded_public_search_pages', total_jobs: total } })
  for (let index = 1; index <= maxPages; index++) {
    const page = await read(url, deps)
    if (!('html' in page)) { requests += page.requests; return result(page.status, page.reason, page.retry_after) }
    requests++
    let listing: Listing
    try { listing = await parseSuccessFactorsList(page.html, entry.name, url) }
    catch (error) { return result('parse_failed', error instanceof Error ? error.message : 'successfactors_list_parse_failed') }
    if (listing.page !== index || listing.first !== previousLast + 1 || (total !== null && total !== listing.total) || listing.jobs.some(job => jobs.has(job.id!))) return result('partial', 'page_mismatch_or_repeated_jobs')
    if (new Set(listing.jobs.map(job => job.id)).size !== listing.jobs.length) return result('parse_failed', 'duplicate_identity_in_page')
    total = listing.total
    previousLast = listing.last
    for (const job of listing.jobs) jobs.set(job.id!, job)
    if (listing.invalid) return result(jobs.size === 0 ? 'parse_failed' : 'partial', 'list_rows_incomplete')
    if (selectedId && jobs.has(selectedId)) return result('partial', 'selected_id_located')
    if (listing.page === listing.pages) return result('partial', 'public_search_pages_read')
    if (index === maxPages || !listing.next) return result('partial', index === maxPages ? 'page_budget_exhausted' : 'next_page_unconfirmed')
    url = listing.next
  }
  return result('partial', 'page_budget_exhausted')
}

export async function fetchSuccessFactorsDetail(entry: RegistryEntry, id: string, deps: Deps = {}, listed?: ListedPosting) {
  if (!idPattern.test(id)) throw Error('successfactors_id_invalid')
  if (listed) {
    const base = board(entry)
    const link = jobLink(listed.url, base)
    const title = listed.title.replace(/\s+/g, ' ').trim()
    if (!link || link.url !== listed.url || link.id !== id || !title || /[?#\\]|%(?:2e|2f|5c)/i.test(listed.url)) {
      throw Error('successfactors_list_identity_unconfirmed')
    }
    const selected: NormalizedJob = { ...link, title, company: entry.name, location: null, date: null, source_ats: 'successfactors' }
    return { ...await readDetail(selected, deps), list_reused: true,
      coverage: { status: 'partial', reason: 'same_run_list_link_reused', scope: 'one_selected_detail', requests: 1, retry_after: null, total_jobs: null } }
  }
  const scan = await fetchSuccessFactorsList(entry, deps, id)
  const selected = scan.jobs.find(job => job.id === id)
  if (!selected || scan.coverage.reason !== 'selected_id_located') throw Error(`successfactors_detail_unconfirmed [${scan.coverage.status}:${scan.coverage.reason}]`)
  return { ...await readDetail(selected, deps), coverage: { ...scan.coverage, requests: scan.coverage.requests + 1 } }
}

async function readDetail(selected: NormalizedJob, deps: Deps) {
  const page = await read(selected.url, deps)
  if (!('html' in page)) throw Error(`successfactors_detail_unconfirmed [${page.status}:${page.reason}${page.retry_after ? `:retry_after=${page.retry_after}` : ''}]`)
  return parseSuccessFactorsDetail(page.html, selected)
}
