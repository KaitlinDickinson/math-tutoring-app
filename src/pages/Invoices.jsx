import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { differenceInCalendarDays } from 'date-fns'
import {
  listenStudents, listenSessions, listenBookings, listenInvoices, listenSettings, listenQuotes, addNumberedInvoice, numberExistingInvoices, ensureNumberingScheme, updateInvoice, FIRST_NUMBERED_MONTH
} from '../lib/db'
import {
  buildMonthlyInvoice, monthsWithSessions, formatCurrency, formatDate, monthLabel, exportInvoicesCSV, nowStamp,
  totalPaid, amountOwed, paymentFields, accountCredit, invoicePayments, invoiceDue,
  SYNCED_FIELDS, sameSynced, lockedInvoice, todayISO, MIN_PREPAID_LESSONS
} from '../lib/helpers'
import {
  isPrepaid, prepaidAllocations, withPrepayment, autoPrepayment, prepaidBalance, PREPAID_ISSUE_DAY
} from '../lib/quotes'
import QuotesTab from '../components/quotes/QuotesTab'
import InvoiceView from '../components/InvoiceView'
import MarkPaidModal from '../components/MarkPaidModal'
import InvoiceEditor from '../components/InvoiceEditor'
import StatementModal from '../components/StatementModal'
import useOnlineAttendance from '../lib/useOnlineAttendance'

const TABS = [
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'month', label: 'By month' }
]

const keyOf = (studentId, year, month) => `${studentId}-${year}-${month}`

// Billing > Invoices, Quotes and Statements share one page, so invoices keep
// syncing with sign-ins (and prepayments keep paying them) on all three.
const SECTIONS = {
  invoices: { title: 'Invoices', intro: 'Built automatically from sign-ins and the calendar. Prepaid students are billed a month ahead for their booked lessons.' },
  quotes: { title: 'Quotes', intro: 'Quotes for parents to pay in advance. Accepting one puts the lessons on the calendar and moves the student onto prepaid billing.' },
  statements: { title: 'Statements', intro: "A student's account over any months: lessons, bursaries, prepayments and payments." }
}

export default function Invoices() {
  const location = useLocation()
  const navigate = useNavigate()
  const section = location.pathname.endsWith('/quotes') ? 'quotes' : location.pathname.endsWith('/statements') ? 'statements' : 'invoices'
  const params = new URLSearchParams(location.search)
  // ?new=<studentId>&mode=online opens a new quote; ?student=<id> picks a statement.
  const startNew = section === 'quotes' && params.has('new') ? { studentId: params.get('new') || null, mode: params.get('mode') || null } : null
  const statementFor = section === 'statements' ? params.get('student') : null
  const [students, setStudents] = useState(null)
  const [sessions, setSessions] = useState(null)
  const [bookings, setBookings] = useState(null)
  const [invoices, setInvoices] = useState(null)
  const [settings, setSettings] = useState({})
  const [quotes, setQuotes] = useState(null)
  const [tab, setTab] = useState('outstanding')
  const today = new Date()
  const [cursor, setCursor] = useState({ year: today.getFullYear(), month: today.getMonth() })
  const [viewing, setViewing] = useState(null)
  const [markingPaid, setMarkingPaid] = useState(null)
  const [editing, setEditing] = useState(null) // { studentId, year, month }
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get('q') || '')
  const creating = useRef(new Set())

  useEffect(() => {
    const u1 = listenStudents(setStudents)
    const u2 = listenSessions(setSessions)
    const u3 = listenInvoices(setInvoices)
    const u4 = listenBookings(setBookings)
    const u5 = listenSettings(setSettings)
    const u6 = listenQuotes(setQuotes)
    // Fetch the PDF library early so opening an invoice doesn't wait for it.
    import('html2pdf.js').catch(() => {})
    return () => { u1(); u2(); u3(); u4(); u5(); u6() }
  }, [])

  const loaded = students && sessions && bookings && invoices && quotes
  const buildOpts = { minLessons: settings.quotes?.minLessons ?? MIN_PREPAID_LESSONS }
  const usedNumbers = useMemo(() => new Set((invoices || []).map((inv) => inv.invoiceNumber).filter(Boolean)), [invoices])

  // Numbering waits until the one-off restart (see ensureNumberingScheme) is
  // confirmed, so nothing is numbered under the old scheme.
  const [numberingReady, setNumberingReady] = useState(false)
  const [numberingError, setNumberingError] = useState('')
  const checkedScheme = useRef(false)
  useEffect(() => {
    if (!invoices || checkedScheme.current) return
    checkedScheme.current = true
    ensureNumberingScheme(invoices.filter((inv) => inv.invoiceNumber).map((inv) => inv.id))
      .then(() => setNumberingReady(true))
      .catch((err) => {
        console.error('Restarting invoice numbers failed:', err)
        setNumberingError(err.message || String(err))
      })
  }, [invoices])
  useOnlineAttendance(bookings, students, sessions)
  const studentById = useMemo(() => new Map((students || []).map((s) => [s.id, s])), [students])

  // Saved invoices by student + month. Deleted students' invoices are kept
  // in the database for the record but left out of everything on this page.
  const invoiceByKey = useMemo(() => {
    const map = new Map()
    ;(invoices || []).forEach((inv) => {
      if (!studentById.has(inv.studentId)) return
      const k = keyOf(inv.studentId, inv.year, inv.month)
      if (!map.has(k)) map.set(k, inv)
    })
    return map
  }, [invoices, studentById])

  // What every invoice should say right now, from sign-ins and the calendar:
  // one per student per month with sessions, plus any already-saved invoice.
  // Prepaid students also get this month and, from the issue day on, next
  // month, billed up front, so the parent can pay before the month starts.
  const previewByKey = useMemo(() => {
    const map = new Map()
    if (!loaded) return map
    const issueDay = Number(settings.quotes?.issueDay) || PREPAID_ISSUE_DAY
    const ahead = [[today.getFullYear(), today.getMonth()]]
    if (today.getDate() >= issueDay) {
      const n = new Date(today.getFullYear(), today.getMonth() + 1, 1)
      ahead.push([n.getFullYear(), n.getMonth()])
    }
    students.forEach((student) => {
      const months = new Set(monthsWithSessions(sessions, student.id).map(([y, m]) => `${y}-${m}`))
      invoiceByKey.forEach((inv) => { if (inv.studentId === student.id) months.add(`${inv.year}-${inv.month}`) })
      if (isPrepaid(student) && !student.archived) ahead.forEach(([y, m]) => months.add(`${y}-${m}`))
      months.forEach((ym) => {
        const [y, m] = ym.split('-').map(Number)
        const k = keyOf(student.id, y, m)
        map.set(k, buildMonthlyInvoice(student, sessions, bookings, y, m, invoiceByKey.get(k), buildOpts))
      })
    })
    return map
  }, [loaded, students, sessions, bookings, invoiceByKey, settings.quotes]) // eslint-disable-line react-hooks/exhaustive-deps

  // Every month with signed-in sessions gets an invoice automatically, and
  // invoices follow any change to sign-ins or the calendar. A paid invoice
  // for a finished month is locked: sign-ins added or removed still change
  // it, but what it already billed doesn't follow later calendar edits (see
  // lockedInvoice). Any invoice that now costs more than was paid goes back
  // to unpaid; a locked one is marked `reopened` so it stands out.
  useEffect(() => {
    if (!loaded || !numberingReady) return
    previewByKey.forEach((preview, k) => {
      const existing = invoiceByKey.get(k)
      if (!existing) {
        const billsAhead = preview.prepaid && preview.bookedCount > 0
        if ((preview.sessionCount === 0 && !billsAhead) || creating.current.has(k)) return
        creating.current.add(k)
        addNumberedInvoice({ ...preview, accountable: preview.accountable ?? null, status: 'unpaid', generatedAt: nowStamp() }, usedNumbers)
          .catch(() => creating.current.delete(k))
        return
      }
      const monthOver = existing.year < today.getFullYear() || (existing.year === today.getFullYear() && existing.month < today.getMonth())
      const locked = monthOver && (existing.status === 'paid' || !!existing.reopened)
      const target = locked ? lockedInvoice(existing, preview, sessions, bookings) : preview
      if (!sameSynced(existing, target)) {
        const synced = Object.fromEntries(SYNCED_FIELDS.map((f) => [f, target[f] ?? null]))
        // A locked invoice keeps its status (some were marked paid a little
        // short on purpose) unless what it bills has changed.
        const status = (existing.status === 'paid' || totalPaid(existing) > 0) && !(locked && target.total === existing.total)
          ? paymentFields(invoicePayments(existing), target.total).status
          : existing.status
        const fields = { ...synced, status }
        if (locked && (target.added || target.removed)) {
          const before = existing.reopened || { added: 0, removed: 0 }
          fields.reopened = {
            date: todayISO(),
            added: before.added + target.added,
            removed: before.removed + target.removed
          }
        }
        updateInvoice(existing.id, fields)
      }
    })
  }, [loaded, numberingReady, previewByKey, invoiceByKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // Prepaid money pays invoices by itself: each prepaid student's quote
  // payments go on their invoices oldest first, as one automatic "Account
  // credit" payment per invoice (see prepaidAllocations). Changing an
  // invoice, or a payment, re-runs this, so it always adds up.
  useEffect(() => {
    if (!loaded || !numberingReady) return
    const all = [...invoiceByKey.values()]
    students.forEach((student) => {
      if (!isPrepaid(student) && !quotes.some((q) => q.studentId === student.id && (q.payments || []).length)) return
      const alloc = prepaidAllocations(all, quotes, student.id)
      alloc.forEach((amount, id) => {
        const inv = all.find((x) => x.id === id)
        // Invoices prepayment has never touched are left alone, e.g. an old one marked paid a little short on purpose.
        if (!inv || (amount === 0 && autoPrepayment(inv) === 0)) return
        const fields = paymentFields(withPrepayment(inv, amount), inv.total)
        // Also catches a status the invoice sync above set from older payments.
        if (Math.abs(autoPrepayment(inv) - amount) < 0.005 && fields.status === inv.status) return
        updateInvoice(id, fields)
      })
    })
  }, [loaded, numberingReady, invoiceByKey, quotes, students]) // eslint-disable-line react-hooks/exhaustive-deps

  // Invoices from October 2026 onward without a number get one: month by
  // month, in student-name order, all in one transaction.
  const numbering = useRef(false)
  useEffect(() => {
    if (!numberingReady || numbering.current) return
    const { year: fy, month: fm } = FIRST_NUMBERED_MONTH
    const unnumbered = [...invoiceByKey.values()]
      .filter((inv) => !inv.invoiceNumber && (inv.year > fy || (inv.year === fy && inv.month >= fm)))
      .sort((a, b) => (a.year - b.year) || (a.month - b.month) || (a.studentName || '').localeCompare(b.studentName || ''))
    if (unnumbered.length === 0) return
    numbering.current = true
    numberExistingInvoices(unnumbered.slice(0, 400).map((inv) => inv.id), usedNumbers)
      .then(() => setNumberingError(''))
      .catch((err) => {
        console.error('Numbering invoices failed:', err)
        setNumberingError(err.message || String(err))
      })
      .finally(() => { numbering.current = false })
  }, [numberingReady, invoiceByKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const isCurrentMonth = (inv) => inv.year === today.getFullYear() && inv.month === today.getMonth()
  const isFutureMonth = (inv) => inv.year > today.getFullYear() || (inv.year === today.getFullYear() && inv.month > today.getMonth())

  // One search box for both tabs; totals follow it, so searching a name
  // shows what that student owes / was billed.
  const q = query.trim().toLowerCase()
  // Matches a student's name or an invoice number.
  const matches = (...fields) => !q || fields.some((f) => (f || '').toLowerCase().includes(q))

  const allOutstanding = useMemo(() => [...invoiceByKey.values()]
    .filter((inv) => inv.status !== 'paid' && inv.total > 0)
    .sort((a, b) => (a.year - b.year) || (a.month - b.month) || a.studentName.localeCompare(b.studentName)),
  [invoiceByKey])

  const outstanding = useMemo(() => {
    const list = allOutstanding.filter((inv) => matches(inv.studentName, inv.invoiceNumber))
    const total = list.reduce((sum, inv) => sum + amountOwed(inv), 0)
    const inProgress = list.filter(isCurrentMonth).reduce((sum, inv) => sum + amountOwed(inv), 0)
    const ahead = list.filter(isFutureMonth).reduce((sum, inv) => sum + amountOwed(inv), 0)
    return { list, total, inProgress, ahead }
  }, [allOutstanding, q])

  // Prepaid invoices for months still to come that are already paid (from a
  // quote paid in advance): not owed, so not above, but listed so they can
  // be found without paging to next month.
  const paidAhead = useMemo(() => [...invoiceByKey.values()]
    .filter((inv) => inv.status === 'paid' && inv.prepaid && isFutureMonth(inv) && matches(inv.studentName, inv.invoiceNumber))
    .sort((a, b) => (a.year - b.year) || (a.month - b.month) || a.studentName.localeCompare(b.studentName)),
  [invoiceByKey, q]) // eslint-disable-line react-hooks/exhaustive-deps

  // By month: every student with sessions or bookings that month.
  const monthRows = useMemo(() => {
    if (!loaded) return []
    const { year, month } = cursor
    return students
      .map((student) => {
        const k = keyOf(student.id, year, month)
        const invoice = invoiceByKey.get(k)
        const preview = previewByKey.get(k) || buildMonthlyInvoice(student, sessions, bookings, year, month, invoice, buildOpts)
        return { student, invoice, preview }
      })
      .filter((r) => r.invoice || r.preview.sessionCount > 0 || r.preview.missedCount > 0 || r.preview.upcomingCount > 0)
      .filter((r) => matches(r.preview.studentName, r.invoice?.invoiceNumber))
      .sort((a, b) => a.preview.studentName.localeCompare(b.preview.studentName))
  }, [loaded, students, sessions, bookings, invoiceByKey, previewByKey, cursor, q])

  const monthTotals = useMemo(() => {
    let billed = 0
    let paid = 0
    monthRows.forEach(({ invoice }) => {
      if (!invoice) return
      billed += invoice.total
      paid += Math.min(totalPaid(invoice), invoice.total)
    })
    return { billed, paid, unpaid: billed - paid }
  }, [monthRows])

  const shiftMonth = (delta) => setCursor(({ year, month }) => {
    const d = new Date(year, month + delta, 1)
    return { year: d.getFullYear(), month: d.getMonth() }
  })

  // Removing every payment (or enough to leave something owed) puts the
  // invoice back under Outstanding, syncing with sign-ins and the calendar.
  const handleSavePayments = async (payments) => {
    const wasPaid = markingPaid.status === 'paid'
    const fields = paymentFields(payments, markingPaid.total)
    await updateInvoice(markingPaid.id, fields)
    setMarkingPaid(null)
    if (!wasPaid && fields.status === 'paid') setViewing(null) // after an edit, stay on the invoice to see the correction
  }

  // The editor's "bill booked lessons" switch on a month with no invoice
  // yet (nobody has signed in) starts one; the sync above fills it in.
  const createInvoice = (student, year, month, fields) => {
    const k = keyOf(student.id, year, month)
    const preview = buildMonthlyInvoice(student, sessions, bookings, year, month, fields, buildOpts)
    creating.current.add(k)
    return addNumberedInvoice({ ...preview, ...fields, accountable: preview.accountable ?? null, status: 'unpaid', generatedAt: nowStamp() }, usedNumbers)
      .catch((err) => { creating.current.delete(k); throw err })
  }

  // Always show the live saved copy, so the open invoice updates with syncs.
  const liveViewing = viewing && (invoices || []).find((inv) => inv.id === viewing.id)

  const exportRows = tab === 'outstanding'
    ? outstanding.list
    : monthRows.map((r) => r.invoice).filter(Boolean)

  const searchBox = (
    <div className="search-wrap" style={{ maxWidth: 280, flex: 1 }}>
      <span className="search-icon">🔍</span>
      <input placeholder="Search student or invoice no.…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search student or invoice number" />
    </div>
  )

  if (!loaded) return <div className="empty-state">Loading…</div>

  const header = (
    <div className="content-header" style={{ marginBottom: 14 }}>
      <div>
        <h1>{SECTIONS[section].title}</h1>
        <p>{SECTIONS[section].intro}</p>
      </div>
      {section === 'invoices' && (
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="btn btn-outline" onClick={() => exportInvoicesCSV(exportRows)} disabled={exportRows.length === 0}>
            Export CSV
          </button>
        </div>
      )}
    </div>
  )

  if (section === 'quotes') {
    return (
      <>
        {header}
        <QuotesTab
          quotes={quotes}
          students={students}
          bookings={bookings}
          invoices={[...invoiceByKey.values()]}
          settings={settings}
          startNew={startNew}
          onStarted={() => navigate('/admin/billing/quotes', { replace: true })}
        />
      </>
    )
  }

  if (section === 'statements') {
    return (
      <>
        {header}
        <StatementModal
          asPage
          initialStudentId={statementFor}
          students={students}
          invoices={[...invoiceByKey.values()]}
          quotes={quotes}
          sessions={sessions}
          bookings={bookings}
          settings={settings}
          onCreateInvoice={createInvoice}
        />
      </>
    )
  }

  const studentOf = (inv) => studentById.get(inv.studentId)
  const balanceOf = (inv) => (isPrepaid(studentOf(inv)) ? prepaidBalance([...invoiceByKey.values()], quotes, inv.studentId) : null)

  return (
    <>
      {header}

      {numberingError && (
        <p style={{ color: 'var(--red)', marginBottom: 12 }}>
          Invoice numbers couldn't be added: {numberingError}
        </p>
      )}

      <div className="tab-bar" role="tablist">
        {TABS.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
            {t.label}
            {t.key === 'outstanding' && allOutstanding.length > 0 && <span className="tab-count">{allOutstanding.length}</span>}
          </button>
        ))}
      </div>

      {tab === 'outstanding' ? (
        <>
          <div className="cal-toolbar">
            <div />
            {searchBox}
          </div>

          <div className="owed-summary">
            <div className="owed-label">{q ? `Outstanding for "${query.trim()}"` : 'Total outstanding'}</div>
            <div className="owed-amount">{formatCurrency(outstanding.total)}</div>
            {outstanding.inProgress > 0 && (
              <div className="owed-note">
                Includes {formatCurrency(outstanding.inProgress)} for {monthLabel(today.getFullYear(), today.getMonth())}, which is still in progress.
              </div>
            )}
            {outstanding.ahead > 0 && (
              <div className="owed-note">
                Includes {formatCurrency(outstanding.ahead)} on prepaid invoices for next month, billed in advance.
              </div>
            )}
          </div>

          <div className="panel" data-tour="invoices-table">
            <div className="table-scroll">
              <table className="ledger invoice-table">
                <thead>
                  <tr><th>Invoice no.</th><th>Student</th><th>Month</th><th>Sessions</th><th>Amount</th><th>Waiting</th><th /></tr>
                </thead>
                <tbody>
                  {outstanding.list.map((inv) => (
                    <InvoiceRow
                      key={inv.id}
                      invoice={inv}
                      showMonth
                      waiting={isCurrentMonth(inv) ? null : isFutureMonth(inv) ? { due: invoiceDue(inv, settings.billing?.dueDay) } : differenceInCalendarDays(today, new Date(inv.year, inv.month + 1, 0))}
                      onOpen={() => setViewing(inv)}
                      onMarkPaid={() => setMarkingPaid(inv)}
                      onEdit={() => setEditing({ studentId: inv.studentId, year: inv.year, month: inv.month })}
                    />
                  ))}
                  {outstanding.list.length === 0 && (
                    <tr><td colSpan={7}><div className="empty-state">
                      {q ? `No outstanding invoices for "${query.trim()}".` : 'Nobody owes anything right now.'}
                    </div></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {paidAhead.length > 0 && (
            <>
              <h3 style={{ margin: '24px 0 4px' }}>Paid in advance</h3>
              <p className="muted" style={{ marginTop: 0 }}>Next month's invoices for prepaid students, already paid from their quote.</p>
              <div className="panel">
                <div className="table-scroll">
                  <table className="ledger invoice-table">
                    <thead>
                      <tr><th>Invoice no.</th><th>Student</th><th>Month</th><th>Sessions</th><th>Amount</th><th>Status</th><th /></tr>
                    </thead>
                    <tbody>
                      {paidAhead.map((inv) => (
                        <InvoiceRow
                          key={inv.id}
                          invoice={inv}
                          showMonth
                          showStatus
                          onOpen={() => setViewing(inv)}
                          onMarkPaid={() => setMarkingPaid(inv)}
                          onEdit={() => setEditing({ studentId: inv.studentId, year: inv.year, month: inv.month })}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div className="cal-toolbar">
            <div className="cal-nav">
              <button onClick={() => shiftMonth(-1)} aria-label="Previous month">←</button>
              <span className="cal-label">{monthLabel(cursor.year, cursor.month)}</span>
              <button onClick={() => shiftMonth(1)} aria-label="Next month">→</button>
              <button className="btn btn-outline btn-sm" onClick={() => setCursor({ year: today.getFullYear(), month: today.getMonth() })}>This month</button>
            </div>
            {searchBox}
          </div>

          <div className="stat-row">
            <div className="stat-box"><div className="stat-label">Billed</div><div className="stat-value">{formatCurrency(monthTotals.billed)}</div></div>
            <div className="stat-box"><div className="stat-label">Paid</div><div className="stat-value">{formatCurrency(monthTotals.paid)}</div></div>
            <div className="stat-box"><div className="stat-label">Still owed</div><div className="stat-value">{formatCurrency(monthTotals.unpaid)}</div></div>
          </div>

          <div className="panel" data-tour="invoices-table">
            <div className="table-scroll">
              <table className="ledger invoice-table">
                <thead>
                  <tr><th>Invoice no.</th><th>Student</th><th>Sessions</th><th>Amount</th><th>Status</th><th /></tr>
                </thead>
                <tbody>
                  {monthRows.map(({ student, invoice, preview }) => (
                    invoice ? (
                      <InvoiceRow
                        key={student.id}
                        invoice={invoice}
                        showStatus
                        onOpen={() => setViewing(invoice)}
                        onMarkPaid={() => setMarkingPaid(invoice)}
                        onEdit={() => setEditing({ studentId: student.id, year: cursor.year, month: cursor.month })}
                      />
                    ) : (
                      <tr key={student.id} className="invoice-row-empty">
                        <td className="muted">—</td>
                        <td><strong>{preview.studentName}</strong></td>
                        <td><SessionSummary inv={preview} /></td>
                        <td className="muted">—</td>
                        <td><span className="muted">Nothing to bill</span></td>
                        <td className="row-actions">
                          <EditButton onClick={() => setEditing({ studentId: student.id, year: cursor.year, month: cursor.month })} />
                        </td>
                      </tr>
                    )
                  ))}
                  {monthRows.length === 0 && (
                    <tr><td colSpan={6}><div className="empty-state">
                      {q
                        ? `No sessions for "${query.trim()}" in ${monthLabel(cursor.year, cursor.month)}.`
                        : `No sessions for ${monthLabel(cursor.year, cursor.month)}.`}
                    </div></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {liveViewing && (
        <InvoiceView
          invoice={liveViewing}
          student={studentOf(liveViewing)}
          prepaidBalance={balanceOf(liveViewing)}
          settings={settings}
          usedNumbers={usedNumbers}
          onClose={() => setViewing(null)}
          onMarkPaid={setMarkingPaid}
        />
      )}
      {markingPaid && (
        <MarkPaidModal
          invoice={markingPaid}
          defaultMethod={studentById.get(markingPaid.studentId)?.paymentMethod}
          creditAvailable={accountCredit([...invoiceByKey.values()], markingPaid.studentId, markingPaid.id, quotes)}
          onClose={() => setMarkingPaid(null)}
          onSave={handleSavePayments}
        />
      )}
      {editing && studentById.get(editing.studentId) && (
        <InvoiceEditor
          student={studentById.get(editing.studentId)}
          year={editing.year}
          month={editing.month}
          invoice={invoiceByKey.get(keyOf(editing.studentId, editing.year, editing.month)) || null}
          sessions={sessions}
          bookings={bookings}
          buildOpts={buildOpts}
          onCreateInvoice={createInvoice}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}

function SessionSummary({ inv }) {
  return (
    <>
      {inv.prepaid && <span className="badge badge-prepaid">Prepaid</span>}
      {inv.sessionCount} attended
      {inv.bookedCount > 0 && <div className="muted">{inv.bookedCount} booked, billed up front</div>}
      {!inv.bookedCount && inv.upcomingCount > 0 &&<div className="muted">{inv.upcomingCount} booked, not billed yet</div>}
      {inv.missedCount > 0 && <div className="muted">{inv.missedCount} missed, not billed</div>}
      {inv.uncheckedWalkIns > 0 && (
        <div className="walkin-note">
          {inv.uncheckedWalkIns} walk-in{inv.uncheckedWalkIns > 1 ? 's' : ''}: check length on the calendar
        </div>
      )}
    </>
  )
}

// A whole row opens the invoice; Mark paid works straight from the row.
function EditButton({ onClick }) {
  return (
    <button type="button" className="btn btn-outline btn-sm btn-icon" onClick={onClick} aria-label="Edit invoice" title="Edit invoice">
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 20h9" />
        <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
      </svg>
    </button>
  )
}

function InvoiceRow({ invoice, showMonth, showStatus, waiting, onOpen, onMarkPaid, onEdit }) {
  const paid = invoice.status === 'paid'
  const paidSoFar = totalPaid(invoice)
  const partPaid = !paid && paidSoFar > 0
  const inProgress = invoice.year === new Date().getFullYear() && invoice.month === new Date().getMonth()
  const stop = (fn) => (e) => { e.stopPropagation(); fn() }
  return (
    <tr className="invoice-row" onClick={onOpen}>
      <td>{invoice.invoiceNumber || <span className="muted">—</span>}</td>
      <td>
        <button type="button" className="row-link" onClick={stop(onOpen)}>{invoice.studentName}</button>
      </td>
      {showMonth && <td>{monthLabel(invoice.year, invoice.month)}</td>}
      <td><SessionSummary inv={invoice} /></td>
      <td>
        <strong>{formatCurrency(invoice.total)}</strong>
        {partPaid && <div className="muted">{formatCurrency(paidSoFar)} paid, {formatCurrency(amountOwed(invoice))} owed</div>}
        {!paid && invoice.reopened?.added > 0 && (
          <div className="reopened-note">
            Reopened: {invoice.reopened.added} lesson{invoice.reopened.added === 1 ? '' : 's'} added after payment
          </div>
        )}
      </td>
      {showStatus && (
        <td>
          {paid
            ? <span className="badge badge-paid"><span className="badge-dot" />Paid</span>
            : <span className="badge badge-unpaid"><span className="badge-dot" />{partPaid ? 'Part paid' : 'Unpaid'}</span>}
          {!paid && inProgress && <div className="muted">Month in progress</div>}
        </td>
      )}
      {!showStatus && (
        <td>
          {waiting == null
            ? <span className="in-progress-tag">Month in progress</span>
            : waiting.due
              ? <span className="in-progress-tag">Billed ahead · due {formatDate(waiting.due, 'd MMM')}</span>
              : <span className={waiting > 30 ? 'overdue' : ''}>{waiting} {waiting === 1 ? 'day' : 'days'}</span>}
        </td>
      )}
      <td className="row-actions">
        {!paid && <EditButton onClick={stop(onEdit)} />}
        {paid
          ? <button type="button" className="btn btn-outline btn-sm" onClick={stop(onMarkPaid)}>Payments</button>
          : <button type="button" className="btn btn-accent btn-sm" onClick={stop(onMarkPaid)}>{partPaid ? 'Add payment' : 'Mark paid'}</button>}
        <button type="button" className="btn btn-outline btn-sm" onClick={stop(onOpen)}>Open</button>
      </td>
    </tr>
  )
}
