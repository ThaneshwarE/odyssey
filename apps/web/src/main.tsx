import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChevronDown, Clock3, MapPin, ReceiptText, RefreshCw, Settings2, Sparkles, Store } from 'lucide-react'
import { ApiError, errorMessage, initialOverview, restaurantClient, restaurants, type Overview, type Token } from './client'
import type { OrderSummary } from './generated/api'
import { Orders } from './Orders'
import { Settings } from './Settings'
import { Assistant } from './Assistant'
import { Storefront } from './Artwork'
import '@fontsource-variable/dm-sans'
import './style.css'

const views = { Orders: ReceiptText, Settings: Settings2, Assistant: Sparkles }
type View = keyof typeof views

function App() {
  const [token, setToken] = useState<Token>('demo-marios')
  const [view, setView] = useState<View>('Orders')
  // A new key discards the previous restaurant's draft, chat, errors and selection together.
  return <Workspace key={token} {...{ token, setToken, view, setView }} />
}

function Workspace({ token, setToken, view, setView }: {
  token: Token; setToken: (token: Token) => void; view: View; setView: (view: View) => void
}) {
  const api = useMemo(() => restaurantClient(token), [token])
  const [data, setData] = useState<Overview>()
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [dirty, setDirty] = useState(false)
  const [refreshId, setRefreshId] = useState(0)
  const sequence = useRef(0)

  const load = useCallback(async (startup?: AbortSignal) => {
    const request = ++sequence.current
    setLoading(true)
    setError('')
    try {
      const next = startup ? await initialOverview(api, startup) : await api.overview()
      if (request === sequence.current) {
        setData(next)
        setRefreshId(request)
      }
    } catch (err) {
      if (request === sequence.current && !startup?.aborted) {
        setError(startup && !(err instanceof ApiError)
          ? 'Could not load this restaurant. Check that the API and database are running, then retry.'
          : errorMessage(err))
      }
    } finally {
      if (request === sequence.current) setLoading(false)
    }
  }, [api])

  const refresh = () => load()
  function orderSaved(saved: OrderSummary) {
    // The action returns the committed order. Update its row in the same
    // render as the receipt, even if the next overview request is slow.
    setData(current => current && {
      ...current,
      orders: current.orders.map(row => row.id === saved.id && row.version < saved.version ? saved : row),
    })
    return refresh()
  }
  useEffect(() => {
    const startup = new AbortController()
    void load(startup.signal)
    return () => startup.abort()
  }, [load])
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 971px)')
    const sync = () => { if (desktop.matches && view === 'Assistant') setView('Orders') }
    desktop.addEventListener('change', sync)
    return () => desktop.removeEventListener('change', sync)
  }, [view, setView])
  const { settings, restaurant } = data ?? {}
  const switchRestaurant = (next: Token) => {
    if (!dirty || window.confirm('Discard unsaved settings and switch restaurant?')) setToken(next)
  }
  return <>
    <header className="topbar"><div className="shell bar">
      <div className="brand">
        <svg width="35" height="35" viewBox="0 0 36 36" fill="none" aria-hidden="true">
          <circle cx="18" cy="18" r="17" fill="currentColor" />
          <path d="M6 22h24M8 19a10 10 0 0 1 20 0H8Z" stroke="white" strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round"/>
          <path d="M16 7h4M12 16q1-3 4-3" stroke="white" strokeWidth="2" strokeLinecap="round"/>
        </svg>Odyssey
      </div>
      <nav aria-label="Workspace">{(Object.keys(views) as View[]).map(tab => {
        const Icon = views[tab]
        return <button key={tab} className={'nav-' + tab} aria-current={view === tab ? 'page' : undefined}
          onClick={() => setView(tab)}><Icon size={18}/>{tab}</button>
      })}</nav>
      <div className="tools">
        <button className="icon refresh" disabled={loading} aria-label="Refresh restaurant" title="Refresh restaurant" onClick={() => refresh()}>
          <RefreshCw size={18} className={loading ? 'spin' : ''}/>
        </button>
        <label className="picker"><Store size={17}/>
          <select aria-label="Switch restaurant" value={token} onChange={e => switchRestaurant(e.target.value as Token)}>
            {Object.entries(restaurants).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select>
          <ChevronDown size={15}/>
        </label>
      </div>
    </div></header>
    <main className={'shell page view-' + view}>
      {error && <div className="notice error wide" role="alert">{error} {data && 'Showing the last loaded data.'} <button onClick={() => refresh()}>Retry</button></div>}
      {!data && loading && <p role="status">Loading restaurant…</p>}
      {data && settings && restaurant && <>
        <div className="workspace">
          <section className="hero" aria-label="Restaurant overview">
            <Storefront sushi={restaurant.id === 'sakura'}/>
            <div className="intro">
              <span className={'badge ' + (settings.acceptingOrders ? 'open' : 'paused')}>
                {settings.acceptingOrders ? 'Accepting orders' : 'Orders paused'}
              </span>
              <h1>{restaurant.name}</h1>
              <div className="meta"><span><MapPin/>{settings.timezone.replaceAll('_', ' ')}</span>
                <span><Clock3/>{settings.preparationMinutes} min prep</span></div>
            </div>
          </section>
          <div className="orders-view"><Orders {...{ api, data, refresh, refreshId, orderSaved }}/></div>
          <div className="settings-view"><Settings {...{ api, settings, refresh, setDirty }}/></div>
        </div>
        <Assistant {...{ api, data, refresh, dirty }} />
      </>}
    </main>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
