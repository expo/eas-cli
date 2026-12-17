#!/usr/bin/env bash

set -eo pipefail
set -x

ROOT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )"/../../.. && pwd )"

if [[ -z "$1" ]]; then
  echo "Please specify the output file (.tar.gz)"
  echo "Usage: ./package-for-workers.sh OUTPUT_FILE"
  echo "Example: ./package-for-workers.sh eas-cli.tar.gz"
  exit 1
fi
OUTPUT_DIR="$( cd "$( dirname "$1" )" && pwd )"
OUTPUT_FILE="$OUTPUT_DIR/$( basename "$1" )"

cd "$ROOT_DIR"

YARN_ENABLE_SCRIPTS=false yarn install --immutable

yarn run -T lerna run build --scope eas-cli --include-dependencies
(cd packages/eas-cli && yarn run -T oclif manifest)

workspace_dirs=$(yarn run -T lerna list --all --scope eas-cli --include-dependencies --parseable --loglevel silent)

YARN_ENABLE_SCRIPTS=false yarn workspaces focus eas-cli --production

package_paths=()
while IFS= read -r workspace_dir; do
  package_dir="packages/$(basename "$workspace_dir")"
  files=$(jq -r '.files[] | ltrimstr("/")' "$package_dir/package.json")
  package_paths+=("$package_dir/package.json")
  for file in $files; do
    package_paths+=("$package_dir/$file")
  done
done <<< "$workspace_dirs"

tar -czf "$OUTPUT_FILE" \
  --exclude='*.map' \
  --exclude='*.d.ts' \
  --exclude='*.d.mts' \
  --exclude='*.d.cts' \
  --exclude=node_modules/.cache \
  node_modules \
  packages/*/node_modules \
  "${package_paths[@]}"

tmp_dir=""
cleanup() {
  if [[ -n "$tmp_dir" ]]; then
    rm -rf "$tmp_dir"
  fi
}
trap cleanup EXIT

tmp_dir=$(mktemp -d)
tar -xzf "$OUTPUT_FILE" -C "$tmp_dir"

version=$(jq -r .version packages/eas-cli/package.json)
reported_version=$(node "$tmp_dir/node_modules/eas-cli/bin/run" --version)
if [[ "$reported_version" != "eas-cli/$version "* ]]; then
  echo "The packaged eas-cli reports '$reported_version', but packages/eas-cli/package.json is at $version." >&2
  echo "The focused install likely did not link the built eas-cli. Check the build and focus output above." >&2
  exit 1
fi

echo "Tarball is ready: $OUTPUT_FILE"
