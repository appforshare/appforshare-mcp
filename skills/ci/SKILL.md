---
name: ci
description: Write the CI step that uploads every build of this mobile app to AppForShare and posts the install link. Detects GitHub Actions, Bitrise, CircleCI, Codemagic, GitLab CI, Bitbucket Pipelines and Azure Pipelines. Use when the person runs /appforshare:ci or asks to upload builds from CI or get install links on pull requests.
---

# Upload builds from CI

Uploads from CI need Pro or Team and an API token stored as a secret. Check the plan with `whoami` first; on Free,
say so and stop.

## 1. Detect the CI system

Look at the repository root:

| File | System |
|---|---|
| `.github/workflows/*.yml` | GitHub Actions |
| `bitrise.yml` | Bitrise |
| `.circleci/config.yml` | CircleCI |
| `codemagic.yaml` | Codemagic |
| `.gitlab-ci.yml` | GitLab CI |
| `bitbucket-pipelines.yml` | Bitbucket Pipelines |
| `azure-pipelines.yml` | Azure Pipelines |

Several found: ask which one builds the app. None found: ask which one they use (GitHub Actions is the usual
default). Find the job that builds the .ipa, .apk or .aab and the path it writes; never add a second build.

## 2. Add the upload step after the build

GitHub Actions (with install links on the pull request):

```yaml
    permissions:
      contents: read
      pull-requests: write
    steps:
      # ... the existing build steps ...
      - uses: appforshare/appforshare-action@v1
        with:
          file: app/build/outputs/apk/release/app-release.apk
          token: ${{ secrets.APPFORSHARE_TOKEN }}
          release-notes: ${{ github.event.head_commit.message || github.event.pull_request.title }}
          pr-comment: true
```

Add `channel: beta` only when the person wants every build of that branch on one stable link.

Every other system runs the CLI after the build (Node 18 or newer on the runner):

```sh
npx --yes appforshare upload <path to the build> --notes "<branch>: <commit subject>" --json
```

- Bitrise: a Script step after the build step; the token as a Secret.
- CircleCI: a `run` step in the job that builds; the token in a project environment variable or context.
- Codemagic: a script in `scripts` after the build, or connect Codemagic from the dashboard so finished builds
  arrive with no step (`npx appforshare codemagic connect`).
- GitLab CI, Bitbucket Pipelines, Azure Pipelines: a script line in the build job; the token as a masked or secret
  variable.
- fastlane: `fastlane add_plugin appforshare`, then `appforshare(release_notes: "...")` after `gym` or `gradle`.

More examples: https://appforshare.io/docs/ci

## 3. The token secret

The step reads `APPFORSHARE_TOKEN`. An upload token is enough: Dashboard, Settings, API tokens, "Upload" scope.

- Never print a token, never write one into a file in the repository, never ask the person to paste it into the chat.
- GitHub: ask first, then the person runs `gh secret set APPFORSHARE_TOKEN` themselves (it prompts for the value, so
  it never shows in the chat or the shell history). Only run it yourself if they ask you to and paste nothing.
- Other systems: tell the person where the secret goes in that system's settings.

## 4. Finish

Show the diff of the workflow file, say what happens on the next push (and on pull requests with `pr-comment`), and
remind them to add the secret if it is not there yet. Do not commit or push unless the person asks.
