import { useEffect, useState } from 'react'
import { saveSettings } from './db'

// Saved orders may miss columns added later, or name ones since removed.
const merge = (saved, defaults) => {
  const known = (saved || []).filter((k) => defaults.includes(k))
  return [...known, ...defaults.filter((k) => !known.includes(k))]
}

/**
 * Drag-and-drop column order for a table, saved in Settings under
 * `settingsKey` so it's the same on every computer. `saved` is what Settings
 * holds now. Returns the `order` (column keys), `thProps(key, className)`
 * to spread on each heading, and `reset` / `isDefault` for a reset link.
 */
export default function useColumnOrder(settingsKey, defaults, saved) {
  const [order, setOrder] = useState(() => merge(saved, defaults))
  const savedJSON = JSON.stringify(saved || null)
  useEffect(() => { setOrder(merge(saved, defaults)) }, [savedJSON]) // eslint-disable-line react-hooks/exhaustive-deps
  const [dragKey, setDragKey] = useState(null)
  const [overKey, setOverKey] = useState(null)

  const save = (next) => {
    setOrder(next)
    saveSettings({ [settingsKey]: next }).catch((err) => console.error('Saving the column order failed:', err))
  }

  const thProps = (key, className = '') => ({
    draggable: true,
    title: 'Drag to move this column',
    className: [className, 'draggable-th', dragKey === key ? 'dragging' : '', overKey === key && dragKey && dragKey !== key ? 'drag-over' : ''].filter(Boolean).join(' '),
    onDragStart: (e) => {
      setDragKey(key)
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', key)
    },
    onDragOver: (e) => {
      e.preventDefault()
      if (key !== overKey) setOverKey(key)
    },
    onDrop: (e) => {
      e.preventDefault()
      setOverKey(null)
      if (!dragKey || dragKey === key) { setDragKey(null); return }
      const next = [...order]
      next.splice(next.indexOf(dragKey), 1)
      next.splice(next.indexOf(key), 0, dragKey)
      save(next)
      setDragKey(null)
    },
    onDragEnd: () => { setDragKey(null); setOverKey(null) }
  })

  return { order, thProps, isDefault: order.join() === defaults.join(), reset: () => save(defaults) }
}
