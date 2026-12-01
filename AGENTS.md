---
framework_version: 1.0.1
---

# Agent Guidelines: AI Job Search

This is the `ai-job-search/` project inside the agent workspace root. Project-relative paths below are resolved here. Agent-root instructions also apply; memory and private skill roots remain one level above, with existing compatibility links.

## Thin-Pointer Design (Single Source of Truth)

To prevent duplication and configuration drift across different AI agent frameworks (Claude Code, Google Antigravity, Codex, Cursor, Gemini CLI, etc.), this workspace uses a unified thin-pointer design. All agent runtimes should load the canonical specifications and candidate profiles from the files and directories below:

1. **Personal Candidate Profile:**
   - The candidate profile, contact details, education, and target preferences are
     local-only files under [`documents/profile/`](documents/profile/), especially
     `01-candidate-profile.md`, `04-job-evaluation.md`.
     The same-named files under `.claude/skills/job-application-assistant/` are
     tracked templates and methodology; never write personal data there. New
     local files are initialized from short `profile-templates/` outlines;
     the root `CLAUDE.md` holds rules, not a copy of local candidate context.
   - Market-specific preferences live under `documents/<market>/profile/`; their
     tracked counterparts under `markets/<market>/profile/` are templates only.
2. **Canonical Workflow Specifications:**
   - The step-by-step instructions and triggers for tasks (setup, scrape, rank, apply, upskill, interview) are defined in the [.claude/](.claude/) directory (specifically under `.claude/skills/` and `.claude/commands/`).
   - Do not duplicate these rules or specifications. Treat `.claude/` files as the
     single source of truth for rules, and `documents/profile/` as the single
     source of truth for candidate facts.
3. **Portal Search Skills:**
   - Job-portal search CLIs live under [.agents/skills/](.agents/skills/) in the portable Agent Skills format (with a `SKILL.md` per portal). Codex and Antigravity discover these automatically; the `/scrape` workflow in [.claude/skills/job-scraper/](.claude/skills/job-scraper/) orchestrates them.
