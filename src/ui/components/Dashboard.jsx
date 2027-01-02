import React, { useState, useEffect, useCallback, forwardRef, useImperativeHandle, useRef } from 'react';
import { useTheme } from '../theme.js';
import { clock } from '../time.js';
import Icon from '../icons.js';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Button from './primitives/Button.jsx';
import Input from './primitives/Input.jsx';
import Chip from './primitives/Chip.jsx';
import ChildCard from './ChildCard.jsx';
import ChildDetail from './ChildDetail.jsx';
import PauseModal from './PauseModal.jsx';
import GrantTimeModal from './GrantTimeModal.jsx';
import UnlockModal from './UnlockModal.jsx';
import InviteCard from './InviteCard.jsx';
import { useLocalDate } from '../useLocalDate.js';
import { t } from '../../i18n.js'

export default forwardRef(function Dashboard(_props, ref) {
  const { colors, typography, spacing } = useTheme();
  const [children, setChildren] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedChild, setSelectedChild] = useState(null);
  const [selectedTab, setSelectedTab] = useState(null);
  const [inviteActive, setInviteActive] = useState(false);
  const [lockTarget, setLockTarget] = useState(null);
  const [lockMessage, setLockMessage] = useState('');
  // null means "until I unlock", which is how the lock has always worked and
  // stays the default. A number is minutes.
  const [lockMinutes, setLockMinutes] = useState(null);
  const [grantTarget, setGrantTarget] = useState(null);
  const [unlockTarget, setUnlockTarget] = useState(null);
  const childrenRef = useRef(children);
  childrenRef.current = children;
  const localDate = useLocalDate();

  function loadChildren() {
    window.callBare('children:list')
      .then((list) => {
        setChildren((prev) => (list || []).map((c) => ({
          // Only heartbeats carry it, so the list would blank it until the next one.
          screenTime: prev.find((p) => p.publicKey === c.publicKey)?.screenTime,
          ...c,
          bypassAlerts: c.bypassAlerts || 0,
          pendingApprovals: c.pendingApprovals || 0,
          pendingTimeRequests: c.pendingTimeRequests || 0,
          todayScreenTimeSeconds: c.todayScreenTimeSeconds || 0,
          currentApp: c.currentApp || null,
          locked: c.locked || false,
        })));
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }

  // Mount plus midnight rollover: zero cached "today" values optimistically,
  // then re-fetch from bare (which date-gates the stored snapshot server-side
  // so stale reports come back with todayScreenTimeSeconds=0).
  useEffect(() => {
    setChildren((prev) => prev.map((c) => ({ ...c, todayScreenTimeSeconds: 0 })));
    loadChildren();
  }, [localDate]);

  // Handle notification deep link navigation from window global (set by RN shell)
  useEffect(() => {
    if (children.length === 0) return;
    const nav = window.__pendingAlertsNav;
    if (nav?.childPublicKey) {
      window.__pendingAlertsNav = null;
      const child = children.find((c) => c.publicKey === nav.childPublicKey);
      if (child) {
        setSelectedChild(child);
        setSelectedTab(nav.tab || 'activity');
      }
    }
  }, [children]);

  // Screenshot mode: activate invite card on empty dashboard
  useEffect(() => {
    if (window.__pearScreenshotInvite) setInviteActive(true);
  }, []);

  useEffect(() => {
    if (children.length === 0) return;
    const ss = window.__pearScreenshotOpenChild;
    if (ss?.publicKey) {
      const child = children.find((c) => c.publicKey === ss.publicKey);
      if (child) {
        setSelectedChild(child);
        setSelectedTab(ss.tab || 'activity');
      }
    }
  }, [children]);

  // Handle notification deep link navigation from live events
  useEffect(() => {
    function handleNav(data) {
      const key = data?.childPublicKey;
      if (!key) return;
      const child = childrenRef.current.find((c) => c.publicKey === key);
      if (child) {
        setSelectedChild(child);
        setSelectedTab(data.tab || 'activity');
      } else {
        // Children not loaded yet (cold start) - store for retry in [children] effect
        window.__pendingAlertsNav = { childPublicKey: key, tab: data.tab || 'activity' };
      }
    }
    const unsub1 = window.onBareEvent('navigate:child:alerts', handleNav);
    const unsub2 = window.onBareEvent('navigate:child:requests', handleNav);
    return () => { unsub1(); unsub2(); };
  }, []);

  useEffect(() => {
    const unsubs = [
      window.onBareEvent('usage:report', (data) => {
        setChildren((prev) => prev.map((c) =>
          c.publicKey === data.childPublicKey
            ? { ...c, todayScreenTimeSeconds: data.todayScreenTimeSeconds, currentApp: data.currentApp, currentAppPackage: data.currentAppPackage, currentAppIcon: data.currentAppIcon }
            : c
        ));
      }),
      window.onBareEvent('heartbeat:received', (data) => {
        setChildren((prev) => prev.map((c) => {
          if (c.publicKey !== data.childPublicKey) return c;
          const next = { ...c, isOnline: true };
          if (data.currentApp != null) next.currentApp = data.currentApp;
          if (data.currentAppPackage != null) next.currentAppPackage = data.currentAppPackage;
          if (data.currentAppIcon != null) next.currentAppIcon = data.currentAppIcon;
          if (typeof data.todayScreenTimeSeconds === 'number') next.todayScreenTimeSeconds = data.todayScreenTimeSeconds;
          if (data.screenTime) next.screenTime = data.screenTime;
          if (data.protection) next.protection = data.protection;
          return next;
        }));
      }),
      // The worklet counts these, so the badges survive a reload.
      ...['time:request:received', 'request:updated', 'alert:bypass', 'alert:pin_failure', 'alert:parent_added']
        .map((event) => window.onBareEvent(event, loadChildren)),
      window.onBareEvent('child:connected', (data) => {
        // Add child directly from event data so the card appears immediately.
        // children:list (createReadStream) may not find the record immediately after
        // a brokered co-parent pairing, so we inject from event data and skip loadChildren.
        if (data && data.publicKey) {
          setChildren((prev) => {
            const exists = prev.some((c) => c.publicKey === data.publicKey);
            if (exists) return prev;
            return [...prev, {
              ...data,
              bypassAlerts: 0, pendingApprovals: 0, pendingTimeRequests: 0,
              todayScreenTimeSeconds: 0, currentApp: null, locked: false, isOnline: true,
            }];
          });
        } else {
          loadChildren();
        }
        setInviteActive(false);
              }),
      window.onBareEvent('child:unpaired', (data) => {
        setChildren((prev) => prev.filter((c) => c.publicKey !== data.childPublicKey));
      }),
      window.onBareEvent('peer:connected', (data) => {
        if (!data?.remoteKey) return;
        setChildren((prev) => prev.map((c) =>
          c.noiseKey === data.remoteKey ? { ...c, isOnline: true } : c
        ));
        loadChildren();
      }),
      window.onBareEvent('peer:disconnected', (data) => {
        if (!data?.remoteKey) return;
        setChildren((prev) => prev.map((c) =>
          c.noiseKey === data.remoteKey ? { ...c, isOnline: false, lastSeen: Date.now() } : c
        ));
      }),
    ];
    return () => unsubs.forEach((u) => u());
  }, []);

  const navigateToChild = useCallback((publicKey, tab) => {
    const child = children.find((c) => c.publicKey === publicKey);
    if (child) {
      setSelectedChild(child);
      if (tab) setSelectedTab(tab);
    }
  }, [children]);

  useImperativeHandle(ref, () => ({
    navigateToChild,
  }));

  // "Lock all" reuses the single-child lock dialog with this stand-in target.
  // Each child still gets its own policy:setLock, which the worklet serialises
  // per child, so nothing new crosses the wire.
  const ALL = { all: true, displayName: t('every child') };
  const allLocked = children.length > 0 && children.every((c) => c.locked);
  const allPaused = children.length > 0 && children.every((c) => c.pauseUntil && Date.now() < c.pauseUntil);
  const [pauseAllOpen, setPauseAllOpen] = useState(false);
  const [errorPopup, showError] = useErrorPopup();

  function handleLockAll() {
    window.callBare('haptic:tap');
    if (allLocked) setUnlockTarget(ALL);
    else setLockTarget(ALL);
  }

  function handleLockToggle(child) {
    window.callBare('haptic:tap');
    if (child.locked) setUnlockTarget(child);
    else setLockTarget(child);
  }

  // Resolves to false when a device was not reached; the question stays open.
  async function setLock(keys, args) {
    try {
      await Promise.all(keys.map((k) => window.callBare('policy:setLock', { childPublicKey: k, ...args })));
      return true;
    } catch (e) {
      console.error('set lock failed:', e);
      loadChildren();
      showError();
      return false;
    }
  }

  async function confirmUnlock() {
    const keys = unlockTarget.all ? children.map((c) => c.publicKey) : [unlockTarget.publicKey];
    if (!await setLock(keys, { locked: false })) return;
    setChildren((prev) => prev.map((c) => keys.includes(c.publicKey) ? { ...c, locked: false } : c));
    setUnlockTarget(null);
  }

  async function confirmLock() {
    if (!lockTarget) return;
    const lockUntil = lockMinutes ? Date.now() + lockMinutes * 60000 : 0;
    const keys = lockTarget.all ? children.map((c) => c.publicKey) : [lockTarget.publicKey];
    if (!await setLock(keys, { locked: true, lockMessage, lockUntil })) return;
    // Locking cancels a pause, same as the worklet does.
    setChildren((prev) => prev.map((c) => keys.includes(c.publicKey) ? { ...c, locked: true, lockUntil, pauseUntil: 0 } : c));
    setLockTarget(null);
    setLockMessage('');
    setLockMinutes(null);
  }

  // Android back gesture: close child detail view
  const backHandler = useCallback(() => {
    if (selectedChild) {
      setSelectedChild(null);
      setSelectedTab(null);
      loadChildren();
      return true;
    }
    return false;
  }, [selectedChild]);

  useEffect(() => {
    window.__registerBackHandler?.(backHandler);
    return () => window.__unregisterBackHandler?.(backHandler);
  }, [backHandler]);

  if (selectedChild) {
    return (
      <ChildDetail
        key={selectedChild.publicKey}
        child={selectedChild}
        initialTab={selectedTab}
        onBack={() => { setSelectedChild(null); setSelectedTab(null); loadChildren(); }}
      />
    );
  }

  return (
    <div style={{ padding: `${spacing.base}px` }}>
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: `${spacing.base}px` }}>
        <div style={{ flex: 1 }} />
        <h2 style={{ ...typography.heading, color: colors.text.primary, margin: 0, textAlign: 'center' }}>
          {t('Dashboard')}
        </h2>
        <div style={{ flex: 1, display: 'flex', justifyContent: 'flex-end' }}>
          {!inviteActive && !loading && children.length > 0 && (
            <button
              data-tour-id="dashboard-add-child"
              onClick={() => { window.callBare('haptic:tap'); setInviteActive(true); }}
              style={{
                background: 'none', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
                ...typography.body, color: colors.primary, fontWeight: '600',
                display: 'flex', alignItems: 'center', gap: `${spacing.xs}px`,
                minHeight: '44px', padding: `0 ${spacing.xs}px`,
              }}
            >
              <Icon name="Plus" size={16} color={colors.primary} />
              {t('Add Child')}
            </button>
          )}
        </div>
      </div>

      {loading && <p style={{ ...typography.body, color: colors.text.secondary }}>{t('Loading...')}</p>}

      {!loading && children.length === 0 && !inviteActive && (
        <div style={{ textAlign: 'center', padding: `${spacing.xxxl}px ${spacing.base}px` }}>
          <Icon name="Users" size={48} color={colors.text.muted} />
          <p style={{ ...typography.body, color: colors.text.secondary, marginTop: `${spacing.md}px` }}>
            {t('Welcome to PearGuard')}
          </p>
          <p style={{ ...typography.caption, color: colors.text.muted, marginBottom: `${spacing.xl}px` }}>
            {t('Add your first child to get started')}
          </p>
          <Button data-tour-id="dashboard-add-child" variant="primary" icon="Plus" onClick={() => setInviteActive(true)} style={{ width: '220px' }}>
            {t('Add Child')}
          </Button>
        </div>
      )}

      {inviteActive && (
        <InviteCard
          onConnected={() => { setInviteActive(false); loadChildren(); }}
          onDismiss={() => setInviteActive(false)}
        />
      )}

      {children.length > 1 && (
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, marginBottom: `${spacing.md}px` }}>
          <Button variant="secondary" icon={allLocked ? 'LockSimpleOpen' : 'LockSimple'} onClick={handleLockAll} style={{ flex: 1 }}>
            {allLocked ? t('Unlock all children') : t('Lock all children')}
          </Button>
          <Button variant="secondary" icon="SunDim" onClick={() => { window.callBare('haptic:tap'); setPauseAllOpen(true); }} style={{ flex: 1 }}>
            {allPaused ? t('Free time on') : t('Pause all children')}
          </Button>
        </div>
      )}

      {children.map((child, idx) => (
        <ChildCard
          key={child.publicKey}
          child={child}
          tourId={idx === 0 ? 'dashboard-child-card' : undefined}
          onPress={() => navigateToChild(child.publicKey)}
          onLockToggle={() => handleLockToggle(child)}
          onGrant={() => { window.callBare('haptic:tap'); setGrantTarget(child); }}
        />
      ))}

      <PauseModal
        child={ALL}
        targets={children.map((c) => c.publicKey)}
        pauseUntil={allPaused ? Math.min(...children.map((c) => c.pauseUntil)) : 0}
        visible={pauseAllOpen}
        onClose={() => setPauseAllOpen(false)}
        onChanged={(until) => setChildren((prev) => prev.map((c) => ({ ...c, pauseUntil: until, ...(until && { locked: false }) })))}
      />

      <GrantTimeModal
        child={grantTarget}
        visible={!!grantTarget}
        onClose={() => setGrantTarget(null)}
      />

      <UnlockModal
        child={unlockTarget}
        visible={!!unlockTarget}
        onClose={() => setUnlockTarget(null)}
        onUnlock={confirmUnlock}
      />

      <Modal
        visible={!!lockTarget}
        onClose={() => { setLockTarget(null); setLockMessage(''); setLockMinutes(null); }}
        title={t('Lock {name}\'s device?', { name: lockTarget?.displayName })}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setLockTarget(null); setLockMessage(''); setLockMinutes(null); }} style={{ flex: 1 }}>{t('Cancel')}</Button>
          <Button variant="danger" icon="LockSimple" onClick={(e) => { if (e.detail > 1) return; window.callBare('haptic:tap'); confirmLock(); }} style={{ flex: 1 }}>{t('Lock')}</Button>
        </>}
      >
        <div style={{ textAlign: 'center', marginBottom: `${spacing.md}px` }}>
          {lockMinutes
            ? t('This will block all apps on {name}\'s device until {time}, then unlock on its own.', { name: lockTarget?.displayName, time: clock(Date.now() + lockMinutes * 60000) })
            : t('This will immediately block all apps on {name}\'s device until you unlock it.', { name: lockTarget?.displayName })}
        </div>
        {/* A lock with no end runs until someone remembers to clear it, which is
            easy to forget on a school night. */}
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, flexWrap: 'wrap', marginBottom: `${spacing.md}px`, justifyContent: 'center' }}>
          {[{ label: t('Until I unlock'), value: null }, { label: '30 min', value: 30 }, { label: '1 hour', value: 60 }, { label: '2 hours', value: 120 }].map((opt) => (
            <Chip key={opt.label} active={lockMinutes === opt.value} onClick={() => { window.callBare('haptic:tap'); setLockMinutes(opt.value); }}>
              {opt.label}
            </Chip>
          ))}
        </div>
        <Input
          label={t('Message (optional)')}
          placeholder={t('Shown to your child on the block screen')}
          value={lockMessage}
          onChange={(e) => setLockMessage(e.target.value.slice(0, 280))}
          maxLength={280}
        />
      </Modal>
      {errorPopup}
    </div>
  );
});
