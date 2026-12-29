import React, { useState, useEffect, useRef } from 'react'
import { useTheme } from '../theme.js'
import Icon from '../icons.js'
import Avatar from './Avatar.jsx'
import AvatarPicker from './AvatarPicker.jsx'
import { pickPhoto } from './avatarUtils.js'
import Button from './primitives/Button.jsx'
import Collapsible from './primitives/Collapsible.jsx'
import ChildInviteCard from './ChildInviteCard.jsx'
import ParentPinModal from './ParentPinModal.jsx'
import { NO_ANSWER_TEXT, NO_ANSWER_TIMEOUT_MS } from './InviteLinkPrompt.jsx'
import { waitMessage, pinErrorMessage } from './pinMessages.js'

export default function Profile({ mode }) {
  const { colors, typography, spacing, radius } = useTheme()
  const [name, setName] = useState('')
  const [savedName, setSavedName] = useState('')
  const [avatar, setAvatar] = useState(null)
  const [showPicker, setShowPicker] = useState(false)
  const [saving, setSaving] = useState(false)
  const [photoLoading, setPhotoLoading] = useState(false)
  const [status, setStatus] = useState(null) // null | 'success' | 'error'
  const [pairState, setPairState] = useState('idle') // 'idle' | 'connecting' | 'success' | 'error'
  // Child-side "remove supervision": needs a parent's PIN and then waits a day,
  // during which the parent is told and can call it off. See
  // proposals/2026-09-03-child-initiated-leave.md.
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [leavePin, setLeavePin] = useState('')
  const [leaveError, setLeaveError] = useState(null)
  const [leaveState, setLeaveState] = useState(null) // null | { effectiveAt }
  const [leaveLockedFor, setLeaveLockedFor] = useState(0)
  const [pairError, setPairError] = useState(null)
  const [pairUiMode, setPairUiMode] = useState('initial') // 'initial' | 'methodPicker' | 'paste' | 'showQr'
  const [pasteUrl, setPasteUrl] = useState('')
  const [sharingLink, setSharingLink] = useState(false)
  const [childInvite, setChildInvite] = useState(null) // this device's own invite, while it is shown
  // Set while a paired parent's PIN is needed: { reason, run }. run(pin) tries again.
  const [pinRequest, setPinRequest] = useState(null)
  const [parents, setParents] = useState([]) // child mode: list of paired parents
  const [pairedBanner, setPairedBanner] = useState(null) // string message or null
  const [parentsOpen, setParentsOpen] = useState(true)
  const pairDoneRef = useRef(false) // true once peer:paired fires; prevents acceptInvite overriding state
  const pairTimeoutRef = useRef(null) // fallback timer if peer:paired never fires

  useEffect(() => {
    if (mode !== 'child') return
    window.callBare('leave:status')
      .then((st) => {
        if (st && st.scheduled) setLeaveState(st)
        if (st && st.lockedForMs > 0) setLeaveLockedFor(st.lockedForMs)
      })
      .catch(() => {})
  }, [mode])

  useEffect(() => {
    if (leaveLockedFor <= 0) return
    const timer = setTimeout(() => setLeaveLockedFor(0), leaveLockedFor)
    return () => clearTimeout(timer)
  }, [leaveLockedFor])

  useEffect(() => {
    window.callBare('identity:getName')
      .then(({ displayName, avatar: av }) => {
        const n = displayName || ''
        setName(n)
        setSavedName(n)
        if (av) setAvatar(av)
      })
      .catch(() => {})
  }, [])

  // Child mode: load existing paired parents and listen for new pairings
  useEffect(() => {
    if (mode !== 'child') return
    const refresh = () => window.callBare('children:list').then(setParents).catch(() => {})
    refresh()
    const unsubs = [
      window.onBareEvent('peer:paired', () => {
        pairDoneRef.current = true
        if (pairTimeoutRef.current) {
          clearTimeout(pairTimeoutRef.current)
          pairTimeoutRef.current = null
        }
        refresh()
        setPairState('idle')
        setPairedBanner('Successfully paired with parent!')
        setTimeout(() => setPairedBanner(null), 3000)
      }),
      window.onBareEvent('peer:connected', (data) => {
        if (!data?.remoteKey) return
        setParents((prev) => prev.map((p) =>
          p.noiseKey === data.remoteKey ? { ...p, isOnline: true } : p
        ))
        refresh()
      }),
      window.onBareEvent('peer:disconnected', (data) => {
        if (!data?.remoteKey) return
        setParents((prev) => prev.map((p) =>
          p.noiseKey === data.remoteKey ? { ...p, isOnline: false } : p
        ))
      }),
    ]
    return () => {
      unsubs.forEach((u) => u())
      if (pairTimeoutRef.current) {
        clearTimeout(pairTimeoutRef.current)
        pairTimeoutRef.current = null
      }
    }
  }, [mode])

  async function handleSave() {
    const trimmed = name.trim()
    if (!trimmed || trimmed === savedName) return
    setSaving(true)
    setStatus(null)
    try {
      await window.callBare('identity:setName', { name: trimmed })
      setSavedName(trimmed)
      setStatus('success')
      setTimeout(() => setStatus((s) => (s === 'success' ? null : s)), 2000)
    } catch {
      setStatus('error')
    } finally {
      setSaving(false)
    }
  }

  async function handleAvatarSave(newAvatar) {
    setShowPicker(false)
    try {
      await window.callBare('identity:setAvatar', { avatar: newAvatar })
      setAvatar(newAvatar)
    } catch {
      // silently fail
    }
  }

  async function handlePickPhoto() {
    setPhotoLoading(true)
    try {
      const av = await pickPhoto()
      if (av) {
        await window.callBare('identity:setAvatar', { avatar: av })
        setAvatar(av)
      }
    } catch { /* cancelled or error */ }
    setPhotoLoading(false)
  }

  async function handleRemovePhoto() {
    setPhotoLoading(true)
    try {
      await window.callBare('identity:setAvatar', { avatar: null })
      setAvatar(null)
    } catch { /* error */ }
    setPhotoLoading(false)
  }

  // After acceptInvite resolves, decide what UI state to land in.
  // - alreadyPaired: surface a banner and reset to idle (peer:paired won't fire).
  // - new pair: enter 'success' and arm a fallback that says so if peer:paired
  //   never arrives (network blip, parent offline, invite over).
  function settleAfterAcceptInvite(result) {
    if (result && result.alreadyPaired) {
      setPairState('idle')
      setPairedBanner('Already paired with this parent.')
      setTimeout(() => setPairedBanner((m) => (m === 'Already paired with this parent.' ? null : m)), 3000)
      return
    }
    if (!pairDoneRef.current) {
      setPairState('success')
      pairTimeoutRef.current = setTimeout(() => {
        pairTimeoutRef.current = null
        if (pairDoneRef.current) return
        setPairState('error')
        setPairError(NO_ANSWER_TEXT)
      }, NO_ANSWER_TIMEOUT_MS)
    }
  }

  // Calls a worklet method that adds a parent. When one is paired already it asks
  // for that parent's PIN and tries again. onDone gets the result once it is ok.
  async function withParentPin(method, args, onDone) {
    const run = async (pin) => {
      const result = await window.callBare(method, [...args, ...(pin ? [{ pin }] : [])])
      if (result && result.ok === false) return result
      setPinRequest(null)
      await onDone(result)
      return result
    }
    const first = await run()
    if (first && first.ok === false) {
      setPairState('idle')
      setPinRequest({ reason: first.reason, run })
    }
  }

  async function handlePair() {
    pairDoneRef.current = false
    setPairError(null)
    try {
      const url = await window.callBare('qr:scan')  // camera opens natively; wait for scan
      setPairState('connecting')                      // show connecting only after scan
      await withParentPin('acceptInvite', [url], settleAfterAcceptInvite)
    } catch (e) {
      if (e.message === 'cancelled') {
        setPairState('idle')
      } else {
        setPairState('error')
        setPairError(e.message)
      }
    }
  }

  async function handleShareLink() {
    if (sharingLink) return
    window.callBare('haptic:tap')
    setSharingLink(true)
    try {
      await withParentPin('child-invite:generate', [], async (invite) => {
        if (!invite?.inviteLink) return
        await window.callBare('share:text', {
          text: `Tap this link on the parent device to pair with PearGuard:\n\n${invite.inviteLink}`,
        })
      })
    } catch {
      // silently fail; user can retry
    } finally {
      setSharingLink(false)
    }
  }

  async function handleShowQr() {
    window.callBare('haptic:tap')
    setPairError(null)
    try {
      await withParentPin('child-invite:generate', [], (invite) => {
        setChildInvite(invite)
        setPairUiMode('showQr')
      })
    } catch {
      setPairState('error')
      setPairError('Failed to generate invite. Please try again.')
    }
  }

  async function handlePasteAndPair() {
    const url = pasteUrl.trim()
    if (!url) return
    pairDoneRef.current = false
    setPairError(null)
    setPairUiMode('initial')
    setPasteUrl('')
    setPairState('connecting')
    try {
      await withParentPin('acceptInvite', [url], settleAfterAcceptInvite)
    } catch (e) {
      setPairState('error')
      setPairError(e.message)
    }
  }

  const label = mode === 'parent' ? 'Parent Name' : 'Your Name'
  const placeholder = mode === 'parent' ? 'e.g. Mom' : 'e.g. Alex'

  const inputStyle = {
    padding: '10px',
    border: `1px solid ${colors.border}`,
    borderRadius: `${radius.md}px`,
    fontSize: '15px',
    marginTop: `${spacing.xs}px`,
    backgroundColor: colors.surface.input,
    color: colors.text.primary,
  }

  return (
    <div style={{ padding: `${spacing.base}px` }}>
      <h2 style={{ ...typography.heading, color: colors.text.primary, marginBottom: `${spacing.xl}px`, textAlign: 'center' }}>Profile</h2>

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: `${spacing.xl}px` }}>
        <Avatar avatar={avatar} name={savedName} size={80} onClick={() => setShowPicker(true)} />
        <div style={{ display: 'flex', gap: '8px', marginTop: `${spacing.sm}px` }}>
          <button
            onClick={() => { window.callBare('haptic:tap'); handlePickPhoto(); }}
            disabled={photoLoading}
            style={{ fontSize: '12px', padding: '5px 14px', borderRadius: `${radius.md}px`, border: `1px solid ${colors.border}`, background: 'transparent', color: colors.text.primary, cursor: photoLoading ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', gap: '5px', opacity: photoLoading ? 0.5 : 1 }}
          >
            <Icon name="ImageSquare" size={14} color={colors.text.primary} /> Photo
          </button>
          {avatar && avatar.type === 'custom' && (
            <button
              onClick={() => { window.callBare('haptic:tap'); handleRemovePhoto(); }}
              disabled={photoLoading}
              style={{ fontSize: '12px', padding: '5px 14px', borderRadius: `${radius.md}px`, border: '1px solid #D45F7A', background: 'transparent', color: '#D45F7A', cursor: photoLoading ? 'wait' : 'pointer', opacity: photoLoading ? 0.5 : 1 }}
            >
              Remove
            </button>
          )}
        </div>
      </div>

      {showPicker && (
        <AvatarPicker
          currentAvatar={avatar}
          name={savedName}
          onSave={handleAvatarSave}
          onCancel={() => setShowPicker(false)}
        />
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.sm}px` }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, fontSize: '14px', color: colors.text.secondary }}>
          {label}
          <input
            type="text"
            value={name}
            onChange={(e) => { setName(e.target.value); setStatus(null) }}
            onBlur={handleSave}
            placeholder={placeholder}
            style={inputStyle}
          />
        </label>

        {saving && <p style={{ color: colors.text.muted, fontSize: '13px', margin: 0 }}>Saving...</p>}
        {!saving && status === 'success' && <p style={{ color: colors.success, fontSize: '13px', margin: 0 }}>Saved.</p>}
        {status === 'error' && <p style={{ color: colors.error, fontSize: '13px', margin: 0 }}>Failed to save name.</p>}
      </div>

      {mode === 'child' && (
        <div style={{ marginTop: `${spacing.xl}px` }}>
          <Collapsible
            title="Paired Parents"
            icon="User"
            open={parentsOpen}
            onToggle={() => setParentsOpen((o) => !o)}
            maxHeight="600px"
            colors={colors}
            spacing={spacing}
            radius={radius}
          >
            {parents.length > 0 && (
              <div style={{ marginBottom: `${spacing.base}px` }}>
                {parents.map((p) => (
                  <div key={p.publicKey} style={{
                    display: 'flex', alignItems: 'center', gap: '10px',
                    padding: '10px 0', borderBottom: `1px solid ${colors.divider}`,
                  }}>
                    <Avatar avatar={p.avatarThumb} name={p.displayName || 'Parent'} size={32} />
                    <span style={{ width: '10px', height: '10px', borderRadius: '50%', flexShrink: 0, backgroundColor: p.isOnline ? colors.success : colors.border }} />
                    <span style={{ fontSize: '15px', fontWeight: '500', flex: 1, color: colors.text.primary }}>{p.displayName || 'Parent Device'}</span>
                    <span style={{ fontSize: '12px', color: colors.text.muted }}>{p.isOnline ? 'Connected' : 'Offline'}</span>
                  </div>
                ))}
              </div>
            )}

            {pairState === 'idle' && pairUiMode === 'initial' && (
              <div style={{ display: 'flex', justifyContent: 'center' }}>
                <Button onClick={() => { window.callBare('haptic:tap'); setPairUiMode('methodPicker'); }}>
                  {parents.length > 0 ? 'Pair Another Parent' : 'Pair to Parent'}
                </Button>
              </div>
            )}

            {pairState === 'idle' && pairUiMode === 'methodPicker' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.sm}px` }}>
                <div style={{ display: 'flex', gap: `${spacing.sm}px` }}>
                  <Button style={{ flex: 1 }} icon="QrCode" onClick={() => { window.callBare('haptic:tap'); setPairUiMode('initial'); handlePair(); }}>
                    Scan QR Code
                  </Button>
                  <Button style={{ flex: 1 }} icon="QrCode" onClick={handleShowQr}>
                    Show QR Code
                  </Button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: `${spacing.sm}px`, marginTop: `${spacing.xs}px` }}>
                  <button
                    onClick={handleShareLink}
                    disabled={sharingLink}
                    style={{ background: 'none', border: 'none', color: colors.primary, fontSize: '13px', cursor: sharingLink ? 'wait' : 'pointer', padding: 0, opacity: sharingLink ? 0.6 : 1 }}
                  >
                    {sharingLink ? 'Generating...' : 'Share Link'}
                  </button>
                  <span style={{ color: colors.text.muted, fontSize: '13px' }}>·</span>
                  <button
                    onClick={() => { window.callBare('haptic:tap'); setPairUiMode('paste'); }}
                    style={{ background: 'none', border: 'none', color: colors.primary, fontSize: '13px', cursor: 'pointer', padding: 0 }}
                  >
                    Paste Link
                  </button>
                </div>
                <button
                  onClick={() => setPairUiMode('initial')}
                  style={{ background: 'none', border: 'none', color: colors.text.secondary, fontSize: '13px', cursor: 'pointer', padding: 0, alignSelf: 'center' }}
                >
                  Cancel
                </button>
              </div>
            )}

            {pairState === 'idle' && pairUiMode === 'showQr' && (
              <ChildInviteCard
                invite={childInvite}
                onRenew={handleShowQr}
                onConnected={() => { setPairUiMode('initial') }}
                onDismiss={() => setPairUiMode('initial')}
              />
            )}

            {pairState === 'idle' && pairUiMode === 'paste' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.sm}px` }}>
                <input
                  type="text"
                  value={pasteUrl}
                  onChange={(e) => setPasteUrl(e.target.value)}
                  placeholder="pear://pearguard/join?..."
                  style={inputStyle}
                  autoFocus
                />
                <div style={{ display: 'flex', gap: `${spacing.sm}px` }}>
                  <Button style={{ flex: 1 }} variant="secondary" onClick={() => { setPairUiMode('methodPicker'); setPasteUrl(''); }}>Cancel</Button>
                  <Button style={{ flex: 1 }} onClick={() => { window.callBare('haptic:tap'); handlePasteAndPair(); }} disabled={!pasteUrl.trim()}>Pair</Button>
                </div>
              </div>
            )}

            {pairState === 'connecting' && (
              <p style={{ color: colors.text.muted, fontSize: '14px', textAlign: 'center' }}>Connecting to parent...</p>
            )}

            {pairState === 'success' && (
              <p style={{ color: colors.success, fontSize: '13px', margin: 0, textAlign: 'center' }}>Pairing in progress...</p>
            )}

            {pairState === 'error' && (
              <>
                <p style={{ color: colors.error, fontSize: '13px', margin: 0, textAlign: 'center' }}>{pairError}</p>
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: `${spacing.sm}px` }}>
                  <Button onClick={() => { window.callBare('haptic:tap'); setPairState('idle'); }}>
                    Try Again
                  </Button>
                </div>
              </>
            )}
          </Collapsible>

          <Collapsible
            title="Remove supervision"
            icon="SignOut"
            open={leaveOpen}
            onToggle={() => setLeaveOpen((o) => !o)}
            maxHeight="420px"
            colors={colors}
            spacing={spacing}
            radius={radius}
          >
            {leaveState ? (
              <div>
                <p style={{ fontSize: '13px', color: colors.text.secondary, marginTop: 0 }}>
                  This device will stop being supervised on{' '}
                  {new Date(leaveState.effectiveAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.
                  Your parent has been told and can stop it.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  value={leavePin}
                  onChange={(e) => { setLeavePin(e.target.value); setLeaveError(null) }}
                  placeholder="Parent PIN"
                  aria-label="Parent PIN to keep supervision"
                  style={{
                    width: '100%', padding: `${spacing.sm}px`, borderRadius: `${radius.md}px`,
                    border: `1px solid ${colors.border}`, backgroundColor: colors.surface.card,
                    color: colors.text.primary, marginBottom: `${spacing.sm}px`,
                  }}
                />
                <Button
                  variant="secondary"
                  style={{ width: '100%' }}
                  onClick={async () => {
                    window.callBare('haptic:tap')
                    const res = await window.callBare('leave:cancel', { pin: leavePin }).catch(() => ({ ok: false }))
                    if (res && res.ok) { setLeaveState(null); setLeavePin(''); setLeaveError(null) }
                    else setLeaveError(pinErrorMessage(res))
                  }}
                >
                  Keep supervision
                </Button>
              </div>
            ) : (
              <div>
                <p style={{ fontSize: '13px', color: colors.text.secondary, marginTop: 0 }}>
                  This is for when a parent's phone is lost for good and nobody can unpair this
                  device. It needs a parent's PIN, your parent is told straight away, and nothing
                  changes for a day so they can stop it.
                </p>
                <input
                  type="password"
                  inputMode="numeric"
                  value={leavePin}
                  onChange={(e) => { setLeavePin(e.target.value); setLeaveError(null) }}
                  placeholder="Parent PIN"
                  aria-label="Parent PIN to remove supervision"
                  style={{
                    width: '100%', padding: `${spacing.sm}px`, borderRadius: `${radius.md}px`,
                    border: `1px solid ${colors.border}`, backgroundColor: colors.surface.card,
                    color: colors.text.primary, marginBottom: `${spacing.sm}px`,
                  }}
                />
                <Button
                  variant="danger"
                  style={{ width: '100%' }}
                  disabled={!leavePin.trim() || leaveLockedFor > 0}
                  onClick={async () => {
                    window.callBare('haptic:tap')
                    const res = await window.callBare('leave:request', { pin: leavePin }).catch(() => ({ ok: false, reason: 'failed' }))
                    if (res && res.ok) { setLeaveState(res); setLeavePin(''); setLeaveError(null) }
                    else if (res && res.reason === 'no-pin') setLeaveError('No parent PIN is set on this device.')
                    else if (res && res.lockedForMs > 0) setLeaveError(waitMessage(res.lockedForMs))
                    else setLeaveError('That PIN is not right.')
                  }}
                >
                  Start removing supervision
                </Button>
              </div>
            )}
            {leaveLockedFor > 0 && !leaveError && (
              <p role="status" style={{ fontSize: '13px', color: colors.text.secondary, marginBottom: 0 }}>{waitMessage(leaveLockedFor)}</p>
            )}
            {leaveError && (
              <p role="alert" style={{ fontSize: '13px', color: colors.error, marginBottom: 0 }}>{leaveError}</p>
            )}
          </Collapsible>

          {pinRequest && (
            <ParentPinModal reason={pinRequest.reason} onSubmit={pinRequest.run} onClose={() => setPinRequest(null)} />
          )}

          {pairedBanner && (
            <div style={{
              backgroundColor: `${colors.success}22`,
              color: colors.success,
              border: `1px solid ${colors.success}44`,
              borderRadius: `${radius.md}px`,
              padding: `10px 14px`,
              marginTop: `${spacing.base}px`,
              fontSize: '14px',
              fontWeight: '500',
              textAlign: 'center',
            }}>
              {pairedBanner}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
