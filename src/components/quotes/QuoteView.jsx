import { useEffect, useRef, useState } from 'react'
import QuoteDocument from './QuoteDocument'
import { updateQuote, deleteQuoteAndLessons, putQuoteOnCalendar, newBookingId } from '../../lib/db'
import { deleteQuoteOps } from '../../lib/quoteCalendar'
import { formatCurrency, formatDate, whatsAppLink, whatsAppNumber, invoicePdfBlob, downloadBlob, nowStamp, todayISO } from '../../lib/helpers'
import { fillQuoteMessage, quoteFileName, quoteState, draftWithCalendar, followsCalendar } from '../../lib/quotes'
import { pdfErrorMessage } from '../../lib/appUpdate'

const canShareFiles = (file) =>
  navigator.maxTouchPoints > 0 && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })

// One quote: preview, send on WhatsApp (marks it Sent), download, and the
// next steps: accept (books the calendar), record a payment, or decline.
export default function QuoteView({ quote, settings, students = [], bookings = [], onClose, onEdit, onAccept, onPayments }) {
  const docRef = useRef(null)
  const [copy, setCopy] = useState('parent')
  const [pdf, setPdf] = useState(null)
  const [pdfError, setPdfError] = useState(false)
  const [note, setNote] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  // Deleting also takes the child's lessons on the quote's dates (from today) off the calendar, unless unticked.
  const [takeOff, setTakeOff] = useState(true)
  const [deleting, setDeleting] = useState(false)
  const hasSponsor = quote.bursaryAmount > 0

  const contentKey = JSON.stringify([quote, settings, copy])
  useEffect(() => {
    let cancelled = false
    setPdf(null)
    setPdfError(false)
    invoicePdfBlob(docRef.current)
      .then((blob) => { if (!cancelled) setPdf(blob) })
      .catch((err) => { console.error('The quote PDF could not be created:', err); if (!cancelled) setPdfError(true) })
    return () => { cancelled = true }
  }, [contentKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const forSponsor = copy === 'sponsor'
  const filename = forSponsor ? quoteFileName(quote).replace('Quote', 'Bursary quote') : quoteFileName(quote)
  const phone = forSponsor ? quote.sponsor?.phone : quote.accountable?.contact
  const markSent = () => { if (quote.status === 'draft') updateQuote(quote.id, { status: 'sent', sentAt: nowStamp() }) }

  const handleWhatsApp = async () => {
    const text = forSponsor
      ? `Good day${quote.sponsor?.contactName ? ` ${quote.sponsor.contactName}` : ''}, please find attached the bursary quote for ${quote.studentName} (${formatCurrency(quote.bursaryAmount)}).\n\n${settings?.billing?.businessName || ''}`.trim()
      : fillQuoteMessage(settings?.quotes?.whatsappMessage, quote, settings)
    const file = new File([pdf], filename, { type: 'application/pdf' })
    navigator.clipboard?.writeText(text).catch(() => {})
    if (canShareFiles(file)) {
      try {
        await navigator.share({ files: [file], text })
        markSent()
        setNote("If the message didn't come through with the PDF, it's copied: just paste it into the chat.")
      } catch (err) {
        if (err.name !== 'AbortError') setNote("Sharing didn't work on this device. Try Download PDF instead.")
      }
      return
    }
    downloadBlob(pdf, filename)
    window.open(whatsAppLink(phone, text), '_blank', 'noopener')
    markSent()
    setNote(whatsAppNumber(phone)
      ? 'The PDF has downloaded. Drag it into the WhatsApp chat that just opened, then press send.'
      : "The PDF has downloaded. There's no valid phone number, so choose the contact in WhatsApp, then attach the PDF.")
  }

  const paid = (quote.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0)

  // How many of the child's lessons on the quote's dates (from today) are on the calendar.
  const onCalendar = confirmDelete ? deleteQuoteOps(quote, bookings, todayISO(), () => 'x').count : 0
  const firstName = students.find((s) => s.id === quote.studentId)?.firstName || (quote.studentName || '').split(' ')[0] || 'the student'
  const removeQuote = async () => {
    setDeleting(true)
    try {
      const ops = takeOff && onCalendar > 0 ? deleteQuoteOps(quote, bookings, todayISO(), newBookingId).ops : []
      await deleteQuoteAndLessons(quote.id, ops)
      onClose()
    } catch (err) {
      setNote(`The quote couldn't be deleted (${err.code || err.message}). Please try again.`)
      setDeleting(false)
      setConfirmDelete(false)
    }
  }

  // Declined: the lessons come off the calendar; reopened: back on.
  const setStatus = async (next) => {
    await updateQuote(quote.id, { status: next })
    try {
      await putQuoteOnCalendar({ ...quote, status: next }, students.find((s) => s.id === quote.studentId), bookings)
    } catch (err) {
      console.error('Updating the calendar for this quote failed:', err)
      setNote(`The calendar couldn't be updated (${err.code || err.message}). Please try again.`)
    }
  }
  const status = quoteState(quote)

  // A draft edited or made by hand doesn't follow the calendar by itself:
  // offer to add the calendar lessons for its month that it doesn't have.
  const student = students.find((s) => s.id === quote.studentId)
  const fromCal = !followsCalendar(quote) ? draftWithCalendar(quote, student, bookings, settings) : null
  const [adding, setAdding] = useState(false)
  const addFromCalendar = async () => {
    if (!fromCal) return
    const { added, removed, calendarBase, ...fields } = fromCal // eslint-disable-line no-unused-vars
    setAdding(true)
    try {
      await updateQuote(quote.id, { ...fields, calendarSyncedAt: nowStamp() })
      setNote(`${added} lesson${added === 1 ? '' : 's'} from the calendar added.`)
    } catch (err) {
      setNote(`The lessons couldn't be added (${err.code || err.message}). Please try again.`)
    }
    setAdding(false)
  }

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="modal" style={{ maxWidth: 780 }}>
        <div className="modal-header no-print">
          <h3>Quote {quote.number} — {quote.studentName}</h3>
          <button className="modal-close" onClick={onClose}>&times;</button>
        </div>
        <div className="invoice-number-bar no-print quote-status-bar">
          <span className={`badge ${status.badge}`}><span className="badge-dot" />{status.label}</span>
          {quote.status === 'accepted' && quote.acceptedAt && <span className="muted">Accepted {formatDate(quote.acceptedAt.slice(0, 10))}</span>}
          {paid > 0 && <span className="muted">· {formatCurrency(paid)} paid up front</span>}
          {hasSponsor && (
            <div className="cal-toggle" role="group" aria-label="Which copy" style={{ marginLeft: 'auto' }}>
              <button type="button" className={copy === 'parent' ? 'active' : ''} onClick={() => setCopy('parent')}>Parent copy</button>
              <button type="button" className={copy === 'sponsor' ? 'active' : ''} onClick={() => setCopy('sponsor')}>Sponsor copy</button>
            </div>
          )}
        </div>
        {fromCal?.added > 0 && (
          <div className="no-print calendar-diff">
            <span>
              {fromCal.added} lesson{fromCal.added === 1 ? '' : 's'} on the calendar this month {fromCal.added === 1 ? "isn't" : "aren't"} on this quote yet.
            </span>
            <button type="button" className="btn btn-outline btn-sm" onClick={addFromCalendar} disabled={adding}>{adding ? 'Adding…' : 'Add them'}</button>
          </div>
        )}
        <div className="modal-body print-area">
          <div ref={docRef} style={{ background: '#fff' }}>
            <QuoteDocument quote={quote} settings={settings} copy={copy} />
          </div>
        </div>
        {(note || pdfError) && (
          <div className="no-print" style={{ padding: '0 20px' }}>
            <div className={`settings-message ${pdfError ? 'error' : 'ok'}`} style={{ margin: '0 0 12px' }}>
              {pdfError ? pdfErrorMessage("The PDF couldn't be created. Use Print instead.") : note}
            </div>
          </div>
        )}
        {confirmDelete ? (
          <div className="modal-footer no-print delete-confirm">
            <div style={{ marginRight: 'auto' }}>
              <div>Delete quote {quote.number}?</div>
              {onCalendar > 0 ? (
                <label className="checkbox-row" style={{ marginTop: 6 }}>
                  <input type="checkbox" checked={takeOff} onChange={(e) => setTakeOff(e.target.checked)} />
                  Also take {firstName}’s {onCalendar} lesson{onCalendar === 1 ? '' : 's'} {quote.from < todayISO() ? 'from today ' : ''}off the calendar
                </label>
              ) : (
                <div className="muted" style={{ fontSize: 13 }}>None of its lessons {quote.from < todayISO() ? 'from today ' : ''}are on the calendar.</div>
              )}
            </div>
            <button className="btn btn-outline" onClick={() => setConfirmDelete(false)}>Keep it</button>
            <button className="btn btn-danger" disabled={deleting} onClick={removeQuote}>{deleting ? 'Deleting…' : 'Delete'}</button>
          </div>
        ) : (
          <div className="modal-footer no-print quote-actions">
            {quote.status !== 'accepted' && <button className="btn btn-accent" onClick={onAccept}>Accept…</button>}
            {quote.status === 'accepted' && <button className="btn btn-outline" onClick={onPayments}>Payments</button>}
            <button className="btn btn-whatsapp" onClick={handleWhatsApp} disabled={!pdf}>{pdf || pdfError ? 'Send on WhatsApp' : 'Preparing PDF…'}</button>
            <button className="btn btn-outline" onClick={() => { downloadBlob(pdf, filename); markSent() }} disabled={!pdf}>Download PDF</button>
            <button className="btn btn-outline" onClick={onEdit}>Edit</button>
            <span className="quote-actions-more">
              {quote.status === 'sent' && <button type="button" className="btn-link" onClick={() => setStatus('declined')}>Mark declined</button>}
              {quote.status === 'declined' && <button type="button" className="btn-link" onClick={() => setStatus('sent')}>Reopen</button>}
              {paid === 0 && <button type="button" className="btn-link" style={{ color: 'var(--red)' }} onClick={() => setConfirmDelete(true)}>Delete</button>}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}
