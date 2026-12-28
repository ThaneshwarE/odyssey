import { useEffect, useRef, useState } from 'react'
import { ArrowUp, ArrowUpRight, Bike, Euro, ReceiptText, RotateCcw, ShieldCheck, Sparkles } from 'lucide-react'
import { ApiError, errorMessage, money, words, type Client, type Overview } from './client'
import type { AssistantReply, AssistantReplyProposal, ProposalDecision } from './generated/api'
import { prices } from './settingsForm'
import { Chef } from './Artwork'

type Turn = { message: string; reply?: AssistantReply; error?: string }
type Props = { api: Client; data: Overview; refresh: () => Promise<void>; dirty: boolean }

export function Assistant({ api, data, refresh, dirty }: Props) {
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [thinking, setThinking] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const order = data.orders.find(o => o.allowedActions.length) ?? data.orders[0]
  const empty = !turns.length
  const suggestions = [
    { icon: Bike, label: 'Check delivery availability', prompt: "Why can't customers place delivery orders right now?" },
    { icon: Euro, label: 'Update delivery pricing', prompt: 'Set the delivery minimum to €20 and the fee to €3.50. Leave pickup unchanged.' },
    ...(order ? [{ icon: ReceiptText, label: 'Inspect order #' + order.id, prompt: 'Inspect order ' + order.id + '.' }] : []),
  ]

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [turns])

  async function send() {
    const message = input.trim()
    if (!message || thinking) return
    setThinking(true)
    setInput('')
    const next = [...turns, { message }]
    setTurns(next)
    try {
      const reply = await api.chat({ message })
      setTurns([...turns, { message, reply }])
    } catch (err) {
      setTurns([...turns, { message, error: errorMessage(err) }])
    } finally {
      setThinking(false)
    }
  }

  return <aside className="card assistant" aria-label="Odyssey Assistant">
    <div className="assistant-head"><Sparkles size={20}/><h2>AI Assistant</h2>
      <button className="icon" title="Clear conversation" aria-label="Clear conversation" disabled={empty || thinking}
        onClick={() => { if (window.confirm('Clear this conversation? Unconfirmed proposals will no longer be visible here.')) {
          setTurns([]); setInput('')
        } }}><RotateCcw size={17}/></button>
    </div>
    <div ref={log} className={'conversation' + (empty ? ' welcome' : '')} role="log" aria-live="polite">
      {empty ? <>
        <Chef/>
        <h3>How can I help?</h3>
        <p>Check availability, update settings, or manage an order.</p>
        <div className="prompts">{suggestions.map(({ icon: Icon, label, prompt }) =>
          <button key={label} onClick={() => { setInput(prompt); field.current?.focus() }}>
            <Icon size={17}/>{label}<ArrowUpRight size={16}/>
          </button>)}</div>
      </> : turns.map(({ message, reply, error }, i) => <div className="turn" key={i}>
        <div className="bubble">{message}</div>
        <div className="answer"><Sparkles size={17}/>
          <div>{reply ? <>
            <p className={reply.outcome === 'failed' ? 'error-text' : ''}>{reply.message}</p>
            {reply.trace.result.code === 'MODEL_UNCONFIGURED' &&
              <p className="hint">Set up a provider in apps/api/.dev.vars and restart the API. See the assistant section in the README.</p>}
            {reply.outcome === 'pending' && reply.proposal && <Proposal proposal={reply.proposal} {...{ api, data, refresh, dirty }}/>}
            <details className="trace"><summary>Tool details</summary><pre>{JSON.stringify(reply.trace, null, 2)}</pre></details>
          </> : error ? <p role="alert">{error}</p> : <p>Checking…</p>}</div>
        </div>
      </div>)}
    </div>
    <form className="compose" onSubmit={e => { e.preventDefault(); void send() }}>
      <div className="input-box">
        <textarea aria-label="Message assistant" placeholder="Ask about your restaurant…" ref={field} maxLength={1500}
          rows={2} value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            void send()
          } }}/>
        <button className="primary icon" aria-label="Send message" disabled={!input.trim() || thinking}><ArrowUp size={19}/></button>
      </div>
      <small><ShieldCheck size={14}/>Changes require your confirmation</small>
    </form>
  </aside>
}

function display(key: string, value: unknown) {
  return key.endsWith('Cents') && typeof value === 'number' ? money(value) : words(String(value))
}

function Proposal({ proposal, api, data, refresh, dirty }: Props & { proposal: AssistantReplyProposal }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ProposalDecision>()
  const [error, setError] = useState('')
  const [closed, setClosed] = useState(false)
  const order = proposal.orderId
  const version = order ? data.orders.find(o => o.id === order)?.version : data.settings.version
  const stale = proposal.expectedVersion !== version
  const editing = !order && dirty

  async function decide(decision: 'confirm' | 'cancel') {
    setBusy(true)
    setError('')
    try {
      const response = await api.decide(proposal.id, decision)
      setResult(response)
      if (response.status === 'confirmed') await refresh()
    } catch (err) {
      setError(errorMessage(err))
      if (err instanceof ApiError && err.problem.code === 'PROPOSAL_CLOSED') setClosed(true)
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  return <div className="proposal">
    <strong>{order ? 'Order #' + order : 'Pricing'} · v{proposal.expectedVersion}</strong>
    {Object.entries(proposal.after).map(([key, value]) => <div className="diff" key={key}>
      <span>{key === 'status' ? 'Status' : prices[key as keyof typeof prices] ?? key}</span>
      <b>{display(key, proposal.before[key])} → {display(key, value)}</b>
    </div>)}
    {result ? <div role="status">
      {result.status === 'confirmed' ? 'Confirmed · saved as v' + result.version : 'Proposal discarded'}
      <details className="trace"><summary>Decision details</summary><pre>{JSON.stringify(result, null, 2)}</pre></details>
    </div> : <>
      {error && <p role="alert" className="error-text">{error}</p>}
      {!closed && <>
        {stale ? <p>Data changed. Request a fresh proposal.</p> : editing && <p>Save or discard your settings draft first.</p>}
        <div className="decision">
          <button className="secondary" disabled={busy} onClick={() => decide('cancel')}>Discard</button>
          <button className="primary" disabled={busy || stale || editing} onClick={() => decide('confirm')}>Confirm</button>
        </div>
      </>}
    </>}
  </div>
}
