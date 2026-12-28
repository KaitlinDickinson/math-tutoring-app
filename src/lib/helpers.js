import { format, parseISO, addDays, isSameMonth, isSameYear } from 'date-fns'
import { loadPdfMaker } from './appUpdate.js'
import { planLines, planSpec, specFromLines, isPrepaid, prepayments, autoPrepayment, PREPAY_REFERENCE } from './quotes.js'

export const CURRENCY = 'R' // South African Rand — change to '$', '£' etc. if needed

export function formatCurrency(amount) {
  const n = Number(amount) || 0
  // Discounts and bursaries read "−R300.00", not "R-300.00".
  const sign = n < -0.004 ? '−' : ''
  return `${sign}${CURRENCY}${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function formatDate(dateStr, fmt = 'd MMM yyyy') {
  if (!dateStr) return ''
  const d = typeof dateStr === 'string' ? parseISO(dateStr) : dateStr
  return format(d, fmt)
}

export function formatTime(isoStamp) {
  if (!isoStamp) return ''
  return format(parseISO(isoStamp), 'HH:mm')
}

export function todayISO() {
  return new Date().toISOString().slice(0, 10)
}

export function nowStamp() {
  return new Date().toISOString()
}

/** Numbering restarted in October 2026 at 2603; every later year starts at 01. */
export const firstInvoiceSeq = (year) => (year === 2026 ? 3 : 1)

/** 2026 + 3 -> "2603", 2026 + 123 -> "26123", 2027 + 1 -> "2701". */
export function formatInvoiceNumber(year, seq) {
  return `${String(year).slice(-2)}${String(seq).padStart(2, '0')}`
}

export const DEFAULT_INVOICE_THANK_YOU =
  'Thank you for your support! Together, we’re adding confidence, multiplying knowledge and making a difference.'

/**
 * When an invoice is due, chosen in Settings: a day of the following month
 * ('1'–'28') or 'first-monday' of the following month.
 */
export const DEFAULT_INVOICE_DUE_DAY = '1'

/** Lessons charged each month on a prepaid plan, even if some are cancelled (registration terms). */
export const MIN_PREPAID_LESSONS = 3

/** Days a custom due date can fall on: 1st–28th, so every month has it. */
export const INVOICE_DUE_DAY_OPTIONS = Array.from({ length: 28 }, (_, i) => {
  const n = i + 1
  const suffix = n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'
  return { value: String(n), label: `${n}${suffix}` }
})

/**
 * When an invoice is due: a prepaid one on the 1st of the month it covers
 * (or, for a quote that starts mid-month, the day it starts); others per
 * Settings.
 */
export function invoiceDue(invoice, dueDay) {
  if (!invoice.prepaid) return invoiceDueDate(invoice.year, invoice.month, dueDay)
  const first = new Date(invoice.year, invoice.month, 1)
  const from = invoice.billedAheadFrom ? parseISO(invoice.billedAheadFrom) : null
  return from && from > first ? from : first
}

export function invoiceDueDate(year, month, dueDay = DEFAULT_INVOICE_DUE_DAY) {
  const d = new Date(year, month + 1, 1)
  if (dueDay === 'first-monday') {
    d.setDate(1 + ((8 - d.getDay()) % 7))
    return d
  }
  const day = Math.min(Math.max(parseInt(dueDay, 10) || 1, 1), 28)
  d.setDate(day)
  return d
}

/**
 * Hours for a sign-in: a manual override set on that one lesson, else its
 * calendar booking's length, else what was stored at check-in (booking gone).
 */
export function sessionHours(session, booking) {
  if (session.hoursOverride != null) return session.hoursOverride
  return booking ? durationHours(booking.startTime, booking.endTime) : (session.durationHours || 1)
}

/**
 * Works out which calendar booking each sign-in belongs to, as a Map of
 * session id -> booking. Older kiosk versions let a student sign in without
 * choosing their session, leaving no bookingId; those are matched to the
 * student's booking that same day that no other sign-in has claimed.
 * Sessions added as extras on an invoice (`standalone`) are never matched.
 */
export function linkSessionsToBookings(sessions, bookings) {
  const byId = new Map((bookings || []).map((b) => [b.id, b]))
  const links = new Map()
  const claimed = new Set()
  const claimKey = (s, b) => `${s.studentId}|${s.date}|${b.id}`

  sessions.forEach((s) => {
    const b = s.bookingId && byId.get(s.bookingId)
    if (!b) return
    links.set(s.id, b)
    claimed.add(claimKey(s, b))
  })

  sessions
    .filter((s) => !s.bookingId && !s.standalone)
    .sort((a, b) => (a.checkInTime || '').localeCompare(b.checkInTime || ''))
    .forEach((s) => {
      const b = bookingsOnDate(bookings || [], s.date)
        .find((bk) => bk.studentIds?.includes(s.studentId) && !claimed.has(claimKey(s, bk)))
      if (!b) return
      links.set(s.id, b)
      claimed.add(claimKey(s, b))
    })

  return links
}

export const bookingRate = (booking, student) =>
  (booking?.ratesOverride && booking.ratesOverride[student.id]) ?? student.hourlyRate ?? 0

export function sessionLabel(booking, fallbackTitle, fallbackType) {
  if (booking?.walkIn) return 'Walk-in session'
  const title = booking ? booking.title : fallbackTitle
  const type = booking ? booking.type : fallbackType
  return title || (type === 'group' ? 'Group session' : 'Individual session')
}

/**
 * Build a monthly invoice for one student from their raw check-in sessions.
 * Hours come from the session's calendar booking as it is now, so fixing a
 * booking's times fixes the invoice (the Invoices page stops syncing once an
 * invoice is paid). The rate stays the snapshot taken at check-in so later
 * rate changes don't rewrite history. Sessions whose booking was deleted fall
 * back to what was stored at check-in.
 *
 * Also compares against the student's calendar bookings for the month so
 * admin can see booked-but-not-signed-in sessions — these aren't billed
 * (unless billed up front, below), just surfaced for transparency.
 *
 * Manual edits from the invoice editor live on the sign-ins themselves
 * (hoursOverride, rate, notBilled), plus what's stored on the saved invoice
 * and passed back in as `saved`:
 * - `extraLines` ({ label, amount }): charges or discounts.
 * - `upcomingFrom` (ISO date, or null when off): bill booked lessons from
 *   this date to the end of the month up front. Each one without a sign-in
 *   is a `bookedLines` entry and is charged even if they don't come, unless
 *   its `bookedKey` is in `removedBooked` (tutor was told in advance).
 *   Left unset on a prepaid student's invoice, it's on from the start of
 *   the month (see upfrontFrom).
 *
 * The student's billing plan adds `planLines` (bursary, prepay discount),
 * worked out from the lessons billed.
 */
export function buildMonthlyInvoice(student, sessions, bookings, year, month, saved = {}, { minLessons = MIN_PREPAID_LESSONS } = {}) {
  const { extraLines = [], removedBooked = [] } = saved || {}
  const upcomingFrom = upfrontFrom(student, saved, year, month)
  const studentSessions = sessions.filter((s) => s.studentId === student.id)
  const links = linkSessionsToBookings(studentSessions, bookings)
  const monthSessions = studentSessions
    .filter((s) => {
      const d = parseISO(s.date)
      return d.getFullYear() === year && d.getMonth() === month
    })
    .sort((a, b) => (a.date < b.date ? -1 : 1))

  let uncheckedWalkIns = 0
  const lineItems = monthSessions.map((s) => {
    const booking = links.get(s.id) || null
    const hours = sessionHours(s, booking)
    const rate = s.rate ?? student.hourlyRate ?? 0
    if (booking?.walkIn && booking.needsTimeCheck) uncheckedWalkIns += 1
    return {
      sessionId: s.id ?? null,
      date: s.date,
      label: sessionLabel(booking, s.bookingTitle, s.sessionType),
      durationHours: hours,
      rate,
      notBilled: !!s.notBilled,
      amount: s.notBilled ? 0 : hours * rate
    }
  })

  const extras = (extraLines || []).map((x) => ({ label: x.label || '', amount: Number(x.amount) || 0 }))

  const unattended = unattendedBookings(student, bookings, monthSessions, links, year, month)
  const removed = new Set(removedBooked || [])
  const bookedLines = upcomingFrom
    ? unattended.filter((b) => b.date >= upcomingFrom).map((b) => {
      const isRemoved = removed.has(b.bookedKey)
      return { ...b, removed: isRemoved, amount: isRemoved ? 0 : b.durationHours * b.rate }
    })
    : []
  // Prepaid: a minimum number of lessons is charged each month (the
  // registration terms), so lessons cancelled in advance are charged again,
  // earliest first, until the minimum is reached.
  if (isPrepaid(student) && upcomingFrom && minLessons > 0) {
    let charged = lineItems.filter((li) => !li.notBilled).length + bookedLines.filter((b) => !b.removed).length
    bookedLines.forEach((b, i) => {
      if (!b.removed || charged >= minLessons) return
      bookedLines[i] = { ...b, removed: false, minimum: true, amount: b.durationHours * b.rate }
      charged += 1
    })
  }
  const billedKeys = new Set(bookedLines.map((b) => b.bookedKey))
  const todayIso = todayISO()
  // Booked lessons up to today without a sign-in, unless billed up front.
  const missedSessions = unattended.filter((b) => b.date <= todayIso && !billedKeys.has(b.bookedKey))
  const upcomingCount = unattended.filter((b) => b.date > todayIso).length

  const lessonsTotal = lineItems.reduce((sum, li) => sum + li.amount, 0) +
    bookedLines.reduce((sum, b) => sum + b.amount, 0)
  const plan = planLines(lessonsTotal, planSpec(student))
  const total = withPlan(lessonsTotal, plan, extras)

  return {
    studentId: student.id,
    studentName: `${student.firstName} ${student.lastName}`,
    accountable: student.accountable,
    year,
    month,
    lineItems,
    extraLines: extras,
    planLines: plan.length ? plan : null,
    // Prepaid invoices bill the month ahead, so they fall due as it starts.
    prepaid: isPrepaid(student) && !!upcomingFrom ? true : null,
    // The day a prepaid invoice starts billing booked lessons (its due date).
    billedAheadFrom: isPrepaid(student) && upcomingFrom ? upcomingFrom : null,
    sessionCount: lineItems.length,
    uncheckedWalkIns,
    missedSessions,
    missedCount: missedSessions.length,
    bookedLines,
    bookedCount: bookedLines.filter((b) => !b.removed).length,
    upcomingCount,
    total
  }
}

// Lessons + plan lines + extras. Rounded only when there are plan lines, so
// invoices without a bursary or discount add up exactly as they always have.
function withPlan(lessonsTotal, plan, extras) {
  const sum = lessonsTotal + plan.reduce((s, x) => s + x.amount, 0) + extras.reduce((s, x) => s + x.amount, 0)
  return plan.length ? roundCents(sum) : sum
}

// Fields that come from sessions + bookings; kept in sync on saved invoices.
export const SYNCED_FIELDS = ['studentName', 'accountable', 'lineItems', 'extraLines', 'planLines', 'prepaid', 'billedAheadFrom', 'sessionCount', 'missedSessions', 'missedCount', 'bookedLines', 'bookedCount', 'uncheckedWalkIns', 'total']

/**
 * The date booked lessons are billed up front from on one month's invoice,
 * or null. What's saved on the invoice wins (null = switched off by hand);
 * otherwise a prepaid student is billed up front from the start of each
 * month from when they went prepaid (`prepaidFrom`), so earlier months
 * aren't billed again for lessons they missed.
 */
export function upfrontFrom(student, saved, year, month) {
  if (saved && saved.upcomingFrom !== undefined) return saved.upcomingFrom ?? null
  if (!isPrepaid(student)) return null
  const start = `${year}-${String(month + 1).padStart(2, '0')}-01`
  const end = format(new Date(year, month + 1, 0), 'yyyy-MM-dd')
  const from = student.prepaidFrom || start
  if (from > end) return null
  return from > start ? from : start
}

// JSON with object keys sorted, so a copy read back from the database (whose
// key order isn't guaranteed) compares equal to the one that was saved.
const stableJSON = (v) => JSON.stringify(v, (_, x) =>
  x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]]))
    : x)

/** Do two invoices say the same thing in every synced field? */
export const sameSynced = (a, b) =>
  stableJSON(SYNCED_FIELDS.map((f) => a[f] ?? null)) === stableJSON(SYNCED_FIELDS.map((f) => b[f] ?? null))

/**
 * What a locked invoice should say now: one that was paid for a month that's
 * over (or reopened from that). `preview` is buildMonthlyInvoice's result.
 * Sign-ins added or removed since always count, because they're deliberate.
 * Lessons it already billed keep the label, rate and hours they were billed
 * at, so later calendar or rate changes can't rewrite it; only hours set by
 * hand on that sign-in, or "not billed", change a billed lesson. Lessons
 * billed up front stay as billed until a sign-in covers them; ones whose
 * booking was deleted stay too. The name, parent and missed lessons stay as
 * they were unless lessons were added or removed.
 * Also returns how many lessons were `added` and `removed`.
 */
export function lockedInvoice(existing, preview, sessions, bookings) {
  const sessionById = new Map(sessions.map((s) => [s.id, s]))
  const oldLines = existing.lineItems || []
  const used = new Set()
  const claim = (match) => {
    const i = oldLines.findIndex((o, idx) => !used.has(idx) && match(o))
    if (i < 0) return -1
    used.add(i)
    return i
  }
  // Lines saved before sign-ins carried a session id are matched by date.
  const oldIndexFor = (li) => {
    const i = claim((o) => o.sessionId && o.sessionId === li.sessionId)
    return i >= 0 ? i : claim((o) => !o.sessionId && o.date === li.date)
  }

  let added = 0
  const lineItems = preview.lineItems.map((li) => {
    const i = oldIndexFor(li)
    if (i < 0) { added += 1; return { li, order: Infinity } }
    const old = oldLines[i]
    const s = sessionById.get(li.sessionId)
    const durationHours = s?.hoursOverride != null ? li.durationHours : old.durationHours
    const line = { ...li, label: old.label, durationHours, rate: old.rate, amount: li.notBilled ? 0 : durationHours * old.rate }
    return { li: line, order: i }
  })
    // Same-day lessons keep the order they were billed in.
    .sort((a, b) => (a.li.date < b.li.date ? -1 : a.li.date > b.li.date ? 1 : a.order - b.order))
    .map((x) => x.li)
  const removed = oldLines.length - used.size
  const changedLessons = added > 0 || removed > 0

  const bookingIds = new Set((bookings || []).map((b) => b.id))
  const oldBooked = new Map((existing.bookedLines || []).map((b) => [b.bookedKey, b]))
  const bookedLines = [
    ...preview.bookedLines.map((b) => {
      const old = oldBooked.get(b.bookedKey)
      if (!old) return b
      return { ...b, label: old.label, durationHours: old.durationHours, rate: old.rate, amount: b.removed ? 0 : old.durationHours * old.rate }
    }),
    ...(existing.bookedLines || []).filter((b) => !bookingIds.has(b.bookingId))
  ].sort((a, b) => (a.date < b.date ? -1 : 1))

  // Invoices saved before up-front billing existed have no booked lines.
  const keepNoBooked = existing.bookedLines == null && bookedLines.length === 0
  const keptBooked = keepNoBooked ? [] : bookedLines

  // The bursary and discount keep the percentages they were billed at.
  const lessonsTotal = lineItems.reduce((sum, li) => sum + li.amount, 0) +
    keptBooked.reduce((sum, b) => sum + b.amount, 0)
  const plan = existing.planLines ? planLines(lessonsTotal, specFromLines(existing.planLines)) : []
  const total = withPlan(lessonsTotal, plan, preview.extraLines)

  return {
    ...preview,
    studentName: existing.studentName ?? preview.studentName,
    accountable: existing.accountable ?? preview.accountable,
    missedSessions: changedLessons ? preview.missedSessions : existing.missedSessions,
    missedCount: changedLessons ? preview.missedCount : existing.missedCount,
    uncheckedWalkIns: changedLessons ? preview.uncheckedWalkIns : existing.uncheckedWalkIns,
    lineItems,
    sessionCount: lineItems.length,
    bookedLines: keepNoBooked ? existing.bookedLines : bookedLines,
    bookedCount: keepNoBooked ? existing.bookedCount : bookedLines.filter((b) => !b.removed).length,
    planLines: plan.length ? plan : null,
    total,
    added,
    removed
  }
}

/** Key for one booked lesson on one date, as stored in `removedBooked`. */
export const bookedKey = (bookingId, dateISO) => `${bookingId}|${dateISO}`

// Payments made from money a student overpaid on an earlier invoice. They
// move credit between invoices, so they aren't new money received.
export const CREDIT_METHOD = 'Account credit'

const roundCents = (n) => Math.round(n * 100) / 100

/**
 * An invoice's payments ({ date, method, amount, reference }), oldest first.
 * Invoices paid before part payments existed hold their one payment in
 * paidDate / paidMethod / amountPaid / paidReference.
 */
export function invoicePayments(inv) {
  if (Array.isArray(inv?.payments)) return inv.payments
  if (inv?.status === 'paid' && inv.paidDate) {
    return [{ date: inv.paidDate, method: inv.paidMethod || '', amount: inv.amountPaid ?? inv.total, reference: inv.paidReference || '' }]
  }
  return []
}

export const totalPaid = (inv) => roundCents(invoicePayments(inv).reduce((sum, p) => sum + (Number(p.amount) || 0), 0))
export const amountOwed = (inv) => Math.max(0, roundCents(inv.total - totalPaid(inv)))

/**
 * Everything saved on an invoice for a list of payments. It's paid once the
 * payments cover the total. The single-payment fields are kept up to date
 * (latest date and method, amount = sum) for the CSV export and older code.
 */
export function paymentFields(payments, total) {
  const sorted = [...payments].sort((a, b) => a.date.localeCompare(b.date))
  const paid = roundCents(sorted.reduce((sum, p) => sum + (Number(p.amount) || 0), 0))
  const last = sorted[sorted.length - 1]
  return {
    payments: sorted,
    status: sorted.length > 0 && paid >= roundCents(total) ? 'paid' : 'unpaid',
    paidDate: last?.date ?? null,
    paidMethod: last?.method ?? null,
    amountPaid: last ? paid : null,
    paidReference: last ? sorted.map((p) => p.reference).filter(Boolean).join(', ') : null
  }
}

/**
 * Money a student has overpaid, or paid up front on a quote, that hasn't
 * been put towards an invoice yet. `excludeId` leaves one invoice out, so
 * its own payments can be edited against what's left.
 */
export function accountCredit(invoices, studentId, excludeId, quotes = []) {
  let credit = prepayments(quotes, studentId).reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  invoices.forEach((inv) => {
    if (inv.studentId !== studentId || inv.id === excludeId) return
    credit += Math.max(0, totalPaid(inv) - inv.total)
    invoicePayments(inv).forEach((p) => { if (p.method === CREDIT_METHOD) credit -= Number(p.amount) || 0 })
  })
  return Math.max(0, roundCents(credit))
}

/**
 * A student's account statement from their saved invoices, for the months
 * `from` to `to` ({ year, month }, inclusive). Billed lessons and extra lines
 * are charges; each payment received is a payment on its own date (credit
 * moved from an overpaid invoice is already in the balance, so it's left out).
 * Anything dated before the range is rolled into the opening balance.
 * Balances are positive when money is owed, negative when in credit.
 */
export function buildStatement(invoices, from, to, quotes = []) {
  const pad = (n) => String(n).padStart(2, '0')
  const startISO = `${from.year}-${pad(from.month + 1)}-01`
  const endISO = format(new Date(to.year, to.month + 1, 0), 'yyyy-MM-dd')

  const entries = []
  invoices.forEach((inv) => {
    inv.lineItems?.forEach((li) => {
      if (li.notBilled || !li.amount) return
      entries.push({ date: li.date, label: `${li.label}, ${li.durationHours} h`, charge: li.amount })
    })
    inv.bookedLines?.forEach((b) => {
      if (b.removed || !b.amount) return
      entries.push({ date: b.date, label: `${b.label}, ${b.durationHours} h (booked)`, charge: b.amount })
    })
    const monthEnd = format(new Date(inv.year, inv.month + 1, 0), 'yyyy-MM-dd')
    inv.planLines?.forEach((x) => {
      if (x.amount) entries.push({ date: monthEnd, label: x.label, charge: x.amount })
    })
    inv.extraLines?.forEach((x) => {
      if (x.amount) entries.push({ date: monthEnd, label: x.label || 'Adjustment', charge: x.amount })
    })
    invoicePayments(inv).forEach((p) => {
      if (p.method === CREDIT_METHOD || !p.date) return
      const ref = p.reference ? ` (ref ${p.reference})` : ''
      entries.push({
        date: p.date,
        label: `Payment received${p.method ? ` – ${p.method}` : ''}${ref}`,
        payment: Number(p.amount) || 0
      })
    })
  })
  // Money paid up front on the student's quotes (`quotes` are theirs only);
  // it's then used on invoices as credit, which isn't counted again.
  ;(quotes || []).forEach((q) => {
    ;(q.payments || []).forEach((p) => {
      if (!p.date) return
      const ref = p.reference && p.reference !== q.number ? `, ref ${p.reference}` : ''
      entries.push({
        date: p.date,
        label: `${PREPAY_REFERENCE} received${p.method ? ` – ${p.method}` : ''} (quote ${q.number || ''}${ref})`,
        payment: Number(p.amount) || 0
      })
    })
  })
  // Charges before payments on the same day.
  entries.sort((a, b) => a.date.localeCompare(b.date) || (a.payment ? 1 : 0) - (b.payment ? 1 : 0))

  const net = (e) => (e.charge || 0) - (e.payment || 0)
  const openingBalance = entries.filter((e) => e.date < startISO).reduce((sum, e) => sum + net(e), 0)
  let balance = openingBalance
  const rows = entries
    .filter((e) => e.date >= startISO && e.date <= endISO)
    .map((e) => { balance += net(e); return { ...e, balance } })

  return {
    startISO,
    endISO,
    openingBalance,
    rows,
    totalCharges: rows.reduce((sum, r) => sum + (r.charge || 0), 0),
    totalPayments: rows.reduce((sum, r) => sum + (r.payment || 0), 0),
    closingBalance: balance
  }
}

/** "January – October 2026", or "October 2026" for a single month. */
export function periodLabel(from, to) {
  if (from.year === to.year && from.month === to.month) return monthLabel(from.year, from.month)
  const start = format(new Date(from.year, from.month, 1), from.year === to.year ? 'MMMM' : 'MMMM yyyy')
  return `${start} – ${monthLabel(to.year, to.month)}`
}

/** Every [year, month] (month 0-11) in which a student has a signed-in session. */
export function monthsWithSessions(sessions, studentId) {
  const keys = new Set()
  sessions.forEach((s) => {
    if (s.studentId !== studentId || !s.date) return
    keys.add(s.date.slice(0, 7))
  })
  return [...keys].sort().map((k) => [Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1])
}

/**
 * Booked occurrences for this student in the given month that have no
 * matching signed-in session for that exact booking + date.
 */
function unattendedBookings(student, bookings, monthSessions, links, year, month) {
  const monthStart = new Date(year, month, 1)
  const monthEnd = new Date(year, month + 1, 0)

  const studentBookings = (bookings || []).filter((b) => b.studentIds?.includes(student.id))
  const missed = []

  for (const booking of studentBookings) {
    for (let d = monthStart; d <= monthEnd; d = addDays(d, 1)) {
      const iso = format(d, 'yyyy-MM-dd')
      if (!occursOnDate(booking, iso)) continue
      const attended = monthSessions.some((s) => links.get(s.id)?.id === booking.id && s.date === iso)
      if (attended) continue
      missed.push({
        bookingId: booking.id,
        bookedKey: bookedKey(booking.id, iso),
        date: iso,
        label: sessionLabel(booking),
        durationHours: durationHours(booking.startTime, booking.endTime),
        rate: bookingRate(booking, student)
      })
    }
  }

  return missed.sort((a, b) => (a.date < b.date ? -1 : 1))
}

// ---------- Online lessons ----------
// Online students can't sign in at the kiosk, so every online lesson up to
// today counts as attended by default; the tutor unticks anyone absent.

export const isOnlineBooking = (booking) => booking?.mode === 'online'
export const onlineSessionId = (bookingId, dateISO, studentId) => `online_${bookingId}_${dateISO}_${studentId}`
export const onlineAbsentKey = (dateISO, studentId) => `${dateISO}|${studentId}`

/** The attendance record a ticked online lesson stands for. */
export function onlineSessionData(booking, dateISO, student) {
  return {
    studentId: student.id,
    date: dateISO,
    checkInTime: `${dateISO}T${booking.startTime}:00`,
    signature: null,
    online: true,
    sessionType: booking.type || 'individual',
    durationHours: durationHours(booking.startTime, booking.endTime),
    rate: booking.ratesOverride?.[student.id] ?? student.hourlyRate ?? 0,
    bookingId: booking.id,
    bookingTitle: booking.title || null
  }
}

/**
 * Online-lesson attendance records that should exist but don't yet: one per
 * student per occurrence, from when the booking went online up to today,
 * skipping anyone unticked as absent. Returns [{ id, data }].
 */
export function missingOnlineSessions(bookings, students, sessions, today = todayISO()) {
  const sessionIds = new Set(sessions.map((s) => s.id))
  const studentById = new Map(students.map((s) => [s.id, s]))
  const missing = []
  bookings.filter(isOnlineBooking).forEach((b) => {
    const from = [b.startDate, b.onlineSince].filter(Boolean).sort().pop()
    const to = b.endDate < today ? b.endDate : today
    const absent = new Set(b.onlineAbsent || [])
    for (let d = parseISO(from); format(d, 'yyyy-MM-dd') <= to; d = addDays(d, 1)) {
      const iso = format(d, 'yyyy-MM-dd')
      if (!occursOnDate(b, iso)) continue
      ;(b.studentIds || []).forEach((sid) => {
        const student = studentById.get(sid)
        const id = onlineSessionId(b.id, iso, sid)
        if (!student || absent.has(onlineAbsentKey(iso, sid)) || sessionIds.has(id)) return
        missing.push({ id, data: onlineSessionData(b, iso, student) })
      })
    }
  })
  return missing
}

/** Does a booking (with possible repeat rule) occur on the given ISO date? */
export function occursOnDate(booking, dateISO) {
  if (dateISO < booking.startDate || dateISO > booking.endDate) return false
  // Days off within a repeating booking, e.g. public holidays from a quote.
  if (booking.skipDates?.includes(dateISO)) return false
  if (booking.repeat === 'daily') return true
  if (booking.repeat === 'weekly') {
    const dow = parseISO(dateISO).getDay()
    return booking.daysOfWeek?.includes(dow)
  }
  // 'none' - single occurrence, only on startDate
  return booking.startDate === dateISO
}

/**
 * Other bookings that overlap `booking` (a booking or the booking form) in
 * time on at least one date both occur on. Each clash says which students
 * are in both and the shared dates. Back-to-back (16:00 end, 16:00 start) is
 * not a clash. Returns [{ booking, dates, sharedStudentIds }], earliest first.
 */
export function findBookingClashes(booking, bookings, excludeId = null) {
  const { startTime, endTime, startDate, endDate } = booking
  if (!startTime || !endTime || !startDate || !endDate || startTime >= endTime || startDate > endDate) return []
  const clashes = []
  bookings.forEach((other) => {
    if (other.id === excludeId) return
    if (!(startTime < other.endTime && other.startTime < endTime)) return
    const from = startDate > other.startDate ? startDate : other.startDate
    const to = endDate < other.endDate ? endDate : other.endDate
    if (from > to) return
    const dates = []
    for (let d = parseISO(from); format(d, 'yyyy-MM-dd') <= to; d = addDays(d, 1)) {
      const iso = format(d, 'yyyy-MM-dd')
      if (occursOnDate(booking, iso) && occursOnDate(other, iso)) dates.push(iso)
    }
    if (dates.length === 0) return
    const sharedStudentIds = (booking.studentIds || []).filter((id) => other.studentIds?.includes(id))
    clashes.push({ booking: other, dates, sharedStudentIds })
  })
  return clashes.sort((a, b) => a.dates[0].localeCompare(b.dates[0]))
}

export function bookingsOnDate(bookings, dateISO) {
  return bookings
    .filter((b) => occursOnDate(b, dateISO))
    .sort((a, b) => (a.startTime < b.startTime ? -1 : 1))
}

export function durationHours(startTime, endTime) {
  const [sh, sm] = startTime.split(':').map(Number)
  const [eh, em] = endTime.split(':').map(Number)
  return ((eh * 60 + em) - (sh * 60 + sm)) / 60
}

export function monthLabel(year, month) {
  return format(new Date(year, month, 1), 'MMMM yyyy')
}

// ---------- WhatsApp invoice sharing ----------

export const DEFAULT_WHATSAPP_MESSAGE =
  "Hi {parent}, please find attached {student}'s invoice for {month}. The total due is {total}.\n\nThank you!\n{business}"

// Placeholders the tutor can use in the Settings message template.
export const WHATSAPP_PLACEHOLDERS = [
  { key: '{parent}', label: "Parent's first name" },
  { key: '{student}', label: "Student's name" },
  { key: '{month}', label: 'Invoice month' },
  { key: '{total}', label: 'Invoice total' },
  { key: '{business}', label: 'Your business name' }
]

export function fillWhatsAppMessage(template, invoice, settings) {
  const values = {
    '{parent}': invoice.accountable?.name || '',
    '{student}': invoice.studentName || '',
    '{month}': monthLabel(invoice.year, invoice.month),
    '{total}': formatCurrency(invoice.total),
    '{business}': settings?.billing?.businessName || ''
  }
  return (template || DEFAULT_WHATSAPP_MESSAGE)
    .replace(/\{(parent|student|month|total|business)\}/g, (m) => values[m])
    .trim()
}

/** Turns a local SA number like "082 123 4567" into WhatsApp's 27821234567 format. */
export function whatsAppNumber(phone) {
  let digits = String(phone || '').replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  if (digits.startsWith('0')) digits = `27${digits.slice(1)}`
  else if (digits.length === 9) digits = `27${digits}`
  return digits.length >= 10 ? digits : ''
}

export function whatsAppLink(phone, text) {
  const number = whatsAppNumber(phone)
  return `https://wa.me/${number}?text=${encodeURIComponent(text)}`
}

export function invoiceFileName(invoice) {
  return `Invoice - ${invoice.studentName} - ${monthLabel(invoice.year, invoice.month)}.pdf`
}

const PDF_MARGIN_MM = 12

/**
 * The printable area of an A4 PDF page in CSS pixels (96 per inch). html2pdf
 * lays the element out at this width, so anything wider is cut off on the
 * right: draw PDF documents at exactly this width.
 */
export function pdfPageSizePx(orientation = 'portrait') {
  const [w, h] = orientation === 'landscape' ? [297, 210] : [210, 297]
  const px = (mm) => Math.floor((mm - 2 * PDF_MARGIN_MM) * 96 / 25.4)
  return { width: px(w), height: px(h) }
}

/** Renders an invoice element to a PDF Blob. The library is loaded on first use. */
export async function elementPdfBlob(element, orientation = 'portrait') {
  const html2pdf = await loadPdfMaker()
  return html2pdf()
    .set({
      margin: PDF_MARGIN_MM,
      html2canvas: { scale: 2, backgroundColor: '#ffffff', useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation },
      pagebreak: { mode: ['css', 'legacy'], avoid: 'tr' }
    })
    .from(element)
    .outputPdf('blob')
}

export const invoicePdfBlob = (element) => elementPdfBlob(element, 'portrait')

/** The time slot to show for a sign-in: the booked slot if it has one, else the sign-in time. */
export function sessionTimeLabel(session, booking) {
  if (booking) return `${booking.startTime} – ${booking.endTime}`
  return formatTime(session.checkInTime)
}

export function paymentTimingLabel(t) {
  return { onDay: 'Pays on the day', startOfMonth: 'Pays start of month', endOfMonth: 'Pays end of month' }[t] || t || ''
}

/** "Prepaid", or how a monthly student pays, plus any bursary. */
export function billingPlanLabel(student) {
  const plan = isPrepaid(student) ? 'Prepaid' : paymentTimingLabel(student?.paymentTiming)
  const b = Number(student?.bursary?.percent) || 0
  return b > 0 ? `${plan} · Bursary ${b}%` : plan
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Generic CSV download for arrays of flat objects. */
export function downloadCSV(filename, rows) {
  if (!rows.length) return
  const headers = Object.keys(rows[0])
  const escape = (val) => {
    const s = String(val ?? '')
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const csv = [
    headers.join(','),
    ...rows.map((row) => headers.map((h) => escape(row[h])).join(','))
  ].join('\n')

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function exportStudentsCSV(students) {
  const rows = students.map((s) => ({
    FirstName: s.firstName,
    Surname: s.lastName,
    Grade: s.grade ?? '',
    StudentContact: s.studentContact,
    AccountableName: s.accountable?.name || '',
    AccountableSurname: s.accountable?.surname || '',
    AccountableContact: s.accountable?.contact || '',
    AccountableEmail: s.accountable?.email || '',
    PaymentMethod: s.paymentMethod,
    PaymentTiming: s.paymentTiming,
    BillingPlan: isPrepaid(s) ? 'Prepaid' : 'Monthly',
    PrepayDiscountPercent: isPrepaid(s) ? (s.prepayDiscount || 0) : '',
    BursaryPercent: s.bursary?.percent || '',
    BursarySponsor: s.bursary?.sponsor || '',
    HourlyRate: s.hourlyRate
  }))
  downloadCSV(`students-${todayISO()}.csv`, rows)
}

export function exportInvoicesCSV(invoices) {
  const rows = invoices.map((inv) => ({
    Student: inv.studentName,
    Month: monthLabel(inv.year, inv.month),
    Sessions: inv.sessionCount + (inv.bookedCount || 0),
    Total: inv.total.toFixed(2),
    Status: inv.status,
    AmountPaid: totalPaid(inv).toFixed(2),
    Prepaid: autoPrepayment(inv).toFixed(2),
    Owed: amountOwed(inv).toFixed(2),
    PaidDate: inv.paidDate || '',
    PaymentMethod: inv.paidMethod || ''
  }))
  downloadCSV(`invoices-${todayISO()}.csv`, rows)
}

/** Full attendance register: every sign-in plus the student's profile and
 * accountable-person details, for the tutor's records. Signatures are
 * images, so they're left out of the CSV — see the printable attendance
 * view for those.
 */
export function exportAttendanceCSV(sessions, students, bookings, filename = `attendance-${todayISO()}.csv`) {
  const studentOf = (id) => students.find((s) => s.id === id)
  const links = linkSessionsToBookings(sessions, bookings)
  const rows = sessions.map((s) => {
    const st = studentOf(s.studentId)
    const booking = links.get(s.id) || null
    return {
      Date: s.date,
      BookedTime: booking ? `${booking.startTime}-${booking.endTime}` : '',
      SignedInAt: formatTime(s.checkInTime),
      FirstName: st?.firstName || '',
      LastName: st?.lastName || '',
      Grade: st?.grade ?? '',
      StudentContact: st?.studentContact || '',
      AccountableName: st?.accountable?.name || '',
      AccountableSurname: st?.accountable?.surname || '',
      AccountableContact: st?.accountable?.contact || '',
      AccountableEmail: st?.accountable?.email || '',
      PaymentMethod: st?.paymentMethod || '',
      PaymentTiming: st?.paymentTiming || '',
      HourlyRate: st?.hourlyRate ?? '',
      Session: sessionLabel(booking, s.bookingTitle, s.sessionType),
      DurationHours: sessionHours(s, booking),
      RateCharged: s.rate,
      Billed: s.notBilled ? 'No' : 'Yes',
      Signed: s.signature ? 'Yes' : s.online ? 'Online' : 'No'
    }
  })
  downloadCSV(filename, rows)
}
