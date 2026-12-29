import { useMemo, useState } from 'react'
import Modal from '../Modal'
import { addNumberedQuote, putQuoteOnCalendar } from '../../lib/db'
import { formatCurrency, todayISO, nowStamp } from '../../lib/helpers'
import { monthPeriod, monthQuoteRows, WEEKDAYS } from '../../lib/quotes'

const dayShort = (v) => WEEKDAYS.find((w) => w.v === Number(v))?.short || ''
const lessonText = (slots) => slots.map((s) => `${dayShort(s.day)} ${s.startTime}–${s.endTime}`).join(', ')

// Billing > Quotes > Prepare monthly quotes: a draft quote for next month,
// made from the lessons already on the calendar that month, or (for a
// prepaid student with nothing booked yet) copied from last month's usual
// lessons. Closed days are left out; bursary and discount come from the
// student. Prepaid students are ticked; students who pay monthly but have
// lessons booked are listed unticked. Each draft is then checked and sent
// from the quotes list as usual.
export default function PrepareQuotesModal({ students, bookings, quotes, settings, onClose, onDone }) {
  const today = todayISO()
  const now = new Date()
  const periods = [1, 2].map((n) => {
    const d = new Date(now.getFullYear(), now.getMonth() + n, 1)
    return monthPeriod(d.getFullYear(), d.getMonth())
  })
  const [periodKey, setPeriodKey] = useState(periods[0].key)
  const period = periods.find((p) => p.key === periodKey)
  const rows = useMemo(() => monthQuoteRows({ students, bookings, quotes, settings, period, today }),
    [students, bookings, quotes, settings, periodKey, today]) // eslint-disable-line react-hooks/exhaustive-deps
  const ready = rows.filter((r) => r.draft)
  // Ticked by default for prepaid students; `flipped` holds the ones changed by hand.
  const [flipped, setFlipped] = useState(() => new Set())
  const isTicked = (r) => r.prepaid !== flipped.has(`${periodKey}|${r.student.id}`)
  const chosen = ready.filter(isTicked)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const toggle = (id) => setFlipped((set) => {
    const k = `${periodKey}|${id}`
    const next = new Set(set)
    if (next.has(k)) next.delete(k); else next.add(k)
    return next
  })

  const make = async () => {
    setSaving(true)
    setError('')
    let made = 0
    try {
      // One at a time, so the quote numbers follow the names, and each
      // child's lessons go on the calendar as the last one left it (a group
      // lesson is made once and the other children join it).
      let cal = bookings
      for (const r of chosen) {
        const data = { ...r.draft, status: 'draft', payments: [], createdAt: nowStamp(), prepared: true, calendarPlacedAt: null }
        const id = await addNumberedQuote(data)
        made += 1
        cal = (await putQuoteOnCalendar({ ...data, id }, r.student, cal)) || cal
      }
      onDone(`${made} draft quote${made === 1 ? '' : 's'} made for ${period.name}. Open each one to check it, then send it on WhatsApp.`)
    } catch (err) {
      setError(`${made ? `${made} made, then it stopped` : "The quotes couldn't be made"} (${err.code || err.message}). Please try again.`)
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Prepare monthly quotes"
      onClose={onClose}
      width={760}
      footer={<>
        {error && <span style={{ color: 'var(--red)', fontSize: 13, marginRight: 'auto' }}>{error}</span>}
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-accent" onClick={make} disabled={saving || chosen.length === 0}>
          {saving ? 'Making…' : `Make ${chosen.length} draft quote${chosen.length === 1 ? '' : 's'}`}
        </button>
      </>}
    >
      <p className="muted" style={{ marginTop: 0 }}>
        One quote per student for the month, made from the lessons on the calendar, or, if a prepaid student has nothing booked yet, from last month's lessons. Public holidays and closed days are left out. From the 20th, these are made automatically.
      </p>
      <div className="cal-toggle" role="group" aria-label="Which month" style={{ marginBottom: 14 }}>
        {periods.map((p) => (
          <button key={p.key} type="button" className={p.key === periodKey ? 'active' : ''} onClick={() => setPeriodKey(p.key)}>{p.name}</button>
        ))}
      </div>

      <div className="panel">
        <div className="table-scroll">
          <table className="ledger prepare-table">
            <thead><tr><th /><th>Student</th><th>Lessons</th><th>How many</th><th className="num">Total</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.student.id} className={r.draft ? '' : 'invoice-row-empty'}>
                  <td style={{ width: 1 }}>
                    {r.draft && (
                      <input
                        type="checkbox"
                        aria-label={`Make a quote for ${r.draft.studentName}`}
                        checked={isTicked(r)}
                        onChange={() => toggle(r.student.id)}
                      />
                    )}
                  </td>
                  <td>
                    <strong>{r.student.firstName} {r.student.lastName}</strong>
                    {!r.prepaid && <div className="muted">Pays monthly</div>}
                    {r.draft?.bursaryPercent > 0 && <div className="muted">Bursary {r.draft.bursaryPercent}%</div>}
                  </td>
                  <td>
                    {r.slots.length ? lessonText(r.slots) : <span className="muted">Nothing on the calendar, and no earlier lessons to copy</span>}
                    {r.source === 'calendar' && <div className="muted">From the calendar</div>}
                    {r.source === 'usual' && <div className="muted">Same as last month</div>}
                    {r.longer?.length > 0 && <div className="muted">Also on {r.longer.map((x) => `${x.number}${x.periodName ? ` · ${x.periodName}` : ''}`).join(', ')}</div>}
                  </td>
                  <td>{r.draft ? r.draft.lessonCount : ''}</td>
                  <td className="num">
                    {r.draft
                      ? <strong>{formatCurrency(r.draft.total)}</strong>
                      : r.existing ? <span className="muted">Has quote {r.existing.number}</span> : <span className="muted">—</span>}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={5}><div className="empty-state">Nobody pays in advance yet.</div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {rows.length > 0 && ready.length === 0 && (
        <p className="field-hint">Everyone already has a quote for {period.name}, or has no weekly lessons to copy.</p>
      )}
    </Modal>
  )
}
