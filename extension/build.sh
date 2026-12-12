#!/usr/bin/env bash
# Builds the extension zip served by the app (web/public/seekers-autofill.zip). The fill engine lives in web/public/autofill/engine.js.
set -e
cd "$(dirname "$0")"
cp ../web/public/autofill/engine.js engine.js
rm -f ../web/public/seekers-autofill.zip
zip -qr ../web/public/seekers-autofill.zip manifest.json background.js content.js engine.js popup.html popup.js icons
echo "built web/public/seekers-autofill.zip"
