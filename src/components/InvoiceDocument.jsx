import { formatCurrency, formatDate, monthLabel, invoiceDue, DEFAULT_INVOICE_THANK_YOU, invoicePayments, totalPaid, CREDIT_METHOD } from '../lib/helpers'
import { bursaryShare } from '../lib/quotes'

// The invoice itself, shared by InvoiceView (real invoices) and the live
// preview on the Settings page so the two never drift apart.
// `prepaidBalance` (prepaid students) is printed under the payments.
// `copy="sponsor"` with `sponsor` (the student's bursary details) is the
// bursary sponsor's invoice: the same lessons, asking for the bursary part.
export default function InvoiceDocument({ invoice, settings, prepaidBalance = null, copy = 'parent', sponsor = null }) {
  const forSponsor = copy === 'sponsor' && bursaryShare(invoice.planLines) > 0
  if (forSponsor) return <SponsorInvoice invoice={invoice} settings={settings} sponsor={sponsor || {}} />
  const billing = settings?.billing || {}
  const hasFrom = billing.businessName || billing.address || billing.contactEmail || billing.contactPhone
  const hasBanking = billing.bankName || billing.accountHolder || billing.accountNumber || billing.branchCode
  // Left blank in Settings means no closing line at all.
  const thankYou = (billing.thankYouMessage ?? DEFAULT_INVOICE_THANK_YOU).trim()
  const payments = [...invoicePayments(invoice)].sort((a, b) => a.date.localeCompare(b.date))
  const balance = Math.round((invoice.total - totalPaid(invoice)) * 100) / 100

  return (
    <>
      {settings?.logo && (
        <img src={settings.logo} alt={billing.businessName || 'Company logo'} className="doc-logo" />
      )}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Invoice</h2>
          <p className="muted">{monthLabel(invoice.year, invoice.month)}{invoice.prepaid ? ' · billed in advance' : ''}</p>
        </div>
        <div style={{ textAlign: 'right' }}>
          {invoice.invoiceNumber && <div>Invoice no: <strong>{invoice.invoiceNumber}</strong></div>}
          <div>Due date: <strong>{formatDate(invoiceDue(invoice, billing.dueDay))}</strong></div>
          {invoice.status === 'paid' && (
            <span className="badge badge-paid" style={{ marginTop: 6 }}><span className="badge-dot" /> Paid</span>
          )}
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
          <div className="muted">Billed to</div>
          <strong>{invoice.accountable?.name} {invoice.accountable?.surname}</strong>
          <div className="muted">{invoice.accountable?.email}</div>
          <div className="muted">{invoice.accountable?.contact}</div>
          <div className="muted" style={{ marginTop: 8 }}>Student: <strong>{invoice.studentName}</strong></div>
        </div>
      </div>

      <table className="ledger">
        <thead>
          <tr><th>Date</th><th>Session</th><th>Hours</th><th>Rate</th><th>Amount</th></tr>
        </thead>
        <tbody>
          {invoice.lineItems.map((li, i) => (
            <tr key={i}>
              <td>{formatDate(li.date)}</td>
              <td>{li.label}</td>
              <td>{li.durationHours}</td>
              <td>{formatCurrency(li.rate)}</td>
              <td>
                {li.notBilled
                  ? <span className="badge badge-paid"><span className="badge-dot" />Attended — not billed</span>
                  : formatCurrency(li.amount)}
              </td>
            </tr>
          ))}
          {(invoice.bookedLines || []).length > 0 && (
            <tr className="booked-heading">
              <td colSpan={5}>{invoice.prepaid ? 'Booked lessons this month, billed in advance' : 'Booked lessons, billed in advance'}</td>
            </tr>
          )}
          {(invoice.bookedLines || []).map((li, i) => (
            <tr key={`booked-${i}`} className={li.removed ? 'muted' : ''}>
              <td>{formatDate(li.date)}</td>
              <td>{li.label}</td>
              <td>{li.durationHours}</td>
              <td>{formatCurrency(li.rate)}</td>
              <td>
                {li.removed
                  ? <span className="badge badge-unpaid"><span className="badge-dot" />Cancelled — not billed</span>
                  : li.minimum
                    ? <>{formatCurrency(li.amount)}<div className="muted" style={{ fontSize: 11 }}>Cancelled, charged (monthly minimum)</div></>
                    : formatCurrency(li.amount)}
              </td>
            </tr>
          ))}
          {(invoice.missedSessions || []).map((li, i) => (
            <tr key={`missed-${i}`} className="muted">
              <td>{formatDate(li.date)}</td>
              <td>{li.label}</td>
              <td>{li.durationHours}</td>
              <td>{formatCurrency(li.rate)}</td>
              <td><span className="badge badge-unpaid"><span className="badge-dot" />Missed — not billed</span></td>
            </tr>
          ))}
          {(invoice.planLines || []).map((x, i) => (
            <tr key={`plan-${i}`}>
              <td />
              <td colSpan={3}>{x.label}</td>
              <td>{formatCurrency(x.amount)}</td>
            </tr>
          ))}
          {(invoice.extraLines || []).map((x, i) => (
            <tr key={`extra-${i}`}>
              <td />
              <td colSpan={3}>{x.label}</td>
              <td>{formatCurrency(x.amount)}</td>
            </tr>
          ))}
          {invoice.lineItems.length === 0 && (invoice.missedSessions || []).length === 0 && (invoice.bookedLines || []).length === 0 && (
            <tr><td colSpan={5} className="muted">No signed-in sessions recorded this month.</td></tr>
          )}
        </tbody>
      </table>

      <div style={{ textAlign: 'right', marginTop: 16, fontSize: 18 }}>
        <strong>Total: {formatCurrency(invoice.total)}</strong>
      </div>

      {payments.length > 0 && (
        <div style={{ textAlign: 'right', marginTop: 8 }}>
          {payments.map((p, i) => (
            <div key={i} className="muted">
              {p.auto
                ? 'Paid from prepayment'
                : p.method === CREDIT_METHOD
                ? `Credit from an earlier overpayment, applied ${formatDate(p.date)}`
                : `Paid ${formatDate(p.date)}${p.method ? ` via ${p.method}` : ''}${p.reference ? ` (ref: ${p.reference})` : ''}`}
              : −{formatCurrency(Number(p.amount) || 0)}
            </div>
          ))}
          <div style={{ marginTop: 6, fontSize: 16, color: balance > 0 ? 'var(--red)' : 'var(--accent)' }}>
            <strong>
              {balance > 0
                ? `Balance due: ${formatCurrency(balance)}`
                : balance < 0
                  ? `In credit: ${formatCurrency(-balance)} (carried to the next invoice)`
                  : 'Paid in full'}
            </strong>
          </div>
        </div>
      )}
      {prepaidBalance != null && (
        <div style={{ textAlign: 'right', marginTop: 4 }} className="muted">
          Prepaid balance remaining: <strong>{formatCurrency(prepaidBalance)}</strong>
        </div>
      )}

      {hasBanking && invoice.status !== 'paid' && (
        <div className="panel" style={{ marginTop: 20, padding: 14 }}>
          <div className="muted" style={{ marginBottom: 6 }}>Payment details</div>
          {billing.bankName && <div>Bank: <strong>{billing.bankName}</strong></div>}
          {billing.accountHolder && <div>Account holder: <strong>{billing.accountHolder}</strong></div>}
          {billing.accountNumber && <div>Account number: <strong>{billing.accountNumber}</strong></div>}
          {billing.branchCode && <div>Branch code: <strong>{billing.branchCode}</strong></div>}
        </div>
      )}

      {thankYou && (
        <p style={{ marginTop: 28, textAlign: 'center', fontStyle: 'italic', whiteSpace: 'pre-line' }}>{thankYou}</p>
      )}
    </>
  )
}

// The sponsor's invoice: the month's lessons, then the bursary part to pay.
function SponsorInvoice({ invoice, settings, sponsor }) {
  const billing = settings?.billing || {}
  const hasBanking = billing.bankName || billing.accountHolder || billing.accountNumber || billing.branchCode
  const lessons = [
    ...(invoice.lineItems || []).filter((li) => !li.notBilled && li.amount),
    ...(invoice.bookedLines || []).filter((b) => !b.removed && b.amount)
  ].sort((a, b) => a.date.localeCompare(b.date))
  const lessonsTotal = lessons.reduce((s, l) => s + l.amount, 0)
  const share = bursaryShare(invoice.planLines)
  const line = (invoice.planLines || []).find((l) => l.kind === 'bursary')
  return (
    <>
      {settings?.logo && <img src={settings.logo} alt={billing.businessName || 'Company logo'} className="doc-logo" />}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 }}>
        <div>
          <h2 style={{ marginBottom: 2 }}>Bursary invoice</h2>
          <p className="muted">{monthLabel(invoice.year, invoice.month)}</p>
        </div>
        <div style={{ textAlign: 'right' }}>
          {invoice.invoiceNumber && <div>Invoice no: <strong>{invoice.invoiceNumber}-B</strong></div>}
          <div>Due date: <strong>{formatDate(invoiceDue(invoice, billing.dueDay))}</strong></div>
        </div>
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 18 }}>
        <div>
          <div className="muted">From</div>
          {billing.businessName && <strong>{billing.businessName}</strong>}
          {billing.address && <div className="muted">{billing.address}</div>}
          {billing.contactEmail && <div className="muted">{billing.contactEmail}</div>}
          {billing.contactPhone && <div className="muted">{billing.contactPhone}</div>}
        </div>
        <div style={{ textAlign: 'right', marginLeft: 'auto' }}>
          <div className="muted">Billed to</div>
          <strong>{sponsor.sponsor || 'Bursary sponsor'}</strong>
          {sponsor.contactName && <div className="muted">Attn: {sponsor.contactName}</div>}
          {sponsor.address && <div className="muted" style={{ whiteSpace: 'pre-line' }}>{sponsor.address}</div>}
          {sponsor.email && <div className="muted">{sponsor.email}</div>}
          {sponsor.phone && <div className="muted">{sponsor.phone}</div>}
          {sponsor.reference && <div className="muted">Your ref: {sponsor.reference}</div>}
          <div className="muted" style={{ marginTop: 8 }}>Student: <strong>{invoice.studentName}</strong></div>
        </div>
      </div>
      <table className="ledger">
        <thead><tr><th>Date</th><th>Lesson</th><th>Hours</th><th>Amount</th></tr></thead>
        <tbody>
          {lessons.map((l, i) => (
            <tr key={i}><td>{formatDate(l.date)}</td><td>{l.label}</td><td>{l.durationHours}</td><td>{formatCurrency(l.amount)}</td></tr>
          ))}
          <tr><td /><td colSpan={2}><strong>Lessons this month</strong></td><td><strong>{formatCurrency(lessonsTotal)}</strong></td></tr>
        </tbody>
      </table>
      <div style={{ textAlign: 'right', marginTop: 16, fontSize: 18 }}>
        <strong>Bursary {line ? `(${line.percent}%)` : ''} due: {formatCurrency(share)}</strong>
      </div>
      {hasBanking && (
        <div className="panel" style={{ marginTop: 20, padding: 14 }}>
          <div className="muted" style={{ marginBottom: 6 }}>Payment details</div>
          {billing.bankName && <div>Bank: <strong>{billing.bankName}</strong></div>}
          {billing.accountHolder && <div>Account holder: <strong>{billing.accountHolder}</strong></div>}
          {billing.accountNumber && <div>Account number: <strong>{billing.accountNumber}</strong></div>}
          {billing.branchCode && <div>Branch code: <strong>{billing.branchCode}</strong></div>}
        </div>
      )}
    </>
  )
}
