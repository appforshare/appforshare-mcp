# Installing the AppForShare MCP server

AppForShare shares iOS and Android test builds. This server lets an AI assistant upload builds, find install links,
manage testers and read the store readiness check.

## What you need

1. Node.js 18 or newer (for the local server).
2. An AppForShare account. Signing in needs no token: the `sign_in` tool shows a link and a code the user approves in
   the browser. Uploads and most tools need a Pro or Team plan. Never ask the user to paste a token into the chat and
   never invent one.

## Option A: local server (can upload files from this computer)

Add this to the MCP settings:

```json
{
  "mcpServers": {
    "appforshare": {
      "command": "npx",
      "args": ["-y", "appforshare-mcp"]
    }
  }
}
```

Then call `sign_in`, show the user the link and code, and call `sign_in` again after they approve. The token is saved
on this computer and shared with the `appforshare` CLI. On a CI machine, set `APPFORSHARE_TOKEN` in `env` to an API
token the user made at https://appforshare.io/dashboard/settings instead.

In Claude Code or Codex, the plugin marketplace in https://github.com/appforshare/appforshare-mcp installs this server
with slash commands (`/plugin marketplace add appforshare/appforshare-mcp`, then
`/plugin install appforshare@appforshare`).

## Option B: hosted server (no Node needed, no local file uploads)

```json
{
  "mcpServers": {
    "appforshare": {
      "url": "https://appforshare.io/api/mcp"
    }
  }
}
```

Clients that support OAuth sign in from the browser. Others send the header
`Authorization: Bearer afs_the_users_token`.

## Check it works

Call the `whoami` tool. It answers with the account, plan and role. If it says "Not signed in", call `sign_in`
(local server). If it says the token is not valid or has ended, sign in again.
