import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { TOUR_STEPS, TOUR_VERSION } from '../lib/tourSteps'

const SEEN_KEY = 'ledgerTourSeen'
export const tourSeen = () => { try { return localStorage.getItem(SEEN_KEY) === TOUR_VERSION } catch { return true } }
export const markTourSeen = () => { try { localStorage.setItem(SEEN_KEY, TOUR_VERSION) } catch { /* private mode */ } }

const PAD = 6 // space around the highlighted part
const GAP = 12 // between it and the pop-up
const POP_W = 360

// Finds the step's highlighted element once its page has drawn it, or gives
// up after a moment (the pop-up then sits in the middle of the screen).
function useTarget(step, pathname) {
  const [el, setEl] = useState(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    setEl(null)
    setReady(false)
    if (pathname !== step.path) return
    if (!step.target) { setReady(true); return }
    let tries = 0
    const find = () => {
      const found = [...document.querySelectorAll(`[data-tour="${step.target}"]`)].find((e) => e.offsetParent !== null || e.getClientRects().length)
      if (found) {
        found.scrollIntoView({ block: 'center', behavior: 'smooth' })
        setTimeout(() => { setEl(found); setReady(true) }, 350)
        return
      }
      if (++tries > 25) { setReady(true); return }
      timer = setTimeout(find, 120)
    }
    let timer = setTimeout(find, 150)
    return () => clearTimeout(timer)
  }, [step, pathname])
  return { el, ready }
}

// The guided tour: dims the page, lights up one part of it, and explains it
// in a pop-up with Back / Next. Moves between pages by itself.
export default function Tour({ onClose }) {
  const [index, setIndex] = useState(0)
  const step = TOUR_STEPS[index]
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { el, ready } = useTarget(step, pathname)
  const [rect, setRect] = useState(null)
  const popRef = useRef(null)
  const nextRef = useRef(null)
  const last = index === TOUR_STEPS.length - 1

  useEffect(() => { if (pathname !== step.path) navigate(step.path) }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the highlight on the element as the page scrolls or resizes.
  useLayoutEffect(() => {
    if (!el) { setRect(null); return }
    const update = () => setRect(el.getBoundingClientRect())
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [el])

  const finish = useCallback(() => { markTourSeen(); onClose() }, [onClose])
  const go = useCallback((d) => {
    if (d > 0 && last) { finish(); return }
    setIndex((i) => Math.min(TOUR_STEPS.length - 1, Math.max(0, i + d)))
  }, [last, finish])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') finish()
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, finish])

  useEffect(() => { if (ready) nextRef.current?.focus({ preventScroll: true }) }, [ready, index])

  // Pop-up beside the highlight: to the right of anything in the menu,
  // otherwise below it (or above if there's no room), kept on screen.
  const vw = window.innerWidth
  const vh = window.innerHeight
  const narrow = vw < 640
  let popStyle = { width: Math.min(POP_W, vw - 24) }
  if (rect && !narrow) {
    const popH = popRef.current?.offsetHeight || 220
    const w = popStyle.width
    if (rect.right + GAP + w < vw && rect.left < 240) {
      popStyle = { ...popStyle, left: rect.right + PAD + GAP, top: Math.min(Math.max(12, rect.top - 8), vh - popH - 12) }
    } else {
      const below = rect.bottom + PAD + GAP
      const top = below + popH < vh ? below : Math.max(12, rect.top - PAD - GAP - popH)
      const left = Math.min(Math.max(12, rect.left + rect.width / 2 - w / 2), vw - w - 12)
      popStyle = { ...popStyle, left, top }
    }
  } else if (!narrow) {
    const popH = popRef.current?.offsetHeight || 220
    popStyle = { ...popStyle, left: (vw - popStyle.width) / 2, top: Math.max(12, (vh - popH) / 2) }
  }

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-labelledby="tour-title">
      {rect ? (
        <div
          className="tour-spot"
          style={{ left: rect.left - PAD, top: rect.top - PAD, width: rect.width + PAD * 2, height: rect.height + PAD * 2 }}
        />
      ) : <div className="tour-dim" />}
      {ready && (
        <div ref={popRef} className={`tour-pop ${narrow ? 'tour-pop-sheet' : ''}`} style={popStyle}>
          <div className="tour-count">{index + 1} of {TOUR_STEPS.length}</div>
          <h3 id="tour-title">{step.title}</h3>
          <p>{step.body}</p>
          <div className="tour-actions">
            <button type="button" className="btn-link" onClick={finish}>{last ? 'Close' : 'Skip tour'}</button>
            <span style={{ flex: 1 }} />
            {index > 0 && <button type="button" className="btn btn-outline btn-sm" onClick={() => go(-1)}>Back</button>}
            <button ref={nextRef} type="button" className="btn btn-accent btn-sm" onClick={() => go(1)}>
              {last ? 'Finish' : index === 0 ? 'Show me' : 'Next'}
            </button>
          </div>
          <div className="tour-dots" aria-hidden="true">
            {TOUR_STEPS.map((_, i) => <span key={i} className={i === index ? 'on' : ''} />)}
          </div>
        </div>
      )}
    </div>
  )
}

/** The one-time "take a tour?" card shown after the update, bottom right. */
export function TourInvite({ onStart, onDismiss }) {
  return (
    <div className="tour-invite" role="dialog" aria-labelledby="tour-invite-title">
      <strong id="tour-invite-title">New for 2027: quotes, prepaid billing and bursaries</strong>
      <p>Take a two-minute tour of what's changed?</p>
      <div className="tour-actions">
        <button type="button" className="btn-link" onClick={onDismiss}>Not now</button>
        <span style={{ flex: 1 }} />
        <button type="button" className="btn btn-accent btn-sm" onClick={onStart}>Take the tour</button>
      </div>
    </div>
  )
}
