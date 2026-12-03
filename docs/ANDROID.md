# Android build and Play hand-off

App id `com.hemiller.emberfall`, versionName `0.1.0`, versionCode `1` (edit `android/app/build.gradle`; versionCode must increase on every Play upload).
Capacitor 8 (`@capacitor/core|cli|android|status-bar|splash-screen`), minSdk 24, compile/targetSdk 36, landscape only (sensorLandscape), fullscreen immersive, `allowBackup=false`, cleartext disabled, only the `INTERNET` permission, no `server.url` (the web bundle ships inside the app).

Requirements: Node >= 22, JDK 21 (Capacitor 8 / AGP 8.13 need Java 21, not 17), Android SDK with `platforms;android-36`, `build-tools;36.0.0`, `platform-tools`.

## Build the debug APK (CLI)
```bash
npm ci
npm run verify:release          # production web build, fails if admin code leaked into dist/
npx cap sync android            # copies dist/ into android/app/src/main/assets/public
echo "sdk.dir=$ANDROID_HOME" > android/local.properties   # gitignored
cd android && ./gradlew assembleDebug
# -> android/app/build/outputs/apk/debug/app-debug.apk
```
`npm run android:debug` does build + sync + assembleDebug. Install: `adb install -r app-debug.apk`.
Regenerate icons/splash from the procedural lantern art with `npm run assets:android` (`scripts/release-assets.mjs`, needs headless Chromium; set `CHROME_BIN`). A 512px Play Store icon is written to `android-notes/play-store-icon-512.png`.

## Build in Android Studio
`npm run build && npx cap sync android`, then `npx cap open android` (or open the `android/` folder). Let Gradle sync, choose the `app` run config, Run. Use Build > Generate Signed Bundle / APK for releases.

## aarch64 Linux hosts (how the debug APK in this repo was built)
Google ships `aapt2` for x86-64 only, so AGP fails on aarch64 with `Syntax error: word unexpected`. What worked, all user-space, no root:
1. JDK 21 Temurin aarch64 tarball and `commandlinetools` + `sdkmanager "platform-tools" "platforms;android-36" "build-tools;36.0.0"`.
2. Community aarch64 `aapt2` 2.20 (build-tools 36) taken from `kaspersigi/android-sdk-linux-aarch64` release v1.0.12 (sha256 of the zip `23f7a657...a9de`). It needs glibc >= 2.38 and this host has 2.35, so it is launched through a user-space glibc 2.41 (Debian `libc6`, `libgcc-s1`, `libstdc++6` debs extracted to a folder) with `ld-linux-aarch64.so.1 --library-path`.
3. Point Gradle at a wrapper script with `./gradlew assembleDebug -Pandroid.aapt2FromMavenOverride=/path/to/aapt2-wrapper` (command line only; nothing committed).
Debian's own `aapt2` (2.19, Android 10 era) is too old for AGP 8.13 (`unknown option '--source-path'`). On an x86-64 machine none of this is needed. Treat the community binary as untrusted for release signing; do the final release build on a normal x86-64 machine or in CI.

## Release keystore (never commit it)
```bash
keytool -genkeypair -v -keystore ~/emberfall-upload.jks -alias emberfall -keyalg RSA -keysize 2048 -validity 10000
```
Back it up offline together with the passwords. Enrol in Play App Signing: Google keeps the app-signing key and this becomes the upload key. Provide credentials through `~/.gradle/gradle.properties` (`EMBERFALL_STORE_FILE`, `EMBERFALL_STORE_PASSWORD`, `EMBERFALL_KEY_ALIAS`, `EMBERFALL_KEY_PASSWORD`) and add a `signingConfigs.release` block in `android/app/build.gradle` that reads them with `project.findProperty(...)`. `*.jks`, `*.keystore` and `release/` are gitignored; keep it that way.

## AAB vs APK
Play requires an Android App Bundle for new apps: `cd android && ./gradlew bundleRelease` -> `app/build/outputs/bundle/release/app-release.aab`. Use APKs (`assembleDebug`, or `assembleRelease` signed) only for sideload testing. Test the AAB via Play Console internal testing before production.

## Play Console checklist
- App created, package `com.hemiller.emberfall`, Play App Signing on, target API 36 (satisfies current target level requirement), 64-bit (pure web, no native libs).
- Store listing: 512px icon (`android-notes/play-store-icon-512.png`), 1024x500 feature graphic, 2+ phone screenshots (portrait), short/full description.
- Privacy policy URL: REQUIRED (the app has accounts, purchases and, later, network sync). Host it before submission; not yet written.
- Data safety form: declare account identifiers (username/account id), purchase history, in-app save data, device or other ids if Play Games/analytics are added; state data is encrypted in transit; state deletion path (account deletion URL is also required when accounts can be created in-app). Currently the app is local-first and sends nothing.
- Content rating questionnaire (IARC): fantasy violence, simulated gambling-like mechanic (gacha summons), in-app purchases with random items.
- Ads declaration: none. Target audience: 13+ or 16+ (avoid children's policies).
- Odds disclosure: the summon screen shows `SUMMON_ODDS_DISCLOSURE` (derived from `src/engine/summon.ts`). Play policy requires odds shown before purchase; verify the text is reachable from every paid summon entry point and in the store listing description.
- In-app products (managed, one-time; ids must equal `shopCatalog` SKUs in `src/services/catalog.ts`):
  `diamonds_80` $0.99, `diamonds_500` $4.99, `diamonds_1200` $9.99, `diamonds_2500` $19.99, `diamonds_6500` $49.99, `diamonds_14000` $99.99, `gold_20k` $1.99, `gold_120k` $9.99, `gold_700k` $49.99, `starter_bundle` $2.99 (one-time purchase; app enforces once-only), `ember_pass` $4.99 (modelled as a one-time pass today; if it becomes a recurring subscription create it as a subscription with a base plan instead).
  Diamond/gold/bundle packs are consumable: the app must consume the purchase after granting. `daily_chest`, `ember_pass_daily` and diamond-to-gold conversions are free/in-game and need no Play product.
- Release tracks: internal testing -> closed testing (new personal developer accounts need 12 testers for 14 days before production) -> production with staged rollout.
- Pre-launch: run `npm run verify:release`, `npm test`, confirm APK contains no admin code, install on a real device.

## Future: Google Play Billing + Play Games Services wiring
Do not start until the owner approves server work (see docs/ARCHITECTURE.md migration checklist).
1. Billing: add a Capacitor plugin wrapping Play Billing Library 7+ (a community plugin such as `@capgo/native-purchases`, or a small in-repo plugin under `android/app/src/main/java/.../BillingPlugin.java` registered in `MainActivity`). Implement `PurchaseProvider` (`src/services/purchases.ts`): `queryProducts(skus)`, `launchFlow(sku)`, return `{sku, purchaseToken}`.
2. Verify server-side: send `{sku, purchaseToken, accountId}` to `POST /v1/purchases/verify` (Worker calls Google Play Developer API `purchases.products.get` with a service account stored as a Wrangler secret), then `economy.grantPurchase`, then consume/acknowledge (must acknowledge within 3 days or Google refunds). Online builds already refuse the placeholder receipt verifier.
3. Idempotency: receipt id `${sku}#${purchaseToken}` so replays and restores never double-grant; on startup call `queryPurchases` and re-run unconsumed tokens.
4. Play Games Services v2: add `com.google.android.gms:play-services-games-v2`, set the Games app id in `strings.xml` (`game_services_project_id`) after creating the Play Games project and linking the OAuth client with the upload and app-signing SHA-1 fingerprints. Plugin exposes `signIn()` returning a server auth code; implement `GooglePlayGamesAuthProvider` (`src/services/identity.ts`) to send `{playerId, serverAuthCode}` to `POST /v1/auth/google` and `linkIdentity` on the existing `acc_<uuid>` account.
5. Achievements/leaderboards are optional and go through the same plugin.
6. When billing is live, add `com.android.vending.BILLING` permission via the plugin manifest (current policy says INTERNET only) and update the data safety form.
7. Optional: swap `localStorage` for Capacitor Preferences behind `KeyValueStore` to reduce risk of WebView storage eviction.

## Hand-off zip
`npm run package:handoff` (or `bash scripts/package-handoff.sh`) writes `release/emberfall-project.zip` without `node_modules`, `tools`, `.git`, `dist`, Gradle/Android build outputs, `local.properties`, keystores or `release/`.
