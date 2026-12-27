#!/bin/sh
# Packs a program that is built already, into dist/. It works on every system that has Node:
#
#   scripts/pack.sh windows target/release/vrx.exe
#   scripts/pack.sh linux target/release/vrx
#
# A program for Linux only runs where the C library is as new as where it was built. So
# scripts/build-linux.sh builds the one for other people.
#
# With VRX_RELEASED=1, as the program was built, too, it packs VRX itself with its update
# file, and puts the program alone beside them. Otherwise it packs "VRX Preview", which can be
# installed beside VRX.
set -eu
[ $# -eq 2 ] || { sed -n '2,13s/^# \{0,1\}//p' "$0"; exit 2; }
system=$1
program=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
cd "$(dirname "$0")/.."

# Another one is only for trying out an update.
own() { sed -n '/^\[workspace.package\]/,/^$/s/^version = "\(.*\)"$/\1/p' Cargo.toml; }
version=${VRX_VERSION:-$(own)}
# Two versions in dist/ would be two update files, and nobody could say which one counts.
other=
for file in dist/*; do
  case ${file##*/} in
    *[-_]"$version"-setup.exe | *-"$version".exe) ;;
    *-"$version"-x86_64.AppImage | *_"$version"_amd64.deb) ;;
    *.yml) grep -Fqx "version: $version" "$file" || other=$file ;;
    *.exe | *.AppImage | *.deb) other=$file ;;
  esac
done
if [ "$other" ]; then
  echo "$other is not of $version. Move away what is in dist/, then start this again." >&2
  exit 1
fi
# What a package has belongs to the system, and only that changes it.
umask 022
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/app" "$work/resources"
cp LICENSE "$work/app/LICENSE.txt"
cp crates/vrx-licenses/LICENSES.txt "$work/app"
cp crates/vrx-app/assets/windows/icon.ico packaging/windows.nsh "$work/resources"
cp packaging/linux/*.sh "$work/resources"
cp -R crates/vrx-app/assets/linux "$work/resources/icons"
cp packaging/electron-builder.yml "$work/"

# The channel is the word in "2.0.0-dev.1". A finished one has none.
case $version in
  *-*) channel=${version#*-}; channel=${channel%%.*} ;;
  *) channel=latest ;;
esac
# `name` is the folder's, in Programs. `identity` is IDENTITY in crates/vrx-app/src/start.rs.
if [ "${VRX_RELEASED:-}" ]; then
  name=vrx; program_name=vrx; identity=com.imperix.vrx
  # Nothing is published from here: the release workflow does that, once everything is there.
  # But only with this the tool writes the update file.
  set -- -c.publish.provider=github -c.publish.owner=Imperix1155 -c.publish.repo=VRX \
    "-c.publish.channel=$channel"
else
  # The installer of VRX closes whatever runs from a folder that begins with "vrx".
  name=preview-of-vrx; program_name=vrx-preview; identity=VRX.Preview
  set -- -c.appId=VRX.Preview "-c.productName=VRX Preview" \
    -c.win.executableName=$program_name "-c.nsis.artifactName=VRX-Preview-\${version}-setup.\${ext}" \
    -c.linux.executableName=$program_name -c.deb.packageName=$program_name \
    "-c.appImage.artifactName=VRX-Preview-\${version}-\${arch}.\${ext}" \
    "-c.deb.artifactName=VRX-Preview_\${version}_\${arch}.\${ext}"
fi
cat > "$work/package.json" <<JSON
{
  "name": "$name",
  "desktopName": "$identity",
  "version": "$version",
  "description": "See who is online and where, and join them",
  "author": "Imperix1155",
  "license": "MIT",
  "homepage": "https://github.com/Imperix1155/VRX",
  "repository": "github:Imperix1155/VRX",
  "private": true
}
JSON

# Exactly what packaging/package-lock.json names, and nothing of it runs while it is fetched.
if [ -z "${ELECTRON_BUILDER:-}" ]; then
  npm ci --prefix packaging --ignore-scripts --no-audit --no-fund
fi
pack() {
  # shellcheck disable=SC2086 # Another tool may come with words of its own.
  ${ELECTRON_BUILDER:-node packaging/node_modules/electron-builder/cli.js} "$@" \
    --x64 --prepackaged "$work/app" --projectDir "$work" --publish never
}
case $system in
  windows)
    cp "$program" "$work/app/$program_name.exe"
    pack --win nsis "$@"
    [ -z "${VRX_RELEASED:-}" ] || cp "$program" "$work/out/VRX-$version.exe"
    ;;
  linux)
    cp "$program" "$work/app/$program_name"
    chmod 755 "$work/app/$program_name"
    needs=$(LC_ALL=C grep -ao 'GLIBC_2\.[0-9]*' "$program" | sort -t. -k2 -n | tail -1)
    # "Pre", so that a system with an older one says no before anything of the VRX that is
    # there is gone.
    set -- "$@" "-c.deb.fpm=--deb-pre-depends=libc6 (>= ${needs#GLIBC_})"
    # What makes the AppImage. By itself, the tool would put libraries from it beside VRX that
    # only Electron asks for.
    parts=appimage-tools-runtime-20251108.tar.gz
    from=https://github.com/electron-userland/electron-builder-binaries/releases/download
    curl -fsSL "$from/appimage%401.0.2/$parts" -o "$work/$parts"
    print=a784a8c26331ec2e945c23d6bdb14af5c9df27f5939825d84b8709c61dc81eb0
    [ "$(openssl dgst -sha256 -r "$work/$parts" | cut -d ' ' -f 1)" = $print ] ||
      { echo "$parts is not the right one." >&2; exit 1; }
    mkdir "$work/appimage"
    tar -xzf "$work/$parts" -C "$work/appimage"
    rm -rf "$work"/appimage/lib/x64/*
    export APPIMAGE_TOOLS_PATH="$work/appimage"
    # The tool has one of these for Electron, but takes what is there already. Whatever
    # VRX opens, like a browser, must not hear of libraries in here.
    cat > "$work/app/AppRun" <<RUN
#!/bin/sh
exec "\$(dirname "\$(readlink -f "\$0")")/$program_name" "\$@"
RUN
    chmod 755 "$work/app/AppRun"
    # The rest is for the AppImage, or for the updater that VRX 1 had. What comes in from
    # somewhere else has to stand behind that.
    set -- "$@" "-c.deb.fpm=--exclude=opt/*/AppRun" "-c.deb.fpm=--exclude=opt/*/resources" \
      "-c.deb.fpm=--exclude=opt/*/usr" \
      "-c.deb.fpm=$work/app/LICENSE.txt=/usr/share/doc/$program_name/copyright"
    if [ "${VRX_RELEASED:-}" ]; then
      about=usr/share/metainfo/com.imperix.vrx.metainfo.xml
      mkdir -p "$work/app/${about%/*}"
      cp "packaging/linux/${about##*/}" "$work/app/$about"
      set -- "$@" "-c.deb.fpm=$work/app/$about=/$about"
    fi
    pack --linux AppImage deb "$@"
    ;;
  *) echo "Nobody can pack VRX for $system yet." >&2; exit 2 ;;
esac
mkdir -p dist
# The tool writes an update file for a preview, too, but a preview never updates itself.
[ "${VRX_RELEASED:-}" ] || rm -f "$work"/out/*.yml
find "$work/out" -maxdepth 1 -type f \( -name '*.exe' -o -name '*.AppImage' -o -name '*.deb' \
  -o -name '*.yml' \) ! -name 'builder-*' -exec cp {} dist/ \;
ls -l dist
