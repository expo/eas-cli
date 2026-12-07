#!/usr/bin/env bash

set -eo pipefail
set -x

ROOT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )"/../../.. && pwd )"

OUTPUT_FILE=$1

if [[ -z "$OUTPUT_FILE" ]]; then
  echo "Please specify the output file (.tar.gz)"
  echo "Usage: ./package-for-workers.sh OUTPUT_FILE"
  echo "Example: ./package-for-workers.sh eas-cli.tar.gz"
  exit 1
fi

tmp_dir=""
cleanup() {
  if [[ -n "$tmp_dir" ]]; then
    rm -rf "$tmp_dir"
  fi
}
trap cleanup EXIT

tmp_dir=$(mktemp -d)

copy_manifest() {
  src=$1
  dst=$2
  mkdir -p "$dst"
  cp "$src/package.json" "$dst/package.json"
}

copy_package() {
  src=$1
  dst=$2
  copy_manifest "$src" "$dst"
  for item in tsconfig.json tsconfig.build.json src bin schema; do
    if [[ -e "$src/$item" ]]; then
      cp -r "$src/$item" "$dst/$item"
    fi
  done
}

cp "$ROOT_DIR/package.json" "$ROOT_DIR/yarn.lock" "$ROOT_DIR/.yarnrc.yml" "$tmp_dir/"
cp -r "$ROOT_DIR/ts-declarations" "$tmp_dir/"

for package_dir in "$ROOT_DIR"/packages/*; do
  if [[ -f "$package_dir/package.json" ]]; then
    copy_manifest "$package_dir" "$tmp_dir/packages/$(basename "$package_dir")"
  fi
done

YARN_ENABLE_SCRIPTS=false yarn --cwd "$tmp_dir" install --immutable

while IFS= read -r package_dir; do
  location="packages/$(basename "$package_dir")"
  copy_package "$ROOT_DIR/$location" "$tmp_dir/$location"
done < <(yarn --cwd "$tmp_dir" workspaces foreach --recursive --from eas-cli exec pwd | grep '^/')

yarn --cwd "$tmp_dir" workspaces foreach --recursive --from eas-cli --topological run build
yarn --cwd "$tmp_dir/packages/eas-cli" run -T oclif manifest
YARN_ENABLE_SCRIPTS=false yarn --cwd "$tmp_dir" workspaces focus --production eas-cli

version=$(jq -r .version "$tmp_dir/packages/eas-cli/package.json")
reported_version=$(node "$tmp_dir/node_modules/eas-cli/bin/run" --version)
if [[ "$reported_version" != "eas-cli/$version "* ]]; then
  echo "The packaged eas-cli reports '$reported_version', but packages/eas-cli/package.json is at $version." >&2
  echo "The focused install likely did not link the built eas-cli. Check the build and focus output above." >&2
  exit 1
fi

tar czf "$OUTPUT_FILE" -C "$tmp_dir" .

echo "Tarball is ready: $OUTPUT_FILE"
