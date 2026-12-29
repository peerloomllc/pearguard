import { useEffect, useRef } from 'react'

// Android's Back closes a pop-up while it is open.
export function useBackToClose (open, onClose) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const handler = () => { closeRef.current(); return true }
    window.__registerBackHandler?.(handler)
    return () => window.__unregisterBackHandler?.(handler)
  }, [open])
}
