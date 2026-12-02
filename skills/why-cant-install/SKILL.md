---
name: why-cant-install
description: Find out why a tester cannot install an AppForShare build on their iPhone or Android phone and what to do about it. Use when the person runs /appforshare:why-cant-install or says a tester gets "Unable to install", "App not installed", "Integrity could not be verified", a blocked install or a link that does not open.
---

# Why a tester cannot install

## 1. Which build and which phone

Ask only for what is missing:

- The build: its install link or slug, or "the newest" (then `latest_build`, with `app` or `channel` when known).
- The phone: iPhone or Android, and for an iPhone the UDID if the tester checked it with the UDID finder
  (https://appforshare.io/udid), plus the exact error text if they have it.

Not signed in: run step 1 of the `setup` skill first.

## 2. Read the install facts

Call `build_install_issues` with `build` (and `udid` for an iPhone). It returns what can stop this build from
installing: signing, the provisioning profile and its end date, whether the profile lists that iPhone, Developer
Mode, the minimum OS, iPad only builds, test only APKs, v1 only signatures and similar, each with a fix. Read
`build_info` too when the build itself looks wrong (for example a store build shared as a test build).

## 3. Explain and fix

Give the cause in one sentence, then the fix as numbered steps for whoever has to act (the tester or the developer).
Common cases:

- iPhone not in the profile (Ad Hoc): add the UDID to the profile in the Apple developer site and build again, or on
  Team let Hands free add it and re-sign; then share the new build.
- Profile or certificate ended: a new profile and a new build (or a re-sign with the new profile).
- Developer Mode off (iOS 16 and later, development builds): Settings, Privacy and Security, Developer Mode.
- Android "App not installed": an app with the same package name and another signature is installed (for example
  from Google Play); uninstall it first. Installs from the browser must be allowed once.
- OS too old: the build's minimum OS is above the phone's.

Link problems (paused, ended, install cap reached, password) show on `list_build_links` and `build_info`; changing
them needs the person's yes (`set_link_controls`, `confirm: true`).

Never say a build is safe or will install everywhere; say what was checked.
