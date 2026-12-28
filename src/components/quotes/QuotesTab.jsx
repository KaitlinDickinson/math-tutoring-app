import { useEffect, useMemo, useState } from 'react'
import QuoteEditor from './QuoteEditor'
import QuoteView from './QuoteView'
import AcceptQuoteModal from './AcceptQuoteModal'
import { formatCurrency, formatDate, todayISO, monthLabel, invoiceDue, amountOwed } from '../../lib/helpers'
import { QUOTE_STATUSES, isPrepaid } from '../../lib/quotes'

const FILTERS = [
  { key: 'open', label: 'Waiting for a reply' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'all', label: 'All quotes' }
]
const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()

// Billing > Quotes: every quote, the students who pay in advance (and
// whether their next invoice is paid), and the quote editor. A quote is only
// an estimate: money is always recorded on invoices. `startNew` ({ studentId, mode }) opens a new
// quote straight away, e.g. from the Students page or a registration.
export default function QuotesTab({ quotes, students, bookings, invoices, settings, startNew, onStarted }) {
  const [filter, setFilter] = useState('open')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null) // { quote } or { initial }
  const [viewingId, setViewingId] = useState(null)
  const [accepting, setAccepting] = useState(null)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (!startNew) return
    setEditing({ initial: startNew })
    onStarted?.()
  }, [startNew]) // eslint-disable-line react-hooks/exhaustive-deps

  const q = query.trim().toLowerCase()
  const list = useMemo(() => [...quotes]
    .filter((x) => filter === 'all' || (filter === 'accepted' ? x.status === 'accepted' : x.status === 'draft' || x.status === 'sent'))
    .filter((x) => !q || (x.studentName || '').toLowerCase().includes(q) || (x.number || '').toLowerCase().includes(q))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')), [quotes, filter, q])

  // Students who pay in advance, with their latest invoice (next month's,
  // from the 20th) and whether it's paid.
  const today = todayISO()
  const advanceRows = useMemo(() => students.filter((s) => isPrepaid(s) && !s.archived).map((s) => {
    const next = invoices.filter((inv) => inv.studentId === s.id)
      .sort((a, b) => (b.year - a.year) || (b.month - a.month))[0] || null
    const due = next && invoiceDue(next, settings.billing?.dueDay)
    const state = !next ? 'none' : next.status === 'paid' ? 'paid' : due < today ? 'late' : 'waiting'
    return { student: s, next, due, state }
  }).sort((a, b) => ((b.state === 'late') - (a.state === 'late')) || fullName(a.student).localeCompare(fullName(b.student))),
  [students, invoices, settings.billing?.dueDay, today])

  const viewing = viewingId && quotes.find((x) => x.id === viewingId)
  const lateCount = advanceRows.filter((r) => r.state === 'late').length

  return (
    <>
      <div className="cal-toolbar">
        <div className="cal-toggle" role="group" aria-label="Which quotes">
          {FILTERS.map((f) => <button key={f.key} type="button" className={filter === f.key ? 'active' : ''} onClick={() => setFilter(f.key)}>{f.label}</button>)}
        </div>
        <div style={{ display: 'flex', gap: 10, flex: 1, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <div className="search-wrap search-sm" style={{ maxWidth: 280, flex: 1 }}>
            <span className="search-icon">🔍</span>
            <input placeholder="Search student or quote no.…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search quotes" />
          </div>
          <button className="btn btn-accent" data-tour="new-quote" onClick={() => setEditing({ initial: {} })}>+ New quote</button>
        </div>
      </div>

      {message && <div className="settings-message ok" style={{ margin: '0 0 12px' }}>{message}</div>}

      <div className="panel" style={{ marginBottom: 22 }} data-tour="quotes-table">
        <div className="table-scroll">
          <table className="ledger invoice-table">
            <thead><tr><th>Quote no.</th><th>Student</th><th>Period</th><th>Lessons</th><th>Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              {list.map((x) => {
                const st = QUOTE_STATUSES[x.status] || QUOTE_STATUSES.draft
                const expired = x.status !== 'accepted' && x.validUntil && x.validUntil < new Date().toISOString().slice(0, 10)
                return (
                  <tr key={x.id} className="invoice-row" onClick={() => setViewingId(x.id)}>
                    <td>{x.number}</td>
                    <td><button type="button" className="row-link" onClick={(e) => { e.stopPropagation(); setViewingId(x.id) }}>{x.studentName}</button>
                      {!x.studentId && <div className="muted">Not registered yet</div>}
                      {x.bursaryPercent > 0 && <div className="muted">Bursary {x.bursaryPercent}%</div>}
                    </td>
                    <td>{x.periodName || ''}<div className="muted">{formatDate(x.from, 'd MMM')} – {formatDate(x.to, 'd MMM yyyy')}</div></td>
                    <td>{x.lessonCount}</td>
                    <td><strong>{formatCurrency(x.total)}</strong></td>
                    <td><span className={`badge ${st.badge}`}><span className="badge-dot" />{st.label}</span>
                      {expired && <div className="walkin-note">Past its valid date</div>}
                    </td>
                    <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                      {x.status !== 'accepted' && <button className="btn btn-accent btn-sm" onClick={() => setAccepting(x)}>Accept</button>}
                      <button className="btn btn-outline btn-sm" onClick={() => setViewingId(x.id)}>Open</button>
                    </td>
                  </tr>
                )
              })}
              {list.length === 0 && (
                <tr><td colSpan={7}><div className="empty-state">
                  {q ? `No quotes match "${query.trim()}".` : filter === 'open' ? 'No quotes waiting for a reply.' : 'No quotes yet. Press + New quote to make one.'}
                </div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <h3 style={{ marginBottom: 4 }} data-tour="pays-in-advance">Pays in advance{lateCount > 0 && <span className="tab-count">{lateCount} overdue</span>}</h3>
      <p className="muted" style={{ marginTop: 0 }}>Next month's invoice is ready on the 20th. Mark it paid on the Invoices page when the parent pays.</p>
      <div className="panel">
        <div className="table-scroll">
          <table className="ledger">
            <thead><tr><th>Student</th><th>Next invoice</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>
              {advanceRows.map((r) => (
                <tr key={r.student.id}>
                  <td><strong>{fullName(r.student)}</strong>{r.student.bursary?.percent > 0 && <span className="muted"> · bursary {r.student.bursary.percent}%</span>}</td>
                  <td>{r.next ? <>{r.next.invoiceNumber ? `${r.next.invoiceNumber} · ` : ''}{monthLabel(r.next.year, r.next.month)}</> : <span className="muted">Not made yet</span>}</td>
                  <td>{r.next ? formatCurrency(r.next.total) : <span className="muted">—</span>}</td>
                  <td>
                    {r.state === 'paid' && <span className="status-text status-paid">Paid</span>}
                    {r.state === 'waiting' && <span className="status-text status-quiet">Not paid yet · due {formatDate(r.due, 'd MMM')}</span>}
                    {r.state === 'late' && <span className="status-text status-late">Overdue · {formatCurrency(amountOwed(r.next))}</span>}
                    {r.state === 'none' && <span className="muted">—</span>}
                  </td>
                </tr>
              ))}
              {advanceRows.length === 0 && <tr><td colSpan={4}><div className="empty-state">Nobody pays in advance yet. Accepting a quote sets that up.</div></td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <QuoteEditor
          quote={editing.quote}
          initial={editing.initial}
          students={students}
          settings={settings}
          onClose={() => setEditing(null)}
          onSaved={(id) => { setEditing(null); setViewingId(id) }}
        />
      )}
      {viewing && !editing && !accepting && (
        <QuoteView
          quote={viewing}
          settings={settings}
          onClose={() => setViewingId(null)}
          onEdit={() => setEditing({ quote: viewing })}
          onAccept={() => setAccepting(viewing)}
        />
      )}
      {accepting && (
        <AcceptQuoteModal
          quote={accepting}
          students={students}
          bookings={bookings}
          onClose={() => setAccepting(null)}
          onDone={(msg) => { setAccepting(null); setViewingId(null); setMessage(msg) }}
        />
      )}
    </>
  )
}
