import { useState, type FormEvent } from 'react'
import { Clock3, Euro, SlidersHorizontal } from 'lucide-react'
import { errorMessage, type Client } from './client'
import type { GetSettings200 } from './generated/api'
import { days, makePatch, prices, switches, toTime } from './settingsForm'

type Props = { api: Client; settings: GetSettings200; refresh: () => Promise<void>; setDirty: (dirty: boolean) => void }

export function Settings({ api, settings, refresh, setDirty }: Props) {
  // Keep the version that was visible when editing began, even if the overview refreshes.
  const [base, setBase] = useState<GetSettings200>()
  const [reset, setReset] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const original = base ?? settings
  const stale = original.version !== settings.version

  function discard() {
    setDirty(false)
    setBase(undefined)
    setReset(r => r + 1)
    setError('')
    setStatus('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || stale) return
    let patch
    try {
      patch = makePatch(original, new FormData(event.currentTarget))
    } catch (err) {
      setError((err as Error).message)
      return
    }
    if (!Object.keys(patch.changes).length) {
      discard()
      setStatus('No changes to save.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await api.save(patch)
      await refresh()
      discard()
      setStatus('Settings saved.')
    } catch (err) {
      setError(errorMessage(err))
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  return <form className="settings" onSubmit={save} onChange={() => {
    setBase(original)
    setDirty(true)
    setError('')
    setStatus('')
  }}>
    <div className="section-title"><h2>Settings</h2><small>Version {original.version}</small></div>
    <div className="save-bar card">
      {stale ? <p role="alert">Settings changed while you were editing. Discard this draft to review the latest version.</p>
        : error ? <p className="error-text" role="alert">{error}</p>
          : <span role="status">{status || (base ? 'Unsaved changes' : 'Up to date')}</span>}
      <button type="button" className="secondary" disabled={busy || !base} onClick={discard}>Discard</button>
      <button className="primary" disabled={busy || !base || stale}>{busy ? 'Saving…' : 'Save changes'}</button>
    </div>
    <fieldset disabled={busy} key={original.version + '-' + reset}>
      <section className="card form-card"><h3><SlidersHorizontal/>Ordering</h3>
        {Object.entries(switches).map(([key, label]) => <label className="switch-row" key={key}>
          {label}<input type="checkbox" role="switch" name={key} defaultChecked={original[key as keyof typeof switches]}/>
        </label>)}
      </section>
      <section className="card form-card"><h3><Euro/>Pricing</h3>
        <div className="fields">{Object.entries(prices).map(([key, label]) => <label key={key}>{label} (€)
          <input type="text" inputMode="decimal" name={key} required defaultValue={(original[key as keyof typeof prices] / 100).toFixed(2)}/>
        </label>)}</div>
      </section>
      <section className="card form-card"><h3><Clock3/>Hours and preparation</h3>
        <div className="fields"><label>Time zone<input required name="timezone" defaultValue={original.timezone} list="zones"/></label>
          <datalist id="zones">{Intl.supportedValuesOf('timeZone').map(tz => <option key={tz} value={tz}/>)}</datalist>
          <label>Prep time (minutes)<input type="number" min="0" step="1" required name="preparationMinutes" defaultValue={original.preparationMinutes}/></label>
        </div>
        <p className="hint">Use local times. A closing time earlier than opening means the next morning.</p>
        {days.map((day, i) => <Day key={day} day={day} hours={original.weeklyHours.find(row => row.weekday === i + 1)}/>)}
      </section>
    </fieldset>
  </form>
}

function Day({ day, hours }: { day: string; hours?: GetSettings200['weeklyHours'][number] }) {
  const [open, setOpen] = useState(!!hours)
  return <div className="day">
    <label><input type="checkbox" name={day} checked={open} onChange={e => setOpen(e.target.checked)}/>{day}</label>
    <div hidden={!open}>
      <input aria-label={day + ' opens'} type="time" name={day + '-opens'} required={open} defaultValue={toTime(hours?.opens ?? 600)}/>
      <span>–</span>
      <input aria-label={day + ' closes'} type="time" name={day + '-closes'} required={open} defaultValue={toTime(hours?.closes ?? 1320)}/>
    </div>
    {!open && <small>Closed</small>}
  </div>
}
