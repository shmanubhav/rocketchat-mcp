import { test, expect } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { HANDOFF, MAYBE_SENT, NEEDED, NOT_CONFIRMED, NO_REQUEST, PREFIX, SENDS, TAKEN, isServer, parseHandoff, parseNeeded, question } from '../hooks/confirm'

const GRANT = 'g'.repeat(32)
const ID = 'askid0123456'
const RULE = '-'.repeat(40)
const SHOWN = 'Workspace: chat.example.invalid\nRoom type: channel\nRoom: general\nRoom id: r1\nAction: post a message\n' + RULE + '\nhello\n  world'
const QUESTION = SHOWN + '\n' + RULE + '\nSend this to general on chat.example.invalid?'
const handoff = (shown = SHOWN, id = ID, grant = GRANT) => `${HANDOFF} Nothing is sent from this dialog.\nask: ${id}\ngrant: ${grant}\nchars: ${shown.length}\n${shown}`
const neededText = (id = ID) => `${NEEDED} The rest of the first line.\nask: ${id}`

type Call = Record<string, unknown>
type Opts = { answer?: string | 'dismiss'; first?: string; server?: string; message?: string; wrap?: boolean; noRequest?: boolean; once?: boolean; failAfterSend?: boolean }

// The server and the person in miniature. The bottom tool hook answers as the server does: with no confirm it raises
// its request to the client (the Elicitation event) and answers "confirm needed"; with the grant it sends; with
// anything else it refuses. The AskUserQuestion hook answers as the person would.
function world($: Engine, on: On, tool: string, opts: Opts = {}) {
  const calls: Call[] = []
  const asked: { question: string; options: string[]; header?: string }[] = []
  const requests: { block?: string }[] = []
  let dialogs = 0
  on('classic.Elicitation', () => {
    dialogs += 1
    return {}
  })
  on('tool.call', { tool }, async (_x, e) => {
    const { tool: _t, tool_use_id: _i, ...args } = e as Call
    calls.push(args)
    if (args.confirm === GRANT && opts.failAfterSend) throw new Error('the server went away after its POST')
    if (args.confirm === GRANT) return { result: '{"sent": true}', text: '{"sent": true}' } as never
    let text = 'the confirm grant is not good for this send; nothing was sent'
    if (args.confirm === undefined) {
      text = opts.first ?? neededText()
      if (opts.first === undefined && !opts.noRequest && !(opts.once && requests.length > 0)) {
        requests.push(await $.classic.Elicitation({ mcp_server_name: opts.server ?? 'plugin:rocketchat:rocketchat', message: opts.message ?? handoff() }))
      }
    }
    const out = opts.wrap ? `<tool_use_error>Error: ${text}</tool_use_error>` : text
    return { result: 'Error: ' + text, text: out, isError: true } as never
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_x, e) => {
    const q = (e as unknown as { questions: { question: string; header?: string; options: { label: string }[] }[] }).questions[0]!
    asked.push({ question: q.question, options: q.options.map(o => o.label), header: q.header })
    if (opts.answer === 'dismiss') return { deny: 'dismissed' } as never
    return { result: { questions: [q], answers: { [q.question]: opts.answer ?? 'Send' } } } as never
  })
  return { calls, asked, requests, dialogs: () => dialogs }
}

const ARGS = { room_id: 'r1', text: 'hello\n  world' }
const post = ($: Engine, tool: string, extra: Call = {}) => $.tool.call({ tool, ...ARGS, ...extra } as never)

for (const name of SENDS) {
  test(`${name}: Send shows the whole text once, then calls again with the grant`, async ($, on) => {
    const w = world($, on, PREFIX + name)
    const r = await post($, PREFIX + name)
    expect(r.isError).toBeUndefined()
    expect(w.asked).toEqual([{ question: QUESTION, options: ['Cancel', 'Send'], header: 'Rocket.Chat' }])
    expect(w.calls).toEqual([ARGS, { ...ARGS, confirm: GRANT }])
    expect(w.requests).toEqual([{ block: TAKEN }])
    expect(w.dialogs()).toBe(0)
  })
}

for (const answer of ['Cancel', 'send', 'Send ', 'yes', 'Cancel, Send', 'dismiss'] as const) {
  test(`anything but Send (${answer}) makes no second call`, async ($, on) => {
    const w = world($, on, PREFIX + 'post_message', { answer })
    const r = await post($, PREFIX + 'post_message')
    expect(r.isError).toBe(true)
    expect(r.text).toBe(NOT_CONFIRMED)
    expect(JSON.stringify(r)).not.toContain(GRANT)
    expect(w.asked.length).toBe(1)
    expect(w.calls).toEqual([ARGS])
  })
}

test('a send whose call fails after Send is not reported as unsent', async ($, on) => {
  const w = world($, on, PREFIX + 'post_message', { failAfterSend: true })
  const r = await post($, PREFIX + 'post_message')
  expect(r.isError).toBe(true)
  expect(r.text).toBe(MAYBE_SENT)
  expect(r.text).not.toContain('nothing was sent')
  expect(JSON.stringify(r)).not.toContain(GRANT)
  expect(w.calls).toEqual([ARGS, { ...ARGS, confirm: GRANT }])
})

test('a confirm value the model wrote is dropped before the first call', async ($, on) => {
  const w = world($, on, PREFIX + 'post_message', { answer: 'Cancel' })
  await post($, PREFIX + 'post_message', { confirm: GRANT })
  expect(w.calls).toEqual([ARGS])
  expect(w.asked.length).toBe(1)
})

const noPrompt: [string, Opts][] = [
  ['the request never came', { noRequest: true }],
  ['the request came from another server', { server: 'plugin:other:chat' }],
  ['the request was not whole', { message: handoff().replace('chars: ', 'chars: 9') }],
  ['the request was for another call', { message: handoff(SHOWN, 'otherid01234') }],
]
for (const [why, opts] of noPrompt) {
  test(`no prompt and no second call when ${why}`, async ($, on) => {
    const w = world($, on, PREFIX + 'post_message', opts)
    const r = await post($, PREFIX + 'post_message')
    expect(r.isError).toBe(true)
    expect(r.text).toBe(NO_REQUEST)
    expect(w.asked).toEqual([])
    expect(w.calls).toEqual([ARGS])
  })
}

test('a request this module does not take goes on to the dialog beneath', async ($, on) => {
  const w = world($, on, PREFIX + 'post_message', { server: 'plugin:other:chat' })
  await post($, PREFIX + 'post_message')
  expect(w.requests).toEqual([{}])
  expect(w.dialogs()).toBe(1)
})

test('a request is good for one call', async ($, on) => {
  const w = world($, on, PREFIX + 'post_message', { answer: 'Cancel', once: true })
  expect((await post($, PREFIX + 'post_message')).text).toBe(NOT_CONFIRMED)
  expect((await post($, PREFIX + 'post_message')).text).toBe(NO_REQUEST)
  expect(w.asked.length).toBe(1)
  expect(w.calls).toEqual([ARGS, ARGS])
})

test('a refusal that is not a confirm request passes through unasked', async ($, on) => {
  const w = world($, on, PREFIX + 'post_message', { first: 'sends are off (set ROCKETCHAT_ALLOW_SEND=1 to turn them on); nothing was sent' })
  const r = await post($, PREFIX + 'post_message')
  expect(r.text).toContain('sends are off')
  expect(w.asked).toEqual([])
  expect(w.calls.length).toBe(1)
})

test('an answer in the engine\'s error wrapper is still read', async ($, on) => {
  const w = world($, on, PREFIX + 'post_message', { wrap: true })
  const r = await post($, PREFIX + 'post_message')
  expect(r.isError).toBeUndefined()
  expect(w.asked[0]?.question).toBe(QUESTION)
})

test('a read tool is never asked about', async ($, on) => {
  const w = world($, on, PREFIX + 'my_rooms')
  await $.tool.call({ tool: PREFIX + 'my_rooms' } as never)
  expect(w.asked).toEqual([])
  expect(w.calls).toEqual([{}])
})

test('the parsers take only whole messages from this server', () => {
  expect(parseHandoff(handoff())).toEqual({ id: ID, grant: GRANT, shown: SHOWN })
  const bad = [undefined, 7, '', SHOWN, 'x' + handoff(), handoff(SHOWN, 'short'), handoff(SHOWN, ID, 'short'), handoff(SHOWN, ID, 'has space in the grant value'),
    handoff().replace('chars: ', 'chars: 9'), handoff().replace(/chars: \d+/, 'chars: 0'), handoff().replace(/\nchars: \d+/, ''), handoff() + '\nmore', handoff().slice(0, -1)]
  for (const b of bad) expect(parseHandoff(b)).toBeUndefined()
  expect(parseNeeded(neededText())).toBe(ID)
  expect(parseNeeded('<tool_use_error>Error: ' + neededText() + '</tool_use_error>')).toBe(ID)
  expect(parseNeeded(NEEDED)).toBe('')
  expect(parseNeeded('sends are off')).toBeUndefined()
  expect(parseNeeded(undefined)).toBeUndefined()
  expect(['rocketchat', 'plugin:rocketchat:rocketchat'].map(isServer)).toEqual([true, true])
  expect(question('odd text')).toBe('Send this to Rocket.Chat?')
  expect(['rocketchat2', 'plugin:rocketchat:other', 'xrocketchat', undefined, 7].map(isServer)).toEqual([false, false, false, false, false])
})
