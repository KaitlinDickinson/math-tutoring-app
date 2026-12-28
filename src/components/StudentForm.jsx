import { useState } from 'react'
import { format } from 'date-fns'
import { EMPTY_SPONSOR } from '../lib/quotes'

// Prepaid billing starts on the 1st of next month unless changed: the
// prepaid invoice is always for the month ahead.
const nextMonthStart = () => { const d = new Date(); return format(new Date(d.getFullYear(), d.getMonth() + 1, 1), 'yyyy-MM-dd') }

const empty = {
  firstName: '', lastName: '', studentContact: '', grade: '',
  accountable: { name: '', surname: '', contact: '', email: '' },
  paymentMethod: 'EFT',
  paymentTiming: 'onDay',
  hourlyRate: '',
  billingPlan: 'monthly',
  prepaidFrom: '',
  prepayDiscount: '',
  bursary: null
}

export default function StudentForm({ initial, defaultRate, onSubmit, onCancel }) {
  const [form, setForm] = useState(() => initial ? { ...empty, ...initial, accountable: { ...empty.accountable, ...initial.accountable } } : { ...empty, hourlyRate: defaultRate || '' })
  const [hasBursary, setHasBursary] = useState(Number(initial?.bursary?.percent) > 0)
  const [bursary, setBursary] = useState(() => ({ ...EMPTY_SPONSOR, percent: '', ...(initial?.bursary || {}) }))
  const setB = (k, v) => setBursary((b) => ({ ...b, [k]: v }))
  const prepaid = form.billingPlan === 'prepaid'

  const set = (path, value) => {
    setForm((f) => {
      if (path.startsWith('accountable.')) {
        const key = path.split('.')[1]
        return { ...f, accountable: { ...f.accountable, [key]: value } }
      }
      return { ...f, [path]: value }
    })
  }

  const submit = (e) => {
    e.preventDefault()
    const plan = prepaid
      ? { billingPlan: 'prepaid', prepaidFrom: form.prepaidFrom || nextMonthStart(), prepayDiscount: Number(form.prepayDiscount) || 0 }
      : { billingPlan: 'monthly' }
    const burs = hasBursary && Number(bursary.percent) > 0
      ? { ...Object.fromEntries(Object.keys(EMPTY_SPONSOR).map((k) => [k, (bursary[k] || '').trim()])), percent: Math.min(100, Number(bursary.percent)) }
      : null
    onSubmit({ ...form, ...plan, bursary: burs, hourlyRate: Number(form.hourlyRate) || 0, grade: form.grade === '' ? '' : Number(form.grade) })
  }

  return (
    <form onSubmit={submit}>
      <h3 style={{ marginBottom: 12 }}>Student details</h3>
      <div className="field-row">
        <div className="field">
          <label>First name</label>
          <input required value={form.firstName} onChange={(e) => set('firstName', e.target.value)} />
        </div>
        <div className="field">
          <label>Surname</label>
          <input required value={form.lastName} onChange={(e) => set('lastName', e.target.value)} />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Student contact number</label>
          <input required value={form.studentContact} onChange={(e) => set('studentContact', e.target.value)} />
        </div>
        <div className="field">
          <label>Grade</label>
          <input type="number" min="0" max="12" placeholder="e.g. 10" value={form.grade} onChange={(e) => set('grade', e.target.value)} />
          <span className="field-hint">Bumped up by one automatically each new year.</span>
        </div>
      </div>

      <h3 style={{ margin: '20px 0 12px' }}>Person accountable for account</h3>
      <div className="field-row">
        <div className="field">
          <label>Name</label>
          <input required value={form.accountable.name} onChange={(e) => set('accountable.name', e.target.value)} />
        </div>
        <div className="field">
          <label>Surname</label>
          <input required value={form.accountable.surname} onChange={(e) => set('accountable.surname', e.target.value)} />
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label>Contact number</label>
          <input required value={form.accountable.contact} onChange={(e) => set('accountable.contact', e.target.value)} />
        </div>
        <div className="field">
          <label>Email address <span className="muted">(optional)</span></label>
          <input type="email" value={form.accountable.email} onChange={(e) => set('accountable.email', e.target.value)} />
        </div>
      </div>

      <h3 style={{ margin: '20px 0 12px' }}>Billing</h3>
      <div className="field-row">
        <div className="field">
          <label>Payment method</label>
          <select value={form.paymentMethod} onChange={(e) => set('paymentMethod', e.target.value)}>
            <option value="EFT">EFT</option>
            <option value="Card">Card</option>
          </select>
        </div>
        <div className="field">
          <label>Hourly rate</label>
          <input required type="number" min="0" step="0.01" value={form.hourlyRate} onChange={(e) => set('hourlyRate', e.target.value)} />
        </div>
      </div>
      <div className="field">
        <label>Billing plan</label>
        <div className="pill-row" role="radiogroup" aria-label="Billing plan">
          <button type="button" role="radio" aria-checked={!prepaid} className={`pill ${!prepaid ? 'active' : ''}`} onClick={() => set('billingPlan', 'monthly')}>Monthly</button>
          <button type="button" role="radio" aria-checked={prepaid} className={`pill ${prepaid ? 'active' : ''}`} onClick={() => setForm((f) => ({ ...f, billingPlan: 'prepaid', prepaidFrom: f.prepaidFrom || nextMonthStart() }))}>Prepaid</button>
        </div>
        <span className="field-hint">
          {prepaid
            ? 'Each month is invoiced in advance for the booked lessons, due on the 1st. Money paid on a quote pays the invoices automatically.'
            : 'Invoiced from the lessons they sign in for.'}
        </span>
      </div>
      {prepaid ? (
        <div className="field-row">
          <div className="field">
            <label>Prepaid from</label>
            <input type="date" value={form.prepaidFrom} onChange={(e) => set('prepaidFrom', e.target.value)} />
          </div>
          <div className="field">
            <label>Discount <span className="muted">(optional)</span></label>
            <div className="input-suffix"><input type="number" min="0" max="100" placeholder="0" value={form.prepayDiscount} onChange={(e) => set('prepayDiscount', e.target.value)} /><span>%</span></div>
          </div>
        </div>
      ) : (
        <div className="field">
          <label>When do they pay?</label>
          <select value={form.paymentTiming} onChange={(e) => set('paymentTiming', e.target.value)}>
            <option value="onDay">Pay on the day</option>
            <option value="startOfMonth">Pay at the start of the month</option>
            <option value="endOfMonth">Pay at the end of the month</option>
          </select>
        </div>
      )}

      <label className="checkbox-row" style={{ margin: '6px 0 12px' }}>
        <input type="checkbox" checked={hasBursary} onChange={(e) => setHasBursary(e.target.checked)} />
        This student has a bursary
      </label>
      {hasBursary && (
        <div className="quote-sponsor">
          <div className="field-row">
            <div className="field" style={{ maxWidth: 140 }}>
              <label>Bursary covers</label>
              <div className="input-suffix"><input type="number" min="0" max="100" required value={bursary.percent} onChange={(e) => setB('percent', e.target.value)} /><span>%</span></div>
            </div>
            <div className="field"><label>Sponsor company</label><input value={bursary.sponsor} onChange={(e) => setB('sponsor', e.target.value)} /></div>
          </div>
          <div className="field-row">
            <div className="field"><label>Contact person</label><input value={bursary.contactName} onChange={(e) => setB('contactName', e.target.value)} /></div>
            <div className="field"><label>Their reference / order no.</label><input value={bursary.reference} onChange={(e) => setB('reference', e.target.value)} /></div>
          </div>
          <div className="field-row">
            <div className="field"><label>Email</label><input type="email" value={bursary.email} onChange={(e) => setB('email', e.target.value)} /></div>
            <div className="field"><label>Phone</label><input value={bursary.phone} onChange={(e) => setB('phone', e.target.value)} /></div>
          </div>
          <div className="field"><label>Address</label><textarea rows={2} value={bursary.address} onChange={(e) => setB('address', e.target.value)} /></div>
          <span className="field-hint">Taken off every invoice. The sponsor gets their own bursary invoice and quote.</span>
        </div>
      )}

      <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
        <button type="button" className="btn btn-outline" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn btn-accent">{initial ? 'Save changes' : 'Register student'}</button>
      </div>
    </form>
  )
}
