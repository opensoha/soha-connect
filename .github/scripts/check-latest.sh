#!/usr/bin/env bash
set -euo pipefail

# A missing release is only valid for the initial version. API failures must stop publication.
if [[ "$VERSION" == 0.2.0 ]]; then
  stable="$(gh api --paginate "repos/$GITHUB_REPOSITORY/releases" --jq '.[] | select(.draft == false and .prerelease == false) | .tag_name')"
  [[ -n "$stable" ]] || exit 0
fi
previous_tag="$(gh api "repos/$GITHUB_REPOSITORY/releases/latest" --jq .tag_name)"
unset GH_TOKEN
go run ./tools/updaterelease check-version --root . --version "$VERSION" --previous-tag "$previous_tag"
printf '%s\n' "$previous_tag"
