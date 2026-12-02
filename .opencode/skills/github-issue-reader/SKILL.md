---
name: GitHub Issue Reader
description: Read a single GitHub issue when a link, owner/repo#number, or bare number is provided. Fetches title, state, labels, assignees, body, and optionally comments. Works via gh CLI token, GH_TOKEN env var, or anonymous public access.
---

# GitHub Issue Reader Skill

Use this skill when the user provides a GitHub issue link/URL and asks to read, view, summarize, or fetch a single GitHub issue.

## When to invoke

- User pastes a GitHub issue URL (e.g. `https://github.com/owner/repo/issues/123`)
- User gives a reference like `owner/repo#123`
- User gives a bare issue number (derives repo from the current git remote's origin)

## What it does

1. Parses the reference into `owner`, `repo`, `number`.
2. Resolves an auth token in priority order:
   1. `gh auth token` via the gh CLI (reads the OS keyring — preferred)
   2. `$GH_TOKEN` or `$GITHUB_TOKEN` (explicit env override)
   3. KWallet entry `GitHub/gh_token` (fallback when gh is unavailable)
   4. Anonymous (public repos only)
3. Calls GitHub REST API `GET /repos/{owner}/{repo}/issues/{number}` and (optionally) `/comments`.
4. Renders a clean, structured summary: title, state, labels, assignees, milestone, author, timestamps, body, and (optionally) comments.

## How to run

```bash
# From a URL
.opencode/skills/github-issue-reader/scripts/read-issue.sh "https://github.com/owner/repo/issues/1"

# From owner/repo#number
.opencode/skills/github-issue-reader/scripts/read-issue.sh "owner/repo#1"

# Bare number (uses git remote origin)
.opencode/skills/github-issue-reader/scripts/read-issue.sh 1

# Include comments
.opencode/skills/github-issue-reader/scripts/read-issue.sh "https://github.com/owner/repo/issues/1" --comments
```

## Authentication notes

- **Private repos:** require a token. Run `gh auth login` once (token is stored
  securely in the OS keyring) — this is the recommended way. Alternatively set
  `GH_TOKEN`/`GITHUB_TOKEN` as a deliberate override. Note: `gh auth token` is
  checked *first*, so a stale env-var token cannot silently shadow the keyring.
- **KWallet fallback maintenance:** the KWallet entry `GitHub/gh_token` in wallet
  `kdewallet` holds a *copy* of the gh token. After re-running `gh auth login`
  (new token), refresh it with:

  ```bash
  printf '%s' "$(env -u GH_TOKEN gh auth token)" | kwallet-query -w gh_token -f GitHub kdewallet
  ```
- **Public repos:** work anonymously, but are rate-limited (60 req/hr). A token raises the limit significantly.
- If no token and repo is private, the script exits with a clear error.

## Output example

```
# Build G4 measurement setup with F2 fixture and timing harness

**Issue:** #1  |  **State:** open
**Repo:** owner/repo
**Author:** Brondan23  |  **Assignees:** —
**Labels:** stage-0, p0, epic-performance
**Milestone:** —  |  **Comments:** 0
**URL:** https://github.com/owner/repo/issues/1
**Created:** 2026-11-30T08:45:45Z  |  **Updated:** 2026-11-30T08:48:59Z

---

[pp-00001] Build G4 measurement setup with F2 fixture and timing harness

## Description

Stage 0 spike, first of four exit artifacts...
```

## Files in this skill

```
.opencode/skills/github-issue-reader/
├── SKILL.md                # this file
└── scripts/
    └── read-issue.sh       # executable fetcher + renderer (bash + python3)
```

## Dependencies

- `curl` (standard)
- `python3` (standard)
- `git` (optional, only for bare-number remote inference)
- `gh` (optional, only for token resolution)

No npm/pip installs required.