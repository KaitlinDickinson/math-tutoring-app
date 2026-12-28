import { useEffect, useRef, useState } from 'react'
import InvoiceDocument from './InvoiceDocument'
import { setInvoiceNumber, updateInvoice } from '../lib/db'
import {
  fillWhatsAppMessage, whatsAppLink, whatsAppNumber, invoiceFileName, invoicePdfBlob, downloadBlob, todayISO, upfrontFrom
} from '../lib/helpers'
import { bursaryShare, studentBursary } from '../lib/quotes'
import { pdfErrorMessage } from '../lib/appUpdate'

// Phones and tablets can attach the PDF straight into WhatsApp via the share
// sheet. Computers can't pass a file to WhatsApp, so there we download the
// PDF and open the chat with the message filled in.
const canShareFiles = (file) =>
  navigator.maxTouchPoints > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })

export default function InvoiceView({ invoice, student, prepaidBalance = null, settings, usedNumbers, onClose, onMarkPaid, onEdit }) {
  const docRef = useRef(null)
  const [copy, setCopy] = useState('parent')
  const hasSponsor = bursaryShare(invoice.planLines) > 0
  const forSponsor = hasSponsor && copy === 'sponsor'
  const sponsor = studentBursary(student)
  const [pdf, setPdf] = useState(null)
  const [pdfError, setPdfError] = useState(false)
  const [shareNote, setShareNote] = useState('')

  // Build the PDF as soon as the invoice opens. iPad Safari only allows the
  // share sheet straight after a tap, so it has to be ready before then.
  // Keyed on the content, not the objects: the invoice list hands us a fresh
  // copy whenever any invoice changes, which would restart the PDF each time.
  const contentKey = JSON.stringify([invoice, settings, copy, prepaidBalance])
  useEffect(() => {
    let cancelled = false
    setPdf(null)
    setPdfError(false)
    invoicePdfBlob(docRef.current)
      .then((blob) => { if (!cancelled) setPdf(blob) })
      .catch(() => { if (!cancelled) setPdfError(true) })
    return () => { cancelled = true }
  }, [contentKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const phone = forSponsor ? sponsor?.phone : invoice.accountable?.contact
  const filename = forSponsor ? invoiceFileName(invoice).replace('Invoice', 'Bursary invoice') : invoiceFileName(invoice)

  const handleWhatsApp = async () => {
    const text = forSponsor
      ? `Good day${sponsor?.contactName ? ` ${sponsor.contactName}` : ''}, please find attached the bursary invoice for ${invoice.studentName}.\n\n${settings?.billing?.businessName || ''}`.trim()
      : fillWhatsAppMessage(settings?.whatsappMessage, invoice, settings)
    const file = new File([pdf], filename, { type: 'application/pdf' })
    navigator.clipboard?.writeText(text).catch(() => {})

    if (canShareFiles(file)) {
      try {
        await navigator.share({ files: [file], text })
        setShareNote("If the message didn't come through with the PDF, it's copied: just paste it into the chat.")
      } catch (err) {
        if (err.name !== 'AbortError') setShareNote("Sharing didn't work on this device. Try Download PDF instead.")
      }
      return
    }

    downloadBlob(pdf, filename)
    window.open(whatsAppLink(phone, text), '_blank', 'noopener')
    setShareNote(
      whatsAppNumber(phone)
        ? 'The PDF has downloaded. Drag it into the WhatsApp chat that just opened, then press send.'
        : "The PDF has downloaded. There's no valid phone number on this invoice, so choose the contact in WhatsApp, then attach the PDF."
    )
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ maxWidth: 640 }}>
        <div className="modal-header no-print">
          <h3>Invoice — {invoice.studentName}</h3>
          <button className="modal-close" onClick={onClose}>&times;</button>
        </div>
        <InvoiceNumberBar invoice={invoice} student={student} usedNumbers={usedNumbers} />
        {hasSponsor && (
          <div className="invoice-number-bar no-print">
            <span className="muted">Bursary{sponsor?.sponsor ? ` from ${sponsor.sponsor}` : ''}</span>
            <div className="cal-toggle" role="group" aria-label="Which copy" style={{ marginLeft: 'auto' }}>
              <button type="button" className={copy === 'parent' ? 'active' : ''} onClick={() => setCopy('parent')}>Parent invoice</button>
              <button type="button" className={copy === 'sponsor' ? 'active' : ''} onClick={() => setCopy('sponsor')}>Sponsor invoice</button>
            </div>
          </div>
        )}
        <div className="modal-body print-area">
          <div ref={docRef} style={{ background: '#fff' }}>
            <InvoiceDocument invoice={invoice} settings={settings} prepaidBalance={prepaidBalance} copy={copy} sponsor={sponsor} />
          </div>
        </div>
        {(shareNote || pdfError) && (
          <div className="no-print" style={{ padding: '0 20px' }}>
            <div className={`settings-message ${pdfError ? 'error' : 'ok'}`} style={{ margin: '0 0 12px' }}>
              {pdfError ? pdfErrorMessage("The PDF couldn't be created. Use Print / Save as PDF instead.") : shareNote}
            </div>
          </div>
        )}
        <div className="modal-footer no-print">
          {invoice.status === 'paid'
            ? <button className="btn btn-outline" onClick={() => onMarkPaid(invoice)}>Payments</button>
            : <button className="btn btn-accent" onClick={() => onMarkPaid(invoice)}>{invoice.payments?.length ? 'Add payment' : 'Mark as paid'}</button>}
          <button className="btn btn-whatsapp" onClick={handleWhatsApp} disabled={!pdf}>
            {pdf || pdfError ? 'Send on WhatsApp' : 'Preparing PDF…'}
          </button>
          <button className="btn btn-outline" onClick={() => downloadBlob(pdf, filename)} disabled={!pdf}>Download PDF</button>
          <button className="btn btn-outline" onClick={() => window.print()}>Print</button>
          {onEdit && invoice.status !== 'paid' && <button className="btn btn-outline" onClick={onEdit}>Edit lessons</button>}
        </div>
      </div>
    </div>
  )
}

// Lets the tutor type in a number, e.g. to match invoices made by hand
// before the app numbered them. Numbers must be unique.
function InvoiceNumberBar({ invoice, student, usedNumbers }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const start = () => { setValue(invoice.invoiceNumber || ''); setError(''); setEditing(true) }
  // Unticking single lessons is done in the invoice editor.
  const upfrontOn = !!(student ? upfrontFrom(student, invoice, invoice.year, invoice.month) : invoice.upcomingFrom)
  const toggleUpcoming = (on) => {
    setError('')
    const monthStart = `${invoice.year}-${String(invoice.month + 1).padStart(2, '0')}-01`
    updateInvoice(invoice.id, { upcomingFrom: on ? (invoice.prepaid || student?.billingPlan === 'prepaid' ? monthStart : todayISO()) : null, removedBooked: [] })
      .catch((err) => setError(`Couldn't save: ${err.message}`))
  }
  const save = async (e) => {
    e.preventDefault()
    const number = value.trim()
    if (number && number !== invoice.invoiceNumber && usedNumbers?.has(number)) {
      setError(`${number} is already used by another invoice.`)
      return
    }
    setSaving(true)
    try {
      await setInvoiceNumber(invoice.id, number)
      setEditing(false)
    } catch (err) {
      setError(`Couldn't save: ${err.message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="invoice-number-bar no-print">
      {editing ? (
        <form onSubmit={save} className="invoice-number-form">
          <label htmlFor="inv-no">Invoice no.</label>
          <input id="inv-no" autoFocus value={value} onChange={(e) => { setValue(e.target.value); setError('') }} placeholder="e.g. 2601" />
          <button type="submit" className="btn btn-accent btn-sm" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditing(false)}>Cancel</button>
          {error && <span className="invoice-number-error">{error}</span>}
        </form>
      ) : (
        <>
          <span>Invoice no. <strong>{invoice.invoiceNumber || '—'}</strong></span>
          <button type="button" className="btn-link" onClick={start}>✎ {invoice.invoiceNumber ? 'Edit' : 'Add number'}</button>
          {invoice.status !== 'paid' && (
            <label className="checkbox-row invoice-upfront-toggle" title="Charge every lesson still on the calendar this month, whether or not they sign in">
              <input type="checkbox" checked={upfrontOn} onChange={(e) => toggleUpcoming(e.target.checked)} />
              Bill booked lessons to month end
            </label>
          )}
          {error && <span className="invoice-number-error">{error}</span>}
        </>
      )}
    </div>
  )
}
