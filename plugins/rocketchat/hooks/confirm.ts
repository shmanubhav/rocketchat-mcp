// Asks the user before every Rocket.Chat send. A send tool's first call sends nothing: the server hands this module
// (in an MCP elicitation request, which the model never reads) the exact text to show and a one-time grant, and answers
// the call with "confirm needed". On the user's Send this calls the tool again with the grant, and only then does the
// server send. Any confirm value the model wrote is dropped first, and every failure here ends in a refusal.
import type { Register } from 'claude-code'

// The server's name as the engine reports it: its .mcp.json name, alone or after the plugin's prefix.
export const isServer = (name: unknown) => name === 'rocketchat' || (typeof name === 'string' && name.endsWith(':rocketchat'))
export const PREFIX = 'mcp__plugin_rocketchat_rocketchat__'
export const SENDS = ['post_message', 'reply_thread', 'react'] as const
export const NEEDED = 'confirm needed; nothing was sent.'
export const HANDOFF = "Rocket.Chat confirm request for the rocketchat plugin's own prompt."
export const TAKEN = 'taken by the rocketchat confirm prompt'
export const NOT_CONFIRMED = 'not confirmed in the prompt; nothing was sent'
export const MAYBE_SENT = 'the send was confirmed but its call failed, so it may have gone through; check the room before sending again'
export const NO_REQUEST = "the confirm prompt did not get the server's request; nothing was sent"
const ASK_RE = /^ask: ([A-Za-z0-9_-]{8,64})$/
const GRANT_RE = /^grant: ([A-Za-z0-9_-]{16,128})$/
const CHARS_RE = /^chars: ([1-9][0-9]{0,4})$/
const RULE = '-'.repeat(40)
const MAX_PENDING = 16

export type Ask = { id: string; grant: string; shown: string }

// The server's request: its first line, an ask line, a grant line, a length line, then exactly that many characters
// to show. Anything else is not one.
export function parseHandoff(message: unknown): Ask | undefined {
  if (typeof message !== 'string' || !message.startsWith(HANDOFF)) return undefined
  const lines = message.split('\n')
  const id = ASK_RE.exec(lines[1] ?? '')?.[1]
  const grant = GRANT_RE.exec(lines[2] ?? '')?.[1]
  const chars = Number(CHARS_RE.exec(lines[3] ?? '')?.[1])
  const shown = lines.slice(4).join('\n')
  if (id === undefined || grant === undefined || shown.length !== chars) return undefined
  return { id, grant, shown }
}

// The id on a "confirm needed" answer; '' when the answer names none, undefined when it is some other answer.
export function parseNeeded(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined
  const at = text.indexOf(NEEDED)
  if (at < 0) return undefined
  return ASK_RE.exec(text.slice(at).split('\n')[1]?.replace(/<\/tool_use_error>$/, '') ?? '')?.[1] ?? ''
}

// The closing line names the target again, so it sits beside the choices when a short terminal scrolls the top away.
export function question(shown: string): string {
  const lines = shown.split('\n')
  const host = lines[0]?.startsWith('Workspace: ') ? lines[0].slice(11) : ''
  const room = lines[2]?.startsWith('Room: ') ? lines[2].slice(6) : ''
  return host && room ? `Send this to ${room} on ${host}?` : 'Send this to Rocket.Chat?'
}

const refused = (text: string) => ({ result: 'Error: ' + text, text, isError: true as const })

export const register: Register = on => {
  const pending = new Map<string, Ask>()

  on('classic.Elicitation', (_$, e, next) => {
    const ask = isServer(e.mcp_server_name) ? parseHandoff(e.message) : undefined
    if (ask === undefined) return next(e)
    if (pending.size >= MAX_PENDING) pending.clear()
    pending.set(ask.id, ask)
    return { block: TAKEN }
  })

  for (const name of SENDS) {
    on('tool.call', { tool: PREFIX + name }, async ($, e, next) => {
      let grant: string | undefined
      try {
        const { confirm: _dropped, ...clean } = e as typeof e & { confirm?: unknown }
        const first = await next(clean as typeof e)
        const id = parseNeeded(first.text)
        if (id === undefined) return first
        const ask = pending.get(id)
        pending.delete(id)
        if (ask === undefined) return refused(NO_REQUEST)
        const answer = await $.ui.ask(ask.shown + '\n' + RULE + '\n' + question(ask.shown), {
          options: ['Cancel', 'Send'],
          header: 'Rocket.Chat',
        })
        if (answer !== 'Send') return refused(NOT_CONFIRMED)
        grant = ask.grant
        return await next({ ...clean, confirm: grant } as typeof e)
      } catch {
        return refused(grant === undefined ? NOT_CONFIRMED : MAYBE_SENT)
      }
    })
  }
}
