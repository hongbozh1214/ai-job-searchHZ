import { expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchSuccessFactorsList, parseSuccessFactorsDetail } from '../src/successfactors.js'
import type { RegistryEntry } from '../src/helpers.js'

const first = 'https://jobs.neste.com/search/'
const next = first + '?q=&sortColumn=referencedate&sortDirection=desc&startrow=1'
const original = 'https://jobs.neste.com/job/Synthetic-Scientist/22222/'
const kemira = 'https://careers.kemira.com/search/?createNewAlert=false&locationsearch=&q='
const entry: RegistryEntry = { name: 'Neste', ats: 'successfactors', ats_id: 'neste', careers_url: first }
const job = { id: '22222', title: 'Synthetic Scientist', company: 'Neste', url: original, date: null, location: 'Espoo, FI', source_ats: 'successfactors' as const }
const row = (id: string) => `<tr class="data-row"><td><a class="jobTitle-link" href="/job/Synthetic-Scientist/${id}/">Synthetic Scientist</a><a class="jobTitle-link" href="/job/Synthetic-Scientist/${id}/">Synthetic Scientist</a></td><td class="colLocation"><span class="jobLocation">Espoo, FI</span></td></tr>`
const list = (page: number, pages: number, total: number, id: string, continuation = '') => `<table id="searchresults" aria-label="Search results for . Page ${page} of ${pages}, Results ${page} to ${page} of ${total}"><tbody>${row(id)}</tbody></table>${continuation}`
const links = `<a title="Page 2" href="?q=&amp;sortColumn=referencedate&amp;sortDirection=desc&amp;startrow=1">2</a>`
const firstPage = list(1, 2, 2, '11111', links), secondPage = list(2, 2, 2, '22222')
const posting = (company = 'Neste', url = original) => `<html><head><link rel="canonical" href="${url}"></head><body><div itemscope itemtype="http://schema.org/JobPosting"><meta itemprop="hiringOrganization" content="${company}"><meta itemprop="datePosted" content="Fri Nov 20 00:00:00 UTC 2026"><span itemprop="title">Synthetic Scientist</span><span itemprop="description"><h2>Duties</h2><p>Carry out synthetic R&amp;D.</p><h2>Requirements</h2><ul><li>Synthetic research experience.</li></ul><p hidden>Hidden marker</p></span></div></body></html>`
const response = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html', 'retry-after': '90' } })

test('bounded continuation, repeated page and cross-origin links preserve coverage', async () => {
  for (const [html, reason, calls] of [[secondPage, 'public_search_pages_read', 2], [firstPage, 'page_mismatch_or_repeated_jobs', 2], ['', 'next_page_unconfirmed', 1]] as const) {
    const requested: string[] = []
    const result = await fetchSuccessFactorsList(entry, { gate: async () => true, fetchImpl: (async url => {
      requested.push(String(url)); return response(url === first ? html ? firstPage : firstPage.replace('?q=', 'https://foreign.example/search/?q=') : html)
    }) })
    expect(requested).toEqual(calls === 2 ? [first, next] : [first])
    expect(result.coverage).toMatchObject({ reason, status: 'partial', requests: calls })
  }
})

test('refusal, 429 and a shell do not become empty listings', async () => {
  const unavailable = await fetchSuccessFactorsList(entry, { gate: async () => false, fetchImpl: (async () => { throw Error('must not fetch') }) })
  expect(unavailable.coverage).toMatchObject({ status: 'unknown', requests: 0 })
  const limited = await fetchSuccessFactorsList(entry, { gate: async () => true, fetchImpl: (async () => response('', 429)) })
  expect(limited.coverage).toMatchObject({ status: 'rate_limited', requests: 1, retry_after: '90' })
  const shell = await fetchSuccessFactorsList(entry, { gate: async () => true, fetchImpl: (async () => response('<main>Talent community</main>')) })
  expect(shell.coverage.status).toBe('parse_failed')
})

test('canonical, title and employer must agree; a missing original body fails', async () => {
  const detail = await parseSuccessFactorsDetail(posting(), job)
  expect(detail).toMatchObject({ canonical_url: original, date: '2026-11-20', needs_detail: false })
  expect(detail.description).toContain('Synthetic research experience.')
  expect(detail.description).not.toContain('Hidden marker')
  await expect(parseSuccessFactorsDetail(posting('Wrong'), job)).rejects.toThrow('identity_unconfirmed')
  await expect(parseSuccessFactorsDetail(posting('Neste', original.replace('22222', '22223')), job)).rejects.toThrow('identity_unconfirmed')
  await expect(parseSuccessFactorsDetail(posting().replace(/itemprop="description"/, ''), job)).rejects.toThrow('description_missing')
})

async function cli(args: string[], fixtures: Record<string, string>, registry: RegistryEntry, robots = '1') {
  const dir = mkdtempSync(join(tmpdir(), 'sf-data-'))
  try {
    const responses = join(dir, 'responses.json'), file = join(dir, 'registry.json'), log = join(dir, 'requests.txt')
    writeFileSync(file, JSON.stringify([registry])); writeFileSync(responses, JSON.stringify(fixtures)); writeFileSync(log, '')
    const child = Bun.spawn([process.execPath, 'run', '--preload', process.env.COMPANY_OFFLINE_PRELOAD!, '--preload', join(import.meta.dir, 'fixtures/successfactors-offline.ts'), join(import.meta.dir, '../src/cli.ts'), ...args, '--company', registry.name], { cwd: dir, env: { ...process.env, COMPANY_PAGES_REGISTRY: file, COMPANY_OFFLINE_SUCCESSFACTORS_ROBOTS_FIXTURE: robots, COMPANY_OFFLINE_SUCCESSFACTORS_RESPONSES: responses, COMPANY_OFFLINE_SUCCESSFACTORS_LOG: log }, stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, exit] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { stdout, stderr, exit, requests: readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

test('real CLI child checks both boards and only reads the selected official detail', async () => {
  const fixtures = { [first]: firstPage, [next]: secondPage, [original]: posting() }
  const jobs = await cli(['search'], fixtures, entry)
  expect(jobs.exit).toBe(0); expect(jobs.requests).toEqual([first, next]); expect(JSON.parse(jobs.stdout).meta.coverage[0]).toMatchObject({ status: 'partial', total_jobs: 2 })
  const detail = await cli(['detail', '--id', '22222'], fixtures, entry)
  expect(detail.exit).toBe(0); expect(detail.requests).toEqual([first, next, original]); expect(JSON.parse(detail.stdout)).toMatchObject({ id: '22222', canonical_url: original, needs_detail: false })
  const other = { ...entry, name: 'Kemira', ats_id: 'kemira', careers_url: kemira }
  const scan = await cli(['search'], { [kemira]: list(1, 1, 1, '33333') }, other)
  expect(scan.requests).toEqual([kemira]); expect(JSON.parse(scan.stdout).results[0]).toMatchObject({ company: 'Kemira', id: '33333' })
  const denied = await cli(['search'], fixtures, entry, 'deny')
  expect(denied.requests).toEqual([]); expect(JSON.parse(denied.stdout).meta.errors[0].error).toBe('robots_permission_unconfirmed')
})

test('real CLI Finland filter keeps FI and unknown locations and excludes explicit foreign locations', async () => {
  const rows = row('11111') + row('22222').replace('Espoo, FI', '') + row('33333').replace('Espoo, FI', 'Berlin, DE')
  const page = `<table id="searchresults" aria-label="Search results for . Page 1 of 1, Results 1 to 3 of 3"><tbody>${rows}</tbody></table>`
  const result = await cli(['search', '--location', 'Finland'], { [first]: page }, entry)
  expect(result.exit).toBe(0)
  expect(result.requests).toEqual([first])
  expect(JSON.parse(result.stdout).results).toEqual([
    expect.objectContaining({ id: '11111', location: 'Espoo, FI', location_scope: 'finland_matched' }),
    expect.objectContaining({ id: '22222', location: null, location_scope: 'finland_unverified' }),
  ])
})

test('SuccessFactors reuses a page-two listing without rereading either page', async () => {
  const search = await cli(['search'], { [first]: firstPage, [next]: secondPage }, entry)
  const selected = JSON.parse(search.stdout).results.find((row: { id: string }) => row.id === '22222')
  const args = ['detail', '--id', selected.id, '--listed-title', selected.title, '--listed-url']
  const fixtures = { [original]: posting() }
  const result = await cli([...args, selected.url], fixtures, entry)
  expect(result.exit).toBe(0)
  expect(result.requests).toEqual([original])
  expect(JSON.parse(result.stdout)).toMatchObject({
    canonical_url: original, list_reused: true,
    coverage: { status: 'partial', scope: 'one_selected_detail', requests: 1 },
  })
  const denied = await cli([...args, original], fixtures, entry, 'deny')
  expect(denied.exit).toBe(1)
  expect(denied.requests).toEqual([])
  expect(denied.stderr).toContain('robots_permission_unconfirmed')
  for (const url of [original.replace('jobs.neste.com', 'careers.kemira.com'), original.replace('22222', '22223')]) {
    const invalid = await cli([...args, url], fixtures, entry)
    expect(invalid.exit).toBe(1)
    expect(invalid.requests).toEqual([])
    expect(invalid.stderr).toContain('successfactors_list_identity_unconfirmed')
  }
  const wrongEmployer = await cli([...args, original], { [original]: posting('Wrong') }, entry)
  expect(wrongEmployer.exit).toBe(1)
  expect(wrongEmployer.requests).toEqual([original])
  expect(wrongEmployer.stderr).toContain('successfactors_detail_identity_unconfirmed')
})
