# Ebalumba client

Flutter client for the Ebalumba hazard monitor. It shows official alerts and hazards detected from public sources on one regional map of Arcadia, keeps them current over server-sent events and announces new hazards in the user's region. Android is the primary target; Windows desktop is supported for local development.

## Prerequisites

- Flutter SDK 3.44 or newer (stable, Dart 3.12+), as `pubspec.yaml` and `pubspec.lock` require
- Android SDK / Android Studio for Android builds
- Visual Studio 2022 with the **Desktop development with C++** workload for Windows builds
- A running backend (the [root README](../README.md#quick-start) quick start); the client talks to `/api/v1`

How the client fits into the system (the SSE stream with reconnect and backoff; REST snapshots loaded once the stream is open on start and reconnect, and on resume) is described in [docs/architecture.md](../docs/architecture.md#delivery); the client test suite is described in [docs/testing.md](../docs/testing.md#client).

## Commands

```bash
flutter pub get          # dependencies; also regenerates localizations
flutter gen-l10n         # regenerate lib/l10n/app_localizations*.dart from lib/l10n/app_en.arb
flutter analyze          # flutter_lints + prefer_const_constructors, avoid_print, require_trailing_commas, directives_ordering
dart format --output=none --set-exit-if-changed lib test   # formatting check (CI)
flutter test
flutter run -d windows   # Windows desktop
flutter run              # Android device or emulator
flutter build apk --release   # needs android/key.properties (below)
```

Release signing: put the keystore outside the repository and create `android/key.properties` (git-ignored):

```properties
storeFile=C:/keys/ebalumba-release.jks
storePassword=...
keyAlias=ebalumba
keyPassword=...
```

`storeFile` is resolved relative to `android/` unless absolute. Without the file, release builds (`assembleRelease`, `bundleRelease`, `flutter build apk|appbundle`, `flutter run --release`) fail with a message naming it; debug builds, `flutter run`, `flutter test` and `flutter analyze` do not need it. For a local release build signed with the debug key, set `EBALUMBA_DEBUG_SIGNED_RELEASE=true`.

On Windows, `flutter_tts` needs NuGet. If the build reports `nuget.exe not found`, run `.\scripts\setup-windows-dev.ps1` once (it installs NuGet through winget; winget asks you to accept the package and source agreements, the script does not accept them for you) or install the Visual Studio workload above.

## API base URL

Debug and profile builds fall back to these defaults when `API_BASE_URL` is not defined:

| Target | Default |
|---|---|
| Windows / desktop | `http://127.0.0.1:4100/api/v1` |
| Android emulator | `http://10.0.2.2:4100/api/v1` |

A release build has no default: built without `--dart-define=API_BASE_URL=...` it stops at startup with an error naming the missing define, so a release never talks to a development address.

The desktop default uses the IPv4 loopback on purpose: `localhost` may resolve to `::1`, and Docker Desktop's IPv6 port forward does not reliably reach the backend container. Any other address is passed at build time:

```bash
flutter run --dart-define=API_BASE_URL=http://192.168.0.10:4100/api/v1
```

The compose stack publishes the backend on the host loopback only; for a phone on the LAN change its port mapping as described in [docs/operations.md](../docs/operations.md#docker-compose).

On Android, plain `http://` works in debug builds only: `android/app/src/debug/AndroidManifest.xml` enables cleartext traffic for them, while the main and profile manifests do not. An Android profile build therefore falls back to the emulator default but cannot reach it over `http://`; give it an `https://` address with `--dart-define=API_BASE_URL=...`, as every release build needs. On Windows, debug and profile builds reach the `http://` loopback default.

## What the app does

- **Map.** The Arcadia outline (`assets/map/arcadia_outline.geojson`) is drawn on a neutral background; state and community polygons come from the backend. Official alerts fill the regions they cover (red or yellow level); hazards are drawn as markers at their community, district or reported point, and state-wide hazards as chips over the map.
- **Live list.** Current hazards and information notices for the selected region, refreshed from `GET /threats/current` and `GET /info/current` and kept live over the SSE stream.
- **Region.** The user picks a state and optionally a community, or detects the region once from the device location; the region is resolved on the device from cached geometry and only region ids are sent to the backend.
- **Travel mode (Android).** An optional foreground service (type `location`) follows the device and updates the region after consistent fixes. The service is not sticky, coordinates are neither stored nor logged, and background location access is not requested: the mode runs only while its foreground notification is shown. A WorkManager watchdog notifies the user when the system stopped it.
- **Device data.** The installation id and the saved region live in the app's shared preferences and are never backed up or moved to another device (`allowBackup="false"`, `res/xml/backup_rules.xml` and, for Android 12+, `res/xml/data_extraction_rules.xml`).

## Hazard announcements

While the app is open, a new hazard in the alert region (or a hazard whose type changes) is announced once; snapshots loaded at start, after a reconnect, after a resume or for a newly saved region are never announced. The stream does not replay what was published while the app was disconnected, so on every (re)connect the app opens the stream first and loads the snapshots afterwards; updates that arrive meanwhile are applied after them. On Android it becomes a system notification on one of three channels taken from the hazard catalogue (`hazard_alarm`, `hazard_alert`, `hazard_silent`); later versions of the same hazard update that notification silently, and it is removed when the hazard ends. The per-type switches in Settings → Notifications decide whether a type is shown, heard (otherwise the silent channel) and spoken (text-to-speech); the device switch Settings → System notifications turns system notifications off, in which case the app plays its own alert sound. Android 13+ asks for the notification permission on the first start. Windows has no system notifications; it announces new hazards with the alert sound and voice.

If the preferences cannot be loaded, the home screen shows a notice with a retry and alerts stay silent; the app also loads them again on the next reconnect or resume. When the backend does not know the stored installation (HTTP 404, for example after its database was reset), the app registers a new one with the saved region and repeats the request.

The backend stores the installation's region and these preferences (`PUT /location`, `PUT /preferences`) but filters nothing: it streams every event to every client, and the app applies the region and the preferences on the device (display, sound, speech).

## Layout

```
lib/app        app shell, routes, providers
lib/core       config, network (REST + SSE), storage, notifications, speech, l10n
lib/features   location, map, onboarding, settings, threats, installation
lib/l10n       ARB source and generated localizations
assets/map     Arcadia outline and place labels
test           unit and widget tests
```

## License

Apache License 2.0. See [LICENSE](LICENSE).
