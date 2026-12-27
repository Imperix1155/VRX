#!/bin/sh
# Builds "VRX Preview" as a Mac app you can double-click, in dist/. It installs
# nothing and keeps its settings apart from the VRX in Applications.
set -eu
cd "$(dirname "$0")/.."

cargo build --release --locked --package vrx-app
# "2.0.0-dev.0" without the end: macOS only takes numbers here.
version=$(cargo pkgid --package vrx-app | sed 's/.*[#@]//; s/-.*//')
app="dist/VRX Preview.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "${CARGO_TARGET_DIR:-target}/release/vrx" "$app/Contents/MacOS/vrx"
cp crates/vrx-app/assets/mac/icon.icns "$app/Contents/Resources/icon.icns"
cat > "$app/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>VRX Preview</string>
  <key>CFBundleIdentifier</key><string>com.imperix.vrx.rust-preview</string>
  <key>CFBundleExecutable</key><string>vrx</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>$version</string>
  <key>LSApplicationCategoryType</key><string>public.app-category.social-networking</string>
  <key>LSMinimumSystemVersion</key><string>11.0</string>
  <key>NSHighResolutionCapable</key><true/>
  <key>NSSupportsAutomaticGraphicsSwitching</key><true/>
</dict>
</plist>
PLIST
# macOS runs unsigned programs only when they were built on the same Mac.
codesign --force --sign - "$app"
echo "$app"
