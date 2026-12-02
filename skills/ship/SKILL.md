---
name: ship
description: Build this mobile app (when the build command is known), upload it to AppForShare with notes from the branch and commit, put it into a channel and print the install link, QR code page and store readiness. Use when the person runs /appforshare:ship or asks to ship, share or send the current build to testers.
---

# Ship a build to testers

## 1. Check the sign in

Call `whoami`. If it says "Not signed in", follow step 1 of the `setup` skill (`sign_in`, the person approves the
code) and come back. On Free (`apiAccess` false) uploads from assistants are not part of the plan: say so and point
to https://appforshare.io for a manual upload.

## 2. Build, only when the command is known

Look for a known build command, in this order, and ask before running anything that takes minutes:

- `appforshare.config.json` (from `npx appforshare init`): it lists the folders where builds land.
- Flutter (`pubspec.yaml`): `flutter build apk --release` or `flutter build ipa --export-method ad-hoc`.
- React Native or native Android (`android/gradlew` or `gradlew`): `./gradlew assembleRelease` (or the variant the
  project uses).
- Expo (`eas.json`): builds run on EAS; `npx appforshare upload --eas-latest --profile <profile>` downloads the newest
  finished build instead of building here.
- iOS with Xcode only: building an .ipa needs signing on this Mac; if there is no script or fastlane lane for it, ask
  the person to export the .ipa and give you the path. Do not invent signing settings or certificates.

No known command, or the build fails: show the error, do not retry with other flags on a guess.

## 3. Find the file

Common places: `build/app/outputs/flutter-apk/` and `build/ios/ipa/` (Flutter),
`android/app/build/outputs/apk/release/` (React Native), `app/build/outputs/apk/release/` (native Android). Take the
newest .ipa, .apk or .aab. An .aab is turned into one APK for testers.

## 4. Notes and channel

- Notes: `<branch>: <subject of the last commit>` from `git rev-parse --abbrev-ref HEAD` and `git log -1 --format=%s`,
  unless the person gave notes. Keep it short.
- Channel: use the one the person named; otherwise ask once whether to put it into a channel (for example `beta`).
  Putting a build into a channel moves that link for every tester, so it needs a yes first.

## 5. Upload

`upload_build` with `path`, `notes` and `channel` (when agreed). Without the MCP tools:
`npx appforshare upload <file> --notes "<notes>" [--channel beta] --json`.

## 6. Report

In this order, short:

1. Install link (`url`); the QR code is on that page. Channel link too, when set.
2. Store readiness: `ready`, `review` or `blocked`, then each blocker with its fix. It is guidance, never a promise of
   store approval.
3. Anything else the upload returned that needs the person (for example an Android store hint).

Do not email testers, share with groups or change link settings unless the person asked for it in this conversation.
