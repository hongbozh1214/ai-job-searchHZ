# Selected Work in Finland structured fallback

When Step 0 selects Work in Finland, use the enabled `company-pages-search`
skill's explicit source mode; this does not query any company registry or enable
another source. Apply Step 1b's source-access gate and honor the skill's toggle.
Do not schedule an unfiltered company search to prepare this source.
Read the company skill for exact flags, then invoke its existing CLI:

```bash
bun run .agents/skills/company-pages-search/cli/src/cli.ts search --source work-in-finland --format json
```

Pass one of Step 0's plain role terms through `--query` using Step 1b's query
rules, not search-engine `site:` syntax or unverified category/city IDs.
Do not combine `--source` with `--company`. The WIF VTT-only detail extension
below remains separately gated and is unavailable until deployed/accepted.
This is an independent source read, never a proxy or recovery path for a denied
Job Market Finland request; its upstream provider remains unverified.

The reusable source branch sends `GET https://www.workinfinland.com/api/jobs/?limit=6&page=1`
with the optional encoded query. It applies the real strict checker to the exact URL,
15-second request timeout and 128-KiB streamed body cap, without following redirects,
retry, browser headers or another client. Missing/failed checker stays unknown.
Historical success is not current permission. The CLI does not require native
WebFetch, a temporary registry or any script in outputs/. If it fails, retain the
error; do not recover using a one-off script or weaken its gate.
Read at most one page: the observed mobile page size is 6 (desktop 12); no complete
board claim follows from server counts. `--limit` caps emitted results only, not
requests or downloaded records; `--location` filters this page client-side.
Retain received_count, server counts, source `meta.coverage` and `meta.errors`
even if all results are filtered or duplicated. Do not fetch autocomplete or
unsupported external JD automatically. No login, cookies or source-JS execution.

Validate a JSON object with `jobs` as an array and nonnegative integer
`totalJobs`/`totalPages`. Validate each job's nonempty title, employer name and
absolute HTTPS posting URL; reject credential-bearing URLs. Preserve the supplied
`externalUrl`, including its query, without inventing an ID, replacing it with
the listing URL or stripping unknown identity parameters. Missing identity
fields are record errors, not permission to guess or silently report no jobs.

Map only these source fields into Step 2's existing result contract:

| Result field | Work in Finland value |
| --- | --- |
| title | title |
| company | employer.name |
| location | employer.city |
| url | externalUrl |
| date | null |

Missing location stays unknown. No publication/update date or stable ID was
present in the observed card schema: keep them unknown; use the existing
company/title/URL deduplication in Step 2. `expireDate` is not publication date
and is not proof of closure or an application deadline without posting evidence;
an invalid or absent deadline stays null. Never use
capture time, first_seen or today's date as publication date.

Keep source coverage and errors in the Step 5 summary even when all jobs are
duplicates or excluded. A validated nonempty page has `partial` coverage; an
explicit empty array with totalJobs=0 is `valid_empty` for that query/page only,
not a full-market check. An empty page with nonzero total is `unknown`; malformed
JSON/schema or missing identity is `parse_failed`. Denied/unknown checker,
403/challenge, 429 or failed requests retain their restriction/error and unknown
coverage; stop without retry. Never imitate the frontend's error handler that
clears the cards and counts to zero. Server counts do not prove page coverage.

Use `portal=work-in-finland` and `source=cli`; report
`mechanism=company_pages_cli_source` in the run summary. `source_ats=generic`
identifies the generic reader, not a verified employer ATS. The source has no
registry entry and does not broaden a company search.
Do not change old records or add a new state schema. Route usable results into
Step 2's existing batched lookup, not a separate state/ingestion path. The
external posting is a separately gated source: list identity is provisional
until its ID/canonical URL and full JD are checked there. No JD or full-workflow
success may be claimed from this list alone. An isolated dry-run uses only
explicit temporary state/tracker paths, never Step 2/4's production defaults.

VTT-only TalentAdore detail (when supported by the deployed CLI):
`detail --source work-in-finland --id <exact TalentAdore ID> --query <same list query>`
uses no registry. Omit query only if the selected list was unfiltered. Only a
card explicitly naming VTT with the supported HTTPS TalentAdore URL may enter;
the ID is derived from that URL, not invented as a source-wide ID. Re-read one
WIF page, then reuse existing VTT official-board membership and structured-detail
checks. Require exact source/official URL and compatible titles, same structured
ID/URL and nonempty description; unsupported employers/links remain leads.
Do not substitute list summaries. A list miss/denial/mismatch/missing body fails
without fallback or closure. Preserve both source coverage and errors, canonical,
stable ID, null publication date; VTT wire counts/Retry-After not exposed by the
existing reader remain unknown, never guessed. No retries. Existing redacted
structure fixtures do not independently prove full live JD completeness.
Only successfully verified details may reach Step 2/4 after the normal gates;
retain every list's partial/errors even after duplicate removal.

Jobly detail (when supported by the deployed CLI):
VTT cards with an exact supported www.jobly.fi/en/job/<slug>-<ID> URL may expose
`jobly:<ID>`. Use that exact returned ID and the same list query in existing
`detail --source work-in-finland`, never convert it to a TalentAdore ID.
Re-read one WIF page and separately strictly gate one matched Jobly page; require
exact same-slug/same-number declared /tyopaikka/ canonical, one JobPosting,
matching VTT employer/title and the observed description/requirements structure.
A declared language canonical does not authorize fetching it. Keep source_url
as the supplied original and canonical_url/url as the validated declared URL;
existing URL dedup consumes verified canonical details and retains raw-source
provenance. Same titles on Academic Positions/other domains are not dedup proof.
Unknown dates remain null; preserve every source's partial/errors/Retry-After.
Do not infer independent full-body completeness from nonempty structured text.
Wrong identity/missing body/denial/redirect/429 stops without a list-summary
fallback or closure claim. For every unsupported or failed
detail, Step 0b retains the lead and its provisional assessment; this reader's
VTT-only implementation is not an employer exclusion for the overall workflow.
