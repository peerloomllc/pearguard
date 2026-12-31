import { useEffect, useRef } from 'react'

// A window over the app: takes the focus so a screen reader announces it, keeps the
// Tab key inside, closes on Esc and Android's Back and gives the focus back.
// `box` is the window's own element and carries data-popup.
export function useWindowKeys (box, onClose) {
  const before = useRef(document.activeElement)
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const start = before.current
    if (!box.current.contains(document.activeElement)) box.current.focus({ preventScroll: true })
    const onKey = (e) => {
      if (!box.current || [...document.querySelectorAll('[data-popup]')].pop() !== box.current) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current() }
      if (e.key !== 'Tab') return
      const all = [...box.current.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea, select, a[href]')]
      const at = all.indexOf(document.activeElement)
      if (!all.length || (e.shiftKey ? at <= 0 : at === all.length - 1 || at < 0)) {
        e.preventDefault()
        ;(e.shiftKey ? all[all.length - 1] : all[0])?.focus()
      }
    }
    const onBack = () => { close.current(); return true }
    window.addEventListener('keydown', onKey, true)
    window.__registerBackHandler?.(onBack)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.__unregisterBackHandler?.(onBack)
      if (start?.isConnected && start !== document.body) start.focus({ preventScroll: true })
    }
  }, [])
}
