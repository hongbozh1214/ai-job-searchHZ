# Selected EURAXESS source

When this source is selected and the deployed company CLI actually supports it,
use its documented `search --source euraxess` or `detail --source euraxess --id`
branch, not an employer registry entry labelled EURAXESS. Honor the parent skill
toggle, source-access/strict checker gate, selected market and shared budget.
The verified list entry is `https://euraxess.ec.europa.eu/jobs/search`; `/jobs`
is an introduction. One-page client filtering is not server filtering or complete
coverage. Keep the per-source meta.coverage/errors even when no jobs survive.

List employer/publication fields can be unknown. An empty company with
`needs_detail=true` is a provisional lead, not a valid record to write in Step 4.
Require the source detail's same-ID canonical/title and employer/body checks
before passing identity-complete records to existing batched deduplication.
Preserve list warnings alongside separate detail coverage, including on failure
and plain output stderr. Canonical URL is explicit. Section-level
reading does not prove independently complete live JD; report exactly the
observed Offer Description/Requirements/Additional Information scope.

If detail reports `euraxess_requirements_empty`, the posting identity is verified,
the independent Requirements section has no visible text, and the CLI returns
`needs_detail=true` and `JD_completeness=unverified`. Use the source-labelled
Offer Description as provisional evidence under Step 0b. The separate section's
absence of text establishes nothing about requirements within the Offer Description.
Keep this evidence out of Step 4 and formal scoring, and record the JD as pending
with `incomplete_jd`, `"has_body": true` and `"provisional_eligible": true`.
Preserve the detail warning with the body.

Use Step 2 to reuse this run's checked ID, URL and title where supported.
The ID-only form still rescans the first page then reads at most one matched
posting: account for both requests and do not prepend search if that exceeds a one-list budget.
Missing IDs or detail failures remain unconfirmed, never closed. Preserve
partial, source errors and unknown publication dates; do not use deadlines or
header/capture dates as publication. Local structural replay is not online CLI
or full-JD acceptance; undeployed/unsupported branches stay unverified rather
than silently falling back to an unfiltered registry search.
