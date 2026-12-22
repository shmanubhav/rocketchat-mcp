# rocketchat-mcp

Rocket.Chat inside Claude Code: list your rooms, see what is unread, read and search messages, look up a user. It can also post, reply in a thread and react, but only after you choose Send in a prompt that shows the exact text. Sends are off until you turn them on.

It is one Python file (standard library only, nothing to install) plus a small Claude Code hooks module for the Send prompt.

## Claude Code

1. Make a personal access token in Rocket.Chat (Profile > Personal Access Tokens) and set three environment variables: see [plugins/rocketchat/README.md](plugins/rocketchat/README.md), "Set up".
2. In Claude Code:

   ```
   /plugin marketplace add shmanubhav/rocketchat-mcp
   /plugin install rocketchat@rocketchat-mcp
   ```
3. Ask Claude "what is unread in Rocket.Chat?".

To allow sends, also set `ROCKETCHAT_ALLOW_SEND=1`. Each send made through the tools then shows a Send / Cancel prompt in the session. Read "What this protects, and what it does not" in the plugin README before you turn sends on.

## Codex and other MCP clients

Reading works in any MCP client. Sending does not: the server refuses sends to every client that does not give its name as Claude Code, because the Send prompt is a Claude Code hooks module. Not yet tried on Codex; the config below follows Codex's documented MCP settings.

Clone this repo, then add to `~/.codex/config.toml` (use the real path of your clone):

```toml
[mcp_servers.rocketchat]
command = "python3"
args = ["-I", "/path/to/rocketchat-mcp/plugins/rocketchat/server/rocketchat_mcp.py"]
env = { ROCKETCHAT_URL = "https://chat.example.com", ROCKETCHAT_USER_ID = "<your user id>", ROCKETCHAT_TOKEN_COMMAND = "<command that prints the token>" }
```

## Safety in short

- The token is read from a command you choose, kept in memory only, and never printed or logged.
- The server can make nine kinds of request and no others: no delete, edit, admin or upload.
- Chat text is handed to the model marked as data, not instructions.
- The Send prompt guards sends made through the tools in Claude Code. The server trusts its MCP client, so it is no defence against a program running as you (an AI agent's shell tool included) that drives the server itself or uses your token directly.

Details: [plugins/rocketchat/README.md](plugins/rocketchat/README.md).

## Licence

MIT: see [LICENSE](LICENSE).
