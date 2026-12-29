#!/bin/bash
# Generate app icons from the Onça Salto source PNGs.
# Produces: resources/build/Assets.car, resources/build/icon.icns, resources/build/icon.png,
# resources/icon.png (tray) and resources/build/icon.ico.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$(dirname "$SCRIPT_DIR")")"
SRC_DIR="$SCRIPT_DIR/salto"
BUILD_DIR="$PROJECT_DIR/resources/build"
RESOURCES_DIR="$PROJECT_DIR/resources"
TMP_DIR=$(mktemp -d)

trap 'rm -rf "$TMP_DIR"' EXIT

echo "Generating icons from $SRC_DIR..."

# 1. Icons with bespoke small sizes and the 1024 relief artwork for larger slots.
ICONSET_DIR="$TMP_DIR/icon.iconset"
ASSETS_ICONSET_DIR="$TMP_DIR/icon.xcassets/icon.appiconset"
mkdir -p "$ICONSET_DIR" "$ASSETS_ICONSET_DIR" "$TMP_DIR/compile"

cp "$SRC_DIR/icone-salto-escuro-16.png" "$ICONSET_DIR/icon_16x16.png"
cp "$SRC_DIR/icone-salto-escuro-16@2x.png" "$ICONSET_DIR/icon_16x16@2x.png"
cp "$SRC_DIR/icone-salto-escuro-32.png" "$ICONSET_DIR/icon_32x32.png"
cp "$SRC_DIR/icone-salto-escuro-32@2x.png" "$ICONSET_DIR/icon_32x32@2x.png"
cp "$SRC_DIR/icone-salto-escuro-64@2x.png" "$ICONSET_DIR/icon_128x128.png"
sips -z 256 256 "$SRC_DIR/icone-salto-escuro-1024.png" --out "$TMP_DIR/icon_256.png" >/dev/null
sips -z 512 512 "$SRC_DIR/icone-salto-escuro-1024.png" --out "$TMP_DIR/icon_512.png" >/dev/null
cp "$TMP_DIR/icon_256.png" "$ICONSET_DIR/icon_128x128@2x.png"
cp "$TMP_DIR/icon_256.png" "$ICONSET_DIR/icon_256x256.png"
cp "$TMP_DIR/icon_512.png" "$ICONSET_DIR/icon_256x256@2x.png"
cp "$TMP_DIR/icon_512.png" "$ICONSET_DIR/icon_512x512.png"
cp "$SRC_DIR/icone-salto-escuro-1024.png" "$ICONSET_DIR/icon_512x512@2x.png"

iconutil -c icns "$ICONSET_DIR" -o "$BUILD_DIR/icon.icns"
echo "  -> resources/build/icon.icns"

# 2. Asset catalog fallback for macOS 26+ (CFBundleIconName = icon).
cat > "$TMP_DIR/icon.xcassets/Contents.json" <<'JSON'
{"info":{"author":"xcode","version":1}}
JSON
cat > "$ASSETS_ICONSET_DIR/Contents.json" <<'JSON'
{
  "images": [
    {"idiom":"mac","scale":"1x","size":"16x16","filename":"icon_16.png"},
    {"idiom":"mac","scale":"2x","size":"16x16","filename":"icon_32.png"},
    {"idiom":"mac","scale":"1x","size":"32x32","filename":"icon_32.png"},
    {"idiom":"mac","scale":"2x","size":"32x32","filename":"icon_64.png"},
    {"idiom":"mac","scale":"1x","size":"128x128","filename":"icon_128.png"},
    {"idiom":"mac","scale":"2x","size":"128x128","filename":"icon_256.png"},
    {"idiom":"mac","scale":"1x","size":"256x256","filename":"icon_256.png"},
    {"idiom":"mac","scale":"2x","size":"256x256","filename":"icon_512.png"},
    {"idiom":"mac","scale":"1x","size":"512x512","filename":"icon_512.png"},
    {"idiom":"mac","scale":"2x","size":"512x512","filename":"icon_512@2x.png"}
  ],
  "info":{"author":"xcode","version":1}
}
JSON
cp "$SRC_DIR/icone-salto-escuro-16.png" "$ASSETS_ICONSET_DIR/icon_16.png"
cp "$SRC_DIR/icone-salto-escuro-32.png" "$ASSETS_ICONSET_DIR/icon_32.png"
cp "$SRC_DIR/icone-salto-escuro-32@2x.png" "$ASSETS_ICONSET_DIR/icon_64.png"
cp "$SRC_DIR/icone-salto-escuro-64@2x.png" "$ASSETS_ICONSET_DIR/icon_128.png"
cp "$TMP_DIR/icon_256.png" "$ASSETS_ICONSET_DIR/icon_256.png"
cp "$TMP_DIR/icon_512.png" "$ASSETS_ICONSET_DIR/icon_512.png"
cp "$SRC_DIR/icone-salto-escuro-1024.png" "$ASSETS_ICONSET_DIR/icon_512@2x.png"
xcrun actool \
  --compile "$TMP_DIR/compile" \
  --platform macosx \
  --minimum-deployment-target 13.4 \
  --app-icon icon \
  --output-partial-info-plist "$TMP_DIR/partial.plist" \
  "$TMP_DIR/icon.xcassets" >/dev/null
cp "$TMP_DIR/compile/Assets.car" "$BUILD_DIR/Assets.car"
echo "  -> resources/build/Assets.car"

# 3. PNG fallbacks.
cp "$SRC_DIR/icone-salto-escuro-1024.png" "$BUILD_DIR/icon.png"
echo "  -> resources/build/icon.png (1024x1024)"
sips -s format png --resampleWidth 256 "$SRC_DIR/icone-salto-escuro-1024.png" --out "$RESOURCES_DIR/icon.png" >/dev/null 2>&1
echo "  -> resources/icon.png (256x256)"

# 4. Windows ICO from the trimmed 1024 render.
node "$PROJECT_DIR/config/scripts/desktop-distribution/windows/trim-windows-icon-source.mjs"
echo "  -> resources/build/icon.ico (trimmed, filled multi-size ICO)"

echo "Done! Icons generated in resources/build/ and resources/."
