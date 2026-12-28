import { useMemo, useState } from 'react'
import Modal from '../Modal'
import { acceptQuote } from '../../lib/db'
import { formatDate, nowStamp } from '../../lib/helpers'
import { slotLabel, slotSkipDates, slotRange, isPrepaid, weekdayName } from '../../lib/quotes'

const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()

// Saying yes to a quote, in one step: the lessons go on the calendar (new
// weekly bookings with the quote's days off, or the student is added to a
// group lesson that's already there), the student moves to prepaid billing
// with the quote's bursary and discount. Nothing is typed in twice. Money is
// never recorded on a quote: the parent pays each month's invoice.
export default function AcceptQuoteModal({ quote, students, bookings, onClose, onDone }) {
  const [studentId, setStudentId] = useState(quote.studentId || '')
  const student = students.find((s) => s.id === studentId) || null
  const lessons = quote.lessons || []

  // Weekly bookings on the same day that overlap the quote's period: the
  // ones a slot could join instead of making a new booking.
  const candidates = useMemo(() => (quote.slots || []).map((slot) => (bookings || []).filter((b) =>
    b.repeat === 'weekly' && b.daysOfWeek?.includes(Number(slot.day)) && b.endDate >= quote.from && b.startDate <= quote.to
  ).sort((a, b) => a.startTime.localeCompare(b.startTime))), [quote, bookings])

  // Per slot: 'new', 'skip', or the id of a booking to join. A group slot
  // whose time matches an existing booking joins it by default.
  const [choice, setChoice] = useState(() => (quote.slots || []).map((slot, i) => {
    const same = candidates[i].find((b) => b.startTime === slot.startTime && b.endTime === slot.endTime)
    if (same && same.studentIds?.includes(quote.studentId)) return 'skip'
    return same && slot.type === 'group' ? same.id : 'new'
  }))
  const [prepaid, setPrepaid] = useState(true)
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
      ;(quote.slots || []).forEach((slot, i) => {
        const c = choice[i]
        if (c === 'skip') return
        const rate = Number(slot.rate) || 0
        if (c === 'new') {
          const range = slotRange(lessons, i)
          if (!range) return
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
            skipDates: slotSkipDates(lessons, i),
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

      await acceptQuote({
        quoteId: quote.id,
        studentId: student.id,
        studentPatch,
        newBookings,
        joins,
        quotePatch: {
          status: 'accepted',
          acceptedAt: nowStamp(),
          studentId: student.id,
          studentName: fullName(student),
          accountable: student.accountable || quote.accountable || null
        }
      })
      onDone(`Quote ${quote.number} accepted${newBookings.length + joins.length ? `: ${newBookings.length + joins.length} weekly lesson${newBookings.length + joins.length === 1 ? '' : 's'} on the calendar` : ''}.`)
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
                <option value="new">New weekly booking{off ? ` (${off} day${off === 1 ? '' : 's'} off)` : ''}</option>
                {candidates[i].map((b) => <option key={b.id} value={b.id}>Join {bookingName(b)}</option>)}
                <option value="skip">Already on the calendar, leave it</option>
              </select>
            </div>
          )
        })}
        <p className="field-hint">Public holidays and dates left out of the quote are skipped on new bookings. A lesson you join keeps that booking's dates.</p>
      </section>

      <section className="quote-step">
        <h4>Billing</h4>
        <label className="checkbox-row" style={{ alignItems: 'flex-start' }}>
          <input type="checkbox" checked={prepaid} onChange={(e) => setPrepaid(e.target.checked)} style={{ marginTop: 3 }} />
          <span>
            <strong>Pays in advance from {formatDate(quote.from)}</strong>
            <span className="field-hint" style={{ display: 'block' }}>
              Next month's invoice, for the booked lessons, is ready on the 20th and due on the 1st. Mark it paid when the parent pays.
            </span>
          </span>
        </label>
        {quote.bursaryPercent > 0 && <p className="field-hint">The {quote.bursaryPercent}% bursary{quote.bursarySponsor ? ` from ${quote.bursarySponsor}` : ''} is saved on the student and taken off every invoice.</p>}
        {quote.discountPercent > 0 && prepaid && <p className="field-hint">The {quote.discountPercent}% discount is taken off every prepaid invoice.</p>}
      </section>
    </Modal>
  )
}
