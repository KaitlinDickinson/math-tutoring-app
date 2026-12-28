import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatCurrency, buildMonthlyInvoice, buildStatement, accountCredit, lockedInvoice, occursOnDate, paymentFields, upfrontFrom, CREDIT_METHOD } from './helpers.js'
import {
  saPublicHolidays, easterSunday, closedDays, quoteLessons, quoteTotals, quoteMonths, planLines, planSpec,
  periodPresets, slotSkipDates, slotRange, formatQuoteNumber
} from './quotes.js'

test('Easter and the SA public holidays for 2027', () => {
  assert.equal(easterSunday(2027).toDateString(), new Date(2027, 2, 28).toDateString())
  const h = saPublicHolidays(2027)
  const dates = Object.fromEntries(h.map((x) => [x.date, x.label]))
  assert.equal(dates['2027-03-26'], 'Good Friday')
  assert.equal(dates['2027-03-29'], 'Family Day')
  // 21 March 2027 is a Sunday, so the Monday is off too.
  assert.equal(dates['2027-03-22'], 'Human Rights Day (observed)')
  assert.equal(dates['2027-06-16'], 'Youth Day')
})

test('closed days: holidays, closures, and holidays ticked open', () => {
  const settings = { closures: [{ date: '2027-04-05', endDate: '2027-04-07', label: 'School holiday' }], openHolidays: ['2027-04-27'] }
  const closed = closedDays(settings, '2027-04-01', '2027-04-30')
  assert.equal(closed.get('2027-04-06'), 'School holiday')
  assert.equal(closed.has('2027-04-27'), false)
  assert.equal(closed.has('2027-04-08'), false)
})

const slots = [
  { day: 1, startTime: '15:00', endTime: '16:00', rate: 300 },
  { day: 3, startTime: '15:00', endTime: '16:30', rate: 200 }
]

test('quote lessons on Mondays and Wednesdays skip closed days', () => {
  const closed = closedDays({}, '2027-03-15', '2027-03-31')
  const lessons = quoteLessons({ from: '2027-03-15', to: '2027-03-31', slots, closed })
  // Mondays 15, 22 (observed holiday), 29 (Family Day); Wednesdays 17, 24, 31.
  assert.equal(lessons.length, 6)
  assert.deepEqual(lessons.filter((l) => !l.on).map((l) => l.date), ['2027-03-22', '2027-03-29'])
  const t = quoteTotals(lessons)
  assert.equal(t.lessonCount, 4)
  assert.equal(t.subtotal, 300 + 3 * 300)
})

test('unticking a date, or ticking a closed one back on', () => {
  const closed = closedDays({}, '2027-03-15', '2027-03-31')
  const lessons = quoteLessons({ from: '2027-03-15', to: '2027-03-31', slots, closed, skipped: ['1|2027-03-17'], included: ['0|2027-03-22'] })
  assert.deepEqual(lessons.filter((l) => l.on).map((l) => l.date), ['2027-03-15', '2027-03-22', '2027-03-24', '2027-03-31'])
  assert.deepEqual(slotSkipDates(lessons, 1), ['2027-03-17'])
  assert.deepEqual(slotRange(lessons, 0), { startDate: '2027-03-15', endDate: '2027-03-29' })
})

test('bursary comes off first, then the prepay discount', () => {
  const lessons = [{ on: true, amount: 1000, hours: 1 }, { on: true, amount: 1000, hours: 1 }]
  const t = quoteTotals(lessons, { bursaryPercent: 50, discountPercent: 10 })
  assert.equal(t.bursaryAmount, 1000)
  assert.equal(t.discountAmount, 100)
  assert.equal(t.total, 900)
  assert.deepEqual(planLines(2000, { bursaryPercent: 50, sponsor: 'Rotary', discountPercent: 10 }).map((l) => l.amount), [-1000, -100])
})

test('per-month breakdown and quote numbers', () => {
  const lessons = quoteLessons({ from: '2027-01-25', to: '2027-02-05', slots })
  assert.deepEqual(quoteMonths(lessons).map((m) => [m.month, m.count]), [[0, 2], [1, 2]])
  assert.equal(formatQuoteNumber(2027, 1), 'Q2701')
})

test('term presets', () => {
  const settings = { terms: [
    { name: 'Term 1', start: '2027-01-14', end: '2027-03-27' },
    { name: 'Term 2', start: '2027-04-07', end: '2027-06-25' },
    { name: 'Term 3', start: '2027-07-20', end: '2027-10-02' },
    { name: 'Term 4', start: '2027-10-12', end: '2027-12-08' }
  ] }
  const labels = periodPresets(settings).map((p) => p.label)
  assert.deepEqual(labels, ['Term 1', 'Term 2', 'Term 3', 'Term 4', 'Term 1 – Term 2', 'Full year 2027'])
})

test('a booking skips its skip dates', () => {
  const b = { startDate: '2027-03-01', endDate: '2027-03-31', repeat: 'weekly', daysOfWeek: [1], skipDates: ['2027-03-22'] }
  assert.equal(occursOnDate(b, '2027-03-15'), true)
  assert.equal(occursOnDate(b, '2027-03-22'), false)
})

// ---------- invoices for prepaid and bursary students ----------

const booking = { id: 'bk1', studentIds: ['st1'], type: 'individual', title: '', startTime: '15:00', endTime: '16:00', repeat: 'weekly', daysOfWeek: [1], startDate: '2027-01-01', endDate: '2027-12-31' }
const prepaid = { id: 'st1', firstName: 'Thandi', lastName: 'M', hourlyRate: 300, billingPlan: 'prepaid', prepaidFrom: '2027-01-01' }

test('a prepaid student is billed for booked lessons up front from the start of the month', () => {
  const inv = buildMonthlyInvoice(prepaid, [], [booking], 2027, 1)
  // February 2027 Mondays: 1, 8, 15, 22.
  assert.equal(inv.bookedCount, 4)
  assert.equal(inv.total, 1200)
  // Before they went prepaid, nothing changes.
  assert.equal(upfrontFrom({ ...prepaid, prepaidFrom: '2027-03-10' }, {}, 2027, 1), null)
  assert.equal(upfrontFrom({ ...prepaid, prepaidFrom: '2027-02-10' }, {}, 2027, 1), '2027-02-10')
  // Switched off by hand on that invoice.
  assert.equal(buildMonthlyInvoice(prepaid, [], [booking], 2027, 1, { upcomingFrom: null }).bookedCount, 0)
})

test('a bursary and prepay discount show as plan lines', () => {
  const st = { ...prepaid, bursary: { percent: 50, sponsor: 'Rotary' }, prepayDiscount: 10 }
  const inv = buildMonthlyInvoice(st, [], [booking], 2027, 1)
  assert.deepEqual(inv.planLines.map((l) => [l.kind, l.amount]), [['bursary', -600], ['prepayDiscount', -60]])
  assert.equal(inv.total, 540)
  assert.deepEqual(planSpec(st), { bursaryPercent: 50, sponsor: 'Rotary', discountPercent: 10 })
})

test('prepaid: lessons cancelled in advance are charged again up to the monthly minimum', () => {
  // February 2027 Mondays: 1, 8, 15, 22. Two cancelled leaves 2, below the minimum of 3.
  const saved = { removedBooked: ['bk1|2027-02-08', 'bk1|2027-02-15'] }
  const inv = buildMonthlyInvoice(prepaid, [], [booking], 2027, 1, saved)
  assert.equal(inv.bookedCount, 3)
  assert.equal(inv.total, 900)
  assert.deepEqual(inv.bookedLines.filter((b) => b.minimum).map((b) => b.date), ['2027-02-08'])
  // One cancelled leaves 3: nothing charged again.
  assert.equal(buildMonthlyInvoice(prepaid, [], [booking], 2027, 1, { removedBooked: ['bk1|2027-02-08'] }).total, 900)
  // The minimum can be switched off.
  assert.equal(buildMonthlyInvoice(prepaid, [], [booking], 2027, 1, saved, { minLessons: 0 }).total, 600)
})

test('negative amounts print with the minus in front', () => {
  // Separators follow the computer's locale, so only check the sign.
  assert.match(formatCurrency(-300), /^−R300[.,]00$/)
})

test('a student without a plan gets no plan lines', () => {
  const inv = buildMonthlyInvoice({ ...prepaid, billingPlan: 'monthly' }, [], [booking], 2027, 1)
  assert.equal(inv.planLines, null)
  assert.equal(inv.bookedCount, 0)
})

test('a locked invoice keeps the bursary percentage it was billed at', () => {
  const st = { ...prepaid, bursary: { percent: 50 } }
  const sessions = [{ id: 's1', studentId: 'st1', date: '2027-02-01', rate: 300, durationHours: 1, bookingId: 'bk1' }]
  const existing = { ...buildMonthlyInvoice(st, sessions, [booking], 2027, 1), id: 'i1', status: 'paid' }
  const later = buildMonthlyInvoice({ ...st, bursary: { percent: 100 } }, sessions, [booking], 2027, 1, existing)
  const locked = lockedInvoice(existing, later, sessions, [booking])
  assert.equal(locked.total, existing.total)
})

// ---------- paying in advance ----------

test('a whole term paid on one invoice becomes credit for the next ones', () => {
  const jan = { ...buildMonthlyInvoice(prepaid, [], [booking], 2027, 0), id: 'jan' }
  const feb = { ...buildMonthlyInvoice(prepaid, [], [booking], 2027, 1), id: 'feb' }
  // The parent pays R3,000 for the term on January's invoice.
  const janPaid = { ...jan, ...paymentFields([{ date: '2027-01-02', method: 'EFT', amount: 3000 }], jan.total) }
  assert.equal(janPaid.status, 'paid')
  const credit = accountCredit([janPaid, feb], 'st1')
  assert.equal(credit, 3000 - jan.total)
  // February is paid from that credit.
  const febPaid = { ...feb, ...paymentFields([{ date: '2027-01-20', method: CREDIT_METHOD, amount: feb.total }], feb.total) }
  assert.equal(febPaid.status, 'paid')
  assert.equal(accountCredit([janPaid, febPaid], 'st1'), 3000 - jan.total - feb.total)
  // The statement shows the R3,000 once; the credit moved isn't a second payment.
  const st = buildStatement([janPaid, febPaid], { year: 2027, month: 0 }, { year: 2027, month: 1 })
  assert.equal(st.totalPayments, 3000)
  assert.equal(st.totalCharges, jan.total + feb.total)
})
