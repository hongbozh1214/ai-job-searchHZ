import { DETAIL_URL, htmlFetch, parseJobDetail, writeError } from "../helpers.js"

export interface DetailOpts {
  id: string
  format: "json" | "plain"
  singleRequest?: boolean
}

/** Accept a raw job ID, a job-view URL, or a job URN. */
export function normalizeId(input: string): string | null {
  const urn = input.match(/urn:li:jobPosting:(\d+)/)
  if (urn) return urn[1]
  const url = input.match(/-(\d{6,})(?:[\/?]|$)/) || input.match(/\/(\d{6,})(?:[\/?]|$)/)
  if (url) return url[1]
  const bare = input.match(/^\d{6,}$/)
  if (bare) return input
  return null
}

function postedIds(html: string): Set<string> {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? ""
  const ids = new Set<string>()
  for (const tag of head.matchAll(/<(link|meta)\b[^>]*>/gi)) {
    const attribute = (name: string) => tag[0].match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, "i"))?.[1]
    const raw = tag[1].toLowerCase() === "link"
      ? attribute("rel")?.toLowerCase() === "canonical" && attribute("href")
      : attribute("property")?.toLowerCase() === "og:url" && attribute("content")
    if (!raw) continue
    try {
      const url = new URL(raw, DETAIL_URL)
      if (url.protocol !== "https:" || url.username || url.password ||
          !(url.hostname === "linkedin.com" || url.hostname.endsWith(".linkedin.com"))) continue
      const id = url.pathname.match(/^\/jobs\/view\/(?:[^/]+-)?(\d{6,})\/?$/)?.[1]
      if (id) ids.add(id)
    } catch { /* Malformed publisher metadata is not identity evidence. */ }
  }
  return ids
}

export async function runDetail(opts: DetailOpts): Promise<number> {
  const id = normalizeId(opts.id)
  if (!id) {
    writeError(`Could not parse a job ID from "${opts.id}"`, "BAD_ID")
    return 1
  }
  try {
    const html = await htmlFetch(`${DETAIL_URL}/${id}`, opts.singleRequest)
    if (!html) {
      writeError("Job not found", "NOT_FOUND")
      return 1
    }
    const job = parseJobDetail(html, id)
    const ids = opts.singleRequest ? postedIds(html) : new Set<string>()
    if (ids.size === 1 && !ids.has(id)) {
      writeError("The detail metadata identifies a different posting", "DETAIL_IDENTITY_MISMATCH")
      return 1
    }
    if (opts.singleRequest && (job.title === "(untitled)" || !job.description)) {
      const code = job.title === "(untitled)" ? "DETAIL_UNCONFIRMED" : "DETAIL_BODY_MISSING"
      writeError("Could not read recognizable job details and a description", code)
      return 1
    }

    if (opts.format === "plain") {
      const lines = [
        job.title,
        `${job.company || "—"} · ${job.location || "—"}`,
        "",
        job.seniority ? `Seniority: ${job.seniority}` : "",
        job.employmentType ? `Employment: ${job.employmentType}` : "",
        job.jobFunction ? `Function: ${job.jobFunction}` : "",
        job.industries ? `Industries: ${job.industries}` : "",
        `Status: ${job.isActive ? "ACTIVE" : "CLOSED / EXPIRED"}`,
        "",
        job.description || "(no description)",
        "",
        `URL: ${job.url}`,
      ].filter((l) => l !== "")
      process.stdout.write(lines.join("\n") + "\n")
    } else {
      const result = opts.singleRequest ? { ...job, detail_identity: ids.size === 1 ? "verified" : "unconfirmed" } : job
      process.stdout.write(JSON.stringify(result, null, 2) + "\n")
    }
    return 0
  } catch (e) {
    writeError(e instanceof Error ? e.message : String(e), "DETAIL_FAILED")
    return 1
  }
}
