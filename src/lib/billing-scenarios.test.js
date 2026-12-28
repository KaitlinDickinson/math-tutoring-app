// Whole-journey checks for both ways of paying: a parent who pays at the end
// of each month, and a parent who prepays from a quote. Each scenario runs
// the same steps the Invoices page does (build each month's invoice, then let
// quote money pay invoices), and then checks that the student's statement
// agrees with their invoices.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildMonthlyInvoice, buildStatement, accountCredit, paymentFields, amountOwed, totalPaid, invoicePayments, invoiceDue, CREDIT_METHOD
} from './helpers.js'
import { prepaidAllocations, withPrepayment, prepaidBalance, autoPrepayment, paidLessonsAhead, quoteLessons, quoteTotals } from './quotes.js'

const r2 = (n) => Math.round(n * 100) / 100

// ---------- a tiny Invoices page ----------

/**
 * One student's account: their bookings, sign-ins, quotes and saved
 * invoices. `sync()` does what the Invoices page does on every change.
 */
function account(student, { bookings = [], sessions = [], quotes = [] } = {}) {
  const acc = { student, bookings, sessions, quotes, invoices: new Map() }
  const key = (y, m) => `${y}-${m}`
  acc.invoice = (y, m) => acc.invoices.get(key(y, m))
  /** Make or update the invoice for each month, keeping payments and edits. */
  acc.sync = (months) => {
    months.forEach(([y, m]) => {
      const saved = acc.invoice(y, m)
      const preview = buildMonthlyInvoice(acc.student, acc.sessions, acc.bookings, y, m, saved)
      if (!saved && preview.sessionCount === 0 && !(preview.prepaid && preview.bookedCount > 0)) return
      const payments = saved ? invoicePayments(saved) : []
      acc.invoices.set(key(y, m), {
        ...(saved || {}), ...preview, id: key(y, m),
        removedBooked: saved?.removedBooked, upcomingFrom: saved?.upcomingFrom,
        ...paymentFields(payments, preview.total)
      })
    })
    // Quote money pays invoices by itself (Invoices.jsx, second effect).
    const all = [...acc.invoices.values()]
    prepaidAllocations(all, acc.quotes, student.id).forEach((amount, id) => {
      const inv = all.find((x) => x.id === id)
      if (amount === 0 && autoPrepayment(inv) === 0) return
      acc.invoices.set(id, { ...inv, ...paymentFields(withPrepayment(inv, amount), inv.total) })
    })
    return acc
  }
  /** Mark paid / Add payment on one month's invoice. */
  acc.pay = (y, m, payment) => {
    const inv = acc.invoice(y, m)
    acc.invoices.set(inv.id, { ...inv, ...paymentFields([...invoicePayments(inv), payment], inv.total) })
    return acc
  }
  acc.list = () => [...acc.invoices.values()]
  return acc
}

/**
 * The checks every scenario ends with: each month's statement charges equal
 * that invoice's total, and the statement's closing balance equals what the
 * Invoices page says is owed less any credit (prepaid or overpaid) left.
 */
function assertStatementMatches(acc, from, to) {
  const invoices = acc.list()
  const st = buildStatement(invoices, from, to, acc.quotes)
  const inRange = invoices.filter((i) => (i.year * 12 + i.month) >= (from.year * 12 + from.month) && (i.year * 12 + i.month) <= (to.year * 12 + to.month))
  assert.equal(r2(st.totalCharges), r2(inRange.reduce((s, i) => s + i.total, 0)), 'statement charges = invoice totals')
  // Up to the latest invoice, the closing balance is what's owed less credit.
  const last = Math.max(...invoices.map((i) => i.year * 12 + i.month))
  const owed = invoices.reduce((s, i) => s + amountOwed(i), 0)
  const credit = accountCredit(invoices, acc.student.id, null, acc.quotes)
  if (to.year * 12 + to.month >= last) assert.equal(r2(st.closingBalance), r2(owed - credit), 'closing balance = owed on invoices − credit left')
  // The prepaid balance on the Quotes page is the same credit.
  assert.equal(prepaidBalance(invoices, acc.quotes, acc.student.id), credit)
  return st
}

const weekly = (id, day, start, end, startDate, endDate, extra = {}) =>
  ({ id, type: 'individual', title: '', startTime: start, endTime: end, repeat: 'weekly', daysOfWeek: [day], studentIds: ['s1'], startDate, endDate, ...extra })
let nextSession = 1
const signIn = (date, bookingId, rate) => ({ id: `ss${nextSession++}`, studentId: 's1', date, bookingId, rate, checkInTime: `${date}T15:00:00` })

// ---------- 1. Paying at the end of the month ----------

test('monthly parent: billed for lessons attended, pays after the month', () => {
  const st = { id: 's1', firstName: 'Lebo', lastName: 'K', hourlyRate: 250 }
  // Mondays in February 2027: 1, 8, 15, 22. Lebo misses the 15th.
  const bk = weekly('bk', 1, '15:00', '16:00', '2027-02-01', '2027-03-31')
  const acc = account(st, { bookings: [bk], sessions: ['2027-02-01', '2027-02-08', '2027-02-22'].map((d) => signIn(d, 'bk', 250)) })
  acc.sync([[2027, 1]])
  const feb = acc.invoice(2027, 1)
  assert.equal(feb.prepaid, null)
  assert.equal(feb.total, 750) // the missed lesson isn't charged
  assert.equal(feb.missedCount + feb.upcomingCount, 1) // missed (or, before it happens, booked and not billed)
  assert.equal(feb.status, 'unpaid')
  assertStatementMatches(acc, { year: 2027, month: 1 }, { year: 2027, month: 1 })

  // Pays on 3 March.
  acc.pay(2027, 1, { date: '2027-03-03', method: 'EFT', amount: 750 }).sync([[2027, 1]])
  assert.equal(acc.invoice(2027, 1).status, 'paid')
  const s = assertStatementMatches(acc, { year: 2027, month: 1 }, { year: 2027, month: 2 })
  assert.equal(s.closingBalance, 0)
})

test('monthly parent: part payment, then an overpayment carried to next month as credit', () => {
  const st = { id: 's1', firstName: 'Lebo', lastName: 'K', hourlyRate: 250 }
  const bk = weekly('bk', 1, '15:00', '16:00', '2027-02-01', '2027-03-31')
  const days = ['2027-02-01', '2027-02-08', '2027-02-15', '2027-02-22', '2027-03-01', '2027-03-08']
  const acc = account(st, { bookings: [bk], sessions: days.map((d) => signIn(d, 'bk', 250)) })
  acc.sync([[2027, 1], [2027, 2]])
  acc.pay(2027, 1, { date: '2027-03-02', method: 'EFT', amount: 600 })
  assert.equal(amountOwed(acc.invoice(2027, 1)), 400)
  assertStatementMatches(acc, { year: 2027, month: 1 }, { year: 2027, month: 2 })
  // Pays R1,000 instead of R400: R600 is credit.
  acc.pay(2027, 1, { date: '2027-03-05', method: 'EFT', amount: 1000 })
  assert.equal(accountCredit(acc.list(), 's1', null), 600)
  assertStatementMatches(acc, { year: 2027, month: 1 }, { year: 2027, month: 2 })
  // Marisa presses Use credit on March.
  acc.pay(2027, 2, { date: '2027-03-31', method: CREDIT_METHOD, amount: 500 })
  assert.equal(acc.invoice(2027, 2).status, 'paid')
  assert.equal(accountCredit(acc.list(), 's1', null), 100)
  const s = assertStatementMatches(acc, { year: 2027, month: 1 }, { year: 2027, month: 2 })
  assert.equal(s.totalPayments, 1600) // the credit moved isn't counted as money twice
  assert.equal(s.closingBalance, -100)
})

// ---------- 2. Prepaying from a quote ----------

const prepaidStudent = (extra = {}) => ({ id: 's1', firstName: 'Pieter', lastName: 'B', hourlyRate: 250, billingPlan: 'prepaid', prepaidFrom: '2027-02-01', ...extra })

/** A quote for February, Mondays and Wednesdays at R200 (the quote's rate goes on the booking). */
function febQuote(paid) {
  const slots = [{ day: 1, startTime: '15:00', endTime: '16:00', rate: 200 }, { day: 3, startTime: '15:00', endTime: '16:00', rate: 200 }]
  const lessons = quoteLessons({ from: '2027-02-01', to: '2027-02-28', slots })
  const totals = quoteTotals(lessons)
  return {
    quote: { id: 'q1', studentId: 's1', number: 'Q2701', status: 'accepted', from: '2027-02-01', to: '2027-02-28', lessonCount: totals.lessonCount, total: totals.total, payments: paid ? [{ date: '2027-01-25', method: 'EFT', amount: paid }] : [] },
    bookings: [
      weekly('mon', 1, '15:00', '16:00', '2027-02-01', '2027-02-28', { ratesOverride: { s1: 200 } }),
      weekly('wed', 3, '15:00', '16:00', '2027-02-03', '2027-02-24', { ratesOverride: { s1: 200 } })
    ],
    totals
  }
}

test('prepaid parent: the quote, the February invoice and the payment all agree', () => {
  const { quote, bookings, totals } = febQuote(1600)
  assert.equal(totals.lessonCount, 8)
  assert.equal(totals.total, 1600)
  const acc = account(prepaidStudent(), { bookings, quotes: [quote] }).sync([[2027, 0], [2027, 1]])
  assert.equal(acc.invoice(2027, 0), undefined) // nothing billed for January
  const feb = acc.invoice(2027, 1)
  assert.equal(feb.prepaid, true)
  assert.equal(feb.bookedCount, 8)
  assert.equal(feb.total, quote.total) // invoice = quote
  assert.equal(feb.status, 'paid')
  assert.equal(autoPrepayment(feb), 1600)
  // The statement: R1,600 received in January (in credit), February's lessons use it up.
  const jan = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 0 })
  assert.equal(jan.closingBalance, -1600)
  const both = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
  assert.equal(both.totalPayments, 1600) // once, not again as "Paid from prepayment"
  assert.equal(both.closingBalance, 0)
})

test('prepaid parent: signing in for a booked lesson changes nothing; an extra lesson is owed', () => {
  const { quote, bookings } = febQuote(1600)
  const acc = account(prepaidStudent(), { bookings, quotes: [quote] }).sync([[2027, 1]])
  acc.sessions.push(signIn('2027-02-01', 'mon', 200), signIn('2027-02-03', 'wed', 200))
  acc.sync([[2027, 1]])
  assert.equal(acc.invoice(2027, 1).total, 1600)
  assert.equal(acc.invoice(2027, 1).status, 'paid')
  // An extra Friday lesson, not on the quote, at the student's usual R250.
  acc.sessions.push({ id: 'extra', studentId: 's1', date: '2027-02-12', rate: 250, standalone: true, durationHours: 1 })
  acc.sync([[2027, 1]])
  const feb = acc.invoice(2027, 1)
  assert.equal(feb.total, 1850)
  assert.equal(amountOwed(feb), 250)
  assert.equal(feb.status, 'unpaid')
  const s = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
  assert.equal(s.closingBalance, 250)
})

test('prepaid parent: a lesson cancelled in advance becomes credit for next month', () => {
  const { quote, bookings } = febQuote(1600)
  const acc = account(prepaidStudent(), { bookings, quotes: [quote] }).sync([[2027, 1]])
  // Cancelled at least 12 hours ahead: Marisa takes it off the invoice.
  const feb = acc.invoice(2027, 1)
  acc.invoices.set(feb.id, { ...feb, removedBooked: ['mon|2027-02-15'] })
  acc.sync([[2027, 1]])
  assert.equal(acc.invoice(2027, 1).total, 1400)
  assert.equal(acc.invoice(2027, 1).status, 'paid')
  assert.equal(autoPrepayment(acc.invoice(2027, 1)), 1400)
  assert.equal(prepaidBalance(acc.list(), [quote], 's1'), 200)
  assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
  // March: one more Monday booked; the R200 left pays it.
  acc.bookings.push(weekly('mar', 1, '15:00', '16:00', '2027-03-01', '2027-03-01', { ratesOverride: { s1: 200 } }))
  acc.sync([[2027, 1], [2027, 2]])
  assert.equal(acc.invoice(2027, 2).status, 'paid')
  assert.equal(prepaidBalance(acc.list(), [quote], 's1'), 0)
  const s = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 2 })
  assert.equal(s.closingBalance, 0)
})

test('prepaid parent: cancelling down to under 3 lessons still charges the minimum of 3', () => {
  const { quote, bookings } = febQuote(1600)
  const acc = account(prepaidStudent(), { bookings, quotes: [quote] }).sync([[2027, 1]])
  const feb = acc.invoice(2027, 1)
  const all = ['mon|2027-02-01', 'mon|2027-02-08', 'mon|2027-02-15', 'mon|2027-02-22', 'wed|2027-02-03', 'wed|2027-02-10', 'wed|2027-02-17']
  acc.invoices.set(feb.id, { ...feb, removedBooked: all })
  acc.sync([[2027, 1]])
  assert.equal(acc.invoice(2027, 1).total, 600) // 3 × R200
  assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
})

test('prepaid parent: pays only half, the rest shows as owed', () => {
  const { quote, bookings } = febQuote(800)
  const acc = account(prepaidStudent(), { bookings, quotes: [quote] }).sync([[2027, 1]])
  const feb = acc.invoice(2027, 1)
  assert.equal(totalPaid(feb), 800)
  assert.equal(amountOwed(feb), 800)
  assert.equal(feb.status, 'unpaid')
  // 4 lessons' worth paid; none have happened yet on 28 Jan.
  assert.equal(paidLessonsAhead(acc.list(), [quote], 's1', '2027-01-28').total, 0) // invoice isn't paid in full
  const s = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
  assert.equal(s.closingBalance, 800)
})

test('prepaid parent with a 50% bursary: the parent pays half and the statement shows the bursary', () => {
  const { bookings } = febQuote(0)
  const st = prepaidStudent({ bursary: { percent: 50, sponsor: 'Example Trust' } })
  const quote = { id: 'q1', studentId: 's1', number: 'Q2701', status: 'accepted', from: '2027-02-01', to: '2027-02-28', total: 800, lessonCount: 8, payments: [{ date: '2027-01-25', method: 'EFT', amount: 800 }] }
  const acc = account(st, { bookings, quotes: [quote] }).sync([[2027, 1]])
  const feb = acc.invoice(2027, 1)
  assert.equal(feb.total, 800)
  assert.equal(feb.planLines[0].amount, -800)
  assert.equal(feb.status, 'paid')
  const s = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
  assert.ok(s.rows.some((r) => /Bursary/.test(r.label) && r.charge === -800))
  assert.equal(s.closingBalance, 0)
})

// ---------- 3. Moving from monthly to prepaid ----------

test('switching to prepaid: the quote money pays the quoted month, an old monthly invoice stays owed', () => {
  // January was billed monthly (two lessons, not paid yet). From February
  // Pieter prepays on a quote.
  const { quote, bookings } = febQuote(1600)
  const janBk = weekly('jan', 1, '15:00', '16:00', '2027-01-18', '2027-01-25')
  const acc = account(prepaidStudent(), {
    bookings: [...bookings, janBk],
    sessions: [signIn('2027-01-18', 'jan', 250), signIn('2027-01-25', 'jan', 250)],
    quotes: [quote]
  }).sync([[2027, 0], [2027, 1]])
  const jan = acc.invoice(2027, 0)
  const feb = acc.invoice(2027, 1)
  assert.equal(jan.prepaid, null)
  assert.equal(jan.total, 500)
  // The parent paid for February's quote, so February is the invoice that's paid.
  assert.equal(feb.status, 'paid', 'the quoted month is paid')
  assert.equal(jan.status, 'unpaid', "January's monthly invoice is still owed")
  const s = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 1 })
  assert.equal(s.closingBalance, 500)
})

// ---------- 4. Due dates ----------

test('due dates: monthly per Settings, prepaid on the 1st, a mid-month quote on the day it starts', () => {
  const { bookings } = febQuote(0)
  const monthly = buildMonthlyInvoice({ id: 's1', firstName: 'L', lastName: 'K', hourlyRate: 250 }, [signIn('2027-02-01', 'mon', 250)], bookings, 2027, 1)
  assert.equal(invoiceDue(monthly, '7').toDateString(), new Date(2027, 2, 7).toDateString())
  const ahead = buildMonthlyInvoice(prepaidStudent(), [], bookings, 2027, 1)
  assert.equal(invoiceDue(ahead, '7').toDateString(), new Date(2027, 1, 1).toDateString())
  // "This month" quote accepted on 10 February.
  const mid = buildMonthlyInvoice(prepaidStudent({ prepaidFrom: '2027-02-10' }), [], bookings, 2027, 1)
  assert.equal(mid.billedAheadFrom, '2027-02-10')
  assert.equal(mid.bookedCount, 5) // Wed 10, Mon 15, Wed 17, Mon 22, Wed 24
  assert.equal(invoiceDue(mid, '7').toDateString(), new Date(2027, 1, 10).toDateString())
})

// ---------- 5. Same lessons every month ----------

import { usualSlots, prepareQuote, monthPeriod, monthQuoteRows, continuingBooking } from './quotes.js'

test('recurring: next month\'s quote is copied from the calendar and matches the invoice it pays', () => {
  const student = prepaidStudent({ prepaidFrom: '2027-02-01' })
  const { quote: febQ, bookings } = febQuote(1600) // February: Mon & Wed at R200, bookings end in February
  // Preparing March on 22 February.
  const slots = usualSlots(student, bookings, [febQ], '2027-02-22')
  assert.deepEqual(slots.map((s) => [s.day, s.startTime, s.rate, s.mode]), [[1, '15:00', 200, 'inPerson'], [3, '15:00', 200, 'inPerson']])
  const march = monthPeriod(2027, 2)
  const marQ = prepareQuote({ student, slots, period: march, settings: {}, today: '2027-02-22' })
  // March 2027: Mondays 1, 8, 15, 22, 29 and Wednesdays 3, 10, 17, 24, 31; 22 March is
  // Human Rights Day (observed) and 29 March is Family Day (Easter is 28 March).
  assert.equal(marQ.lessonCount, 8)
  assert.equal(marQ.total, 1600)
  assert.equal(marQ.periodName, 'March 2027')
  // Who still needs a March quote: this student (February's quote doesn't cover March).
  const rows = monthQuoteRows({ students: [student], bookings, quotes: [febQ], settings: {}, period: march, today: '2027-02-22' })
  assert.equal(rows[0].reason, null)
  assert.equal(rows[0].draft.total, 1600)
  // …but not for February, which already has a quote.
  assert.equal(monthQuoteRows({ students: [student], bookings, quotes: [febQ], settings: {}, period: monthPeriod(2027, 1), today: '2027-01-22' })[0].reason, 'has-quote')

  // Accepting March carries on February's bookings to the end of March.
  const mon = continuingBooking(bookings, student, marQ.slots[0], march.from)
  const wed = continuingBooking(bookings, student, marQ.slots[1], march.from)
  assert.equal(mon.id, 'mon')
  assert.equal(wed.id, 'wed')
  const skip = marQ.lessons.filter((l) => !l.on).map((l) => l.date)
  const extended = bookings.map((b) => ({ ...b, endDate: '2027-03-31', skipDates: [...(b.skipDates || []), ...skip.filter((d) => new Date(d).getDay() === b.daysOfWeek[0])] }))
  const marPaid = { ...marQ, id: 'q2', number: 'Q2702', status: 'accepted', payments: [{ date: '2027-02-26', method: 'EFT', amount: 1600 }] }
  const acc = account(student, { bookings: extended, quotes: [febQ, marPaid] }).sync([[2027, 1], [2027, 2]])
  assert.equal(acc.invoice(2027, 2).total, marQ.total, "March's invoice = March's quote")
  assert.equal(acc.invoice(2027, 2).status, 'paid')
  const s = assertStatementMatches(acc, { year: 2027, month: 0 }, { year: 2027, month: 2 })
  assert.equal(s.totalPayments, 3200)
  assert.equal(s.closingBalance, 0)
})

test('recurring: a booking is only carried on when it is the student\'s own, same time and rate', () => {
  const student = prepaidStudent()
  const slot = { day: 1, startTime: '15:00', endTime: '16:00', rate: 200 }
  const own = weekly('own', 1, '15:00', '16:00', '2027-02-01', '2027-02-22', { ratesOverride: { s1: 200 } })
  assert.equal(continuingBooking([own], student, slot, '2027-03-01')?.id, 'own')
  assert.equal(continuingBooking([{ ...own, studentIds: ['s1', 's2'] }], student, slot, '2027-03-01'), null, 'group lessons are joined, not stretched')
  assert.equal(continuingBooking([own], student, { ...slot, rate: 250 }, '2027-03-01'), null, 'a new rate gets a new booking')
  assert.equal(continuingBooking([own], student, { ...slot, startTime: '16:00', endTime: '17:00' }, '2027-03-01'), null)
  assert.equal(continuingBooking([{ ...own, endDate: '2026-11-30' }], student, slot, '2027-03-01'), null, 'too long ago')
  // The usual rate (no override on the booking) still counts as the same rate.
  const plain = weekly('plain', 1, '15:00', '16:00', '2027-02-01', '2027-02-22')
  assert.equal(continuingBooking([plain], student, { ...slot, rate: 250 }, '2027-03-01')?.id, 'plain')
  // No calendar bookings any more: the last accepted quote's lessons are used.
  const q = { studentId: 's1', status: 'accepted', to: '2027-02-28', slots: [{ day: '3', startTime: '10:00', endTime: '11:00', rate: '180' }] }
  assert.deepEqual(usualSlots(student, [], [q], '2027-04-02').map((s) => [s.day, s.rate]), [[3, 180]])
  assert.deepEqual(usualSlots(student, [], [], '2027-04-02'), [])
})

import { slotOnCalendar } from './quotes.js'

test('calendar first: lessons booked in advance give next month\'s quote, and accepting adds nothing to the calendar', () => {
  const lebo = { id: 's1', firstName: 'Lebo', lastName: 'K', hourlyRate: 250 } // pays monthly for now
  const bookings = [
    // Every Monday for the year, with 8 March off. Marisa left the two March
    // public holidays (22nd and 29th) on the calendar: they're lessons.
    weekly('mon', 1, '15:00', '16:00', '2027-01-04', '2027-12-27', { skipDates: ['2027-03-08'] }),
    // A one-off Saturday lesson at R300.
    { id: 'sat', type: 'individual', title: '', startTime: '10:00', endTime: '11:00', repeat: 'none', studentIds: ['s1'], startDate: '2027-03-13', endDate: '2027-03-13', ratesOverride: { s1: 300 } }
  ]
  const march = monthPeriod(2027, 2)
  const [row] = monthQuoteRows({ students: [lebo], bookings, quotes: [], settings: {}, period: march, today: '2027-02-20' })
  assert.equal(row.source, 'calendar')
  assert.equal(row.prepaid, false) // listed, unticked, for a monthly payer
  const q = row.draft
  assert.deepEqual(q.lessons.filter((l) => l.on).map((l) => l.date), ['2027-03-01', '2027-03-13', '2027-03-15', '2027-03-22', '2027-03-29'])
  assert.equal(q.total, 4 * 250 + 300)
  assert.equal(q.fromCalendar, true)
  // Accepting: every slot is already on the calendar, so nothing is added.
  q.slots.forEach((slot, i) => assert.equal(slotOnCalendar(bookings, 's1', slot, q.lessons, i), true))

  // Accepted with the POP: Lebo now prepays from 1 March.
  const prepaid = { ...lebo, billingPlan: 'prepaid', prepaidFrom: march.from }
  const accepted = { ...q, id: 'q1', number: 'Q2701', status: 'accepted', payments: [{ date: '2027-02-25', method: 'EFT', amount: q.total }] }
  const acc = account(prepaid, { bookings, quotes: [accepted] }).sync([[2027, 2]])
  assert.equal(acc.invoice(2027, 2).total, q.total, "March's invoice = the quote")
  assert.equal(acc.invoice(2027, 2).status, 'paid')
  const s = assertStatementMatches(acc, { year: 2027, month: 1 }, { year: 2027, month: 2 })
  assert.equal(s.closingBalance, 0)
})

import { monthQuoteFor, longerQuotes, autoQuoteMonth } from './quotes.js'

test('one quote per month: a term quote doesn\'t stop next month\'s quote; a monthly one does', () => {
  const student = prepaidStudent()
  const { bookings } = febQuote(0)
  const feb = monthPeriod(2027, 1)
  const term = { id: 't', number: 'Q2690', studentId: 's1', status: 'accepted', periodName: 'Term 1', from: '2027-01-13', to: '2027-03-26' }
  assert.equal(monthQuoteFor([term], 's1', feb), null)
  assert.deepEqual(longerQuotes([term], 's1', feb).map((x) => x.number), ['Q2690'])
  const [row] = monthQuoteRows({ students: [student], bookings, quotes: [term], settings: {}, period: feb, today: '2027-01-20' })
  assert.equal(row.reason, null)
  assert.equal(row.longer[0].number, 'Q2690')
  assert.ok(row.draft)
  const monthly = { id: 'm', number: 'Q2701', studentId: 's1', status: 'sent', from: '2027-02-01', to: '2027-02-28' }
  assert.equal(monthQuoteRows({ students: [student], bookings, quotes: [term, monthly], settings: {}, period: feb, today: '2027-01-20' })[0].reason, 'has-quote')
  // A declined monthly quote doesn't count.
  assert.equal(monthQuoteRows({ students: [student], bookings, quotes: [{ ...monthly, status: 'declined' }], settings: {}, period: feb, today: '2027-01-20' })[0].reason, null)
})

test('automatic monthly quotes: from the 20th, for next month, unless switched off', () => {
  assert.equal(autoQuoteMonth('2027-01-19', {}), null)
  assert.equal(autoQuoteMonth('2027-01-20', {}).key, '2027-02')
  assert.equal(autoQuoteMonth('2027-12-28', {}).key, '2028-01')
  assert.equal(autoQuoteMonth('2027-01-15', { quotes: { issueDay: 15 } }).key, '2027-02')
  assert.equal(autoQuoteMonth('2027-01-25', { quotes: { autoPrepare: false } }), null)
})

import { quoteState, quoteProgress } from './quotes.js'

test('quote states and lessons paid for', () => {
  const { quote: q0 } = febQuote(0) // February: 8 lessons, R1,600
  const quote = { ...q0, lessons: quoteLessons({ from: q0.from, to: q0.to, slots: [{ day: 1, startTime: '15:00', endTime: '16:00', rate: 200 }, { day: 3, startTime: '15:00', endTime: '16:00', rate: 200 }] }) }
  assert.equal(quoteState({ ...quote, status: 'draft', payments: [] }).label, 'Draft')
  assert.equal(quoteState({ ...quote, status: 'sent', payments: [] }).label, 'Awaiting payment')
  const half = { ...quote, status: 'accepted', payments: [{ date: '2027-01-25', amount: 800 }] }
  assert.equal(quoteState(half).label, 'Awaiting payment')
  assert.equal(quoteState({ ...quote, status: 'accepted', payments: [{ date: '2027-01-25', amount: 1600 }] }).label, 'Payment received')
  assert.equal(quoteState({ ...quote, status: 'declined' }).label, 'Declined')
  // Half paid: the first 4 lessons (1, 3, 8, 10 Feb) are paid for. On 9 Feb, three have happened.
  assert.deepEqual(quoteProgress(half, '2027-01-28'), { paidFor: 4, left: 4, balance: 800, owed: 800 })
  assert.deepEqual(quoteProgress(half, '2027-02-09'), { paidFor: 4, left: 1, balance: 200, owed: 800 })
  const full = { ...quote, status: 'accepted', payments: [{ date: '2027-01-25', amount: 1600 }] }
  assert.deepEqual(quoteProgress(full, '2027-02-23'), { paidFor: 8, left: 1, balance: 200, owed: 0 })
  assert.deepEqual(quoteProgress(full, '2027-03-01'), { paidFor: 8, left: 0, balance: 0, owed: 0 })
})

import { quoteInvoices, invoiceQuotes } from './quotes.js'

test('an approved quote and the invoices it pays find each other', () => {
  const jan = { id: 'i1', studentId: 's1', year: 2027, month: 0, invoiceNumber: '2703' }
  const feb = { id: 'i2', studentId: 's1', year: 2027, month: 1, invoiceNumber: '2711' }
  const other = { id: 'i3', studentId: 's2', year: 2027, month: 0, invoiceNumber: '2702' }
  const janQ = { id: 'q1', number: 'Q2611', studentId: 's1', status: 'accepted', from: '2027-01-01', to: '2027-01-31', createdAt: '1' }
  const febDraft = { id: 'q2', number: 'Q2612', studentId: 's1', status: 'draft', from: '2027-02-01', to: '2027-02-28', createdAt: '2' }
  assert.deepEqual(quoteInvoices(janQ, [feb, other, jan]).map((i) => i.invoiceNumber), ['2703'])
  assert.deepEqual(quoteInvoices(febDraft, [feb]), [], 'not until it is approved')
  assert.deepEqual(invoiceQuotes(jan, [janQ, febDraft]).map((x) => x.number), ['Q2611'])
  assert.deepEqual(invoiceQuotes(feb, [janQ, febDraft]), [])
  assert.deepEqual(invoiceQuotes(other, [janQ]), [])
})

import { draftWithCalendar, followsCalendar } from './quotes.js'

test('draft quotes follow the calendar: a group lesson added later joins each child\'s draft', () => {
  const kid = { id: 's1', firstName: 'Ana', lastName: 'B', hourlyRate: 250, billingPlan: 'prepaid' }
  const jan = monthPeriod(2027, 0)
  const mondays = weekly('mon', 1, '15:00', '16:00', '2027-01-04', '2027-12-27')
  const [row] = monthQuoteRows({ students: [kid], bookings: [mondays], quotes: [], settings: {}, period: jan, today: '2026-12-20' })
  const draft = { ...row.draft, id: 'q1', number: 'Q2701', status: 'draft', prepared: true }
  assert.equal(followsCalendar(draft), true)
  assert.equal(draftWithCalendar(draft, kid, [mondays], {}, { replace: true }), null, 'nothing changed yet')

  // Marisa adds the Tuesday 80's group on Fridays at 16:00, R200 for this child.
  const group = { ...weekly('fri', 5, '16:00', '17:00', '2027-01-08', '2027-12-31'), type: 'group', title: "Tuesday 80's", studentIds: ['s1', 's2', 's3'], ratesOverride: { s1: 200 } }
  const next = draftWithCalendar(draft, kid, [mondays, group], {}, { replace: true })
  assert.equal(next.added, 4) // Fridays 8, 15, 22, 29 Jan
  assert.equal(next.removed, 0)
  assert.equal(next.total, 4 * 250 + 4 * 200)
  assert.equal(next.slots.find((s) => s.type === 'group').title, "Tuesday 80's")

  // Taking a Monday off the calendar takes it off the draft too.
  const fewer = draftWithCalendar({ ...draft, ...next }, kid, [{ ...mondays, skipDates: ['2027-01-11'] }, group], {}, { replace: true })
  assert.equal(fewer.removed, 1)
  assert.equal(fewer.total, 3 * 250 + 4 * 200)

  // Edited by hand, sent, or not a draft: left alone (the hand-edited one is only offered the extra lessons).
  assert.equal(followsCalendar({ ...draft, updatedAt: '2026-12-21T10:00:00' }), false)
  assert.equal(draftWithCalendar({ ...draft, status: 'sent' }, kid, [mondays, group], {}), null)
  // A draft made from the usual lessons keeps them; a calendar lesson added
  // and then taken off again comes off the draft too.
  const usual = { ...draft, fromCalendar: false }
  const withGroup = draftWithCalendar(usual, kid, [group], {}, { ownOnly: true })
  assert.equal(withGroup.added, 4)
  assert.equal(withGroup.total, 4 * 250 + 4 * 200)
  const { added, removed, ...saved } = withGroup // eslint-disable-line no-unused-vars
  const groupGone = draftWithCalendar({ ...usual, ...saved }, kid, [{ ...group, studentIds: ['s2', 's3'] }, mondays], {}, { ownOnly: true })
  assert.equal(groupGone.removed, 4)
  assert.equal(groupGone.total, 4 * 250)
  const nothingLeft = draftWithCalendar({ ...usual, ...saved }, kid, [], {}, { ownOnly: true })
  assert.equal(nothingLeft.removed, 4, 'the group was the only thing on the calendar')
  assert.equal(nothingLeft.total, 4 * 250)

  const edited = { ...draft, slots: draft.slots.map((s) => ({ ...s, rate: 300 })), lessons: draft.lessons.map((l) => ({ ...l, rate: 300 })) }
  const offer = draftWithCalendar(edited, kid, [mondays, group], {})
  assert.equal(offer.added, 4)
  assert.equal(offer.removed, 0, 'her own R300 Mondays stay')
  assert.equal(offer.total, 4 * 300 + 4 * 200)
})
