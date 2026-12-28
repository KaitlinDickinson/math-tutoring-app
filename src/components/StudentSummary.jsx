import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import Modal from './Modal'
import { listenBookings, listenInvoices, listenQuotes } from '../lib/db'
import { formatCurrency, monthLabel, amountOwed, billingPlanLabel, todayISO, formatDate } from '../lib/helpers'
import { isPrepaid, prepaidBalance, paidLessonsAhead, LOW_BALANCE_LESSONS, weekdayName, QUOTE_STATUSES } from '../lib/quotes'

const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()

// "Where is this child at?" on one card: their plan, weekly lessons, what
// they owe or have prepaid, and their latest invoice and quote, with links
// to the pages that already do each job. It only shows; nothing is edited here.
export default function StudentSummary({ student, onEdit, onClose }) {
  const navigate = useNavigate()
  const [bookings, setBookings] = useState(null)
  const [invoices, setInvoices] = useState(null)
  const [quotes, setQuotes] = useState(null)

  useEffect(() => {
    const u1 = listenBookings(setBookings)
    const u2 = listenInvoices(setInvoices)
    const u3 = listenQuotes(setQuotes)
    return () => { u1(); u2(); u3() }
  }, [])

  const loaded = bookings && invoices && quotes
  const today = todayISO()

  const lessons = useMemo(() => (bookings || [])
    .filter((b) => b.studentIds?.includes(student.id) && b.endDate >= today && !b.walkIn)
    .map((b) => {
      const when = b.repeat === 'weekly'
        ? (b.daysOfWeek || []).slice().sort().map((d) => weekdayName(d, true)).join(' & ')
        : b.repeat === 'daily' ? 'Daily' : formatDate(b.startDate)
      // Monday first, Sunday last.
      const order = b.repeat === 'weekly' ? Math.min(...(b.daysOfWeek || [7]).map((d) => (d + 6) % 7)) : 7
      return { id: b.id, order, text: `${when} ${b.startTime}–${b.endTime}`, mode: b.mode === 'online' ? 'online' : 'in person', title: b.title, until: b.endDate, start: b.startTime }
    })
    .sort((a, b) => (a.order - b.order) || a.start.localeCompare(b.start)), [bookings, student.id, today])

  const mine = useMemo(() => (invoices || []).filter((inv) => inv.studentId === student.id)
    .sort((a, b) => (b.year - a.year) || (b.month - a.month)), [invoices, student.id])
  const owed = mine.filter((inv) => inv.status !== 'paid').reduce((sum, inv) => sum + amountOwed(inv), 0)
  const balance = loaded ? prepaidBalance(invoices, quotes, student.id) : 0
  const left = loaded ? paidLessonsAhead(invoices, quotes, student.id, today).total : null
  const low = isPrepaid(student) && left != null && left <= LOW_BALANCE_LESSONS
  const latestInvoice = mine[0]
  const latestQuote = (quotes || []).filter((q) => q.studentId === student.id).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))[0]

  const go = (path) => { onClose(); navigate(path) }

  return (
    <Modal title={fullName(student)} onClose={onClose} width={560}>
      <div className="summary-head">
        {student.grade !== '' && student.grade != null && <span>Grade {student.grade}</span>}
        <span className={`badge ${isPrepaid(student) ? 'badge-prepaid' : 'badge-walkin'}`}>{billingPlanLabel(student)}</span>
        {student.archived && <span className="badge badge-unpaid">Archived</span>}
      </div>
      <p className="muted" style={{ margin: '6px 0 14px' }}>
        Parent: {student.accountable?.name} {student.accountable?.surname}{student.accountable?.contact ? ` · ${student.accountable.contact}` : ''}
        {student.bursary?.sponsor ? <><br />Bursary sponsor: {student.bursary.sponsor}</> : null}
      </p>

      {!loaded ? <div className="empty-state">Loading…</div> : (
        <dl className="summary-list">
          <dt>Lessons</dt>
          <dd>
            {lessons.length === 0 ? <span className="muted">Nothing booked from today.</span> : lessons.map((l) => (
              <div key={l.id}>{l.text} <span className="muted">({l.mode}{l.title ? `, ${l.title}` : ''}, until {formatDate(l.until, 'd MMM yyyy')})</span></div>
            ))}
          </dd>

          <dt>Balance</dt>
          <dd>
            {isPrepaid(student) && (
              <div className={low ? 'overdue' : ''}>
                {left} paid lesson{left === 1 ? '' : 's'} still to come{low ? (owed > 0 ? ', waiting for payment' : ', running low') : ''}
                {balance > 0 && <span className="muted"> · {formatCurrency(balance)} credit not yet invoiced</span>}
              </div>
            )}
            {owed > 0
              ? <div className="overdue">{formatCurrency(owed)} owed</div>
              : !isPrepaid(student) && <div className="muted">Nothing owed</div>}
          </dd>

          <dt>Latest</dt>
          <dd>
            {latestInvoice
              ? <div>Invoice {latestInvoice.invoiceNumber || ''} · {monthLabel(latestInvoice.year, latestInvoice.month)} · {formatCurrency(latestInvoice.total)} · {latestInvoice.status === 'paid' ? 'paid' : `${formatCurrency(amountOwed(latestInvoice))} due`}</div>
              : <div className="muted">No invoices yet.</div>}
            {latestQuote && <div>Quote {latestQuote.number} · {formatCurrency(latestQuote.total)} · {(QUOTE_STATUSES[latestQuote.status] || QUOTE_STATUSES.draft).label.toLowerCase()}</div>}
          </dd>
        </dl>
      )}

      <div className="summary-actions">
        <button className="btn btn-outline btn-sm" onClick={() => { onClose(); onEdit(student) }}>Edit</button>
        <button className="btn btn-outline btn-sm" onClick={() => go(`/admin/billing/statements?student=${student.id}`)}>Statement</button>
        <button className={`btn btn-sm ${low ? 'btn-accent' : 'btn-outline'}`} onClick={() => go(`/admin/billing/quotes?new=${student.id}`)}>{isPrepaid(student) ? 'Top-up quote' : 'New quote'}</button>
        <button className="btn btn-outline btn-sm" onClick={() => go(`/admin/billing/invoices?q=${encodeURIComponent(fullName(student))}`)}>Invoices</button>
        <button className="btn btn-outline btn-sm" onClick={() => go('/admin/calendar')}>Calendar</button>
      </div>
    </Modal>
  )
}
