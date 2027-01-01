import React, { useState, useEffect, useCallback } from 'react';
import { useTheme } from '../theme.js';
import { dayAndClock } from '../time.js';
import Icon from '../icons.js';
import Button from './primitives/Button.jsx';
import IconButton from './primitives/IconButton.jsx';
import Avatar from './Avatar.jsx';
import UsageTab from './UsageTab.jsx';
import AppsTab from './AppsTab.jsx';
import ActivityTab from './ActivityTab.jsx';
import RulesTab from './RulesTab.jsx';
import AdvancedTab from './AdvancedTab.jsx';
import UsageReports from './UsageReports.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Input from './primitives/Input.jsx';
import StatusDot from './primitives/StatusDot.jsx';
import GrantTimeModal from './GrantTimeModal.jsx';
import UnlockModal from './UnlockModal.jsx';
import PauseModal from './PauseModal.jsx';
import { t } from '../../i18n.js'

const TABS = [
  { key: 'usage', label: t('Usage'), icon: 'ChartBar' },
  { key: 'apps', label: t('Apps'), icon: 'SquaresFour' },
  { key: 'activity', label: t('Activity'), icon: 'ListBullets' },
  { key: 'rules', label: t('Rules'), icon: 'Shield' },
  { key: 'advanced', label: t('Advanced'), icon: 'GearSix' },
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
  const [confirmUnlock, setConfirmUnlock] = useState(false);
  const [locked, setLocked] = useState(child.locked || false);
  const [lockMessage, setLockMessage] = useState('');
  // Proactive "grant bonus time" — hand out screen time with no child request.
  const [grantOpen, setGrantOpen] = useState(false);
  // Free-time / holiday pause — suspend all enforcement until pauseUntil.
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseUntil, setPauseUntil] = useState(child.pauseUntil || 0);
  const [leaveAt, setLeaveAt] = useState(child.leaveEffectiveAt || 0);
  const [errorPopup, showError] = useErrorPopup();
  const isPaused = pauseUntil && Date.now() < pauseUntil;

  function onLockButtonClick() {
    window.callBare('haptic:tap');
    if (locked) setConfirmUnlock(true);
    else setConfirmLock(true);
  }

  async function applyLock(newLocked, message) {
    try {
      await window.callBare('policy:setLock', { childPublicKey: child.publicKey, locked: newLocked, lockMessage: message || '' });
    } catch (e) {
      console.error('set lock failed:', e);
      showError();
      return;
    }
    if (!newLocked) setConfirmUnlock(false);
    else { setConfirmLock(false); setLockMessage(''); }
    setLocked(newLocked);
    if (newLocked) setPauseUntil(0);
  }

  async function handleConfirmLock(e) {
    if (e.detail > 1) return;
    window.callBare('haptic:tap');
    await applyLock(true, lockMessage);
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
        display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
        padding: `${spacing.xs}px`,
        borderBottom: `1px solid ${colors.border}`,
        backgroundColor: colors.surface.card,
      }}>
        <IconButton name="CaretLeft" label={t('Back')} color={colors.primary} onClick={onBack} style={{ marginRight: `-${spacing.sm}px` }} />
        <Avatar avatar={child.avatarThumb} name={child.displayName} size={32} />
        <StatusDot online={child.isOnline} />
        <span style={{
          ...typography.subheading, color: colors.text.primary, fontWeight: '600', flex: 1, minWidth: 0, overflowWrap: 'anywhere',
          display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: 3, overflow: 'hidden',
        }}>
          {child.displayName}
        </span>

        <IconButton
          name="SunDim"
          label={isPaused ? t('Free time active') : t('Pause protection')}
          color={isPaused ? colors.secondary : colors.text.secondary}
          weight={isPaused ? 'fill' : 'regular'}
          onClick={openPause}
        />
        <IconButton name="Clock" label={t('Bonus time')} color={colors.text.secondary} onClick={openGrant} />
        <IconButton
          name={locked ? 'LockSimple' : 'LockSimpleOpen'}
          label={locked ? t('Unlock device') : t('Lock device')}
          color={locked ? colors.error : colors.text.secondary}
          onClick={onLockButtonClick}
        />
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
            <div style={{ ...typography.body, fontWeight: '600', color: colors.text.primary }}>
              {t('{name} asked to remove supervision', { name: child.displayName })}
            </div>
            <div style={{ ...typography.caption, color: colors.text.secondary }}>
              {t('Happens {time} unless you stop it', { time: dayAndClock(leaveAt) })}
            </div>
          </div>
          <Button
            variant="secondary"
            style={{ backgroundColor: colors.surface.card }}
            onClick={async () => {
              window.callBare('haptic:tap');
              try {
                await window.callBare('child:cancelLeave', { childPublicKey: child.publicKey });
                setLeaveAt(0);
              } catch {
                showError();
              }
            }}
          >
            {t('Stop it')}
          </Button>
        </div>
      )}

      {/* Sub-tabs */}
      <div role="tablist" style={{
        display: 'flex', overflowX: 'auto',
        borderBottom: `1px solid ${colors.border}`,
        backgroundColor: colors.surface.card,
      }}>
        {TABS.map((item) => {
          const active = item.key === tab;
          return (
            <button
              key={item.key}
              role="tab"
              aria-selected={active}
              data-tour-id={`child-tab-${item.key}`}
              onClick={() => { window.callBare('haptic:tap'); setTab(item.key); }}
              style={{
                flex: '1 0 auto', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: `${spacing.xs}px`,
                padding: `${spacing.sm}px ${spacing.xs}px`, minWidth: '44px', minHeight: '44px',
                border: 'none', background: 'none', cursor: 'pointer',
                borderBottom: `2px solid ${active ? colors.primary : 'transparent'}`,
                ...typography.caption,
                color: active ? colors.primary : colors.text.muted,
                fontWeight: active ? '600' : '400',
                whiteSpace: 'nowrap',
              }}
            >
              <Icon name={item.icon} size={18} color={active ? colors.primary : colors.text.muted} weight={active ? 'fill' : 'regular'} />
              {item.label}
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
        title={t('Lock {name}\'s device?', { name: child.displayName })}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setConfirmLock(false); setLockMessage(''); }} style={{ flex: 1 }}>{t('Cancel')}</Button>
          <Button variant="danger" icon="LockSimple" onClick={handleConfirmLock} style={{ flex: 1 }}>{t('Lock')}</Button>
        </>}
      >
        <div style={{ textAlign: 'center', marginBottom: `${spacing.md}px` }}>
          {t('This will immediately block all apps on {name}\'s device until you unlock it.', { name: child.displayName })}
        </div>
        <Input
          label={t('Message (optional)')}
          placeholder={t('Shown to your child on the block screen')}
          value={lockMessage}
          onChange={(e) => setLockMessage(e.target.value.slice(0, 280))}
          maxLength={280}
        />
      </Modal>

      <UnlockModal
        child={child}
        visible={confirmUnlock}
        onClose={() => setConfirmUnlock(false)}
        onUnlock={() => applyLock(false)}
      />

      <GrantTimeModal child={child} visible={grantOpen} onClose={() => setGrantOpen(false)} />

      <PauseModal
        child={child}
        pauseUntil={pauseUntil}
        visible={pauseOpen}
        onClose={() => setPauseOpen(false)}
        onChanged={setPauseUntil}
      />
      {errorPopup}
    </div>
  );
}
