// Registry-driven lookups against companies' own career pages, for corporates
// that don't syndicate all positions to job boards. Four ATS types have public,
// unauthenticated JSON APIs (Greenhouse, Lever, SmartRecruiters, Oracle Cloud
// HCM "Candidate Experience"); everything else
// ("generic") gets a best-effort HTML scrape after the source passes its access check.

import { existsSync, realpathSync, statSync } from "node:fs"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Honest identification is the default on every request. This CLI says what it
// is and where it comes from, exactly like the other portal CLIs in this repo.
export const UA = "company-pages-search-skill/1.2 (+https://github.com/hongbozh1214/ai-job-searchHZ)"

export function writeError(error: string, code: string): void {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
}

/** Classify a failure so callers can tell "blocked" from "wrong URL" from "down". */
export function classifyFailure(status: number | null, err?: unknown): string {
  if (status === 403 || status === 401) return "bot_blocked"
  if (status === 404) return "url_not_found"
  if (status === 429) return "rate_limited"
  if (status !== null && status >= 500) return "server_error"
  const msg = err instanceof Error ? err.message : String(err ?? "")
  // "The operation timed out" is what AbortSignal.timeout actually produces —
  // matching only "timeout" misfiled every real timeout as "unknown".
  if (/time(d\s?)?out|abort/i.test(msg)) return "timeout"
  if (/getaddrinfo|ENOTFOUND|dns/i.test(msg)) return "dns_failure"
  if (/certificate|TLS|SSL/i.test(msg)) return "tls_error"
  return "unknown"
}

export type AtsType = "greenhouse" | "lever" | "smartrecruiters" | "oracle" | "generic" | "workday" | "ashby" | "successfactors"

export interface RegistryEntry {
  name: string
  careers_url: string
  ats: AtsType
  ats_id: string
  locations_filter?: string[]
  notes?: string
}

export interface NormalizedJob {
  company: string
  title: string
  location: string | null
  url: string
  date: string | null
  source_ats: AtsType
  id?: string
  country?: string
  location_scope?: "finland_matched" | "finland_unverified"
}

/**
 * Resolve the skill directory from this module's URL.
 *
 * Repo root = three levels up from cli/src/ (cli/src -> cli -> company-pages-search
 * -> skills -> .agents -> repo root is one more up). Resolved relative to this file
 * so it works regardless of the caller's cwd.
 *
 * fileURLToPath, not URL.pathname: on Windows the latter yields "/C:/Users/...",
 * where the leading slash makes the drive letter an ordinary path segment.
 * path.resolve then anchors it to the current drive — "C:\\C:\\Users\\..." — so
 * every command ENOENTs on the registry.
 * The URL-to-path conversion and the path implementation are parameters so the
 * Windows case is testable from any platform.
 */
export function resolveSkillDir(
  moduleUrl: string,
  toPath: (u: URL) => string = fileURLToPath,
  p: Pick<typeof path, "resolve"> = path,
): string {
  return p.resolve(toPath(new URL(".", moduleUrl)), "../..")
}

const SKILL_DIR = resolveSkillDir(import.meta.url)
const REPO_ROOT = path.resolve(SKILL_DIR, "../../..")
const REGISTRY_PATH = path.join(REPO_ROOT, "company_pages.json")

export class CliError extends Error {
  constructor(message: string, public readonly code: string) {
    super(message)
    this.name = "CliError"
  }
}

export function writeCaughtError(error: unknown, fallbackCode: string): void {
  writeError(
    error instanceof Error ? error.message : String(error),
    error instanceof CliError ? error.code : fallbackCode,
  )
}

/**
 * The repo's canonical robots gate. Reimplementing RFC 9309 matching here would
 * give the repo two implementations that drift; this shells out to the one that
 * already has pinned tests (tests/test_robots_check.py), so there is exactly one
 * definition of what "the site permits this" means.
 */
/** Prefer the installed layout's stable registry link for checker selection.
 * An alternate data registry cannot displace that project. Preserve the existing
 * exact direct-child override when the stable link is unavailable; never use an
 * arbitrary registry's parent as a code root. */
export function resolveRobotsChecker(repoRoot: string, registry: string, cwd: string = process.cwd()): string {
  const root = realpathSync(repoRoot)
  const fallback = path.join(root, "tools", "robots_check.py")
  const child = path.join(root, "ai-job-search")
  for (const candidate of [path.join(root, "company_pages.json"), path.resolve(cwd, registry)]) {
    try {
      const registryReal = realpathSync(candidate)
      if (registryReal === path.join(child, "company_pages.json") && realpathSync(child) === child) {
        return path.join(child, "tools", "robots_check.py")
      }
    } catch { /* Try only the existing bounded project hints. */ }
  }
  return fallback
}

export const ROBOTS_CHECK_PY = resolveRobotsChecker(REPO_ROOT, process.env.COMPANY_PAGES_REGISTRY || REGISTRY_PATH)

/** Decides whether a request may be sent to `url`. */
export type RobotsGate = (url: string) => Promise<boolean>

/**
 * Run tools/robots_check.py. Exit 0 = permitted, exit 1 = disallowed or
 * unconfirmed, exit 2 = usage error.
 *
 * Fails closed on every unexpected condition — no python3, checker missing,
 * crash, timeout. A gate that cannot answer must not grant permission, and the
 * caller reports unconfirmed access.
 */
export async function robotsCheckPyGate(
  url: string,
  script: string = ROBOTS_CHECK_PY,
  python = "python3",
  strict = false,
): Promise<boolean> {
  if (!existsSync(script)) {
    writeError(`Robots checker is unavailable: ${script}`, "ROBOTS_CHECKER_MISSING")
    return false
  }
  // Production uses only the fixed project checker, never a link outside its project.
  // Explicit script/python parameters remain the existing isolated-test seam.
  if (script === ROBOTS_CHECK_PY) {
    try {
      const allowedRoot = realpathSync(path.dirname(path.dirname(script)))
      const resolved = realpathSync(script)
      const relative = path.relative(allowedRoot, resolved)
      if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !statSync(resolved).isFile()) throw new Error("outside project")
    } catch {
      writeError(`Robots checker is unavailable or outside its project: ${script}`, "ROBOTS_CHECKER_UNSAFE")
      return false
    }
  }
  const { execFile } = await import("node:child_process")
  const { promisify } = await import("node:util")
  const run = promisify(execFile)
  try {
    await run(python, [script, url, ...(strict ? ["--strict", "--user-agent", UA.split("/")[0]] : [])], { timeout: 30000, maxBuffer: 1024 * 1024 })
    return true // exit 0
  } catch {
    writeError(`Robots checker refused or could not confirm permission: ${script}`, "ROBOTS_UNCONFIRMED")
    return false // non-zero exit, missing interpreter, or timeout
  }
}

/**
 * Load the personal registry (company_pages.json at repo root). The committed
 * example is documentation only and is never queried implicitly.
 */
export async function loadRegistry(
  file = process.env.COMPANY_PAGES_REGISTRY || REGISTRY_PATH,
): Promise<RegistryEntry[]> {
  if (!existsSync(file)) {
    throw new CliError(
      `No personal registry at ${file}. Copy .agents/skills/company-pages-search/company_pages.example.json to company_pages.json at the repo root, then replace the examples with employers you intentionally selected. The example registry is never searched automatically.`,
      "NO_REGISTRY",
    )
  }
  const raw = await readFile(file, "utf-8")
  const parsed = JSON.parse(raw)
  if (!Array.isArray(parsed)) throw new Error(`Registry at ${file} must be a JSON array`)
  return parsed as RegistryEntry[]
}

export type FetchRequest = (...args: Parameters<typeof fetch>) => ReturnType<typeof fetch>

export interface GuardedFetchDeps {
  fetchImpl?: FetchRequest
  gate?: RobotsGate
}

/** A job selected from search output in the current run. Adapters check its URL and ID. */
export interface ListedPosting {
  url: string
  title: string
}

const MAX_REDIRECTS = 2
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308])

export class SourceRequestError extends Error {
  constructor(message: string, readonly failureClass: string, readonly retryAfter: string | null = null) {
    super(`${message}${retryAfter ? ` (Retry-After: ${retryAfter})` : ""} [${failureClass}]`)
  }
}

function publicReadUrl(value: string, base?: URL): URL {
  try {
    const url = new URL(value, base)
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw Error()
    url.hash = ""
    return url
  } catch {
    throw new SourceRequestError("Invalid source URL", base ? "redirect_unconfirmed" : "config_error")
  }
}

async function guardedGet(url: string, accept: string, deps: GuardedFetchDeps): Promise<{ response: Response; url: string }> {
  const first = publicReadUrl(url)
  const gate = deps.gate ?? ((target) => robotsCheckPyGate(target, undefined, undefined, true))
  const visited = new Set<string>()
  let current = first
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const target = current.href
    let allowed = false
    try {
      allowed = (await gate(target)) === true
    } catch { /* Treat an unavailable gate as unconfirmed. */ }
    if (!allowed) throw new SourceRequestError("Robots permission unconfirmed for source URL", "robots_unconfirmed")
    visited.add(target)

    let response: Response
    try {
      response = await (deps.fetchImpl ?? fetch)(target, {
        method: "GET",
        headers: { "User-Agent": UA, Accept: accept },
        redirect: "manual",
        credentials: "omit",
        signal: AbortSignal.timeout(15000),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new SourceRequestError(`Request failed: ${message}`, classifyFailure(null, error))
    }

    if (!REDIRECT_STATUS.has(response.status)) return { response, url: target }
    const next = response.headers.get("Location")
    await response.body?.cancel()
    if (!next || hop === MAX_REDIRECTS) {
      throw new SourceRequestError("Missing or over-budget redirect", "redirect_unconfirmed")
    }
    const redirect = publicReadUrl(next, current)
    if (redirect.origin !== first.origin || visited.has(redirect.href)) {
      throw new SourceRequestError("Cross-origin or repeated redirect", "redirect_unconfirmed")
    }
    current = redirect
  }
  throw new SourceRequestError("Redirect limit reached", "redirect_unconfirmed")
}

function requireSuccess(response: Response): void {
  if (!response.ok) {
    const retryAfter = response.status === 429 ? response.headers.get("Retry-After") : null
    throw new SourceRequestError(`Request failed: HTTP ${response.status}`, classifyFailure(response.status), retryAfter)
  }
}

/** Structured ATS callers retain their existing handling for a missing ID or board. */
export async function jsonFetch(url: string, deps: GuardedFetchDeps = {}): Promise<unknown | null> {
  const { response } = await guardedGet(url, "application/json,text/plain,*/*", deps)
  if (response.status === 404) return null
  requireSuccess(response)
  return response.json()
}

/** Include the final confirmed URL so relative posting links resolve correctly. */
export async function htmlFetch(url: string, deps: GuardedFetchDeps = {}): Promise<{ body: string; url: string }> {
  const page = await guardedGet(url, "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", deps)
  requireSuccess(page.response)
  return { body: await page.response.text(), url: page.url }
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
}

/** Absolutize a possibly-relative href against the page's base URL. */
function absolutize(href: string, base: string): string | null {
  try {
    return new URL(href, base).toString()
  } catch {
    return null
  }
}

const JOB_KEYWORDS = [
  "job", "jobs", "career", "careers", "vacan", "position", "opening", "opportunit", "role",
]

/**
 * Best-effort scrape for ats=generic: extract <a href> links whose href or link
 * text looks job-related. This is intentionally shallow — many corporate career
 * pages are JS-rendered, and extracting no links leaves coverage partial.
 */
export function scrapeGenericLinks(html: string, baseUrl: string, company: string): NormalizedJob[] {
  const results: NormalizedJob[] = []
  const seen = new Set<string>()
  // href="…" | href='…' | href=… (unquoted). Only the double-quoted form was
  // matched before, so a single-quoted static career page scraped to zero links
  // and read as "this employer has no openings".
  const linkRe = /<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>`]+))[^>]*>([\s\S]*?)<\/a>/gi
  let m: RegExpExecArray | null
  while ((m = linkRe.exec(html)) !== null) {
    const rawHref = decodeHtmlEntities(m[1] ?? m[2] ?? m[3] ?? "")
    const text = decodeHtmlEntities(m[4].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    // javascript:/data:/mailto: are not postings, and absolutize would happily
    // return them as "URLs".
    if (/^(javascript|data|mailto|tel):/i.test(rawHref.trim())) continue
    const hay = (rawHref + " " + text).toLowerCase()
    if (!JOB_KEYWORDS.some((k) => hay.includes(k))) continue
    if (!text) continue
    const url = absolutize(rawHref, baseUrl)
    if (!url) continue
    if (seen.has(url)) continue
    seen.add(url)
    results.push({
      company,
      title: text.length > 140 ? text.slice(0, 140) + "…" : text,
      location: null,
      url,
      date: null,
      source_ats: "generic",
    })
  }
  return results
}

const FINLAND_ALIASES = new Set(["fi", "fin", "finland", "suomi", "finnland"])
const FINLAND_PLACES = /\b(?:finland|suomi|finnland|helsinki|espoo|vantaa|turku|tampere|oulu|jyväskylä|kuopio|lahti|porvoo|vaasa|kokkola|lappeenranta|hamina)\b|\bfi-\d{5}\b/iu
const OTHER_COUNTRY_CODES = new Set(["GB", "UK", "DE", "DK", "NL", "BE", "CH", "SE", "NO", "IS", "EE", "LV", "LT",
  "FR", "PL", "AT", "ES", "PT", "IT", "IE", "CZ", "US", "CA", "CN"])
const OTHER_COUNTRIES = /\b(?:united kingdom|sweden|denmark|germany|netherlands|belgium|switzerland|norway|iceland|estonia|latvia|lithuania|france|poland|austria|spain|portugal|italy|ireland|czechia|united states|canada|china)\b/iu

export function isFinlandFilter(filter: string): boolean {
  return FINLAND_ALIASES.has(filter.trim().toLowerCase())
}

export function finlandLocationStatus(job: NormalizedJob): "finland_matched" | "finland_unverified" | "outside_finland" {
  const declaredCountry = job.country?.trim()
  if (declaredCountry && isFinlandFilter(declaredCountry)) return "finland_matched"
  if (declaredCountry && OTHER_COUNTRY_CODES.has(declaredCountry.toUpperCase())) return "outside_finland"

  const place = job.location?.normalize("NFC") ?? ""
  const parts = place.split(/[,;|/()·–—]|\s+-\s+/).map(part => part.trim())
  if (FINLAND_PLACES.test(place) || parts.some(isFinlandFilter)) {
    return "finland_matched"
  }
  if (OTHER_COUNTRIES.test(place) || parts.some(part => OTHER_COUNTRY_CODES.has(part))) {
    return "outside_finland"
  }
  return "finland_unverified"
}

export function matchesFilters(job: NormalizedJob, query?: string, location?: string): boolean {
  if (query) {
    const q = query.toLowerCase()
    if (!job.title.toLowerCase().includes(q)) return false
  }
  if (!location) return true
  if (isFinlandFilter(location)) return finlandLocationStatus(job) !== "outside_finland"
  return (job.location ?? "").toLowerCase().includes(location.toLowerCase())
}

export function applyLocationsFilter(jobs: NormalizedJob[], entry: RegistryEntry): NormalizedJob[] {
  const filters = entry.locations_filter
  if (!filters || filters.length === 0) return jobs
  return jobs.filter(job => filters.some(filter => {
    if (!isFinlandFilter(filter) && !job.location) return true
    return matchesFilters(job, undefined, filter)
  }))
}
