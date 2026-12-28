import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import QuoteEditor from './QuoteEditor'
import QuoteView from './QuoteView'
import AcceptQuoteModal, { QuotePaymentsModal } from './AcceptQuoteModal'
import PrepareQuotesModal from './PrepareQuotesModal'
import useColumnOrder from '../../lib/useColumnOrder'
import { updateQuote } from '../../lib/db'
import { formatCurrency, formatDate, todayISO, monthLabel } from '../../lib/helpers'
import { quoteState, quoteProgress, quoteInvoices, lessonsLeftNote, monthPeriod, monthQuoteRows } from '../../lib/quotes'

// The quotes table's columns, in their starting order; Marisa can drag
// them into her own (saved in Settings as quoteColumnOrder).
const QUOTE_COLUMNS = {
  number: 'Quote no.',
  student: 'Student',
  period: 'Period',
  lessons: 'Lessons',
  total: 'Total',
  paidFor: 'Lessons paid for',
  balance: 'Prepaid balance remaining',
  owed: 'Still owed',
  invoices: 'Invoice no.',
  status: 'Status'
}
const QUOTE_COLUMN_ORDER = Object.keys(QUOTE_COLUMNS)

const FILTERS = [
  { key: 'all', label: 'All quotes' },
  { key: 'approved', label: 'Approved' },
  { key: 'outstanding', label: 'Outstanding' }
]

// Billing > Quotes: every quote with where its money is (lessons paid for,
// prepaid balance remaining, still owed), and the quote editor. `startNew` ({ studentId, mode }) opens a new
// quote straight away, e.g. from the Students page or a registration.
export default function QuotesTab({ quotes, students, bookings, invoices, settings, startNew, onStarted, openQuoteId, onOpened }) {
  const navigate = useNavigate()
  const columns = useColumnOrder('quoteColumnOrder', QUOTE_COLUMN_ORDER, settings?.quoteColumnOrder)
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [month, setMonth] = useState('all') // 'all' or 'yyyy-MM'
  const [editing, setEditing] = useState(null) // { quote } or { initial }
  const [viewingId, setViewingId] = useState(null)
  const [accepting, setAccepting] = useState(null)
  const [paying, setPaying] = useState(null)
  const [message, setMessage] = useState('')
  const [messageDate, setMessageDate] = useState(null) // first lesson, for "Show on calendar"
  const [preparing, setPreparing] = useState(false)

  // How many prepaid students next month's quotes can be made for (the badge on Prepare).
  const nextMonth = useMemo(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return monthPeriod(d.getFullYear(), d.getMonth()) }, [])
  const toPrepare = useMemo(() => monthQuoteRows({ students, bookings, quotes, settings, period: nextMonth, today: todayISO() }).filter((r) => r.draft && r.prepaid).length,
    [students, bookings, quotes, settings, nextMonth])

  // ?open=<quote id> (from an invoice's quote number) opens that quote.
  useEffect(() => {
    if (!openQuoteId) return
    setViewingId(openQuoteId)
    onOpened?.()
  }, [openQuoteId]) // eslint-disable-line react-hooks/exhaustive-deps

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
    .filter((x) => filter === 'all' || (filter === 'approved' ? x.status === 'accepted' : quoteProgress(x, todayISO()).owed > 0))
    .filter(inMonth)
    .filter((x) => !q || (x.studentName || '').toLowerCase().includes(q) || (x.number || '').toLowerCase().includes(q))
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')), [quotes, filter, q, month]) // eslint-disable-line react-hooks/exhaustive-deps

  const today = todayISO()

  // Drafts made automatically on the 20th that haven't been sent yet.
  const autoDrafts = quotes.filter((x) => x.autoPrepared && x.status === 'draft')
  const autoMonthName = autoDrafts[0]?.periodName?.split(' ')[0] || 'next month'

  const viewing = viewingId && quotes.find((x) => x.id === viewingId)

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

      {message && (
        <div className="settings-message ok auto-quotes-note">
          <span>{message}</span>
          {messageDate && <button type="button" className="btn btn-outline btn-sm" onClick={() => navigate(`/admin/calendar?date=${messageDate}`)}>Show on calendar</button>}
        </div>
      )}
      {autoDrafts.length > 0 && !message && (
        <div className="settings-message ok auto-quotes-note">
          <span>
            <strong>{autoDrafts.length} quote{autoDrafts.length === 1 ? '' : 's'} for {autoMonthName} {autoDrafts.length === 1 ? 'was' : 'were'} made automatically.</strong>{' '}
            Open each one to check it, then send it on WhatsApp.
          </span>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => { setFilter('outstanding'); setMonth(autoDrafts[0].from.slice(0, 7)) }}>Show them</button>
        </div>
      )}

      <div className="panel" data-tour="quotes-table">
        <div className="table-scroll">
          <table className="ledger invoice-table">
            <thead>
              <tr>
                {columns.order.map((key) => <th key={key} {...columns.thProps(key)}>{QUOTE_COLUMNS[key]}</th>)}
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((x) => {
                const st = quoteState(x)
                const pr = quoteProgress(x, today)
                // The lessons-left warning, while the quote's month is running.
                const note = pr.paidFor > 0 && x.from <= today && x.to >= today ? lessonsLeftNote(pr.left, pr.owed) : null
                const expired = x.status !== 'accepted' && x.validUntil && x.validUntil < new Date().toISOString().slice(0, 10)
                const cell = {
                  number: <td key="number">{x.number}</td>,
                  student: (
                    <td key="student"><button type="button" className="row-link" onClick={(e) => { e.stopPropagation(); setViewingId(x.id) }}>{x.studentName}</button>
                      {!x.studentId && <div className="muted">Not registered yet</div>}
                      {x.bursaryPercent > 0 && <div className="muted">Bursary {x.bursaryPercent}%</div>}
                    </td>
                  ),
                  period: <td key="period">{x.periodName || ''}<div className="muted">{formatDate(x.from, 'd MMM')} – {formatDate(x.to, 'd MMM yyyy')}</div></td>,
                  lessons: <td key="lessons">{x.lessonCount}</td>,
                  total: <td key="total"><strong>{formatCurrency(x.total)}</strong></td>,
                  paidFor: (
                    <td key="paidFor">
                      {pr.paidFor > 0 ? `${pr.paidFor} of ${x.lessonCount}` : <span className="muted">None yet</span>}
                      {note && <div className={`status-text status-${note.tone}`}>{note.text}</div>}
                    </td>
                  ),
                  balance: <td key="balance">{pr.balance > 0 ? formatCurrency(pr.balance) : <span className="muted">{formatCurrency(0)}</span>}</td>,
                  owed: <td key="owed">{pr.owed > 0 && st.key !== 'draft' ? <span className="overdue">{formatCurrency(pr.owed)}</span> : <span className="muted">{st.key === 'draft' ? 'Not sent yet' : 'Nothing'}</span>}</td>,
                  invoices: (
                    <td key="invoices" onClick={(e) => e.stopPropagation()}>
                      {x.status !== 'accepted' ? <span className="muted">—</span>
                        : quoteInvoices(x, invoices).length
                          ? quoteInvoices(x, invoices).map((inv) => (
                            <div key={inv.id}>
                              <button type="button" className="row-link" title="Open this invoice" onClick={() => navigate(`/admin/billing/invoices?open=${inv.id}`)}>{inv.invoiceNumber || 'Invoice'}</button>
                              <span className="muted"> · {formatDate(`${inv.year}-${String(inv.month + 1).padStart(2, '0')}-01`, 'MMM')}</span>
                            </div>
                          ))
                          : <span className="muted">Not made yet</span>}
                    </td>
                  ),
                  status: (
                    <td key="status"><span className={`badge ${st.badge}`} title={st.hint}><span className="badge-dot" />{st.label}</span>
                      {expired && <div className="walkin-note">Past its valid date</div>}
                    </td>
                  )
                }
                return (
                  <tr key={x.id} className="invoice-row" onClick={() => setViewingId(x.id)}>
                    {columns.order.map((key) => cell[key])}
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
                <tr><td colSpan={columns.order.length + 1}><div className="empty-state">
                  {q ? `No quotes match "${query.trim()}"${monthName ? ` in ${monthName}` : ''}.`
                    : filter === 'approved' ? `No approved quotes${monthName ? ` for ${monthName}` : ' yet'}.`
                      : filter === 'outstanding' ? `Every quote${monthName ? ` for ${monthName}` : ''} has been paid.`
                      : monthName ? `No quotes for ${monthName}.` : 'No quotes yet. Press + New quote to make one.'}
                </div></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      <p className="table-hint">
        Drag a column heading to move it.
        {!columns.isDefault && <> <button type="button" className="btn-link" onClick={columns.reset}>Reset column order</button></>}
      </p>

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
          students={students}
          bookings={bookings}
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
          onDone={(msg) => { setPreparing(false); setFilter('outstanding'); setMessage(msg); setMessageDate(null) }}
        />
      )}
      {accepting && (
        <AcceptQuoteModal
          quote={accepting}
          students={students}
          bookings={bookings}
          onClose={() => setAccepting(null)}
          onDone={(msg, date) => { setAccepting(null); setViewingId(null); setMessage(msg); setMessageDate(date || null) }}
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
