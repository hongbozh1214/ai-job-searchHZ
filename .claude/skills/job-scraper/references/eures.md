# Selected EURES list source

Use EURES under Step 0a when selected for Europe and separately permitted and
budgeted. Finland country filtering and full coverage remain unverified.

Only when selected, permitted and supported by the deployed company CLI, use
`search --source eures` under the parent skill toggle and shared request budget.
Do not add an EURES employer to the personal registry or silently query all
employers if the source flag is unsupported. The CLI reads one unfiltered page
of at most ten records with the documented minimal POST body. Only if the
deployed CLI includes the server-keyword change, `--query` sends a trimmed plain
keyword under EVERYWHERE; do not title-filter its description matches again.
`--location`/`--limit` still filter output only; country
selection remains unsupported, and no query is a Europe-wide complete scan.
Preserve meta.coverage.query_scope/country_scope where provided; an omitted
query means an unfiltered page, not a targeted check.

Treat results as provisional leads: stable raw ID/title are observed, while
employer, location, publication, canonical webpage and full JD remain unknown.
The `url_kind=unverified_api_detail_reference` URL is a declared source API
reference, not a verified posting webpage; `canonical_url=null` and
`needs_detail=true` must survive. Do not write these leads into Step 4/state or
present them as verified recommendations. The deployed detail branch supports `detail --source eures --id <exact raw search ID>`; only call it after
explicit source permission and verified deployment, not generic company detail.
Without an explicitly supported original link it spends one strict checker
and one GET, requires an exact response ID/unambiguous profile, and returns
`JD_completeness=unverified`, `needs_detail=true`, `canonical_url=null` and partial
coverage/errors. Such API-only records stay outside Step 4: a description field
and its length do not prove the complete JD; employer homepages are not canonicals.

The deployed original reader may additionally read only a supplied BA posting
link bound to the exact API reference: maximum two GETs, each separately gated
by the real strict checker. Require canonical/JobPosting URL and identifier
agreement, employer agreement, compatible titles and duties/requirements markers.
Use only the original JobPosting.description as JD; preserve API raw identity,
title and description separately, never splice bodies or delete meaningful
hyphens. `needs_detail=false` here means that canonical description was read,
not a full source scan or independent proof of every section's completeness.
Both branches remain partial, and dates remain unknown. When the deployed reader
reports `original_status`/`original_reason`, retain the ID-matched API body for
provisional evaluation with that warning, a null canonical and `needs_detail=true`.
An original failure does not imply closure. A missing identity field means
unconfirmed, while an explicit conflicting field rejects only the original
association. Only currently identity/canonical/JD-verified original-source details
may reach Step 2 under Step 0a, market selection, current-run access and budget,
and existing Step 4 deduplication/ingestion preconditions. Prior sample acceptance
does not establish that another source shape or current posting passed.
The detail-only CLI reports title_crosscheck=not_performed; the original title
relation is separate metadata, not a repeated list/title check.

Retain per-source meta.coverage/errors, request count, source-declared totals
and Retry-After. Partial/filter-zero is not a complete scan; failed/unknown
reads are not no jobs, and valid_empty applies only to this query page. Dates
stay unknown: source creation/modification fields and capture time do not
replace publication. Platform relevance scores do not replace project scoring.
Missing IDs or
failed detail checks never imply closure. A prior one-off API probe, synthetic
CLI replay and actual agent workflow acceptance are distinct evidence layers;
undeployed code remains unverified and does not formally enable this source.
