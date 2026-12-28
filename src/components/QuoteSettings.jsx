import { useEffect, useState } from 'react'
import { listenSettings, saveSettings } from '../lib/db'
import { formatDate, MIN_PREPAID_LESSONS } from '../lib/helpers'
import { saPublicHolidays, DEFAULT_QUOTE_MESSAGE, DEFAULT_QUOTE_VALID_DAYS, QUOTE_PLACEHOLDERS, PREPAID_ISSUE_DAY } from '../lib/quotes'

let nextKey = 0
const key = () => `t${nextKey++}`

// Settings > Quotes & terms: set up once a year. Term dates give quotes their
// one-tap periods; closure days and public holidays are left out of quotes
// and skipped on the bookings a quote makes.
export default function QuoteSettings() {
  const year = new Date().getMonth() >= 9 ? new Date().getFullYear() + 1 : new Date().getFullYear()
  const [loaded, setLoaded] = useState(false)
  const [terms, setTerms] = useState([])
  const [closures, setClosures] = useState([])
  const [openHolidays, setOpenHolidays] = useState([])
  const [quotes, setQuotes] = useState({})
  const [holidayYear, setHolidayYear] = useState(year)
  const [saved, setSaved] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => listenSettings((s) => {
    if (dirty) return
    setTerms((s.terms || []).map((t) => ({ ...t, key: key() })))
    setClosures((s.closures || []).map((c) => ({ ...c, key: key() })))
    setOpenHolidays(s.openHolidays || [])
    setQuotes(s.quotes || {})
    setLoaded(true)
  }), [dirty])

  const touch = (fn) => (...args) => { setDirty(true); fn(...args) }
  const patchTerm = touch((k, patch) => setTerms((l) => l.map((t) => (t.key === k ? { ...t, ...patch } : t))))
  const patchClosure = touch((k, patch) => setClosures((l) => l.map((c) => (c.key === k ? { ...c, ...patch } : c))))
  const setQ = touch((k, v) => setQuotes((q) => ({ ...q, [k]: v })))
  const toggleOpen = touch((date) => setOpenHolidays((l) => (l.includes(date) ? l.filter((d) => d !== date) : [...l, date])))

  const addTerm = touch(() => setTerms((l) => [...l, { key: key(), name: `Term ${l.length + 1}`, start: '', end: '' }]))
  const addClosure = touch(() => setClosures((l) => [...l, { key: key(), date: '', endDate: '', label: '' }]))

  const save = async (e) => {
    e.preventDefault()
    setError('')
    const bad = terms.find((t) => t.start && t.end && t.start > t.end)
    if (bad) { setError(`${bad.name || 'A term'} ends before it starts.`); return }
    setSaving(true)
    try {
      const strip = ({ key: _k, ...rest }) => rest
      await saveSettings({
        terms: terms.filter((t) => t.start && t.end).map(strip).sort((a, b) => a.start.localeCompare(b.start)),
        closures: closures.filter((c) => c.date).map(strip).sort((a, b) => a.date.localeCompare(b.date)),
        openHolidays,
        quotes: {
          validDays: Number(quotes.validDays) || DEFAULT_QUOTE_VALID_DAYS,
          discountPercent: Number(quotes.discountPercent) || 0,
          minLessons: quotes.minLessons === '' || quotes.minLessons == null ? MIN_PREPAID_LESSONS : Number(quotes.minLessons),
          issueDay: Math.min(28, Math.max(1, Number(quotes.issueDay) || PREPAID_ISSUE_DAY)),
          note: quotes.note || '',
          whatsappMessage: quotes.whatsappMessage || DEFAULT_QUOTE_MESSAGE
        }
      })
      setDirty(false)
      setSaved('Saved ✓')
      setTimeout(() => setSaved(''), 2000)
    } catch (err) {
      setError(`Your changes couldn't be saved: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  if (!loaded) return <div className="empty-state">Loading…</div>

  return (
    <form className="panel" onSubmit={save}>
      <section className="settings-section">
        <div className="settings-section-intro">
          <h3>Term dates</h3>
          <p>Quotes offer each term, "Term 1 – Term 2" and the full year as one-tap periods.</p>
        </div>
        <div>
          {terms.map((t) => (
            <div key={t.key} className="field-row settings-list-row">
              <div className="field"><label>Name</label><input value={t.name} onChange={(e) => patchTerm(t.key, { name: e.target.value })} /></div>
              <div className="field"><label>Starts</label><input type="date" value={t.start} onChange={(e) => patchTerm(t.key, { start: e.target.value })} /></div>
              <div className="field"><label>Ends</label><input type="date" min={t.start} value={t.end} onChange={(e) => patchTerm(t.key, { end: e.target.value })} /></div>
              <button type="button" className="btn-link" onClick={touch(() => setTerms((l) => l.filter((x) => x.key !== t.key)))}>Remove</button>
            </div>
          ))}
          <button type="button" className="btn btn-outline btn-sm" onClick={addTerm}>+ Add a term</button>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-intro">
          <h3>Closed days</h3>
          <p>School holidays, your own leave, exam breaks: no lessons are quoted on these days. Use an end date for more than one day.</p>
        </div>
        <div>
          {closures.map((c) => (
            <div key={c.key} className="field-row settings-list-row">
              <div className="field"><label>From</label><input type="date" value={c.date} onChange={(e) => patchClosure(c.key, { date: e.target.value })} /></div>
              <div className="field"><label>To <span className="muted">(optional)</span></label><input type="date" min={c.date} value={c.endDate || ''} onChange={(e) => patchClosure(c.key, { endDate: e.target.value })} /></div>
              <div className="field"><label>Reason</label><input value={c.label} placeholder="e.g. School holidays" onChange={(e) => patchClosure(c.key, { label: e.target.value })} /></div>
              <button type="button" className="btn-link" onClick={touch(() => setClosures((l) => l.filter((x) => x.key !== c.key)))}>Remove</button>
            </div>
          ))}
          <button type="button" className="btn btn-outline btn-sm" onClick={addClosure}>+ Add closed days</button>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-intro">
          <h3>Public holidays</h3>
          <p>Worked out automatically, including Easter and holidays that move to a Monday. Untick any day you do teach.</p>
        </div>
        <div>
          <div className="cal-toggle" role="group" aria-label="Year" style={{ marginBottom: 10 }}>
            {[year - 1, year, year + 1].map((y) => <button key={y} type="button" className={holidayYear === y ? 'active' : ''} onClick={() => setHolidayYear(y)}>{y}</button>)}
          </div>
          <div className="holiday-list">
            {saPublicHolidays(holidayYear).map((h) => (
              <label key={h.date} className="checkbox-row">
                <input type="checkbox" checked={!openHolidays.includes(h.date)} onChange={() => toggleOpen(h.date)} />
                <span><strong>{formatDate(h.date, 'EEE d MMM')}</strong> {h.label}{openHolidays.includes(h.date) ? <span className="muted"> · open</span> : ''}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-intro">
          <h3>Prepaid billing</h3>
          <p>From the registration terms: lessons are payable monthly in advance, with a minimum each month.</p>
        </div>
        <div>
          <div className="field-row">
            <div className="field" style={{ maxWidth: 240 }}>
              <label htmlFor="qs-min">Minimum lessons charged a month</label>
              <input id="qs-min" type="number" min="0" max="20" value={quotes.minLessons ?? MIN_PREPAID_LESSONS} onChange={(e) => setQ('minLessons', e.target.value)} />
              <span className="field-hint">Lessons cancelled in advance are charged again until this many are billed. 0 turns it off.</span>
            </div>
            <div className="field" style={{ maxWidth: 240 }}>
              <label htmlFor="qs-issue">Next month's invoice is ready from the</label>
              <input id="qs-issue" type="number" min="1" max="28" value={quotes.issueDay ?? PREPAID_ISSUE_DAY} onChange={(e) => setQ('issueDay', e.target.value)} />
              <span className="field-hint">Day of the month. It's due on the 1st.</span>
            </div>
          </div>
        </div>
      </section>

      <section className="settings-section">
        <div className="settings-section-intro">
          <h3>Quotes</h3>
          <p>Filled in on every new quote; each one can still be changed.</p>
        </div>
        <div>
          <div className="field-row">
            <div className="field" style={{ maxWidth: 200 }}>
              <label htmlFor="qs-valid">Valid for (days)</label>
              <input id="qs-valid" type="number" min="1" value={quotes.validDays ?? DEFAULT_QUOTE_VALID_DAYS} onChange={(e) => setQ('validDays', e.target.value)} />
            </div>
            <div className="field" style={{ maxWidth: 200 }}>
              <label htmlFor="qs-disc">Discount <span className="muted">(optional)</span></label>
              <div className="input-suffix"><input id="qs-disc" type="number" min="0" max="100" placeholder="0" value={quotes.discountPercent || ''} onChange={(e) => setQ('discountPercent', e.target.value)} /><span>%</span></div>
            </div>
          </div>
          <div className="field">
            <label htmlFor="qs-note">Note on every quote</label>
            <textarea id="qs-note" rows={2} value={quotes.note || ''} placeholder="e.g. Lessons must be cancelled at least 12 hours in advance." onChange={(e) => setQ('note', e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="qs-wa">WhatsApp message</label>
            <textarea id="qs-wa" rows={5} value={quotes.whatsappMessage || DEFAULT_QUOTE_MESSAGE} onChange={(e) => setQ('whatsappMessage', e.target.value)} />
            <span className="field-hint">You can use {QUOTE_PLACEHOLDERS.map((p) => p.key).join(', ')}.</span>
          </div>
        </div>
      </section>

      <div className="settings-savebar">
        {error && <span style={{ color: 'var(--red)', fontSize: 13 }}>{error}</span>}
        {dirty && !saving && <span className="unsaved">You have unsaved changes</span>}
        <button className="btn btn-accent" disabled={saving || (!dirty && !saved)}>{saving ? 'Saving…' : saved || 'Save changes'}</button>
      </div>
    </form>
  )
}
