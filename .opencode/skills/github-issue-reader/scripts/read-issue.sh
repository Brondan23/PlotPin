#!/usr/bin/env bash
# read-issue.sh — fetch and render ONE GitHub issue from a link or reference.
#
# Usage:
#   read-issue.sh <issue-url | owner/repo#number | number>
#   read-issue.sh --comments <ref>     # also include issue comments
#
# Examples:
#   read-issue.sh https://github.com/Brondan23/PlotPin/issues/1
#   read-issue.sh Brondan23/PlotPin#1
#   read-issue.sh 1 --comments          # 1 = same repo as `git remote origin`
#
# Auth resolution (first match wins):
#   1. $GH_TOKEN or $GITHUB_TOKEN                 (recommended for private repos)
#   2. `gh auth token` if the gh CLI is installed  (Note: gh may not be present)
#   3. anonymous                                  (public repos only)
#
# Requires: curl, python3 (both standard in this environment).
set -euo pipefail

show_help() {
  sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
}

include_comments=0
ref=""
for arg in "$@"; do
  case "$arg" in
    -h|--help) show_help; exit 0 ;;
    --comments) include_comments=1 ;;
    *) ref="$arg" ;;
  esac
done

[ -n "$ref" ] || { echo "error: no issue reference given" >&2; show_help >&2; exit 2; }

# --- parse reference -------------------------------------------------------
owner=""; repo=""; number=""

if [[ "$ref" =~ ^https?://github\.com/([^/]+)/([^/]+)/issues/([0-9]+)([/?#].*)?$ ]]; then
  owner="${BASH_REMATCH[1]}"; repo="${BASH_REMATCH[2]}"; number="${BASH_REMATCH[3]}"
elif [[ "$ref" =~ ^([^/#]+)/([^/#]+)#([0-9]+)$ ]]; then
  owner="${BASH_REMATCH[1]}"; repo="${BASH_REMATCH[2]}"; number="${BASH_REMATCH[3]}"
elif [[ "$ref" =~ ^[0-9]+$ ]] && command -v git >/dev/null 2>&1; then
  # Bare number: derive owner/repo from the current git remote.
  remote_url="$(git remote get-url origin 2>/dev/null || true)"
  if [[ "$remote_url" =~ github\.com[:/]([^/]+)/([^/.]+)(\.git)?$ ]]; then
    owner="${BASH_REMATCH[1]}"; repo="${BASH_REMATCH[2]}"; number="$ref"
  fi
fi

if [ -z "$number" ] || [ -z "$owner" ] || [ -z "$repo" ]; then
  echo "error: could not parse issue reference: $ref" >&2
  echo "  expected: https://github.com/owner/repo/issues/N  or  owner/repo#N  or  N" >&2
  exit 2
fi

# --- resolve auth token ----------------------------------------------------
# Priority:
#   1. $GH_TOKEN / $GITHUB_TOKEN  (set in shell rc or opencode config)
#   2. gh hosts.yml (standard + Flatpak)  (works without gh in PATH)
#   3. $HOME/.local/bin/gh        (user-installed binary, absolute path)
#   4. gh in PATH                 (system-installed)
token="${GH_TOKEN:-${GITHUB_TOKEN:-}}"

# Try reading oauth_token directly from gh's hosts.yml (standard + Flatpak locations)
if [ -z "$token" ]; then
  for hosts_file in \
    "$HOME/.config/gh/hosts.yml" \
    "$HOME/.var/app/ai.opencode.opencode/config/gh/hosts.yml" \
    "${XDG_CONFIG_HOME:-$HOME/.config}/gh/hosts.yml"; do
    if [ -f "$hosts_file" ]; then
      t="$(grep -oE 'oauth_token:[[:space:]]*[A-Za-z0-9_]+' "$hosts_file" 2>/dev/null | head -1 | sed 's/.*oauth_token:[[:space:]]*//' || true)"
      if [ -n "$t" ]; then token="$t"; break; fi
    fi
  done
fi

# Try absolute user-installed gh first (works even when ~/.local/bin not in PATH)
if [ -z "$token" ] && [ -x "$HOME/.local/bin/gh" ]; then
  token="$("$HOME/.local/bin/gh" auth token 2>/dev/null || true)"
fi

# Then try gh in PATH
if [ -z "$token" ] && command -v gh >/dev/null 2>&1; then
  token="$(gh auth token 2>/dev/null || true)"
fi

if [ -z "$token" ]; then
  echo "error: no auth token available. Set GH_TOKEN env var or run 'gh auth login'." >&2
  exit 4
fi

api="https://api.github.com/repos/$owner/$repo/issues/$number"

curl_opts=( -sS -H "Accept: application/vnd.github+json" -H "X-GitHub-Api-Version: 2022-11-28" )
if [ -n "$token" ]; then
  curl_opts+=( -H "Authorization: Bearer $token" )
fi

tmp_json="$(mktemp)"; tmp_comments="$(mktemp)"
trap 'rm -f "$tmp_json" "$tmp_comments"' EXIT

http_code="$(curl "${curl_opts[@]}" -o "$tmp_json" -w "%{http_code}" "$api" || true)"

case "$http_code" in
  200) : ;;
  404)
    echo "error: 404 Not Found for $owner/$repo#$number" >&2
    echo "  The issue/repo does not exist, or it is private and no token was provided." >&2
    if [ -z "$token" ]; then
      echo "  For private repos set GH_TOKEN or run 'gh auth login'." >&2
    fi
    exit 3 ;;
  403)
    msg="$(python3 -c 'import sys,json;print(json.load(open(sys.argv[1])).get("message","forbidden"))' "$tmp_json" 2>/dev/null || true)"
    echo "error: 403 Forbidden ($msg)" >&2
    echo "  Likely a rate limit or missing token scope. Check 'X-RateLimit-Remaining' / retry later." >&2
    exit 4 ;;
  *)
    echo "error: unexpected HTTP $http_code from $api" >&2
    head -c 400 "$tmp_json" >&2; echo >&2
    exit 5 ;;
esac

if [ "$include_comments" -eq 1 ]; then
  curl "${curl_opts[@]}" -o "$tmp_comments" \
    "$api/comments?per_page=100" >/dev/null 2>&1 || echo '[]' > "$tmp_comments"
else
  echo '[]' > "$tmp_comments"
fi

# --- render ----------------------------------------------------------------
python3 - "$tmp_json" "$tmp_comments" <<'PY'
import json, sys

issue = json.load(open(sys.argv[1]))
comments = json.load(open(sys.argv[2]))

def d(v):
    return v if v else "—"

labels = ", ".join(l["name"] for l in issue.get("labels", [])) or "—"
assignees = ", ".join(a["login"] for a in issue.get("assignees", [])) or "—"
milestone = (issue.get("milestone") or {}).get("title") or "—"
author = (issue.get("user") or {}).get("login", "—")

print(f"# {issue['title']}")
print()
print(f"**Issue:** #{issue['number']}  |  **State:** {issue['state']}"
      + (f"  |  **Reason:** {issue.get('state_reason')}" if issue.get("state_reason") else ""))
print(f"**Repo:** {issue['repository_url'].rsplit('/repos/', 1)[-1]}")
print(f"**Author:** {author}  |  **Assignees:** {assignees}")
print(f"**Labels:** {labels}")
print(f"**Milestone:** {milestone}  |  **Comments:** {issue.get('comments', 0)}")
print(f"**URL:** {issue.get('html_url', '')}")
print(f"**Created:** {issue.get('created_at')}  |  **Updated:** {issue.get('updated_at')}")
if issue.get("closed_at"):
    print(f"**Closed:** {issue['closed_at']}")
print()
print("---")
print()
body = issue.get("body") or "_(no description)_"
print(body.rstrip())

if comments:
    print()
    print("---")
    print()
    print(f"## Comments ({len(comments)})")
    for c in comments:
        login = (c.get("user") or {}).get("login", "?")
        print()
        print(f"### {login} — {c.get('created_at')}")
        print()
        print((c.get("body") or "").rstrip())
PY
