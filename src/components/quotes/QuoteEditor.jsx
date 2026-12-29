import { useEffect, useMemo, useState } from 'react'
import { addDays, format } from 'date-fns'
import Modal from '../Modal'
import QuoteDocument from './QuoteDocument'
import { addNumberedQuote, updateQuote, listenGroups, putQuoteOnCalendar } from '../../lib/db'
import { formatCurrency, formatDate, monthLabel, todayISO, nowStamp } from '../../lib/helpers'
import {
  WEEKDAYS, closedDays, quoteLessons, quoteTotals, monthPresets, defaultMonthPreset, usualSlots, calendarLessons, calendarQuoteParts, isPrepaid, studentBursary, DEFAULT_QUOTE_VALID_DAYS, EMPTY_SPONSOR
} from '../../lib/quotes'

const fullName = (s) => `${s.firstName} ${s.lastName}`.trim()
const emptyParent = { name: '', surname: '', contact: '', email: '' }

// Makes or edits a quote. Everything that can come from somewhere else does:
// the student's parent, rate, bursary and prepay discount, and the days the
// studio is closed (Settings > Quotes). A quote is normally for one month.
// Lessons are booked on the calendar first: picking the student (or the
// month) fills in exactly the lessons booked for them in that period. With
// nothing booked, their usual weekly lessons (last month's bookings, or
// their last quote) are filled in instead. The preview updates as she goes.
export default function QuoteEditor({ quote, initial = {}, students, settings, quotes = [], bookings = [], onSaved, onClose }) {
  const quoteSettings = settings?.quotes || {}
  const presets = useMemo(() => monthPresets(todayISO()), [])
  const active = useMemo(() => [...students].filter((s) => !s.archived || s.id === quote?.studentId || s.id === initial.studentId)
    .sort((a, b) => fullName(a).localeCompare(fullName(b))), [students]) // eslint-disable-line react-hooks/exhaustive-deps

  const startStudent = students.find((s) => s.id === (quote?.studentId ?? initial.studentId)) || null
  const defaultRate = (s) => String(s?.hourlyRate ?? settings?.defaultHourlyRate ?? '')
  const startPeriod = defaultMonthPreset(todayISO(), Number(quoteSettings.issueDay) || undefined)

  const [studentId, setStudentId] = useState(startStudent?.id || (quote ? '' : ''))
  const [prospect, setProspect] = useState(() => quote && !quote.studentId
    ? { name: quote.studentName || '', accountable: { ...emptyParent, ...quote.accountable } }
    : { name: '', accountable: { ...emptyParent } })
  const [periodName, setPeriodName] = useState(quote?.periodName ?? startPeriod.name)
  const [from, setFrom] = useState(quote?.from || startPeriod.from)
  const [to, setTo] = useState(quote?.to || startPeriod.to)
  const usual = (s) => usualSlots(s, bookings, quotes, todayISO()).map((x) => ({ ...x, rate: String(x.rate) }))
  // The lessons booked on the calendar for a student in a period, as quote lessons.
  const booked = (s, f, t) => {
    if (!s || !f || !t || f > t) return null
    const onCal = calendarLessons(s, bookings, { from: f, to: t })
    if (!onCal.length) return null
    const parts = calendarQuoteParts(onCal, { from: f, to: t }, settings)
    return { slots: parts.slots.map((x) => ({ ...x, rate: String(x.rate) })), skipped: parts.skipped, included: parts.included, count: onCal.length }
  }
  const [start] = useState(() => (quote ? null : booked(startStudent, startPeriod.from, startPeriod.to)))
  // Where the lessons came from, for the hint under "Lessons each week".
  const [filled, setFilled] = useState(() => (quote ? null : start ? { from: 'calendar', count: start.count } : null))
  const [slots, setSlots] = useState(() => {
    if (quote?.slots) return quote.slots.map((s) => ({ ...s, rate: String(s.rate) }))
    if (start) return start.slots
    const known = usual(startStudent)
    return known.length ? known : [
      { day: 1, startTime: '15:00', endTime: '16:00', rate: defaultRate(startStudent), mode: initial.mode === 'online' ? 'online' : 'inPerson', type: 'individual', title: '' }
    ]
  })
  const [skipped, setSkipped] = useState(quote?.skipped || start?.skipped || [])
  const [included, setIncluded] = useState(quote?.included || start?.included || [])
  // A new quote takes the lessons booked in the period, when there are any.
  const fillFromCalendar = (s, f, t) => {
    if (quote) return false
    const b = booked(s, f, t)
    if (!b) return false
    setSlots(b.slots); setSkipped(b.skipped); setIncluded(b.included); setFilled({ from: 'calendar', count: b.count })
    return true
  }
  const studentBurs = studentBursary(startStudent)
  const [bursaryPercent, setBursaryPercent] = useState(String(quote?.bursaryPercent ?? studentBurs?.percent ?? ''))
  // The sponsor company's details; saved on the student when the quote is accepted.
  const [sponsor, setSponsor] = useState(() => ({ ...EMPTY_SPONSOR, ...(quote ? quote.sponsor : studentBurs) }))
  const setSponsorField = (k, v) => setSponsor((x) => ({ ...x, [k]: v }))
  const bursarySponsor = sponsor.sponsor || ''
  const [hasBursary, setHasBursary] = useState(!!(quote ? quote.bursaryPercent : studentBurs))
  const [discountPercent, setDiscountPercent] = useState(String(quote?.discountPercent ??
    (isPrepaid(startStudent) ? startStudent.prepayDiscount : quoteSettings.discountPercent) ?? ''))
  const validDays = Number(quoteSettings.validDays) || DEFAULT_QUOTE_VALID_DAYS
  const [validUntil, setValidUntil] = useState(quote?.validUntil || format(addDays(new Date(), validDays), 'yyyy-MM-dd'))
  const [note, setNote] = useState(quote?.note ?? quoteSettings.note ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  // Saved groups (Students > Groups), for a group lesson's Group list. Optional.
  const [groups, setGroups] = useState([])
  useEffect(() => listenGroups(setGroups, () => setGroups([])), [])

  const student = students.find((s) => s.id === studentId) || null
  // The student's own groups first in the list.
  const groupOptions = [...groups].sort((a, b) =>
    (Number(!!b.studentIds?.includes(studentId)) - Number(!!a.studentIds?.includes(studentId))) || (a.name || '').localeCompare(b.name || ''))

  // Choosing a group names the lesson after it, and takes the day, time and
  // format from that group's lesson on the calendar, if it has one.
  const pickGroup = (i, groupId) => {
    const g = groups.find((x) => x.id === groupId)
    if (!g) { patchSlot(i, { groupId: '', title: '' }); return }
    const members = new Set(g.studentIds || [])
    const lesson = bookings
      .filter((b) => b.repeat === 'weekly' && b.type === 'group' && b.endDate >= todayISO() &&
        (b.title === g.name || b.studentIds?.some((id) => members.has(id))))
      .sort((a, b) => Number(b.title === g.name) - Number(a.title === g.name) || (b.endDate || '').localeCompare(a.endDate || ''))[0]
    patchSlot(i, {
      groupId: g.id,
      title: g.name,
      ...(lesson ? { day: Number(lesson.daysOfWeek?.[0] ?? 1), startTime: lesson.startTime, endTime: lesson.endTime, mode: lesson.mode === 'online' ? 'online' : 'inPerson' } : {})
    })
  }

  // Picking a student fills in the lessons booked for them in the period
  // (or their usual lessons, or just their rate), bursary and discount.
  const pickStudent = (id) => {
    setStudentId(id)
    const s = students.find((x) => x.id === id)
    if (!s) return
    if (!fillFromCalendar(s, from, to)) {
      const known = quote ? [] : usual(s)
      if (known.length) { setSlots(known); setSkipped([]); setIncluded([]); setFilled({ from: 'usual' }) } else { setSlots((list) => list.map((slot) => ({ ...slot, rate: defaultRate(s) }))); setFilled(null) }
    }
    const b = studentBursary(s)
    setHasBursary(!!b)
    setBursaryPercent(String(b?.percent ?? ''))
    setSponsor({ ...EMPTY_SPONSOR, ...b })
    if (isPrepaid(s) && s.prepayDiscount != null) setDiscountPercent(String(s.prepayDiscount))
  }

  const closed = useMemo(() => closedDays(settings, from, to), [settings, from, to])
  const numSlots = slots.map((s) => ({ ...s, day: Number(s.day), rate: Number(s.rate) || 0 }))
  const lessons = quoteLessons({ from, to, slots: numSlots, skipped, included, closed })
  const totals = quoteTotals(lessons, { bursaryPercent: hasBursary ? bursaryPercent : 0, discountPercent })

  const patchSlot = (i, patch) => setSlots((list) => list.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const removeSlot = (i) => {
    setSlots((list) => list.filter((_, j) => j !== i))
    // Lesson keys are "slot|date", so later slots move up one.
    const shift = (keys) => keys.filter((k) => Number(k.split('|')[0]) !== i)
      .map((k) => { const [n, d] = k.split('|'); return Number(n) > i ? `${Number(n) - 1}|${d}` : k })
    setSkipped(shift)
    setIncluded(shift)
  }
  const addSlot = () => setSlots((list) => {
    const last = list[list.length - 1]
    const used = new Set(list.map((s) => Number(s.day)))
    const day = WEEKDAYS.find((w) => w.v !== 0 && !used.has(w.v))?.v ?? 1
    return [...list, { ...(last || { startTime: '15:00', endTime: '16:00', mode: 'inPerson', type: 'individual', title: '' }), day, rate: last?.rate ?? defaultRate(student) }]
  })

  const toggleLesson = (l) => {
    const flip = (set) => (list) => (list.includes(l.key) ? list.filter((k) => k !== l.key) : [...list, l.key])
    if (l.closed) setIncluded(flip())
    else setSkipped(flip())
  }

  const pickPreset = (p) => { setPeriodName(p.name); setFrom(p.from); setTo(p.to); fillFromCalendar(student, p.from, p.to) }

  // Lessons grouped by month for the date picker.
  const byMonth = []
  lessons.forEach((l) => {
    const k = l.date.slice(0, 7)
    let m = byMonth[byMonth.length - 1]
    if (!m || m.key !== k) { m = { key: k, label: monthLabel(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1), lessons: [] }; byMonth.push(m) }
    m.lessons.push(l)
  })

  const studentName = student ? fullName(student) : prospect.name.trim()
  const accountable = student ? (student.accountable || emptyParent) : prospect.accountable
  const draft = {
    number: quote?.number,
    date: quote?.date || todayISO(),
    studentId: student?.id || null,
    studentName,
    accountable,
    periodName: periodName.trim(),
    from,
    to,
    slots: numSlots,
    skipped,
    included,
    lessons,
    ...totals,
    bursaryPercent: hasBursary ? Number(bursaryPercent) || 0 : 0,
    bursarySponsor: hasBursary ? bursarySponsor.trim() : '',
    sponsor: hasBursary ? Object.fromEntries(Object.keys(EMPTY_SPONSOR).map((k) => [k, (sponsor[k] || '').trim()])) : null,
    discountPercent: Number(discountPercent) || 0,
    validUntil,
    note: note.trim()
  }

  const save = async () => {
    setError('')
    if (!studentName) { setError('Choose a student, or type the name of someone new.'); return }
    if (!from || !to || from > to) { setError('Choose a period: the start date must be before the end date.'); return }
    if (slots.some((s) => !s.startTime || !s.endTime || s.startTime >= s.endTime)) { setError('Each lesson needs an end time after its start time.'); return }
    if (totals.lessonCount === 0) { setError('There are no lessons in this period. Check the days and dates.'); return }
    setSaving(true)
    try {
      let id = quote?.id
      if (quote) {
        await updateQuote(quote.id, { ...draft, number: quote.number, updatedAt: nowStamp() })
      } else {
        const { number, ...data } = draft // eslint-disable-line no-unused-vars
        id = await addNumberedQuote({ ...data, status: 'draft', payments: [], createdAt: nowStamp(), calendarPlacedAt: null })
      }
      // The lessons go on the calendar now (marked "no payment yet" until
      // the quote is accepted); an edit moves them. Never twice.
      const saved = { ...quote, ...draft, id, status: quote?.status || 'draft' }
      if (saved.status !== 'accepted') {
        try {
          await putQuoteOnCalendar(saved, student, bookings)
        } catch (err) {
          console.error("The quote's lessons couldn't be put on the calendar:", err)
          setError(`The quote is saved, but its lessons couldn't be put on the calendar (${err.code || err.message}). Save it again to try again.`)
          setSaving(false)
          return
        }
      }
      onSaved(id)
    } catch (err) {
      setError(`The quote couldn't be saved (${err.code || err.message}). Please try again.`)
      setSaving(false)
    }
  }

  return (
    <Modal
      title={quote ? `Edit quote ${quote.number || ''}` : 'New quote'}
      onClose={onClose}
      width={1180}
      footer={<>
        {error && <span style={{ color: 'var(--red)', fontSize: 13, marginRight: 'auto' }}>{error}</span>}
        <span className="editor-total">Total to pay: <strong>{formatCurrency(totals.total)}</strong></span>
        <button className="btn btn-outline" onClick={onClose}>Cancel</button>
        <button className="btn btn-accent" onClick={save} disabled={saving}>{saving ? 'Saving…' : quote ? 'Save changes' : 'Save quote'}</button>
      </>}
    >
      <div className="quote-editor">
        <div className="quote-form">
          <section className="quote-step">
            <h4><span className="step-no">1</span> Who is it for?</h4>
            <div className="field">
              <label htmlFor="q-student">Student</label>
              <select id="q-student" value={studentId} onChange={(e) => (e.target.value ? pickStudent(e.target.value) : setStudentId(''))}>
                <option value="">Someone new (not registered yet)</option>
                {active.map((s) => <option key={s.id} value={s.id}>{fullName(s)}{s.grade !== '' && s.grade != null ? ` · Gr ${s.grade}` : ''}</option>)}
              </select>
            </div>
            {student ? (
              <p className="field-hint" style={{ marginTop: -6 }}>
                Sent to {accountable.name} {accountable.surname}{accountable.contact ? ` · ${accountable.contact}` : ''}
              </p>
            ) : (
              <>
                <div className="field">
                  <label htmlFor="q-name">Student's name</label>
                  <input id="q-name" value={prospect.name} onChange={(e) => setProspect((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Thandi Mokoena" />
                </div>
                <div className="field-row">
                  <div className="field"><label htmlFor="q-pn">Parent's name</label><input id="q-pn" value={prospect.accountable.name} onChange={(e) => setProspect((p) => ({ ...p, accountable: { ...p.accountable, name: e.target.value } }))} /></div>
                  <div className="field"><label htmlFor="q-ps">Surname</label><input id="q-ps" value={prospect.accountable.surname} onChange={(e) => setProspect((p) => ({ ...p, accountable: { ...p.accountable, surname: e.target.value } }))} /></div>
                </div>
                <div className="field">
                  <label htmlFor="q-pc">Parent's phone (for WhatsApp)</label>
                  <input id="q-pc" value={prospect.accountable.contact} onChange={(e) => setProspect((p) => ({ ...p, accountable: { ...p.accountable, contact: e.target.value } }))} placeholder="082 123 4567" />
                </div>
              </>
            )}
          </section>

          <section className="quote-step">
            <h4><span className="step-no">2</span> Which period?</h4>
            <div className="pill-row" style={{ marginBottom: 10 }}>
              {presets.map((p) => (
                <button key={p.key} type="button" className={`pill ${from === p.from && to === p.to ? 'active' : ''}`} onClick={() => pickPreset(p)}>{p.label}</button>
              ))}
            </div>
            <div className="field-row">
              <div className="field"><label htmlFor="q-from">From</label><input id="q-from" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPeriodName('') }} /></div>
              <div className="field"><label htmlFor="q-to">To</label><input id="q-to" type="date" min={from} value={to} onChange={(e) => { setTo(e.target.value); setPeriodName('') }} /></div>
            </div>
            <p className="field-hint" style={{ marginTop: 0 }}>Paying for longer? Change the end date.</p>
          </section>

          <section className="quote-step">
            <h4><span className="step-no">3</span> Lessons each week</h4>
            {filled?.from === 'calendar' && <p className="field-hint" style={{ marginTop: 0 }}>Filled in from the calendar: {filled.count} lesson{filled.count === 1 ? '' : 's'} booked in this period.</p>}
            {filled?.from === 'usual' && <p className="field-hint" style={{ marginTop: 0 }}>Nothing booked on the calendar in this period yet, so these are their usual lessons. Saving the quote books them.</p>}
            {slots.map((s, i) => (
              <div key={i} className="quote-slot">
                <div className="pill-row quote-days" role="radiogroup" aria-label="Day of the week">
                  {WEEKDAYS.map((w) => (
                    <button key={w.v} type="button" role="radio" aria-checked={Number(s.day) === w.v} className={`pill ${Number(s.day) === w.v ? 'active' : ''}`} onClick={() => patchSlot(i, { day: w.v })}>{w.short}</button>
                  ))}
                </div>
                <div className="quote-slot-row">
                  <label>From<input type="time" value={s.startTime} onChange={(e) => patchSlot(i, { startTime: e.target.value })} /></label>
                  <label>To<input type="time" value={s.endTime} onChange={(e) => patchSlot(i, { endTime: e.target.value })} /></label>
                  <label>Rate / hr<input type="number" min="0" step="0.01" value={s.rate} onChange={(e) => patchSlot(i, { rate: e.target.value })} /></label>
                  <label>Format
                    <select value={s.mode} onChange={(e) => patchSlot(i, { mode: e.target.value })}>
                      <option value="inPerson">In person</option>
                      <option value="online">Online</option>
                    </select>
                  </label>
                  <label>Type
                    <select value={s.type} onChange={(e) => patchSlot(i, e.target.value === 'group' ? { type: 'group' } : { type: e.target.value, groupId: '', title: '' })}>
                      <option value="individual">Individual</option>
                      <option value="group">Group</option>
                    </select>
                  </label>
                  {s.type === 'group' && (
                    <label>Group
                      <select value={s.groupId || groups.find((g) => s.title && g.name === s.title)?.id || ''} onChange={(e) => pickGroup(i, e.target.value)}>
                        <option value="">{groups.length ? 'Choose a group…' : 'No saved groups yet'}</option>
                        {groupOptions.map((g) => (
                          <option key={g.id} value={g.id}>{g.name}{studentId && g.studentIds?.includes(studentId) ? ' ✓' : ''}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  {slots.length > 1 && <button type="button" className="btn-link" onClick={() => removeSlot(i)}>Remove</button>}
                </div>
              </div>
            ))}
            <button type="button" className="btn btn-outline btn-sm" onClick={addSlot}>+ Add another day</button>
          </section>

          <section className="quote-step">
            <h4><span className="step-no">4</span> Check the dates</h4>
            <p className="field-hint" style={{ marginTop: 0 }}>
              Tap a date to leave it out or put it back. Public holidays and closed days are already left out.
            </p>
            {byMonth.length === 0 && <p className="muted">No lessons in this period.</p>}
            {byMonth.map((m) => (
              <div key={m.key} className="quote-month">
                <div className="quote-month-label">{m.label}<span className="muted"> · {m.lessons.filter((l) => l.on).length}</span></div>
                <div className="quote-chips">
                  {m.lessons.map((l) => (
                    <button
                      key={l.key}
                      type="button"
                      className={`quote-chip ${l.on ? 'on' : 'off'} ${l.closed ? 'closed' : ''}`}
                      aria-pressed={l.on}
                      title={l.closed ? `${l.closed}${l.on ? ' (lesson on anyway)' : ''}` : l.on ? 'Tap to leave out' : 'Tap to put back'}
                      onClick={() => toggleLesson(l)}
                    >
                      {formatDate(l.date, 'EEE d')}
                      {slots.length > 1 && <span className="quote-chip-time">{l.startTime}</span>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </section>

          <section className="quote-step">
            <h4><span className="step-no">5</span> Price</h4>
            <label className="checkbox-row" style={{ marginBottom: 10 }}>
              <input type="checkbox" checked={hasBursary} onChange={(e) => setHasBursary(e.target.checked)} />
              This student has a bursary
            </label>
            {hasBursary && (
              <div className="quote-sponsor">
                <div className="field-row">
                  <div className="field" style={{ maxWidth: 140 }}><label htmlFor="q-bp">Bursary covers</label>
                    <div className="input-suffix"><input id="q-bp" type="number" min="0" max="100" value={bursaryPercent} onChange={(e) => setBursaryPercent(e.target.value)} /><span>%</span></div>
                  </div>
                  <div className="field"><label htmlFor="q-bs">Sponsor company</label><input id="q-bs" value={sponsor.sponsor} onChange={(e) => setSponsorField('sponsor', e.target.value)} placeholder="e.g. Rotary Club Pretoria" /></div>
                </div>
                <div className="field-row">
                  <div className="field"><label htmlFor="q-sc">Contact person</label><input id="q-sc" value={sponsor.contactName} onChange={(e) => setSponsorField('contactName', e.target.value)} /></div>
                  <div className="field"><label htmlFor="q-sr">Their reference / order no.</label><input id="q-sr" value={sponsor.reference} onChange={(e) => setSponsorField('reference', e.target.value)} /></div>
                </div>
                <div className="field-row">
                  <div className="field"><label htmlFor="q-se">Email</label><input id="q-se" type="email" value={sponsor.email} onChange={(e) => setSponsorField('email', e.target.value)} /></div>
                  <div className="field"><label htmlFor="q-sp">Phone</label><input id="q-sp" value={sponsor.phone} onChange={(e) => setSponsorField('phone', e.target.value)} /></div>
                </div>
                <div className="field"><label htmlFor="q-sa">Address</label><textarea id="q-sa" rows={2} value={sponsor.address} onChange={(e) => setSponsorField('address', e.target.value)} /></div>
                <p className="field-hint" style={{ marginTop: -4 }}>The sponsor gets their own copy of the quote asking for the bursary part. These details are saved on the student when the quote is accepted.</p>
              </div>
            )}
            <div className="field-row">
              <div className="field" style={{ maxWidth: 180 }}><label htmlFor="q-dp">Discount (optional)</label>
                <div className="input-suffix"><input id="q-dp" type="number" min="0" max="100" value={discountPercent} onChange={(e) => setDiscountPercent(e.target.value)} placeholder="0" /><span>%</span></div>
              </div>
              <div className="field" style={{ maxWidth: 200 }}><label htmlFor="q-vu">Valid until</label><input id="q-vu" type="date" value={validUntil} onChange={(e) => setValidUntil(e.target.value)} /></div>
            </div>
            <div className="field">
              <label htmlFor="q-note">Note on the quote (optional)</label>
              <textarea id="q-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Lessons missed without 24 hours' notice can't be refunded." />
            </div>
            <div className="quote-sum">
              <div><span>{totals.lessonCount} lessons</span><span>{formatCurrency(totals.subtotal)}</span></div>
              {totals.bursaryAmount > 0 && <div><span>Bursary</span><span>−{formatCurrency(totals.bursaryAmount)}</span></div>}
              {totals.discountAmount > 0 && <div><span>Prepay discount</span><span>−{formatCurrency(totals.discountAmount)}</span></div>}
              <div className="quote-total"><span>Parent pays</span><span>{formatCurrency(totals.total)}</span></div>
            </div>
          </section>
        </div>

        <aside className="quote-preview" aria-label="Quote preview">
          <div className="invoice-preview-head"><h3>Preview</h3><p>What the parent will see.</p></div>
          <div className="invoice-preview-page"><QuoteDocument quote={draft} settings={settings} /></div>
        </aside>
      </div>
    </Modal>
  )
}
