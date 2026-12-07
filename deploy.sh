#!/usr/bin/env bash
# Deploy PDF Glue to Cloudflare Pages (free static hosting) by direct upload.
#
# Usage:
#   ./deploy.sh preview       # uploads to the "pr-1" preview branch  -> https://pr-1.pdfglue.pages.dev
#   ./deploy.sh production    # uploads to the "main" production branch -> https://pdfglue.pages.dev
#
# Needs:
#   - CLOUDFLARE_API_TOKEN: a Cloudflare API token with "Cloudflare Pages: Edit".
#     If it isn't set, the script reads it from CLOUDFLARE_API_TOKEN_FILE
#     (default: /workspace/accounts/cloudflare-api-token.txt). The token is never printed.
#   - CLOUDFLARE_ACCOUNT_ID (defaults to the account that owns the pdfglue project).
#   - wrangler. The script uses ./node_modules/.bin/wrangler if present, otherwise "npx wrangler".
#
# What gets uploaded: the app files only (index.html, lib/, dist/, build.py, netlify.toml).
# Left out: .git, tests/, node_modules/, dot-files and local caches. The list is in .assetsignore,
# and the script copies only the allowed files into a clean temporary folder before uploading.

set -euo pipefail

cd "$(dirname "$0")"

target="${1:-preview}"
case "$target" in
  production) branch="main" ;;
  preview)    branch="pr-1" ;;
  *) echo "Usage: $0 [preview|production]" >&2; exit 1 ;;
esac

project="pdfglue"
export CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-a7c6734ae331c704aea86eec3711aa2e}"
if [[ -z "${CLOUDFLARE_API_TOKEN:-}" ]]; then
  token_file="${CLOUDFLARE_API_TOKEN_FILE:-/workspace/accounts/cloudflare-api-token.txt}"
  if [[ ! -r "$token_file" ]]; then
    echo "Set CLOUDFLARE_API_TOKEN (or CLOUDFLARE_API_TOKEN_FILE) first." >&2
    exit 1
  fi
  CLOUDFLARE_API_TOKEN="$(tr -d '\r\n' < "$token_file")"
  export CLOUDFLARE_API_TOKEN
fi

# Wrangler wants to write a small cache; keep it out of /node_modules (not writable here).
export WRANGLER_CACHE_DIR="${WRANGLER_CACHE_DIR:-/tmp/pdfglue-wrangler-cache}"

if [[ -x ./node_modules/.bin/wrangler ]]; then
  wrangler=(./node_modules/.bin/wrangler)
else
  wrangler=(npx --yes wrangler)
fi

# Build a clean folder with just the files the site needs.
stage="$(mktemp -d)"
trap 'rm -rf "$stage"' EXIT
for item in index.html build.py netlify.toml lib dist; do
  [[ -e "$item" ]] && cp -r "$item" "$stage/"
done
# Drop anything hidden or listed in .assetsignore that slipped in (for example dist/.DS_Store).
find "$stage" -name '.*' -not -name '.' -prune -exec rm -rf {} + 2>/dev/null || true
find "$stage" -type d \( -name tests -o -name node_modules \) -prune -exec rm -rf {} + 2>/dev/null || true

echo "Uploading these files to Cloudflare Pages project '$project', branch '$branch':"
(cd "$stage" && find . -type f | sort)

commit="$(git rev-parse HEAD 2>/dev/null || true)"
"${wrangler[@]}" pages deploy "$stage" \
  --project-name "$project" \
  --branch "$branch" \
  ${commit:+--commit-hash "$commit"} \
  --commit-dirty=false
