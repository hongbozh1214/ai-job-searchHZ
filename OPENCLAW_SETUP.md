# OpenClaw deployment

This repository is an OpenClaw workspace. It uses the OpenAI model configured in OpenClaw and does not require Claude Code or an Anthropic API key.

## Install

Until this branch becomes the repository default, clone it explicitly as the
agent's workspace root:

```bash
git clone --branch feature/local-profile-mode --single-branch \
  https://github.com/hongbozh1214/ai-job-searchHZ.git \
  /home/node/.openclaw/workspace-job-search
cd /home/node/.openclaw/workspace-job-search
git remote set-url --push origin DISABLED
```

Install Bun/Python/LaTeX prerequisites as needed. Run setup once to initialize
the gitignored `documents/profile/` directory; never put candidate facts in
tracked framework files.

Register the agent with this repository as its workspace. Omit `--model` to
inherit the configured default, or add the model already authorized in your
OpenClaw installation:

```bash
openclaw agents add job-search \
  --workspace /home/node/.openclaw/workspace-job-search \
  --non-interactive \
  --json
openclaw gateway restart
```

Run the read-only preflight **from each checkout**, using that checkout's own
agent ID (use the second agent's ID in its separate workspace):

```bash
python3 tools/doctor.py --agent job-search
```

The preflight checks Python, Bun, local portal discovery, private paths and the
project Git index, and the company CLI's registry path and format. A missing
registry before setup is a warning. A copied example registry, a broken
compatibility link, or personal data staged or tracked in the project is an
error. Missing LaTeX engines are warnings for job search. Add
`--require-application-tools` when checking prerequisites for PDF applications.

With `--agent`, the preflight checks OpenClaw's reported `workspaceDir` and
the actual, eligible `job-search` skill path. Run this form where the OpenClaw
CLI and the reported paths are available, normally in the gateway container.
Without `--agent`, only the project-side checks run and runtime discovery is
reported as unverified. The preflight makes no portal requests and prints
no registry entries or credentials.

Gitignored files stay outside public Git, but the configured model provider may
receive profile/CV excerpts during setup and applications. See [SECURITY.md](SECURITY.md)
for the data boundaries before importing private documents.

To diagnose a failure, inspect these read-only commands in that environment:

```bash
openclaw agents list --json
openclaw skills list --agent job-search --json
openclaw skills info job-search --agent job-search --json
```

Use your actual agent ID in place of the `--agent job-search` value. Fix the
workspace/skill configuration before running setup; doctor never changes it.

Use a separate local checkout/workspace per candidate or agent. The code source can
be the same public fork, but each checkout must have its own gitignored
`documents/profile/`, market preferences, job state, and application outputs. Set
the public remote's push URL to a disabled value in a personal checkout so a normal
`git push` cannot publish local data.

OpenClaw's root `USER.md`, `MEMORY.md`, legacy `memory.md`, `memory/`, personal
bootstrap files, and `.openclaw/` state are also gitignored. Keep the tracked
root `AGENTS.md` and `CLAUDE.md` candidate-neutral. These ignore rules protect
new files; they do not untrack files already committed or staged. If personal
runtime files were previously tracked, back them up privately and remove only
those paths from the Git index before committing. Existing published history
requires a separate review; adding `.gitignore` rules cannot erase it.

If you need a remotely backed private copy, create a new private repository (not a
fork) and keep the public repository as `upstream`.

Give each candidate a separate workspace and checkout. The preflight supports
two layouts:

- **Standalone:** OpenClaw's workspace is the checkout. The router and portal
  skills resolve within it.
- **Nested:** OpenClaw's workspace contains a direct child checkout named
  `ai-job-search`, for example `workspace-jobs-hongbo/ai-job-search`. The child's `.agents` resolves to the workspace's own
  `.agents`; both `skills/job-search/SKILL.md` paths resolve to the workspace
  router. The CLI's default workspace-level `company_pages.json` resolves to the
  child's registry, or an explicit `COMPANY_PAGES_REGISTRY` points inside the
  child. Profiles, job state, application outputs and the Git index are checked
  at the child project boundary. The optional `memory/` and `DREAMS.md` aliases
  may point to their exact counterparts in the owning workspace. Links inside
  aliased memory must resolve within that workspace's memory directory.

Use the existing layout when maintaining a deployed agent. In each checkout directory,
run `python3 tools/doctor.py --agent <agent-id>`. An unrelated workspace, a
same-named global router, or a link to another candidate's data fails isolation.

Use the same maintained portal code and workflow rules in each checkout. Source
selection and keywords come from that checkout's market strategy. Keep portal
credentials and account-specific authorization local to that checkout. For
Indeed, record the current workspace's approved country codes and JobSpy
list-query scope in `documents/profile/source-access.md` without the credential.
Store the credential in `.env.indeed` and the absolute
`INDEED_JOBSPY_VENDOR_DIR` setting in `.env.indeed.runtime`. Verify both in each
agent's runtime before calling Indeed. See canonical job-scraper Step 1e for
source selection and request limits.

## Automated checks

CI discovers portal CLIs from the tracked checkout. For the company CLI it
typechecks production sources and runs the denial self-checks and all fixtures
through the offline entry point. To reproduce the offline CI step from a
development checkout:

```bash
bun run tools/company-cli-offline/run.ts all
```

The Workday fixtures are synthetic by default. CI verifies code and fixture
behavior. Use the per-agent preflight above to verify OpenClaw discovery and
the deployment's real paths.

## Invoke

```text
$job-search setup --market finland
$job-search scrape --market finland
$job-search scrape --market europe
$job-search scrape --market china
$job-search rank --market europe
$job-search apply --market china <job URL or pasted JD>
$job-search profile-refresh audit
$job-search profile-refresh linkedin
```

The explicit market is resolved per run. The same candidate evidence is reused, while search sources, hard gates, wording, and application conventions come from the selected market overlay.
`profile-refresh` needs no market. Supply your own LinkedIn PDF export or pasted
profile fields under `documents/linkedin/`; this workflow produces only local
comparison and copy-ready text. Make LinkedIn edits yourself.
