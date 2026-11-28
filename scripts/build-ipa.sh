#!/usr/bin/env bash
# Crea EDH-Offline.ipa NON firmato, da installare con SideStore (che lo firma con
# l'Apple ID gratuito di chi lo installa). Da eseguire su un Mac con Xcode.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "› build web + sync iOS"
npm install --silent
node build.mjs
npx cap sync ios

OUT=build/ios
rm -rf "$OUT"
mkdir -p "$OUT"

echo "› compilazione iOS (Release, senza firma)"
xcodebuild \
  -project ios/App/App.xcodeproj \
  -scheme App \
  -configuration Release \
  -sdk iphoneos \
  -destination 'generic/platform=iOS' \
  -derivedDataPath "$OUT/dd" \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" \
  build | tail -n 5

APP="$OUT/dd/Build/Products/Release-iphoneos/App.app"
[ -d "$APP" ] || { echo "App.app non trovata in $APP"; exit 1; }

echo "› impacchetto .ipa"
mkdir -p "$OUT/Payload"
cp -R "$APP" "$OUT/Payload/"
( cd "$OUT" && rm -f ../../EDH-Offline.ipa && zip -qry ../../EDH-Offline.ipa Payload )

echo "✓ Creato: $(pwd)/EDH-Offline.ipa"
echo "  Mandalo all'altro dispositivo (AirDrop, cloud, GitHub Release) e installalo con SideStore."
