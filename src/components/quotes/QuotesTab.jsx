import { useEffect, useMemo, useState } from 'react'
import QuoteEditor from './QuoteEditor'
import QuoteView from './QuoteView'
import AcceptQuoteModal, { QuotePaymentsModal } from './AcceptQuoteModal'
import PrepareQuotesModal from './PrepareQuotesModal'
import { updateQuote } from '../../lib/db'
import { formatCurrency, formatDate, todayISO, monthLabel } from '../../lib/helpers'
import { QUOTE_STATUSES, isPrepaid, prepaidBalance, paidLessonsAhead, lessonsLeftNote, monthPeriod, monthQuoteRows } from '../../lib/quotes'

const FILTERS = [
  { key: 'all', label: 'All quotes' },
  { key: 'approved', label: 'Approved' },
  { key: 'outstanding', label: 'Outstanding' }
]
const quotePaid = (x) => (x.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0)
// Money still to come on a quote; declined quotes aren't waiting for money.
const quoteOwed = (x) => (x.status === 'declined' ? 0 : Math.max(0, Math.round((x.total - quotePaid(x)) * 100) / 100))
const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()

// Billing > Quotes: every quote, the prepaid students and how much they have
// left, and the quote editor. `startNew` ({ studentId, mode }) opens a new
// quote straight away, e.g. from the Students page or a registration.
export default function QuotesTab({ quotes, students, bookings, invoices, settings, startNew, onStarted }) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState('all') // 'all' or 'yyyy-MM'
  const [editing, setEditing] = useState(null) // { quote } or { initial }
  const [viewingId, setViewingId] = useState(null)
  const [accepting, setAccepting] = useState(null)
  const [paying, setPaying] = useState(null)
  const [message, setMessage] = useState('')
  const [preparing, setPreparing] = useState(false)

  // How many prepaid students next month's quotes can be made for (the badge on Prepare).
  const nextMonth = useMemo(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return monthPeriod(d.getFullYear(), d.getMonth()) }, [])
  const toPrepare = useMemo(() => monthQuoteRows({ students, bookings, quotes, settings, period: nextMonth, today: todayISO() }).filter((r) => r.draft && r.prepaid).length,
    [students, bookings, quotes, settings, nextMonth])

  useEffect(() => {
    if (!startNew) return
    setEditing({ initial: startNew })
    onStarted?.()
  }, [startNew]) // eslint-disable-line react-hooks/exhaustive-deps

  // Every month any quote covers, for the month filter (earliest first).
  const months = useMemo(() => {
    const keys = new Set()
    quotes.forEach((x) => {
      if (!x.from || !x.to) return
      let n = Number(x.from.slice(0, 4)) * 12 + Number(x.from.slice(5, 7)) - 1
      const last = Number(x.to.slice(0, 4)) * 12 + Number(x.to.slice(5, 7)) - 1
      for (; n <= last; n++) keys.add(`${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`)
    })
    return [...keys].sort()
  }, [quotes])
  // A quote is in a month when its period runs into that month.
  const inMonth = (x) => month === 'all' || (!!x.from && !!x.to && x.from.slice(0, 7) <= month && x.to.slice(0, 7) >= month)
  const monthName = month === 'all' ? '' : monthLabel(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1)

  const q = query.trim().toLowerCase()
  const list = useMemo(() => [...quotes]
    .filter((x) => filter === 'all' || (filter === 'approved' ? x.status === 'accepted' : quoteOwed(x) > 0))
    .filter(inMonth)
    .filter((x) => !q || (x.studentName || '').toLowerCase().includes(q) || (x.number || '').toLowerCase().includes(q))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')), [quotes, filter, q, month]) // eslint-disable-line react-hooks/exhaustive-deps

  // The invoices an approved quote pays: the student's invoices for the months it covers.
  const invoicesFor = (x) => {
    if (!x.studentId || !x.from || !x.to) return []
    const first = Number(x.from.slice(0, 4)) * 12 + Number(x.from.slice(5, 7)) - 1
    const last = Number(x.to.slice(0, 4)) * 12 + Number(x.to.slice(5, 7)) - 1
    return invoices.filter((inv) => inv.studentId === x.studentId && inv.year * 12 + inv.month >= first && inv.year * 12 + inv.month <= last)
      .sort((a, b) => (a.year - b.year) || (a.month - b.month))
  }
  const showInvoices = filter === 'approved'

  // Prepaid students: paid lessons still to come, and credit not yet used.
  const prepaidRows = useMemo(() => students.filter((s) => isPrepaid(s) && !s.archived).map((s) => {
    const balance = prepaidBalance(invoices, quotes, s.id)
    const left = paidLessonsAhead(invoices, quotes, s.id, todayISO()).total
    const owing = invoices.filter((inv) => inv.studentId === s.id && inv.status !== 'paid')
      .reduce((sum, inv) => sum + Math.max(0, inv.total - (inv.payments || []).reduce((t, p) => t + (Number(p.amount) || 0), 0)), 0)
    const note = lessonsLeftNote(left, owing)
    return { student: s, balance, left, owing, note, low: !!note }
  }).sort((a, b) => (b.low - a.low) || fullName(a.student).localeCompare(fullName(b.student))), [students, invoices, quotes])

  // Drafts made automatically on the 20th that haven't been sent yet.
  const autoDrafts = quotes.filter((x) => x.autoPrepared && x.status === 'draft')
  const autoMonthName = autoDrafts[0]?.periodName?.split(' ')[0] || 'next month'

  const viewing = viewingId && quotes.find((x) => x.id === viewingId)
  const lowCount = prepaidRows.filter((r) => r.low).length

  return (
    <>
      <div className="cal-toolbar">
        <div className="cal-toggle" role="group" aria-label="Which quotes">
          {FILTERS.map((f) => <button key={f.key} type="button" className={filter === f.key ? 'active' : ''} onClick={() => setFilter(f.key)}>{f.label}</button>)}
        </div>
        <select className="month-select" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Month">
          <option value="all">All months</option>
          {months.map((k) => <option key={k} value={k}>{monthLabel(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1)}</option>)}
        </select>
        <div style={{ display: 'flex', gap: 10, flex: 1, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <div className="search-wrap search-sm" style={{ maxWidth: 280, flex: 1 }}>
            <span className="search-icon">🔍</span>
            <input placeholder="Search student or quote no.…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search quotes" />
          </div>
          <button className="btn btn-outline" data-tour="prepare-quotes" onClick={() => setPreparing(true)}>
            Prepare monthly quotes{toPrepare > 0 && <span className="tab-count">{toPrepare} for {nextMonth.name.split(' ')[0]}</span>}
          </button>
          <button className="btn btn-accent" data-tour="new-quote" onClick={() => setEditing({ initial: {} })}>+ New quote</button>
        </div>
      </div>

      {message && <div className="settings-message ok" style={{ margin: '0 0 12px' }}>{message}</div>}
      {autoDrafts.length > 0 && !message && (
        <div className="settings-message ok auto-quotes-note">
          <span>
            <strong>{autoDrafts.length} quote{autoDrafts.length === 1 ? '' : 's'} for {autoMonthName} {autoDrafts.length === 1 ? 'was' : 'were'} made automatically.</strong>{' '}
            Open each one to check it, then send it on WhatsApp.
          </span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setFilter('outstanding'); setMonth(autoDrafts[0].from.slice(0, 7)) }}>Show them</button>
        </div>
      )}

      <div className="panel" style={{ marginBottom: 22 }} data-tour="quotes-table">
        <div className="table-scroll">
          <table className="ledger invoice-table">
            <thead><tr><th>Quote no.</th><th>Student</th><th>Period</th><th>Lessons</th><th>Total</th>{showInvoices && <th>Invoice no.</th>}<th>Status</th><th /></tr></thead>
            <tbody>
              {list.map((x) => {
                const st = QUOTE_STATUSES[x.status] || QUOTE_STATUSES.draft
                const paid = quotePaid(x)
                const owed = quoteOwed(x)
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
                    <td><strong>{formatCurrency(x.total)}</strong>
                      {paid > 0 && owed === 0 && <div className="muted">Paid</div>}
                      {paid > 0 && owed > 0 && <div className="muted">{formatCurrency(paid)} paid · <span className="status-owed">{formatCurrency(owed)} to come</span></div>}
                    </td>
                    {showInvoices && (
                      <td>
                        {invoicesFor(x).length
                          ? invoicesFor(x).map((inv) => <div key={inv.id}>{inv.invoiceNumber || '—'} <span className="muted">· {formatDate(`${inv.year}-${String(inv.month + 1).padStart(2, '0')}-01`, 'MMM')}</span></div>)
                          : <span className="muted">Not made yet</span>}
                      </td>
                    )}
                    <td><span className={`badge ${st.badge}`}><span className="badge-dot" />{st.label}</span>
                      {expired && <div className="walkin-note">Past its valid date</div>}
                    </td>
                    <td className="row-actions" onClick={(e) => e.stopPropagation()}>
                      {x.status !== 'accepted'
                        ? <button className="btn btn-accent btn-sm" onClick={() => setAccepting(x)}>Accept</button>
                        : <button className="btn btn-outline btn-sm" onClick={() => setPaying(x)}>Payments</button>}
                      <button className="btn btn-outline btn-sm" onClick={() => setViewingId(x.id)}>Open</button>
                    </td>
                  </tr>
                )
              })}
              {list.length === 0 && (
                <tr><td colSpan={showInvoices ? 8 : 7}><div className="empty-state">
                  {q ? `No quotes match "${query.trim()}"${monthName ? ` in ${monthName}` : ''}.`
                    : monthName ? `No ${filter === 'approved' ? 'approved ' : filter === 'outstanding' ? 'outstanding ' : ''}quotes for ${monthName}.`
                    : filter === 'approved' ? 'No approved quotes yet.'
                      : filter === 'outstanding' ? 'Every quote has been paid.' : 'No quotes yet. Press + New quote to make one.'}
                </div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Prepaid students: on All quotes only. */}
      {filter === 'all' && (
        <>
          <h3 style={{ marginBottom: 4 }} data-tour="prepaid-students">Prepaid students{lowCount > 0 && <span className="tab-count">{lowCount} need{lowCount === 1 ? 's' : ''} attention</span>}</h3>
          <p className="muted" style={{ marginTop: 0 }}>Lessons each prepaid student has paid for that haven't happened yet. A warning shows at 2 lessons left, then 1.</p>
          <div className="panel">
            <div className="table-scroll">
              <table className="ledger">
                <thead><tr><th>Student</th><th>Paid lessons still to come</th><th>Prepaid balance remaining</th><th>Still owed</th></tr></thead>
                <tbody>
                  {prepaidRows.map((r) => (
                    <tr key={r.student.id}>
                      <td><strong>{fullName(r.student)}</strong>{r.student.bursary?.percent > 0 && <div className="muted">Bursary {r.student.bursary.percent}%</div>}</td>
                      <td>{r.left}{r.note && <span className={`status-text status-${r.note.tone}`} style={{ marginLeft: 12 }}>{r.note.text}</span>}</td>
                      <td>{r.balance > 0 ? formatCurrency(r.balance) : <span className="muted">{formatCurrency(0)}</span>}</td>
                      <td>{r.owing > 0 ? <span className="overdue">{formatCurrency(r.owing)}</span> : <span className="muted">Nothing</span>}</td>
                    </tr>
                  ))}
                  {prepaidRows.length === 0 && <tr><td colSpan={4}><div className="empty-state">Nobody is on a prepaid plan yet. Accepting a quote moves a student onto one.</div></td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {editing && (
        <QuoteEditor
          quote={editing.quote}
          initial={editing.initial}
          students={students}
          settings={settings}
          quotes={quotes}
          bookings={bookings}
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
      {preparing && (
        <PrepareQuotesModal
          students={students}
          bookings={bookings}
          quotes={quotes}
          settings={settings}
          onClose={() => setPreparing(false)}
          onDone={(msg) => { setPreparing(false); setFilter('outstanding'); setMessage(msg) }}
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
