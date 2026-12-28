// After a new version is deployed, files from the old one are gone. A tab
// that was opened before then still asks for them (the PDF maker is loaded
// separately, the first time it's needed) and gets nothing back. This notices
// that, so the page can say "refresh" instead of failing quietly.

export const OUTDATED_EVENT = 'ledger:outdated'
let outdated = false

export const isOutdated = () => outdated

export function markOutdated() {
  if (outdated) return
  outdated = true
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OUTDATED_EVENT))
}

/** Did loading part of the app fail because this tab is from an older version? */
export const isMissingFileError = (err) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported|Unable to preload|MIME type/i.test(String(err?.message || err))

// Vite reports files it couldn't load here too.
if (typeof window !== 'undefined') window.addEventListener('vite:preloadError', markOutdated)

/** The PDF maker (html2pdf), loaded once; notices an out-of-date tab. */
export async function loadPdfMaker() {
  try {
    return (await import('html2pdf.js')).default
  } catch (err) {
    if (isMissingFileError(err)) markOutdated()
    throw err
  }
}

/** What to say when a PDF couldn't be made. */
export const pdfErrorMessage = (fallback = "The PDF couldn't be created. Please try again.") =>
  (outdated ? 'The Ledger was updated since this page was opened. Refresh the page (press F5) to make the PDF.' : fallback)
