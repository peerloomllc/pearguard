import React, { useState, useEffect, useRef, useCallback } from 'react'
import { useTheme } from '../theme.js'
import { clock } from '../time.js'
import Button from './primitives/Button.jsx'
import { useErrorPopup } from './primitives/ErrorPopup.jsx'
import { t } from '../../i18n.js'

function statusBadge(status, colors) {
  switch (status) {
    case 'approved': return { label: t('Approved!'), color: colors.success }
    case 'denied':   return { label: t('Denied'),    color: colors.error }
    // Nobody answered inside the window. Saying so beats a "Pending..." that
    // would sit there forever, and the child can ask again now.
    case 'expired':  return { label: t('No answer'),  color: colors.text.muted }
    default:         return { label: t('Pending...'), color: colors.text.muted }
  }
}

// `embedded` drops the page heading and padding, for use inside the Home tab's
// requests sheet, which is where the decision notification lands.
export default function ChildRequests({ embedded = false } = {}) {
  const { colors, typography, spacing, radius } = useTheme()
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [clearing, setClearing] = useState(false)
  const [errorPopup, showError] = useErrorPopup()
  const mountedRef = useRef(true)
  const reqIdRef = useRef(0)

  const loadRequests = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoading(true)
    try {
      const res = await window.callBare('requests:list')
      if (!mountedRef.current || reqId !== reqIdRef.current) return
      const list = res?.requests || []
      // Newest first, so the answer a notification just announced is on top.
      setRequests(list.slice().sort((a, b) => (b.requestedAt || 0) - (a.requestedAt || 0)))
    } catch {
      // Leave existing list intact rather than hanging on Loading...
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) setLoading(false)
    }
  }, [])

  async function handleClearResolved() {
    setClearing(true)
    try {
      await window.callBare('requests:clear')
      await loadRequests()
    } catch {
      if (mountedRef.current) showError(undefined, t('Requests not cleared'))
    } finally {
      if (mountedRef.current) setClearing(false)
    }
  }

  useEffect(() => {
    mountedRef.current = true
    loadRequests()
    const unsubSubmit = window.onBareEvent('request:submitted', () => { loadRequests() })
    const unsubUpdated = window.onBareEvent('request:updated', () => { loadRequests() })
    return () => {
      mountedRef.current = false
      unsubSubmit()
      unsubUpdated()
    }
  }, [loadRequests])

  if (loading) {
    return (
      <div style={{ padding: `${spacing.xl}px`, color: colors.text.muted, ...typography.body }}>
        {t('Loading...')}
      </div>
    )
  }

  const hasResolved = requests.some((r) => r.status === 'approved' || r.status === 'denied' || r.status === 'expired')

  return (
    <div style={{ padding: embedded ? 0 : `${spacing.xl}px`, ...typography.body, color: colors.text.primary }}>
      <div style={{
        marginBottom: `${spacing.base}px`,
        display: 'flex', alignItems: 'center', justifyContent: embedded ? 'center' : 'space-between',
      }}>
        {!embedded && <h2 style={{ ...typography.display, color: colors.text.primary, margin: 0 }}>{t('My Requests')}</h2>}
        {hasResolved && (
          <Button variant="secondary" disabled={clearing} onClick={() => { window.callBare('haptic:tap'); handleClearResolved(); }}>
            {clearing ? t('Clearing...') : t('Clear resolved')}
          </Button>
        )}
      </div>

      {requests.length === 0 && (
        <p style={{ ...typography.body, color: colors.text.muted, ...(embedded && { textAlign: 'center' }) }}>{t('No requests yet.')}</p>
      )}

      {requests.map((req) => {
        const badge = statusBadge(req.status, colors)
        return (
          <div
            key={req.id}
            style={{
              padding: `${spacing.base}px`,
              marginBottom: `${spacing.md}px`,
              borderRadius: `${radius.md}px`,
              backgroundColor: colors.surface.card,
              border: `1px solid ${colors.border}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div>
              <div style={{ ...typography.body, fontWeight: '600', color: colors.text.primary }}>
                {req.packageName === 'general' ? t('More screen time') : (req.appName || req.packageName)}
              </div>
              <div style={{ ...typography.caption, color: colors.text.muted, marginTop: `${spacing.xs}px` }}>
                {clock(req.requestedAt)}
              </div>
              {req.status === 'denied' && req.denyNote && (
                <div style={{ ...typography.caption, color: colors.text.secondary, marginTop: `${spacing.xs}px`, fontStyle: 'italic' }}>
                  "{req.denyNote}"
                </div>
              )}
            </div>
            <div style={{ ...typography.caption, fontWeight: '700', color: badge.color }}>
              {badge.label}
            </div>
          </div>
        )
      })}
      {errorPopup}
    </div>
  )
}
