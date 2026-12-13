import React, { useState, useEffect, useCallback } from 'react';
import { useTheme } from '../theme.js';
import Icon from '../icons.js';
import Button from './primitives/Button.jsx';
import Avatar from './Avatar.jsx';
import UsageTab from './UsageTab.jsx';
import AppsTab from './AppsTab.jsx';
import ActivityTab from './ActivityTab.jsx';
import RulesTab from './RulesTab.jsx';
import AdvancedTab from './AdvancedTab.jsx';
import UsageReports from './UsageReports.jsx';
import Modal from './primitives/Modal.jsx';
import Input from './primitives/Input.jsx';
import GrantTimeModal from './GrantTimeModal.jsx';
import PauseModal from './PauseModal.jsx';

const TABS = [
  { key: 'usage', label: 'Usage', icon: 'ChartBar' },
  { key: 'apps', label: 'Apps', icon: 'SquaresFour' },
  { key: 'activity', label: 'Activity', icon: 'ListBullets' },
  { key: 'rules', label: 'Rules', icon: 'Shield' },
  { key: 'advanced', label: 'Advanced', icon: 'GearSix' },
];

const TAB_COMPONENTS = { usage: UsageTab, apps: AppsTab, activity: ActivityTab, rules: RulesTab };

export default function ChildDetail({ child, initialTab, onBack }) {
  const { colors, typography, spacing, radius } = useTheme();
  const [tab, setTab] = useState(initialTab || 'usage');
  // Listen for notification deep link events directly so we always switch tab,
  // even when the same tab value is requested consecutively (prop wouldn't change).
  useEffect(() => {
    const unsubAlerts = window.onBareEvent('navigate:child:alerts', (data) => {
      if (data?.tab) setTab(data.tab);
    });
    const unsubRequests = window.onBareEvent('navigate:child:requests', () => {
      setTab('activity');
    });
    return () => { unsubAlerts(); unsubRequests(); };
  }, []);
  const [showReports, setShowReports] = useState(() => !!window.__pearScreenshotShowReports);
  const [confirmLock, setConfirmLock] = useState(false);
  const [locked, setLocked] = useState(child.locked || false);
  const [lockMessage, setLockMessage] = useState('');
  // Proactive "grant bonus time" — hand out screen time with no child request.
  const [grantOpen, setGrantOpen] = useState(false);
  // Free-time / holiday pause — suspend all enforcement until pauseUntil.
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseUntil, setPauseUntil] = useState(child.pauseUntil || 0);
  const [leaveAt, setLeaveAt] = useState(child.leaveEffectiveAt || 0);
  const isPaused = pauseUntil && Date.now() < pauseUntil;

  function onLockButtonClick() {
    window.callBare('haptic:tap');
    if (locked) {
      applyLock(false);
    } else {
      setConfirmLock(true);
    }
  }

  async function applyLock(newLocked, message) {
    await window.callBare('policy:setLock', { childPublicKey: child.publicKey, locked: newLocked, lockMessage: message || '' });
    setLocked(newLocked);
    if (newLocked) setPauseUntil(0);
  }

  async function handleConfirmLock() {
    window.callBare('haptic:tap');
    setConfirmLock(false);
    await applyLock(true, lockMessage);
    setLockMessage('');
  }

  function openGrant() {
    window.callBare('haptic:tap');
    setGrantOpen(true);
  }

  function openPause() {
    window.callBare('haptic:tap');
    setPauseOpen(true);
  }

  // Android back gesture: close UsageReports sub-view
  const backHandler = useCallback(() => {
    if (showReports) {
      setShowReports(false);
      return true;
    }
    return false;
  }, [showReports]);

  useEffect(() => {
    window.__registerBackHandler?.(backHandler);
    return () => window.__unregisterBackHandler?.(backHandler);
  }, [backHandler]);

  if (showReports) {
    return <UsageReports childPublicKey={child.publicKey} onBack={() => setShowReports(false)} />;
  }

  const ActiveComponent = TAB_COMPONENTS[tab] || UsageTab;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', backgroundColor: colors.surface.base }}>
      {/* Top bar */}
      <div style={{
        display: 'flex', alignItems: 'center', gap: `${spacing.md}px`,
        padding: `${spacing.md}px ${spacing.base}px`,
        borderBottom: `1px solid ${colors.border}`,
        backgroundColor: colors.surface.card,
      }}>
        <button onClick={onBack} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: `${spacing.xs}px` }}>
          <Icon name="CaretLeft" size={20} color={colors.primary} />
        </button>
        <Avatar avatar={child.avatarThumb} name={child.displayName} size={32} />
        <span style={{
          width: '10px', height: '10px', borderRadius: '50%',
          backgroundColor: child.isOnline ? colors.success : colors.text.muted,
          flexShrink: 0,
        }} />
        <span style={{ ...typography.subheading, color: colors.text.primary, fontWeight: '600', flex: 1 }}>
          {child.displayName}
        </span>

        <button
          onClick={openPause}
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: `${spacing.xs}px` }}
          aria-label={isPaused ? 'Free time active' : 'Pause protection'}
        >
          <Icon name="SunDim" size={20} color={isPaused ? colors.secondary : colors.text.muted} weight={isPaused ? 'fill' : 'regular'} />
        </button>

        <button
          onClick={openGrant}
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: `${spacing.xs}px` }}
          aria-label="Grant bonus time"
        >
          <Icon name="Clock" size={20} color={colors.text.muted} />
        </button>

        <button
          onClick={onLockButtonClick}
          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: `${spacing.xs}px` }}
          aria-label={locked ? 'Unlock device' : 'Lock device'}
        >
          <Icon name={locked ? 'LockSimple' : 'LockSimpleOpen'} size={20} color={locked ? colors.error : colors.text.muted} />
        </button>

      </div>

      {/* The child asked to remove supervision. This is the one place the parent
          can say no, so it sits above the tabs rather than inside one. */}
      {leaveAt > Date.now() && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
          padding: `${spacing.md}px ${spacing.base}px`,
          backgroundColor: `${colors.error}22`,
          borderBottom: `1px solid ${colors.error}44`,
        }}>
          <Icon name="Warning" size={20} color={colors.error} />
          <div style={{ flex: 1 }}>
            <div style={{ ...typography.body, fontWeight: '600', color: colors.error }}>
              {child.displayName} asked to remove supervision
            </div>
            <div style={{ ...typography.caption, color: colors.text.secondary }}>
              Happens {new Date(leaveAt).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })} unless you stop it
            </div>
          </div>
          <Button
            variant="secondary"
            onClick={async () => {
              window.callBare('haptic:tap');
              await window.callBare('child:cancelLeave', { childPublicKey: child.publicKey }).catch(() => {});
              setLeaveAt(0);
            }}
          >
            Stop it
          </Button>
        </div>
      )}

      {/* Sub-tabs */}
      <div style={{
        display: 'flex', overflowX: 'auto', justifyContent: 'center',
        borderBottom: `1px solid ${colors.border}`,
        backgroundColor: colors.surface.card,
      }}>
        {TABS.map((t) => {
          const active = t.key === tab;
          return (
            <button
              key={t.key}
              data-tour-id={`child-tab-${t.key}`}
              onClick={() => { window.callBare('haptic:tap'); setTab(t.key); }}
              style={{
                flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: `${spacing.xs}px`,
                padding: `${spacing.sm + 2}px ${spacing.md + 2}px`,
                border: 'none', background: 'none', cursor: 'pointer',
                borderBottom: `2px solid ${active ? colors.primary : 'transparent'}`,
                ...typography.caption,
                color: active ? colors.primary : colors.text.muted,
                fontWeight: active ? '600' : '400',
                whiteSpace: 'nowrap',
              }}
            >
              <Icon name={t.icon} size={16} color={active ? colors.primary : colors.text.muted} weight={active ? 'fill' : 'regular'} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Content */}
      <div style={{ flex: 1, overflowY: 'auto', overflowX: 'hidden' }}>
        {tab === 'usage' ? (
          <UsageTab childPublicKey={child.publicKey} onShowReports={() => setShowReports(true)} />
        ) : tab === 'advanced' ? (
          <AdvancedTab child={child} onUnpair={onBack} />
        ) : (
          <ActiveComponent childPublicKey={child.publicKey} />
        )}
      </div>

      <Modal
        visible={confirmLock}
        onClose={() => { setConfirmLock(false); setLockMessage(''); }}
        title={`Lock ${child.displayName}'s device?`}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setConfirmLock(false); setLockMessage(''); }} style={{ flex: 1 }}>Cancel</Button>
          <Button variant="danger" icon="LockSimple" onClick={handleConfirmLock} style={{ flex: 1 }}>Lock</Button>
        </>}
      >
        <div style={{ textAlign: 'center', marginBottom: `${spacing.md}px` }}>
          This will immediately block all apps on {child.displayName}'s device until you unlock it.
        </div>
        <Input
          label="Message (optional)"
          placeholder="Shown to your child on the block screen"
          value={lockMessage}
          onChange={(e) => setLockMessage(e.target.value.slice(0, 280))}
          maxLength={280}
        />
      </Modal>

      <GrantTimeModal child={child} visible={grantOpen} onClose={() => setGrantOpen(false)} />

      <PauseModal
        child={child}
        pauseUntil={pauseUntil}
        visible={pauseOpen}
        onClose={() => setPauseOpen(false)}
        onChanged={setPauseUntil}
      />
    </div>
  );
}
