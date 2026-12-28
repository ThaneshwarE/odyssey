import { useEffect, useState } from 'react'
import { Bike, ChevronDown, Clock3, History, ReceiptText, Search, ShoppingBag } from 'lucide-react'
import { errorMessage, localTime, money, words, type Action, type Client, type Overview } from './client'
import type { OrderDetail, OrderSummary } from './generated/api'

type Props = {
  api: Client
  data: Overview
  refresh: () => Promise<void>
  refreshId: number
  orderSaved: (saved: OrderSummary) => Promise<void>
}
const active = (order: OrderSummary) => order.allowedActions.length > 0
const filters = ['All', 'Active', 'History'] as const
const actionNames: Record<Action, string> = {
  accept: 'Accept order', reject: 'Reject order', start_preparing: 'Start preparing',
  mark_ready: 'Mark ready', complete: 'Complete order', cancel: 'Cancel order',
}

export function Orders(props: Props) {
  const { customers, orders, settings } = props.data
  const [filter, setFilter] = useState<typeof filters[number]>('All')
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState((orders.find(active) ?? orders[0])?.id)
  const [feedback, setFeedback] = useState('')
  const names = new Map(customers.map(c => [c.id, c.name]))
  const matches = orders.filter(o => [o.id, names.get(o.customerId), o.fulfillment, o.status].join(' ')
    .toLowerCase().includes(search.trim().toLowerCase().replace(/^#/, '')))
  const groups = { All: matches, Active: matches.filter(active), History: matches.filter(o => !active(o)) }

  return <section aria-label="Orders">
    <div className="section-title"><h2>Orders</h2>
      <label className="search"><Search size={17}/><input type="search" aria-label="Search orders" placeholder="Search orders…"
        value={search} onChange={e => setSearch(e.target.value)}/></label>
    </div>
    <div className="filters">{filters.map(key =>
      <button key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setFeedback('') }}>
        {key} <span>{groups[key].length}</span>
      </button>)}</div>
    {feedback && <p role="status" className="notice">{feedback}</p>}
    {!groups[filter].length && <div className="empty card"><ReceiptText/><p>No matching orders</p>
      <button onClick={() => { setSearch(''); setFilter('All') }}>Show all orders</button></div>}
    {groups[filter].map(order => {
      const open = expanded === order.id
      const Method = order.fulfillment === 'delivery' ? Bike : ShoppingBag
      return <article className="card order" key={order.id}>
        <button className="order-head" aria-expanded={open} onClick={() => {
          setExpanded(open ? undefined : order.id)
          setFeedback('')
        }}>
          <span className={'method ' + order.fulfillment}><Method size={21}/></span>
          <span className="order-name"><strong>#{order.id}</strong>
            <small>{names.get(order.customerId) ?? order.customerId}</small></span>
          <span className="order-type">{words(order.fulfillment)}
            <small>{localTime(order.createdAt, settings.timezone)}</small></span>
          <span className={'badge ' + order.status}>{words(order.status)}</span>
          <strong className="order-total">{money(order.totalCents)}</strong>
          <ChevronDown className={open ? 'flip' : ''} size={17}/>
        </button>
        {/* Never compare a freshly loaded row to a receipt from the previous refresh. */}
        {open && <Receipt key={props.refreshId} {...props} order={order} onChange={setFeedback}/>}
      </article>
    })}
  </section>
}

function Receipt({ api, order, data, refresh, orderSaved, onChange }: Props & {
  order: OrderSummary; onChange: (message: string) => void
}) {
  const [detail, setDetail] = useState<OrderDetail>()
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const [confirm, setConfirm] = useState<Action>()
  const zone = data.settings.timezone
  useEffect(() => {
    let current = true
    api.order(order.id).then(value => {
      if (current) setDetail(value)
    }).catch(err => { if (current) setError(errorMessage(err)) })
    return () => { current = false }
  }, [api, order.id])

  async function act(action: Action) {
    if (!detail || working) return
    setWorking(true)
    setError('')
    try {
      const next = await api.act(detail, action)
      setDetail(next)
      onChange('#' + next.id + ' is now ' + next.status + '.')
      await orderSaved(next)
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setConfirm(undefined)
      setWorking(false)
    }
  }

  const mismatch = detail && detail.version !== order.version
  return <div className="receipt">
    {(error || mismatch) && <div role="alert" className="notice error">{error || 'Order changed. Refresh to see the current status.'}
      <button onClick={refresh}>Refresh</button></div>}
    {!detail && !error && <p role="status">Loading receipt…</p>}
    {detail && !mismatch && <>
      <div className="lines">
        {detail.items.map(item => <div className="line" key={item.menuItemId}>
          <span className="qty">{item.quantity}×</span>{item.itemName}
          <span>{money(item.quantity * item.unitPriceCents)}</span>
        </div>)}
        {detail.fulfillment === 'delivery' && <div className="line">Delivery fee<span>{money(detail.deliveryFeeCents)}</span></div>}
        {detail.notes && <p className="notes"><b>Customer notes</b> {detail.notes}</p>}
      </div>
      <div className="timing">
        <span><Clock3 size={15}/>{words(detail.fulfillment)} at {localTime(detail.fulfillAt, zone)}</span>
        <details><summary><History size={15}/>Order history</summary>
          <ol>{detail.history.map(event => <li key={event.version}>{words(event.toStatus)}
            <time dateTime={event.createdAt}>{localTime(event.createdAt, zone)}</time></li>)}</ol>
        </details>
      </div>
      {detail.allowedActions.length > 0 && <div className="actions">
        {confirm ? <>
          <b>{words(confirm)} #{detail.id}?</b>
          <button className="secondary" disabled={working} onClick={() => setConfirm(undefined)}>Go back</button>
          <button className="primary" disabled={working} onClick={() => act(confirm)}>Confirm {confirm}</button>
        </> : detail.allowedActions.map(action => {
          const destructive = action === 'cancel' || action === 'reject'
          return <button disabled={working || !!error} className={destructive ? 'secondary' : 'primary'} key={action}
            onClick={() => destructive ? setConfirm(action) : act(action)}>{actionNames[action]}</button>
        })}
      </div>}
    </>}
  </div>
}
