import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { differenceInCalendarDays } from 'date-fns'
import {
  listenStudents, listenSessions, listenBookings, listenInvoices, listenSettings, listenQuotes, addNumberedInvoice, addNumberedQuote, claimAutoQuotes, updateQuote, putQuoteOnCalendar, numberExistingInvoices, ensureNumberingScheme, updateInvoice, FIRST_NUMBERED_MONTH
} from '../lib/db'
import {
  buildMonthlyInvoice, monthsWithSessions, formatCurrency, formatDate, monthLabel, exportInvoicesCSV, nowStamp,
  totalPaid, amountOwed, paymentFields, accountCredit, invoicePayments, invoiceDue,
  SYNCED_FIELDS, sameSynced, lockedInvoice, todayISO, MIN_PREPAID_LESSONS
} from '../lib/helpers'
import {
  isPrepaid, prepaidAllocations, withPrepayment, autoPrepayment, prepaidBalance, PREPAID_ISSUE_DAY, autoQuoteMonth, monthQuoteRows, invoiceQuotes, draftWithCalendar, followsCalendar
} from '../lib/quotes'
import { placeable } from '../lib/quoteCalendar'
import QuotesTab from '../components/quotes/QuotesTab'
import InvoiceView from '../components/InvoiceView'
import MarkPaidModal from '../components/MarkPaidModal'
import InvoiceEditor from '../components/InvoiceEditor'
import StatementModal from '../components/StatementModal'
import useOnlineAttendance from '../lib/useOnlineAttendance'
import useColumnOrder from '../lib/useColumnOrder'
import { loadPdfMaker } from '../lib/appUpdate'

const TABS = [
  { key: 'outstanding', label: 'Outstanding' },
  { key: 'month', label: 'By month' }
]

// The invoice tables' columns, in their starting order; Marisa can drag them
// into her own (saved in Settings as invoiceColumnOrder). By month has no Month column.
const INVOICE_COLUMNS = {
  number: { label: 'No.' },
  quote: { label: 'Quote' },
  student: { label: 'Student' },
  month: { label: 'Month' },
  lessons: { label: 'Lessons' },
  amount: { label: 'Amount owed', num: true },
  prepaid: { label: 'Prepaid', num: true },
  outstanding: { label: 'Outstanding', num: true },
  status: { label: 'Status' }
}
const INVOICE_COLUMN_ORDER = Object.keys(INVOICE_COLUMNS)

const keyOf = (studentId, year, month) => `${studentId}-${year}-${month}`

// Billing > Invoices, Quotes and Statements share one page, so invoices keep
// syncing with sign-ins (and prepayments keep paying them) on all three.
const SECTIONS = {
  invoices: { title: 'Invoices', intro: 'Made automatically from sign-ins and the calendar. Prepaid students are billed a month ahead.' },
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
  const [settingsReady, setSettingsReady] = useState(false)
  const invCols = useColumnOrder('invoiceColumnOrder', INVOICE_COLUMN_ORDER, settings.invoiceColumnOrder)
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
    const u5 = listenSettings((s) => { setSettings(s); setSettingsReady(true) })
    const u6 = listenQuotes(setQuotes)
    // Fetch the PDF library early so opening an invoice doesn't wait for it.
    loadPdfMaker().catch(() => {})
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

  // From the 20th, next month's quotes are made by themselves for every
  // prepaid student who doesn't have one (see monthQuoteRows), once a month.
  const autoQuotesTried = useRef(false)
  useEffect(() => {
    if (!loaded || !settingsReady || autoQuotesTried.current) return
    autoQuotesTried.current = true
    const period = autoQuoteMonth(todayISO(), settings)
    if (!period) return
    const rows = monthQuoteRows({ students, bookings, quotes, settings, period, today: todayISO() }).filter((r) => r.draft && r.prepaid)
    if (rows.length === 0) return
    claimAutoQuotes(period.key)
      .then(async (claimed) => {
        if (!claimed) return
        let cal = bookings
        for (const r of rows) {
          const data = { ...r.draft, status: 'draft', payments: [], createdAt: nowStamp(), prepared: true, autoPrepared: true, calendarPlacedAt: null }
          const id = await addNumberedQuote(data)
          cal = (await putQuoteOnCalendar({ ...data, id }, r.student, cal)) || cal
        }
      })
      .catch((err) => console.error("Making next month's quotes failed:", err))
  }, [loaded, settingsReady]) // eslint-disable-line react-hooks/exhaustive-deps

  // Quotes made before quotes went on the calendar (no calendarPlacedAt at
  // all) that are still waiting: their lessons go on the calendar once.
  // If another page got there first, this one stops.
  const placingOld = useRef(false)
  useEffect(() => {
    if (!loaded || placingOld.current) return
    const old = quotes.filter((q) => !('calendarPlacedAt' in q) && placeable(q) && students.some((s) => s.id === q.studentId))
    if (old.length === 0) return
    placingOld.current = true
    ;(async () => {
      let cal = bookings
      for (const q of old) {
        cal = await putQuoteOnCalendar(q, students.find((s) => s.id === q.studentId), cal, { once: true })
        if (!cal) break
      }
    })().catch((err) => console.error("Putting older quotes' lessons on the calendar failed:", err))
  }, [loaded]) // eslint-disable-line react-hooks/exhaustive-deps

  // Prepared drafts nobody has edited or sent yet follow the calendar: a
  // lesson added to (or taken off) the calendar for that month is added to
  // (or taken off) the draft. Only writes when something changed.
  const syncingDrafts = useRef(new Set())
  useEffect(() => {
    if (!loaded || !settingsReady) return
    quotes.filter(followsCalendar).forEach((q) => {
      if (syncingDrafts.current.has(q.id)) return
      const student = students.find((s) => s.id === q.studentId)
      const next = draftWithCalendar(q, student, bookings, settings, { replace: !!q.fromCalendar, ownOnly: true })
      if (!next) return
      const { added, removed, ...fields } = next // eslint-disable-line no-unused-vars
      syncingDrafts.current.add(q.id)
      updateQuote(q.id, { ...fields, calendarSyncedAt: nowStamp() })
        .catch((err) => console.error('Updating a draft quote from the calendar failed:', err))
        .finally(() => syncingDrafts.current.delete(q.id))
    })
  }, [loaded, settingsReady, quotes, bookings, students, settings])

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
    return { list, total, inProgress, ahead, past: total - inProgress - ahead }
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
    let prepaid = 0
    let unpaid = 0
    monthRows.forEach(({ invoice }) => {
      if (!invoice) return
      billed += invoice.total
      prepaid += autoPrepayment(invoice)
      unpaid += amountOwed(invoice)
    })
    return { billed, prepaid, unpaid, paid: billed - unpaid }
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

  // ?open=<invoice id> (from a quote's invoice number) opens that invoice.
  const openInvoiceId = section === 'invoices' ? params.get('open') : null
  useEffect(() => {
    if (!openInvoiceId || !invoices) return
    const target = invoices.find((x) => x.id === openInvoiceId)
    if (target) setViewing(target)
    navigate('/admin/billing/invoices', { replace: true })
  }, [openInvoiceId, invoices]) // eslint-disable-line react-hooks/exhaustive-deps

  // Always show the live saved copy, so the open invoice updates with syncs.
  const liveViewing = viewing && (invoices || []).find((inv) => inv.id === viewing.id)

  const exportRows = tab === 'outstanding'
    ? outstanding.list
    : monthRows.map((r) => r.invoice).filter(Boolean)

  if (!loaded) return <div className="empty-state">Loading…</div>

  const header = (
    <div className="content-header" style={{ marginBottom: 18 }}>
      <div>
        <h1>{SECTIONS[section].title}</h1>
        <p>{SECTIONS[section].intro}</p>
      </div>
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
          openQuoteId={section === 'quotes' ? params.get('open') : null}
          onOpened={() => navigate('/admin/billing/quotes', { replace: true })}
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

  const isThisMonth = cursor.year === today.getFullYear() && cursor.month === today.getMonth()
  const openEditor = (studentId, year, month) => { setViewing(null); setEditing({ studentId, year, month }) }
  const dueDay = settings.billing?.dueDay
  const openQuote = (x) => navigate(`/admin/billing/quotes?open=${x.id}`)
  const monthCols = invCols.order.filter((k) => k !== 'month')
  const headRow = (cols) => (
    <tr>
      {cols.map((k) => <th key={k} {...invCols.thProps(k, INVOICE_COLUMNS[k].num ? 'num' : '')}>{INVOICE_COLUMNS[k].label}</th>)}
      <th />
    </tr>
  )
  const columnHint = (
    <p className="table-hint">
      Drag a column heading to move it.
      {!invCols.isDefault && <> <button type="button" className="btn-link" onClick={invCols.reset}>Reset column order</button></>}
    </p>
  )
  // Paid so far towards the invoices on the Outstanding tab (part payments, and the ones paid in advance).
  const paidOnPage = [...outstanding.list, ...paidAhead].reduce((sum, inv) => sum + Math.min(totalPaid(inv), inv.total), 0)
  const row = (inv, showMonth) => (
    <InvoiceRow key={inv.id} invoice={inv} columns={showMonth ? invCols.order : monthCols} dueDay={dueDay} quotes={invoiceQuotes(inv, quotes)} onOpenQuote={openQuote} onOpen={() => setViewing(inv)} onMarkPaid={() => setMarkingPaid(inv)} />
  )

  return (
    <>
      <div className="content-header" style={{ marginBottom: 14 }}>
        <h1>Invoices</h1>
        <div className="toolbar-right">
          <div className="search-wrap search-sm">
            <span className="search-icon">🔍</span>
            <input placeholder="Search student or invoice no.…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search student or invoice number" />
          </div>
          <button className="btn btn-outline" onClick={() => exportInvoicesCSV(exportRows)} disabled={exportRows.length === 0}>
            Export CSV
          </button>
        </div>
      </div>

      {numberingError && (
        <p style={{ color: 'var(--red)', marginBottom: 12 }}>
          Invoice numbers couldn't be added: {numberingError}
        </p>
      )}

      <div className="tab-bar invoice-tabs">
        <div role="tablist" aria-label="Which invoices" style={{ display: 'flex', gap: 4 }}>
          {TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} className={tab === t.key ? 'active' : ''} onClick={() => setTab(t.key)}>
              {t.label}
              {t.key === 'outstanding' && allOutstanding.length > 0 && <span className="tab-count">{allOutstanding.length}</span>}
            </button>
          ))}
        </div>
        <div className="tab-bar-extra">
          {tab === 'month' && (
            <span className="month-nav">
              {!isThisMonth && <button type="button" className="month-today" onClick={() => setCursor({ year: today.getFullYear(), month: today.getMonth() })}>This month</button>}
              <button type="button" onClick={() => shiftMonth(-1)} aria-label="Previous month">←</button>
              <span className="month-label">{monthLabel(cursor.year, cursor.month)}</span>
              <button type="button" onClick={() => shiftMonth(1)} aria-label="Next month">→</button>
            </span>
          )}
        </div>
      </div>

      {tab === 'outstanding' ? (
        <BigCards
          owed={outstanding.total}
          owedNote={q ? `For "${query.trim()}"` : outstanding.ahead > 0 ? `Includes ${formatCurrency(outstanding.ahead)} billed ahead for next month` : 'Everything still to be paid'}
          paid={paidOnPage}
          paidNote={paidAhead.length > 0 ? `Includes ${formatCurrency(paidAhead.reduce((s, inv) => s + inv.total, 0))} paid in advance` : 'Part payments on the invoices below'}
        />
      ) : (
        <BigCards
          owed={monthTotals.unpaid}
          owedNote={`For ${monthLabel(cursor.year, cursor.month)}`}
          paid={monthTotals.paid}
          paidNote={monthTotals.prepaid > 0 ? `Includes ${formatCurrency(monthTotals.prepaid)} from prepayments` : `Of ${formatCurrency(monthTotals.billed)} billed`}
        />
      )}

      {tab === 'outstanding' ? (
        <div className="panel" data-tour="invoices-table">
          <div className="table-scroll">
            <table className="ledger invoice-ledger">
              <thead>
                {headRow(invCols.order)}
              </thead>
              <tbody>
                {outstanding.list.map((inv) => row(inv, true))}
                {outstanding.list.length === 0 && (
                  <tr><td colSpan={invCols.order.length + 1}><div className="empty-state">
                    {q ? `No outstanding invoices for "${query.trim()}".` : 'Nobody owes anything right now.'}
                  </div></td></tr>
                )}
                {paidAhead.length > 0 && (
                  <tr className="table-section"><td colSpan={invCols.order.length + 1}>Paid in advance <span className="muted">· next month's invoices that are already paid</span></td></tr>
                )}
                {paidAhead.map((inv) => row(inv, true))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="panel" data-tour="invoices-table">
          <div className="table-scroll">
            <table className="ledger invoice-ledger">
              <thead>
                {headRow(monthCols)}
              </thead>
              <tbody>
                {monthRows.map(({ student, invoice, preview }) => (
                  invoice ? row(invoice, false) : (
                    <tr key={student.id} className="invoice-row invoice-row-empty" onClick={() => openEditor(student.id, cursor.year, cursor.month)}>
                      {monthCols.map((k) => (
                        k === 'student' ? <td key={k}>{preview.studentName}</td>
                          : k === 'lessons' ? <td key={k}><Lessons inv={preview} /></td>
                            : k === 'status' ? <td key={k}>Nothing to bill</td>
                              : <td key={k} className={INVOICE_COLUMNS[k].num ? 'num' : k === 'number' ? 'inv-no' : 'muted'}>—</td>
                      ))}
                      <td className="row-actions">
                        <button type="button" className="btn btn-outline btn-sm" onClick={(e) => { e.stopPropagation(); openEditor(student.id, cursor.year, cursor.month) }}>Edit</button>
                      </td>
                    </tr>
                  )
                ))}
                {monthRows.length === 0 && (
                  <tr><td colSpan={monthCols.length + 1}><div className="empty-state">
                    {q
                      ? `No invoices for "${query.trim()}" in ${monthLabel(cursor.year, cursor.month)}.`
                      : `No lessons in ${monthLabel(cursor.year, cursor.month)}.`}
                  </div></td></tr>
                )}
              </tbody>
              {monthTotals.billed > 0 && (
                <tfoot>
                  <tr>
                    {monthCols.map((k) => (
                      k === 'student' ? <td key={k}>Total for {monthLabel(cursor.year, cursor.month)}</td>
                        : k === 'amount' ? <td key={k} className="num">{formatCurrency(monthTotals.billed)}</td>
                          : k === 'prepaid' ? <td key={k} className="num">{formatCurrency(monthTotals.prepaid)}</td>
                            : k === 'outstanding' ? <td key={k} className={monthTotals.unpaid > 0 ? 'num status-owed' : 'num'}>{formatCurrency(monthTotals.unpaid)}</td>
                              : <td key={k} />
                    ))}
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      )}
      {columnHint}

      {liveViewing && (
        <InvoiceView
          invoice={liveViewing}
          student={studentOf(liveViewing)}
          prepaidBalance={balanceOf(liveViewing)}
          settings={settings}
          usedNumbers={usedNumbers}
          onClose={() => setViewing(null)}
          onMarkPaid={setMarkingPaid}
          onEdit={() => openEditor(liveViewing.studentId, liveViewing.year, liveViewing.month)}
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

// The two big figures above the table: what's still owed, and what's been paid.
function BigCards({ owed, owedNote, paid, paidNote }) {
  return (
    <div className="big-cards">
      <div className="big-card big-card-owed">
        <div className="big-card-label">Amount outstanding</div>
        <div className="big-card-amount">{formatCurrency(owed)}</div>
        <div className="big-card-note">{owedNote}</div>
      </div>
      <div className="big-card big-card-paid">
        <div className="big-card-label">Paid</div>
        <div className="big-card-amount">{formatCurrency(paid)}</div>
        <div className="big-card-note">{paidNote}</div>
      </div>
    </div>
  )
}

// What the invoice bills, on one line: lessons attended and/or booked lessons
// billed up front. The rest (missed, not billed yet) shows on hover.
function Lessons({ inv }) {
  const attended = inv.sessionCount || 0
  const booked = inv.bookedCount || 0
  const text = booked && !attended ? `${booked} booked` : booked ? `${attended} attended + ${booked} booked` : `${attended} attended`
  const more = [
    booked > 0 && 'booked lessons are billed up front',
    !booked && inv.upcomingCount > 0 && `${inv.upcomingCount} booked, not billed yet`,
    inv.missedCount > 0 && `${inv.missedCount} missed, not billed`
  ].filter(Boolean).join('; ')
  return (
    <span title={more || undefined}>
      {text}
      {inv.uncheckedWalkIns > 0 && <span className="walkin-flag" title="Check the walk-in length on the calendar"> · check walk-in{inv.uncheckedWalkIns > 1 ? 's' : ''}</span>}
    </span>
  )
}

// How a paid invoice was paid, so a quote prepayment and a payment recorded
// with Mark paid (EFT, cash…) can't be mistaken for each other.
function paidHow(invoice) {
  const ways = []
  if (autoPrepayment(invoice) > 0) ways.push('prepayment')
  invoicePayments(invoice).filter((p) => !p.auto).forEach((p) => {
    const m = (p.method || '').trim() || 'payment'
    if (!ways.includes(m)) ways.push(m)
  })
  if (ways.length === 0) return 'Paid'
  return ways[0] === 'prepayment' && ways.length === 1 ? 'Paid from prepayment' : `Paid · ${ways.join(' + ')}`
}

// One short status, coloured by what needs doing.
function invoiceStatus(invoice, dueDay) {
  const now = new Date()
  const paidSoFar = totalPaid(invoice)
  if (invoice.status === 'paid') return { text: paidHow(invoice), tone: 'paid' }
  if (invoice.reopened?.added > 0) return { text: `Reopened · ${invoice.reopened.added} added after payment`, tone: 'late' }
  if (paidSoFar > 0) return { text: 'Part paid', tone: 'owed' }
  if (invoice.year === now.getFullYear() && invoice.month === now.getMonth()) return { text: 'Month in progress', tone: 'quiet' }
  if (invoice.year > now.getFullYear() || (invoice.year === now.getFullYear() && invoice.month > now.getMonth())) {
    return { text: `Due ${formatDate(invoiceDue(invoice, dueDay), 'd MMM')}`, tone: 'quiet' }
  }
  const days = differenceInCalendarDays(now, new Date(invoice.year, invoice.month + 1, 0))
  return { text: `Unpaid · ${days} ${days === 1 ? 'day' : 'days'}`, tone: days > 30 ? 'late' : 'owed' }
}

// One line per invoice. The whole row opens it (Edit and Payments are in
// there); unpaid ones also get Mark paid right on the row.
function InvoiceRow({ invoice, columns, dueDay, quotes = [], onOpenQuote, onOpen, onMarkPaid }) {
  const paid = invoice.status === 'paid'
  const status = invoiceStatus(invoice, dueDay)
  const prepaid = autoPrepayment(invoice)
  const owed = amountOwed(invoice)
  const stop = (fn) => (e) => { e.stopPropagation(); fn() }
  const cell = {
    number: <td key="number" className="inv-no">{invoice.invoiceNumber || '—'}</td>,
    quote: (
      <td key="quote">
        {quotes.length
          ? quotes.map((x) => <div key={x.id}><button type="button" className="row-link quote-link" title="Open this quote" onClick={stop(() => onOpenQuote(x))}>{x.number}</button></div>)
          : <span className="muted">—</span>}
      </td>
    ),
    student: (
      <td key="student">
        <button type="button" className="row-link" onClick={stop(onOpen)}>{invoice.studentName}</button>
        {invoice.prepaid && <span className="row-tag">Prepaid</span>}
      </td>
    ),
    month: <td key="month">{monthLabel(invoice.year, invoice.month)}</td>,
    lessons: <td key="lessons"><Lessons inv={invoice} /></td>,
    amount: <td key="amount" className="num">{formatCurrency(invoice.total)}</td>,
    prepaid: <td key="prepaid" className="num">{prepaid > 0 ? formatCurrency(prepaid) : <span className="muted">—</span>}</td>,
    outstanding: <td key="outstanding" className="num">{owed > 0 ? <strong>{formatCurrency(owed)}</strong> : <span className="muted">—</span>}</td>,
    status: <td key="status"><span className={`status-text status-${status.tone}`}>{status.text}</span></td>
  }
  return (
    <tr className="invoice-row" onClick={onOpen}>
      {columns.map((k) => cell[k])}
      <td className="row-actions">
        {!paid && (
          <button type="button" className="btn btn-accent btn-sm" onClick={stop(onMarkPaid)}>
            {totalPaid(invoice) > 0 ? 'Add payment' : 'Mark paid'}
          </button>
        )}
      </td>
    </tr>
  )
}
