import { useEffect, useMemo, useState } from 'react'
import QuoteEditor from './QuoteEditor'
import QuoteView from './QuoteView'
import AcceptQuoteModal, { QuotePaymentsModal } from './AcceptQuoteModal'
import { updateQuote } from '../../lib/db'
import { formatCurrency, formatDate, todayISO } from '../../lib/helpers'
import { QUOTE_STATUSES, isPrepaid, prepaidBalance, paidLessonsAhead, LOW_BALANCE_LESSONS } from '../../lib/quotes'

const FILTERS = [
  { key: 'open', label: 'Waiting for a reply' },
  { key: 'accepted', label: 'Accepted' },
  { key: 'all', label: 'All quotes' }
]
const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()

// Billing > Quotes: every quote, the prepaid students and how much they have
// left, and the quote editor. `startNew` ({ studentId, mode }) opens a new
// quote straight away, e.g. from the Students page or a registration.
export default function QuotesTab({ quotes, students, bookings, invoices, settings, startNew, onStarted }) {
  const [filter, setFilter] = useState('open')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState(null) // { quote } or { initial }
  const [viewingId, setViewingId] = useState(null)
  const [accepting, setAccepting] = useState(null)
  const [paying, setPaying] = useState(null)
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

  // Prepaid students: paid lessons still to come, and credit not yet used.
  const prepaidRows = useMemo(() => students.filter((s) => isPrepaid(s) && !s.archived).map((s) => {
    const balance = prepaidBalance(invoices, quotes, s.id)
    const left = paidLessonsAhead(invoices, quotes, s.id, todayISO()).total
    const owing = invoices.filter((inv) => inv.studentId === s.id && inv.status !== 'paid')
      .reduce((sum, inv) => sum + Math.max(0, inv.total - (inv.payments || []).reduce((t, p) => t + (Number(p.amount) || 0), 0)), 0)
    return { student: s, balance, left, owing, low: left <= LOW_BALANCE_LESSONS }
  }).sort((a, b) => (b.low - a.low) || fullName(a.student).localeCompare(fullName(b.student))), [students, invoices, quotes])

  const viewing = viewingId && quotes.find((x) => x.id === viewingId)
  const lowCount = prepaidRows.filter((r) => r.low).length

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
                const paid = (x.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0)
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
                    <td><strong>{formatCurrency(x.total)}</strong>{paid > 0 && <div className="muted">{formatCurrency(paid)} paid</div>}</td>
                    <td><span className={`badge ${st.badge}`}><span className="badge-dot" />{st.label}</span>
                      {expired && <div className="walkin-note">Past its valid date</div>}
                    </td>
                    <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                      {x.status !== 'accepted'
                        ? <button className="btn btn-accent btn-sm" onClick={() => setAccepting(x)}>Accept</button>
                        : <button className="btn btn-outline btn-sm" onClick={() => setPaying(x)}>{paid > 0 ? 'Payments' : 'Record payment'}</button>}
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

      <h3 style={{ marginBottom: 4 }} data-tour="prepaid-students">Prepaid students{lowCount > 0 && <span className="tab-count">{lowCount} need{lowCount === 1 ? 's' : ''} attention</span>}</h3>
      <p className="muted" style={{ marginTop: 0 }}>Lessons each prepaid student has paid for that haven't happened yet. Send a top-up quote when it runs low.</p>
      <div className="panel">
        <div className="table-scroll">
          <table className="ledger">
            <thead><tr><th>Student</th><th>Paid lessons still to come</th><th>Credit not yet invoiced</th><th>Still owed</th><th /></tr></thead>
            <tbody>
              {prepaidRows.map((r) => (
                <tr key={r.student.id}>
                  <td><strong>{fullName(r.student)}</strong>{r.student.bursary?.percent > 0 && <div className="muted">Bursary {r.student.bursary.percent}%</div>}</td>
                  <td><span className={r.low ? 'overdue' : ''}>{r.left}{r.low ? (r.owing > 0 ? ' · waiting for payment' : ' · running low') : ''}</span></td>
                  <td>{r.balance > 0 ? formatCurrency(r.balance) : <span className="muted">{formatCurrency(0)}</span>}</td>
                  <td>{r.owing > 0 ? <span className="overdue">{formatCurrency(r.owing)}</span> : <span className="muted">Nothing</span>}</td>
                  <td className="row-actions">
                    <button className={`btn btn-sm ${r.low || r.owing > 0 ? 'btn-accent' : 'btn-outline'}`} onClick={() => setEditing({ initial: { studentId: r.student.id } })}>Top-up quote</button>
                  </td>
                </tr>
              ))}
              {prepaidRows.length === 0 && <tr><td colSpan={5}><div className="empty-state">Nobody is on a prepaid plan yet. Accepting a quote moves a student onto one.</div></td></tr>}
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
      {viewing && !editing && !accepting && !paying && (
        <QuoteView
          quote={viewing}
          settings={settings}
          onClose={() => setViewingId(null)}
          onEdit={() => setEditing({ quote: viewing })}
          onAccept={() => setAccepting(viewing)}
          onPayments={() => setPaying(viewing)}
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
      {paying && (
        <QuotePaymentsModal
          quote={quotes.find((x) => x.id === paying.id) || paying}
          students={students}
          onClose={() => setPaying(null)}
          onSave={async (payments) => { await updateQuote(paying.id, { payments }); setPaying(null) }}
        />
      )}
    </>
  )
}
