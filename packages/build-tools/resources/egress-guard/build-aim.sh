#!/usr/bin/env bash
# Package an AIM runtime for local egress on an Apple silicon build machine.
# Use the SHA-256 from the trusted release pin, independent of the downloaded file.
set -euo pipefail

if [[ $# != 4 || ! $3 =~ ^[0-9a-f]{64}$ ]]; then
  echo "Usage: $0 AIM_REPO RUNTIME_TAR_GZ EXPECTED_SHA256 OUTPUT_TAR_GZ" >&2
  exit 2
fi
if [[ $(uname -sm) != 'Darwin arm64' || -e $4 || -L $4 ]]; then
  echo "Run on Apple silicon and choose a new output file." >&2
  exit 1
fi

guard=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
kit="$work/kit"
mkdir "$kit" "$work/src"
if [[ $(shasum -a 256 < "$2" | cut -d' ' -f1) != "$3" ]]; then
  echo "Incorrect AIM runtime SHA-256" >&2
  exit 1
fi
tar -xzf "$2" -C "$kit"
(cd "$kit" && shasum -a 256 --check --quiet SHA256SUMS)
revision=$(cat "$kit/SOURCE_REVISION")
[[ $revision =~ ^[0-9a-f]{40}$ ]]
# Use the exact sources shipped with this runtime, ignoring the checkout's worktree.
git -C "$1" archive "$revision" | tar -xf - -C "$work/src"

# AIM uses loopback UDP as an internal queue for DHCP. Route only the
# virtual router's replies through the host-side queue function.
git -C "$work/src" apply "$guard/aim-dhcp.patch"

dylib="$kit/bin/aim-egress.dylib"
xcrun --sdk macosx clang -std=c11 -Wall -Wextra -Werror -O2 \
  -target arm64-apple-macos15.0 -DEG_AIM_GUARD -dynamiclib \
  -install_name @loader_path/aim-egress.dylib -o "$dylib" "$guard/policy.c" "$guard/guard.c" "$guard/aim-dhcp.c"
# The guard must survive a clean environment on exec and be required even
# though linux-run has no direct references to its interposed functions.
(
  cd "$work/src"
  # Keep caller flags and pass remaps as single arguments, even for paths with spaces.
  separator=$'\x1f'
  encoded_rustflags=${CARGO_ENCODED_RUSTFLAGS-}
  if [[ -z ${CARGO_ENCODED_RUSTFLAGS+x} && -n ${RUSTFLAGS:-} ]]; then
    IFS=$' \t\n' read -r -a inherited_rustflags <<< "${RUSTFLAGS//$'\n'/ }"
    encoded_rustflags=$(IFS="$separator"; printf '%s' "${inherited_rustflags[*]-}")
  fi
  sysroot=$(rustc --print sysroot)
  remap_flags="--remap-path-prefix=$sysroot=/rust-toolchain"
  remap_flags+="${separator}--remap-path-prefix=$HOME=/build"
  export CARGO_ENCODED_RUSTFLAGS="${encoded_rustflags:+$encoded_rustflags$separator}$remap_flags"
  MACOSX_DEPLOYMENT_TARGET=15.0 cargo rustc --release --locked --target-dir target \
    -p aim-linux-abi --bin linux-run -- -C "link-arg=-Wl,-needed_library,$dylib"
)
runner="$work/src/target/release/linux-run"
if LC_ALL=C grep -aFq -- "$HOME" "$runner"; then
  echo "The AIM runner still embeds the build user's home directory." >&2
  exit 1
fi
codesign --verify --strict "$runner"
codesign --verify --strict "$dylib"
nm -gU "$dylib" | awk '$2 == "T" && $3 == "_eg_aim_proxy_only_guard_v1" { found = 1 } END { exit !found }'
nm -u "$runner" | awk '$NF == "_eg_aim_deliver_dhcp" { found = 1 } END { exit !found }'
codesign -d --entitlements - "$kit/bin/linux-run" > "$work/original.plist"
codesign -d --entitlements - "$runner" > "$work/guarded.plist"
cmp "$work/original.plist" "$work/guarded.plist"
otool -l "$runner" | awk '
  $1 == "cmd" { cmd = $2 }
  $1 == "name" && $2 == "@loader_path/aim-egress.dylib" && cmd == "LC_LOAD_DYLIB" { found = 1 }
  END { exit !found }
'

mv "$runner" "$kit/bin/linux-run"
cp "$guard/../../../../LICENSE-BUSL" "$kit/licenses/aim-egress-BUSL"
(cd "$kit" && find . -type f ! -name SHA256SUMS -exec shasum -a 256 {} + | LC_ALL=C sort) > "$kit/SHA256SUMS"
COPYFILE_DISABLE=1 tar -czf "$work/runtime.tar.gz" -C "$kit" .
mv "$work/runtime.tar.gz" "$4"
wc -c < "$4"
shasum -a 256 "$4"
