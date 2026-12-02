---
name: setup
description: Set up AppForShare for this mobile project, step by step. Use when the person runs /appforshare:setup or asks to start using AppForShare, sign in, share a first build, make a beta channel, connect Slack, Microsoft Teams or Discord, or get iPhone testers' devices registered.
---

# Set up AppForShare

Walk the person through these steps in order. Do one step at a time, say what you are doing in one line, and skip a
step the person does not want. Never ask the person to paste an API token into the chat.

## 1. Sign in

1. Call `whoami`. If it answers, the person is signed in: say who, which workspace and which plan, then go to step 2.
2. If it says "Not signed in", call `sign_in`. Show the person the `url` and the `code` exactly as returned and ask
   them to open the link, check that the code and the computer name match, pick a workspace and approve. A browser
   tab may already be open (`browserOpened`).
3. Call `sign_in` again. It waits up to 45 seconds; repeat while `status` is `waiting`. The code works for 5 minutes;
   if it ran out, call `sign_in` with `restart: true`.
4. When `status` is `signed_in`: report the email, workspace and plan. If `apiAccess` is false the workspace is on
   Free: say that signing in worked, that uploads and other commands from the CLI and AI assistants are part of Pro
   and Team (https://appforshare.io/pricing), and that Free uploads work on https://appforshare.io. Stop here unless
   they want to see the local check (`check_local_build`), which works on every plan.

No MCP tools at all? The plugin's MCP server did not start. Ask the person to run `npx appforshare login` in a
terminal (it shows the same code and opens the browser), then restart the session.

## 2. First upload

1. Find the newest build in the project (see the `ship` skill for where builds land per framework). If there is
   none, ask whether to build now; use the project's own build command, never guess signing settings.
2. Before uploading, `check_local_build` on the file shows store readiness and install problems without sending
   anything. Mention blockers in one line each.
3. `upload_build` with the path and short release notes (from the last commit message if the person has none).
4. Give the install link and say that a QR code is on the install page.

## 3. A channel with a link that never changes (Pro and Team)

Ask whether testers should always open the newest build from one link. If yes, ask for the name (`beta` is usual)
and upload again with `channel`, or use `promote_build` with `confirm: true` after the person agreed. Give the
channel link. Free has one channel on the website.

## 4. Notifications

Slack, Microsoft Teams, Google Chat, Discord, Telegram, Webex and signed webhooks are added in the dashboard, where
URLs are pasted: https://appforshare.io/dashboard/settings (Webhooks). Call `find_app_steps` with "add a Slack
notification" (or the service they name) and give its steps with the exact button names. `list_webhooks` shows what
is already set up.

## 5. iPhone testers (Ad Hoc builds)

An Ad Hoc .ipa installs only on iPhones in its provisioning profile.

1. Testers open the project's device link once (Pro and Team) and their iPhone's UDID comes to the workspace.
   `find_app_steps` with "iPhone device onboarding link" gives the button names.
2. With the Apple developer account connected, Hands free (Team) adds new devices and remakes the profile, and can
   re-sign the newest build; otherwise the person adds the UDIDs in the Apple developer site and builds again.
3. `build_install_issues` with a tester's UDID says whether a build includes that iPhone.

## 6. Store readiness

Read the readiness result of the uploaded build (`build_info`): `ready`, `review` or `blocked`, with a fix for each
finding. It is guidance before a store submission, never a promise that the app will be approved.

End with a two line summary: what is set up, and the next thing worth doing (usually `/appforshare:ci`).
