import { formatCurrency, formatDate, monthLabel, DEFAULT_INVOICE_THANK_YOU } from '../../lib/helpers'
import { slotLabel, quoteMonths } from '../../lib/quotes'

// The quote a parent receives, laid out like InvoiceDocument. `quote` is a
// saved quote (or the editor's draft) with its `lessons` worked out.
// `copy="sponsor"` is the bursary sponsor's version: addressed to the
// company, asking for the bursary part only.
export default function QuoteDocument({ quote, settings, copy = 'parent' }) {
  const forSponsor = copy === 'sponsor' && quote.bursaryAmount > 0
  const sponsor = quote.sponsor || {}
  const billing = settings?.billing || {}
  const hasFrom = billing.businessName || billing.address || billing.contactEmail || billing.contactPhone
  const hasBanking = billing.bankName || billing.accountHolder || billing.accountNumber || billing.branchCode
  const thankYou = (billing.thankYouMessage ?? DEFAULT_INVOICE_THANK_YOU).trim()
  const lessons = quote.lessons || []
  const on = lessons.filter((l) => l.on)
  const months = quoteMonths(lessons)
  const closedOff = lessons.filter((l) => !l.on && l.closed)
  const parent = quote.accountable || {}

  // One row per weekly slot: how many lessons and what they come to.
  const slotRows = (quote.slots || []).map((slot, i) => {
    const mine = on.filter((l) => l.slot === i)
    return { slot, count: mine.length, hours: mine[0]?.hours || 0, amount: mine.reduce((s, l) => s + l.amount, 0) }
  }).filter((r) => r.count > 0)

  // Lesson dates grouped by month: "Jan: 13, 15, 20".
  const datesByMonth = months.map((m) => ({
    label: monthLabel(m.year, m.month),
    days: on.filter((l) => Number(l.date.slice(0, 4)) === m.year && Number(l.date.slice(5, 7)) - 1 === m.month)
      .map((l) => Number(l.date.slice(8, 10)))
  }))

  return (
    <>
      {settings?.logo && <img src={settings.logo} alt={billing.businessName || 'Company logo'} className="doc-logo" />}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>{forSponsor ? 'Bursary quote' : 'Quote'}</h2>
          <p className="muted">{formatDate(quote.from)} – {formatDate(quote.to)}</p>
        </div>
        <div style={{ textAlign: 'right' }}>
          {quote.number && <div>Quote no: <strong>{quote.number}</strong></div>}
          <div>Date: <strong>{formatDate(quote.date || new Date())}</strong></div>
          {quote.validUntil && <div>Valid until: <strong>{formatDate(quote.validUntil)}</strong></div>}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 18 }}>
        {hasFrom && (
          <div>
            <div className="muted">From</div>
            {billing.businessName && <strong>{billing.businessName}</strong>}
            {billing.address && <div className="muted">{billing.address}</div>}
            {billing.contactEmail && <div className="muted">{billing.contactEmail}</div>}
            {billing.contactPhone && <div className="muted">{billing.contactPhone}</div>}
          </div>
        )}
        <div style={{ textAlign: 'right', marginLeft: 'auto' }}>
          <div className="muted">Prepared for</div>
          {forSponsor ? (
            <>
              <strong>{sponsor.sponsor || quote.bursarySponsor || 'Bursary sponsor'}</strong>
              {sponsor.contactName && <div className="muted">Attn: {sponsor.contactName}</div>}
              {sponsor.address && <div className="muted" style={{ whiteSpace: 'pre-line' }}>{sponsor.address}</div>}
              {sponsor.email && <div className="muted">{sponsor.email}</div>}
              {sponsor.phone && <div className="muted">{sponsor.phone}</div>}
              {sponsor.reference && <div className="muted">Ref: {sponsor.reference}</div>}
            </>
          ) : (
            <>
              <strong>{parent.name} {parent.surname}</strong>
              <div className="muted">{parent.email}</div>
              <div className="muted">{parent.contact}</div>
            </>
          )}
          <div className="muted" style={{ marginTop: 8 }}>Student: <strong>{quote.studentName}</strong></div>
        </div>
      </div>

      <table className="ledger">
        <thead>
          <tr><th>Lessons</th><th>Hours</th><th>Rate / hr</th><th>Lessons</th><th>Amount</th></tr>
        </thead>
        <tbody>
          {slotRows.map((r, i) => (
            <tr key={i}>
              <td>{slotLabel(r.slot)}{r.slot.title ? <div className="muted">{r.slot.title}</div> : null}</td>
              <td>{r.hours}</td>
              <td>{formatCurrency(r.slot.rate)}</td>
              <td>{r.count}</td>
              <td>{formatCurrency(r.amount)}</td>
            </tr>
          ))}
          {slotRows.length === 0 && <tr><td colSpan={5} className="muted">No lessons in this period yet.</td></tr>}
        </tbody>
      </table>

      <div className="quote-totals">
        <div><span>{quote.lessonCount} lesson{quote.lessonCount === 1 ? '' : 's'}</span><span>{formatCurrency(quote.subtotal)}</span></div>
        {quote.bursaryAmount > 0 && (
          <div><span>Bursary ({quote.bursaryPercent}%){quote.bursarySponsor ? ` – ${quote.bursarySponsor}` : ''}</span><span>−{formatCurrency(quote.bursaryAmount)}</span></div>
        )}
        {quote.discountAmount > 0 && (
          <div><span>Prepay discount ({quote.discountPercent}%)</span><span>−{formatCurrency(quote.discountAmount)}</span></div>
        )}
        {forSponsor ? (
          <>
            <div className="quote-total"><span>Bursary amount ({quote.bursaryPercent}%)</span><span>{formatCurrency(quote.bursaryAmount)}</span></div>
            <div className="muted"><span>Paid by the parent</span><span>{formatCurrency(quote.total)}</span></div>
          </>
        ) : (
          <div className="quote-total"><span>Total to pay</span><span>{formatCurrency(quote.total)}</span></div>
        )}
      </div>

      {months.length > 1 && (
        <>
          <h4 style={{ margin: '18px 0 6px' }}>Per month</h4>
          <table className="ledger quote-months">
            <tbody>
              {months.map((m) => {
                const share = quote.subtotal > 0 ? m.amount / quote.subtotal : 0
                return (
                  <tr key={`${m.year}-${m.month}`}>
                    <td>{monthLabel(m.year, m.month)}</td>
                    <td>{m.count} lesson{m.count === 1 ? '' : 's'}</td>
                    <td style={{ textAlign: 'right' }}>{formatCurrency(Math.round((forSponsor ? quote.bursaryAmount : quote.total) * share * 100) / 100)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </>
      )}

      {datesByMonth.length > 0 && (
        <div className="quote-dates">
          <div className="muted" style={{ marginBottom: 4 }}>Lesson dates</div>
          {datesByMonth.map((m) => <div key={m.label}><strong>{m.label}:</strong> {m.days.join(', ')}</div>)}
          {closedOff.length > 0 && (
            <div className="muted" style={{ marginTop: 6 }}>
              No lessons on {[...new Map(closedOff.map((l) => [l.date, l])).values()].map((l) => `${formatDate(l.date, 'd MMM')} (${l.closed})`).join(', ')}.
            </div>
          )}
        </div>
      )}

      {quote.note && <p style={{ marginTop: 16, whiteSpace: 'pre-line' }}>{quote.note}</p>}
      <p className="quote-estimate">
        {quote.from?.slice(0, 7) === quote.to?.slice(0, 7)
          ? 'This quote is an estimate based on the lessons booked for the month. The month is invoiced for the lessons booked, and the amount paid in advance is used against that invoice.'
          : 'This quote is an estimate based on the lessons booked for these months. Each month is invoiced for the lessons booked that month, and any amount paid in advance is used against those invoices.'}
      </p>

      {hasBanking && (forSponsor ? quote.bursaryAmount : quote.total) > 0 && (
        <div className="panel" style={{ marginTop: 20, padding: 14 }}>
          <div className="muted" style={{ marginBottom: 6 }}>Payment details{quote.number ? ` (use ${quote.number} as the reference)` : ''}</div>
          {billing.bankName && <div>Bank: <strong>{billing.bankName}</strong></div>}
          {billing.accountHolder && <div>Account holder: <strong>{billing.accountHolder}</strong></div>}
          {billing.accountNumber && <div>Account number: <strong>{billing.accountNumber}</strong></div>}
          {billing.branchCode && <div>Branch code: <strong>{billing.branchCode}</strong></div>}
        </div>
      )}

      {thankYou && <p style={{ marginTop: 28, textAlign: 'center', fontStyle: 'italic', whiteSpace: 'pre-line' }}>{thankYou}</p>}
    </>
  )
}
