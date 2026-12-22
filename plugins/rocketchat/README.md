# rocketchat

A Claude Code plugin for Rocket.Chat: a local MCP server (Python standard library only, no installs) and a small hooks module (`hooks/confirm.ts`) that asks you before every send.

- **Read tools:** `my_rooms` (your rooms with unread counts), `unread`, `history` (one room, up to 100 messages), `search` (one room, up to 50 results) and `user_info` (username, name, status and roles only; never email addresses or login data).
- **Send tools:** `post_message`, `reply_thread` and `react` (it only adds a reaction, never removes one). **Sends are off by default.**

## Set up

1. In Rocket.Chat, open Profile > Personal Access Tokens and create a token. Rocket.Chat shows the token and your user id once.
2. Set these in the shell you start Claude Code from (for example in `~/.zshrc`). The MCP server inherits Claude Code's environment; the plugin's `.mcp.json` sets none of them.

   ```sh
   export ROCKETCHAT_URL=https://chat.example.com   # your server: https only, no path
   export ROCKETCHAT_USER_ID=<your user id>
   export ROCKETCHAT_TOKEN_COMMAND='<command that prints the token>'
   ```

   The token is supplied out of band through `ROCKETCHAT_TOKEN_COMMAND`: a command that prints the token and nothing else. Any command that prints the token works. The command runs without a shell, so pipes and `$VARS` do not work in it. The server runs it on the first tool call, keeps the token in memory only, and never prints it, logs it or returns it.
3. Install: in Claude Code run `/plugin marketplace add shmanubhav/rocketchat-mcp`, then `/plugin install rocketchat@rocketchat-mcp`. To update later: `claude plugin update rocketchat@rocketchat-mcp`, then `/reload-plugins`.

## About the token

A personal access token has no expiry in Rocket.Chat and carries your full permissions: anyone holding it can act as you. This plugin limits itself to the nine requests in its allowlist (`ALLOWED` in `server/rocketchat_mcp.py`), but the token itself is not limited. To revoke it, delete it at Profile > Personal Access Tokens.

## Sends

Sends need all of these, or no request is made:

1. `ROCKETCHAT_ALLOW_SEND=1` in the environment.
2. The text is small enough for the confirm prompt to show whole in a terminal of ordinary height (in a short one the top lines scroll, and the prompt's last line names the room and host again): at most 800 characters, at most 12 lines, no line over 200 characters, no blank line at the start or end, and no 3 or more blank lines in a row. This version is deliberately conservative: only printable ASCII and newlines, so no tab, accented letter, emoji, wide, combining, invisible or look-alike character, any of which could make the prompt show other text than what is sent. Text that breaks a rule is refused without a prompt.
3. The room resolves from your own rooms (one read of `subscriptions.get`) to the server's short room name (its slug, never the free-form display name; for a direct message, the other person's username), which must be 1 to 64 letters, digits, `.`, `_` or `-`. A room that is not one of yours, or whose name is anything else, is refused.
4. A reply or reaction first reads the message it answers (`chat.getMessage`). A thread reply needs that message to be in the same room and to be a thread's first message, not a reply itself. Its author's username follows the same name rule, and its first 200 characters the same text rules, with no run of 4 or more of `- = _ ~ * #` (which could pass for the separator). Anything else is refused.
5. A prompt in the Claude Code session (the built-in question dialog, raised by `hooks/confirm.ts`) shows fixed labelled lines (`Workspace:` the host, `Room type:`, `Room:` the slug, `Room id:`, `Action:`), then for a reply or reaction one line with that message's author and text (flattened onto one line), a separator line, and then exactly what will be sent (the text, or the emoji), drawn as plain text, then a line naming the room and host again, with Cancel first. Only choosing Send sends; Cancel, Esc, any typed answer other than `Send`, or a run with no one to ask (`claude -p`) refuses.

How the prompt and the server fit together: a send tool's first call sends nothing. The server makes a one-time grant for exactly that text, target and action and hands it, with the text to show, to the client only: an MCP elicitation request, which the model never reads. The hooks module takes that request (no dialog opens for it), shows the text in the prompt, and on Send calls the tool again with the grant as `confirm`. The server sends only for a grant it handed out for exactly that text, target and action, within 300 seconds, used once. The model's own answer to the first call is only "confirm needed", and the module drops any `confirm` value the model wrote.

What this protects, and what it does not. The server cannot see a person; it can only trust the program it talks to (the MCP client) to put the question to one. So:

- In Claude Code with this plugin loaded, every send made through the tools goes through the prompt, and the model never sees a grant. The prompt is Claude Code's own question dialog, so a hook that answers that dialog for you (in your settings or another plugin) would answer this one too: do not run one that answers questions it does not understand.
- In Claude Code without the hooks module (it failed to load), nothing can be sent: the request opens as Claude Code's plain input dialog, which says so, and no answer to it sends: Accept and Esc cancel the grant, and after Decline the grant shown in the dialog stays good for 300 seconds, but only for a program that reads your screen and calls the tool with it. Until that dialog is answered the server waits and answers no other tool call, reads included (this wait has no deadline of its own).
- Any other client is refused: sends need a client that offers MCP form elicitation and gives its name as `claude-code`. That name is a statement, not proof.
- A program that drives the server itself (starts it, says it is Claude Code and reads the request) can send with no prompt, and so can anything that runs your token command and calls Rocket.Chat directly. That includes an AI agent's own shell tool, Claude Code's Bash tool among them, when the token command works from it. This plugin is no defence against software running as you that sets out to post. `ROCKETCHAT_ALLOW_SEND` only switches sends through the server as you configured it; such a program sets its own. What stops it is a `ROCKETCHAT_TOKEN_COMMAND` that an unattended program cannot run.
- An `Elicitation` hook from another plugin placed above this one could take the requests, which sends nothing.

## Safety

- Every request goes to the one host in `ROCKETCHAT_URL`, over https, with redirects refused, so the token is never sent anywhere else.
- Requests outside the allowlist are refused before any network traffic; it has no delete, edit, admin, user-creation, upload or file endpoint.
- Chat text in tool results sits between `BEGIN UNTRUSTED CHAT TEXT` and `END UNTRUSTED CHAT TEXT` lines, marked as data, not instructions.

Tests: `python3 -m unittest plugins/rocketchat/tests/test_rocketchat_mcp.py` (the server; no network) and `claude plugin test plugins/rocketchat` (the prompt).
