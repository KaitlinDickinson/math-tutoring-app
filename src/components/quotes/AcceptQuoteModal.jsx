import { useMemo, useState } from 'react'
import Modal from '../Modal'
import { acceptQuote } from '../../lib/db'
import { formatCurrency, formatDate, todayISO, nowStamp, occursOnDate } from '../../lib/helpers'
import { slotLabel, slotSkipDates, slotRange, isPrepaid, weekdayName, continuingBooking, slotOnCalendar, PREPAY_REFERENCE } from '../../lib/quotes'
import { confirmedOnAccept } from '../../lib/quoteCalendar'

const METHODS = ['EFT', 'Card', 'Cash']
const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()

// Saying yes to a quote, in one step: the lessons go on the calendar (new
// weekly bookings with the quote's days off, or the student is added to a
// group lesson that's already there), the student moves to prepaid billing
// with the quote's bursary and discount, and the payment on the parent's
// proof of payment is recorded. Accepting means the POP has come in.
// Nothing is typed in twice.
export default function AcceptQuoteModal({ quote, students, bookings, onClose, onDone }) {
  const [studentId, setStudentId] = useState(quote.studentId || '')
  const student = students.find((s) => s.id === studentId) || null
  const lessons = quote.lessons || []

  // Weekly bookings on the same day that overlap the quote's period: the
  // ones a slot could join instead of making a new booking.
  const candidates = useMemo(() => (quote.slots || []).map((slot) => (bookings || []).filter((b) =>
    b.repeat === 'weekly' && b.daysOfWeek?.includes(Number(slot.day)) && b.endDate >= quote.from && b.startDate <= quote.to
  ).sort((a, b) => a.startTime.localeCompare(b.startTime))), [quote, bookings])

  // Last month's own weekly booking at the same time, which this quote can
  // simply carry on (one booking on the calendar, not one per month).
  const continuing = useMemo(() => (quote.slots || []).map((slot) =>
    (student ? continuingBooking(bookings, student, slot, quote.from) : null)), [quote, bookings, student])

  // The dates a slot's lessons are on.
  const slotDates = (i) => lessons.filter((l) => l.slot === i && l.on).map((l) => l.date)

  // Per slot: 'new', 'skip', 'continue:<id>', or the id of a booking to join.
  // "Already on the calendar" only when every one of the quote's lessons
  // really is; then carrying on last month's booking; a group slot joins an
  // existing group lesson at that time only if it covers all the dates.
  // Otherwise a new booking (which skips dates the student already has).
  const [choice, setChoice] = useState(() => (quote.slots || []).map((slot, i) => {
    if (slotOnCalendar(bookings, quote.studentId, slot, lessons, i)) return 'skip'
    if (continuing[i]) return `continue:${continuing[i].id}`
    const covers = (b) => slotDates(i).every((d) => occursOnDate(b, d))
    // The group's own lesson (same name) first.
    const fits = candidates[i].filter((b) => b.startTime === slot.startTime && b.endTime === slot.endTime && covers(b))
    const group = slot.type === 'group' && (fits.find((b) => slot.title && b.title === slot.title) || fits[0])
    return group ? group.id : 'new'
  }))
  const [prepaid, setPrepaid] = useState(true)
  const [payDate, setPayDate] = useState(todayISO())
  const [payMethod, setPayMethod] = useState(METHODS.includes(student?.paymentMethod) ? student.paymentMethod : 'EFT')
  const [payAmount, setPayAmount] = useState(String(quote.total))
  const [payRef, setPayRef] = useState(quote.number || '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const bookingName = (b) => {
    const who = b.title || (b.type === 'group' ? 'Group lesson' : (() => { const s = students.find((x) => x.id === b.studentIds?.[0]); return s ? fullName(s) : 'Lesson' })())
    return `${b.startTime}–${b.endTime} · ${who} (${b.studentIds?.length || 0} student${b.studentIds?.length === 1 ? '' : 's'})`
  }

  const save = async () => {
    setError('')
    if (!student) { setError('Choose the student this quote is for. Register them first if they are new.'); return }
    setSaving(true)
    try {
      const newBookings = []
      const joins = []
      const continues = []
      ;(quote.slots || []).forEach((slot, i) => {
        // A carried-on booking must still be this student's (the student may have been changed).
        const c = choice[i].startsWith('continue:') && continuing[i]?.id !== choice[i].slice(9) ? 'new' : choice[i]
        if (c === 'skip') return
        const rate = Number(slot.rate) || 0
        if (c.startsWith('continue:')) {
          const range = slotRange(lessons, i)
          if (range) continues.push({ bookingId: c.slice(9), endDate: range.endDate, skipDates: slotSkipDates(lessons, i) })
          return
        }
        if (c === 'new') {
          const range = slotRange(lessons, i)
          if (!range) return
          // Dates the student already has a lesson at this time aren't booked twice.
          const mine = (bookings || []).filter((b) => b.studentIds?.includes(student.id) && b.startTime === slot.startTime && b.endTime === slot.endTime)
          const already = slotDates(i).filter((d) => mine.some((b) => occursOnDate(b, d)))
          if (already.length === slotDates(i).length) return
          newBookings.push({
            type: slot.type || 'individual',
            mode: slot.mode || 'inPerson',
            title: slot.title || '',
            startTime: slot.startTime,
            endTime: slot.endTime,
            startDate: range.startDate,
            endDate: range.endDate,
            repeat: 'weekly',
            daysOfWeek: [Number(slot.day)],
            studentIds: [student.id],
            ratesOverride: rate !== Number(student.hourlyRate) ? { [student.id]: rate } : {},
            skipDates: [...slotSkipDates(lessons, i), ...already],
            quoteId: quote.id
          })
        } else {
          joins.push({ bookingId: c, studentId: student.id, rate: rate !== Number(student.hourlyRate) ? rate : null })
        }
      })

      const studentPatch = {}
      if (prepaid) {
        studentPatch.billingPlan = 'prepaid'
        if (!isPrepaid(student) || !student.prepaidFrom || student.prepaidFrom > quote.from) studentPatch.prepaidFrom = quote.from
        studentPatch.prepayDiscount = Number(quote.discountPercent) || 0
      }
      if (quote.bursaryPercent > 0) studentPatch.bursary = { ...(quote.sponsor || {}), percent: quote.bursaryPercent, sponsor: quote.bursarySponsor || '' }

      const amount = Math.round((Number(payAmount) || 0) * 100) / 100
      const payments = [...(quote.payments || [])]
      if (amount > 0) payments.push({ date: payDate, method: payMethod, amount, reference: payRef.trim() })

      await acceptQuote({
        quoteId: quote.id,
        studentId: student.id,
        studentPatch,
        newBookings,
        joins,
        continues,
        confirmed: confirmedOnAccept(quote, student.id, bookings),
        quotePatch: {
          status: 'accepted',
          acceptedAt: nowStamp(),
          studentId: student.id,
          studentName: fullName(student),
          accountable: student.accountable || quote.accountable || null,
          payments
        }
      })
      const placed = (quote.slots || []).every((slot, i) => choice[i] !== 'skip' || slotOnCalendar(bookings, student.id, slot, lessons, i))
      const firstLesson = lessons.filter((l) => l.on).map((l) => l.date).sort()[0] || quote.from
      onDone(`Quote ${quote.number} accepted${placed ? `: ${quote.lessonCount} lesson${quote.lessonCount === 1 ? '' : 's'} on the calendar from ${formatDate(firstLesson, 'd MMM')}` : ''}${amount > 0 ? `, ${formatCurrency(amount)} payment recorded` : ''}.`, placed ? firstLesson : null)
    } catch (err) {
      setError(`Couldn't accept the quote (${err.code || err.message}). Please try again.`)
      setSaving(false)
    }
  }

  return (
    <Modal
      title={`Accept quote ${quote.number}`}
      onClose={onClose}
      width={640}
      footer={<>
        {error && <span style={{ color: 'var(--red)', fontSize: 13, marginRight: 'auto' }}>{error}</span>}
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-accent" onClick={save} disabled={saving || !student}>{saving ? 'Saving…' : 'Accept quote'}</button>
      </>}
    >
      <section className="quote-step">
        <h4>Student</h4>
        {quote.studentId && student ? (
          <p style={{ margin: 0 }}><strong>{fullName(student)}</strong> <span className="muted">· {quote.lessonCount} lessons, {formatDate(quote.from)} – {formatDate(quote.to)}</span></p>
        ) : (
          <div className="field">
            <label htmlFor="aq-student">This quote was for {quote.studentName || 'someone new'}. Which student is it?</label>
            <select id="aq-student" value={studentId} onChange={(e) => setStudentId(e.target.value)}>
              <option value="">Choose a student…</option>
              {[...students].filter((s) => !s.archived).sort((a, b) => fullName(a).localeCompare(fullName(b))).map((s) => <option key={s.id} value={s.id}>{fullName(s)}</option>)}
            </select>
            <span className="field-hint">Not on the list? Approve their registration, or use Students &gt; Register student, then come back.</span>
          </div>
        )}
      </section>

      <section className="quote-step">
        <h4>Put the lessons on the calendar</h4>
        {(quote.slots || []).map((slot, i) => {
          const off = slotSkipDates(lessons, i).length
          return (
            <div key={i} className="accept-slot">
              <strong>{slotLabel(slot)}</strong>
              <select value={choice[i]} onChange={(e) => setChoice((c) => c.map((x, j) => (j === i ? e.target.value : x)))} aria-label={`Calendar for ${weekdayName(slot.day, true)}`}>
                {continuing[i] && <option value={`continue:${continuing[i].id}`}>Carry on the booking that ends {formatDate(continuing[i].endDate, 'd MMM')}</option>}
                <option value="new">New weekly booking{off ? ` (${off} day${off === 1 ? '' : 's'} off)` : ''}</option>
                {candidates[i].map((b) => <option key={b.id} value={b.id}>Join {bookingName(b)}</option>)}
                <option value="skip">Already on the calendar, leave it</option>
              </select>
            </div>
          )
        })}
        <p className="field-hint">Public holidays and dates left out of the quote are skipped. A booking carried on runs to the end of this quote; a lesson you join keeps that booking's dates.</p>
      </section>

      <section className="quote-step">
        <h4>Billing</h4>
        <label className="checkbox-row" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" checked={prepaid} onChange={(e) => setPrepaid(e.target.checked)} style={{ marginTop: 3 }} />
          <span>
            <strong>Prepaid from {formatDate(quote.from)}</strong>
            <span className="field-hint" style={{ display: 'block' }}>
              Each month's invoice is ready before the month starts and bills the booked lessons up front. Money paid on this quote pays those invoices automatically.
            </span>
          </span>
        </label>
        {quote.bursaryPercent > 0 && <p className="field-hint">The {quote.bursaryPercent}% bursary{quote.bursarySponsor ? ` from ${quote.bursarySponsor}` : ''} is saved on the student and taken off every invoice.</p>}
        {quote.discountPercent > 0 && prepaid && <p className="field-hint">The {quote.discountPercent}% discount is taken off every prepaid invoice.</p>}
      </section>

      <section className="quote-step">
        <h4>Proof of payment</h4>
        <p className="field-hint" style={{ marginTop: 0 }}>Enter what's on the parent's POP. It pays their invoices automatically.</p>
        <div style={{ marginTop: 10 }}>
          <div className="field-row">
            <div className="field"><label htmlFor="aq-date">Date paid</label><input id="aq-date" type="date" value={payDate} onChange={(e) => setPayDate(e.target.value)} /></div>
            <div className="field"><label htmlFor="aq-method">Method</label>
              <select id="aq-method" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select>
            </div>
          </div>
          <div className="field-row">
            <div className="field"><label htmlFor="aq-amount">Amount paid</label><input id="aq-amount" type="number" min="0" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} /></div>
            <div className="field"><label htmlFor="aq-ref">Reference</label><input id="aq-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} /></div>
          </div>
        </div>
      </section>
    </Modal>
  )
}

/** Payments on a quote (money paid up front). They're used on invoices automatically. */
export function QuotePaymentsModal({ quote, students, onClose, onSave }) {
  const student = students.find((s) => s.id === quote.studentId)
  const [payments, setPayments] = useState(quote.payments || [])
  const [date, setDate] = useState(todayISO())
  const [method, setMethod] = useState(METHODS.includes(student?.paymentMethod) ? student.paymentMethod : 'EFT')
  const paidSoFar = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)
  const [amount, setAmount] = useState(String(Math.max(0, Math.round((quote.total - paidSoFar) * 100) / 100) || ''))
  const [reference, setReference] = useState(quote.number || '')
  const [saving, setSaving] = useState(false)
  const newAmount = Math.round((Number(amount) || 0) * 100) / 100

  const save = async () => {
    setSaving(true)
    const next = newAmount > 0 ? [...payments, { date, method, amount: newAmount, reference: reference.trim() }] : payments
    await onSave(next)
  }

  return (
    <Modal
      title={`Payments on quote ${quote.number}`}
      onClose={onClose}
      width={560}
      footer={<>
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-accent" onClick={save} disabled={saving}>{newAmount > 0 ? 'Save payment' : 'Save changes'}</button>
      </>}
    >
      {!quote.studentId && <p className="reg-banner match">Accept the quote first so the payment can be linked to a student's invoices.</p>}
      <p className="muted" style={{ marginTop: 0 }}>
        Quote total {formatCurrency(quote.total)}. Money paid here becomes {quote.studentName}'s prepaid balance and pays their invoices, oldest first.
      </p>
      {payments.length > 0 && (
        <table className="ledger" style={{ marginBottom: 12 }}>
          <thead><tr><th>Date</th><th>Method</th><th>Reference</th><th>Amount</th><th /></tr></thead>
          <tbody>
            {payments.map((p, i) => (
              <tr key={i}>
                <td>{formatDate(p.date)}</td><td>{p.method}</td><td>{p.reference || <span className="muted">—</span>}</td><td>{formatCurrency(p.amount)}</td>
                <td style={{ textAlign: 'right' }}><button type="button" className="btn btn-outline btn-sm" style={{ color: 'var(--red)' }} onClick={() => setPayments((l) => l.filter((_, j) => j !== i))}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <h4 style={{ marginBottom: 8 }}>{payments.length ? 'Add another payment' : 'New payment'}</h4>
      <div className="field-row">
        <div className="field"><label htmlFor="qp-date">Date paid</label><input id="qp-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field"><label htmlFor="qp-method">Method</label><select id="qp-method" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map((m) => <option key={m}>{m}</option>)}</select></div>
      </div>
      <div className="field-row">
        <div className="field"><label htmlFor="qp-amount">Amount</label><input id="qp-amount" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div className="field"><label htmlFor="qp-ref">Reference</label><input id="qp-ref" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
      </div>
      <p className="field-hint">Shown on statements as "{PREPAY_REFERENCE} received".</p>
    </Modal>
  )
}

