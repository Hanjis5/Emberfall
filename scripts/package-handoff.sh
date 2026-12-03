#!/usr/bin/env bash
# Zips the project for hand-off to release/emberfall-project.zip (no deps, tools, build outputs, secrets).
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p release
OUT="release/emberfall-project.zip"
rm -f "$OUT"
if command -v zip >/dev/null 2>&1; then
  zip -qr "$OUT" . \
    -x 'node_modules/*' 'tools/*' '.git/*' 'dist/*' 'dist-content/*' 'release/*' \
       'android/.gradle/*' 'android/build/*' 'android/app/build/*' 'android/capacitor-cordova-android-plugins/build/*' \
       'android/local.properties' 'android/app/src/main/assets/public/*' 'android/.idea/*' \
       '*.jks' '*.keystore' '.env' '.env.*' '*.log' 'android-notes/.render-tmp/*'
else
  python3 - "$OUT" <<'PY'
import os, sys, zipfile, fnmatch
out = sys.argv[1]
skip_dirs = {'node_modules','tools','.git','dist','dist-content','release','.gradle','build','.idea','.render-tmp'}
skip_files = ['local.properties','*.jks','*.keystore','.env','.env.*','*.log']
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for d, dirs, files in os.walk('.'):
        dirs[:] = [x for x in dirs if x not in skip_dirs]
        if d.startswith('./android/app/src/main/assets/public'): continue
        for f in files:
            if any(fnmatch.fnmatch(f, p) for p in skip_files): continue
            z.write(os.path.join(d, f))
PY
fi
echo "wrote $OUT ($(du -h "$OUT" | cut -f1))"
