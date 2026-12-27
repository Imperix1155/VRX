#!/bin/sh
# Fetches the programs that `scripts/ci.sh rules` needs into target/ci-tools. Nothing is
# installed. Each one is exactly the file named here, or it is thrown away.
#
# For a newer one, change its number and both sums. GitHub shows them beside the files of a
# release.
set -eu
cd "$(dirname "$0")/.."

case $(uname -s)-$(uname -m) in
  Linux-x86_64) files="
    rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_linux_amd64.tar.gz 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8
    zizmorcore/zizmor/releases/download/v1.33.1/zizmor-x86_64-unknown-linux-gnu.tar.gz 3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43
    gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz 551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
    koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.linux.x86_64.tar.gz 11b3672390576d2dc9d7172d52d51a90f917100b07e0f840a1a96bcc6bc9294e
    EmbarkStudios/cargo-deny/releases/download/0.22.3/cargo-deny-0.22.3-x86_64-unknown-linux-musl.tar.gz f035cdae94653ba549241b4ef9e442b35649e9f7f5c1ee462381571763a9ff8c
  " ;;
  Darwin-arm64) files="
    rhysd/actionlint/releases/download/v1.7.12/actionlint_1.7.12_darwin_arm64.tar.gz aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f
    zizmorcore/zizmor/releases/download/v1.33.1/zizmor-aarch64-apple-darwin.tar.gz 68516d45723aac36e9c87c47d56e8418009fcb919c6ceb44514d85b9d0c1c011
    gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_darwin_arm64.tar.gz b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5
    koalaman/shellcheck/releases/download/v0.12.0/shellcheck-v0.12.0.darwin.aarch64.tar.gz c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307
    EmbarkStudios/cargo-deny/releases/download/0.22.3/cargo-deny-0.22.3-aarch64-apple-darwin.tar.gz be9bf38764d7b87998a27cd1897e507161bd6ac18fca12609cb292b6853ba4c9
  " ;;
  *) echo "There are no tools for this system here, only for Linux and Macs." >&2; exit 2 ;;
esac

# What is there already stays, when it came from this very list.
tools=target/ci-tools
if [ "$(cat "$tools/list" 2>/dev/null)" = "$files" ]; then exit 0; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if command -v sha256sum >/dev/null; then sum=sha256sum; else sum="shasum -a 256"; fi

rm -rf "$tools"
mkdir -p "$tools" "$work/all"
echo "$files" | while read -r file expected; do
  [ "$file" ] || continue
  curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 3 \
    --output "$work/file" "https://github.com/$file"
  is=$($sum "$work/file")
  if [ "${is%% *}" != "$expected" ]; then
    echo "$file is not the file it should be." >&2
    exit 1
  fi
  tar -xzf "$work/file" -C "$work/all"
done
for tool in actionlint zizmor gitleaks shellcheck cargo-deny; do
  find "$work/all" -type f -name "$tool" -exec cp {} "$tools/" \;
  [ -x "$tools/$tool" ] || { echo "$tool did not come along." >&2; exit 1; }
done
echo "$files" > "$tools/list"
