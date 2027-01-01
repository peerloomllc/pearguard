import React, { useState, useEffect, useCallback, useRef } from 'react';
import Dashboard from './Dashboard.jsx';
import Settings from './Settings.jsx';
import AboutTab from './AboutTab.jsx';
import WhatsNew, { readWhatsNew } from './WhatsNew.jsx';
import TabBar from './TabBar.jsx';
import InviteLinkPrompt from './InviteLinkPrompt.jsx';
import BatteryBanner from './BatteryBanner.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Button from './primitives/Button.jsx';
import Input from './primitives/Input.jsx';
import Icon from '../icons.js';
import { useTheme } from '../theme.js';
import { validatePin, MAX_PIN_LENGTH } from '../../pin-rules.js';
import { TourProvider, useTour } from './Tour.jsx';
import { PARENT_TOUR_SLIDES, PARENT_TOUR_AFTER_PAIR_SLIDES } from './parentTourSlides.js';
import { t } from '../../i18n.js'

const TWO_WEEKS = 14 * 24 * 60 * 60 * 1000;

function DonationReminderModal({ onDonate, onDismiss }) {
  return (
    <Modal
      visible
      onClose={onDismiss}
      title={t('Enjoying PearGuard?')}
      footer={<>
        <Button variant="secondary" onClick={onDismiss} style={{ flex: 1 }}>{t('Not now')}</Button>
        <Button icon="Lightning" onClick={onDonate} style={{ flex: 1 }}>{t('Donate')}</Button>
      </>}
    >
      <div style={{ textAlign: 'center' }}>
        {t('PearGuard is free and open source with no ads or subscriptions. If you\'ve received value from it, consider returning value to support development.')}
      </div>
    </Modal>
  );
}

const TABS = [
  { key: 'dashboard', label: t('Dashboard'), icon: 'House', Component: Dashboard },
  { key: 'settings', label: t('Settings'), icon: 'GearSix', Component: Settings },
  { key: 'about', label: t('About'), icon: 'Info', Component: AboutTab },
];

function WelcomeCard({ onDismiss }) {
  const { spacing } = useTheme();
  return (
    <Modal visible onClose={onDismiss} title={t('Welcome to PearGuard')} footer={<Button onClick={onDismiss} style={{ flex: 1 }}>{t('Got it')}</Button>}>
      <div style={{ textAlign: 'center' }}>
        <p style={{ margin: `0 0 ${spacing.md}px` }}>
          {t('A private parental control app that runs peer-to-peer between your device and your child\'s. No servers, no accounts, no data collected.')}
        </p>
        <p style={{ margin: 0 }}>
          {t('Pair your first child to get started. We\'ll walk you through the rest right after.')}
        </p>
      </div>
    </Modal>
  );
}

function PinSetupOverlay({ onDone }) {
  const { colors, typography, spacing, radius } = useTheme();
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [errorPopup, showError] = useErrorPopup();

  function handleSubmit(e) {
    e.preventDefault();
    const pinError = validatePin(pin);
    if (pinError) { showError(pinError); return; }
    if (pin !== confirmPin) { showError(t('PINs do not match.')); setConfirmPin(''); return; }
    window.callBare('pin:set', { pin })
      .then(onDone)
      .catch((err) => showError(err.message || t('Failed to set PIN. Please try again.')));
  }

  return (
    <div style={{
      position: 'absolute',
      top: 0, left: 0, right: 0, bottom: 0,
      backgroundColor: colors.surface.base,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'flex-start',
      padding: `${spacing.xl}px`,
      paddingTop: '10vh',
      overflowY: 'auto',
      WebkitOverflowScrolling: 'touch',
    }}>
      <div style={{
        backgroundColor: colors.surface.card,
        border: `1px solid ${colors.border}`,
        borderRadius: `${radius.xl}px`,
        padding: `${spacing.xxl}px`,
        width: '100%',
        maxWidth: '360px',
        marginBottom: `${spacing.xxl}px`,
      }}>
        <h2 style={{ ...typography.heading, color: colors.text.primary, marginBottom: `${spacing.sm}px`, marginTop: 0 }}>
          {t('Set a parent PIN')}
        </h2>
        <p style={{ ...typography.caption, color: colors.text.secondary, marginBottom: `${spacing.xl}px`, marginTop: 0 }}>
          {t('This PIN is for you. Type it on your child\'s phone to open a blocked app for a short time. Keep it to yourself: it can also remove supervision.')}
        </p>
        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.base}px` }}>
          <Input
            label={t('Set PIN (4 to {max} digits)', { max: MAX_PIN_LENGTH })}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
            }}
            placeholder={t('e.g. 1234')}
            inputMode="numeric"
            maxLength={MAX_PIN_LENGTH}
            aria-label={t('Set PIN')}
          />
          <Input
            id="pin-confirm-input"
            label={t('Confirm PIN')}
            value={confirmPin}
            onChange={(e) => setConfirmPin(e.target.value)}
            placeholder={t('Repeat PIN')}
            inputMode="numeric"
            maxLength={MAX_PIN_LENGTH}
            aria-label={t('Confirm PIN')}
          />
          <Button type="submit" variant="primary" aria-label={t('Save PIN')} style={{ width: '100%', padding: `${spacing.md}px` }}>
            {t('Save PIN')}
          </Button>
        </form>
      </div>
      {errorPopup}
    </div>
  );
}

export default function ParentApp() {
  return (
    <TourProvider>
      <ParentAppInner />
    </TourProvider>
  );
}

function ParentAppInner() {
  const { colors, typography, spacing } = useTheme();
  const [tab, setTab] = useState(() => (typeof window !== 'undefined' && window.__pearScreenshotParentTab) || 'dashboard');
  const [banner, setBanner] = useState(null);
  const [pinCheckState, setPinCheckState] = useState('loading'); // 'loading' | 'needed' | 'done'
  const [showDonation, setShowDonation] = useState(false);
  const [showWelcome, setShowWelcome] = useState(null); // null until the pref is read
  const [newNotes, setNewNotes] = useState(null); // the notes to show after an update
  const tour = useTour();
  const tourStartedRef = useRef(false);

  // Tour navigation hook: lets slides switch top-level tab and open ChildDetail.
  useEffect(() => {
    window.__pearTourNavigate = (target) => {
      if (target === 'dashboard' || target === 'settings' || target === 'about') {
        setTab(target);
        return;
      }
      if (target.startsWith('child:')) {
        const innerTab = target.slice('child:'.length);
        setTab('dashboard');
        window.callBare('children:list')
          .then((list) => {
            const first = (list || [])[0];
            if (first && window.__pearEvent) {
              window.__pearEvent('navigate:child:alerts', { childPublicKey: first.publicKey, tab: innerTab });
            }
          })
          .catch(() => {});
      }
    };
    return () => { delete window.__pearTourNavigate; };
  }, []);

  useEffect(() => {
    function checkPin() {
      window.callBare('pin:isSet', {})
        .then(({ isSet }) => setPinCheckState(isSet ? 'done' : 'needed'))
        .catch(() => setPinCheckState('needed'));
    }
    checkPin();
    // Re-check when worklet re-initializes (e.g. returning from setup) so a PIN
    // set during the setup flow is picked up without requiring a full remount.
    return window.onBareEvent('ready', checkPin);
  }, []);

  // Show the welcome card on first launch (after PIN setup), gated by Hyperbee pref.
  useEffect(() => {
    if (pinCheckState !== 'done') return;
    window.callBare('pref:get', { key: 'onboarding:welcomeSeen' })
      .then((seen) => setShowWelcome(!seen))
      .catch(() => setShowWelcome(false));
  }, [pinCheckState]);

  useEffect(() => {
    if (pinCheckState !== 'done') return;
    readWhatsNew().then(setNewNotes).catch(() => {});
  }, [pinCheckState]);

  // Listen for "replay tutorial" requests from the About tab.
  useEffect(() => {
    function onReplay() {
      tour.start(PARENT_TOUR_SLIDES, {
        onFinish: () => window.callBare('pref:set', { key: 'onboarding:tourSeen', value: true }).catch(() => {}),
      });
    }
    window.__pearReplayTour = onReplay;
    return () => { delete window.__pearReplayTour; };
  }, [tour]);

  useEffect(() => {
    if (pinCheckState !== 'done') return;
    window.callBare('donation:check')
      .then(({ createdAt, dismissed }) => {
        if (dismissed) return;
        if (!createdAt || Date.now() - createdAt >= TWO_WEEKS) setShowDonation(true);
      })
      .catch(() => {});
  }, [pinCheckState]);

  // Listen for notification-tap navigation at this level (always mounted).
  // Ensure Dashboard tab is visible when notification deep links fire.
  // Dashboard itself listens for the events and handles child navigation.
  useEffect(() => {
    if (window.__pendingAlertsNav) setTab('dashboard');
    const unsub1 = window.onBareEvent('navigate:child:alerts', () => setTab('dashboard'));
    const unsub2 = window.onBareEvent('navigate:child:requests', () => setTab('dashboard'));
    return () => { unsub1(); unsub2(); };
  }, []);

  useEffect(() => {
    const unsub = window.onBareEvent('child:connected', (data) => {
      setBanner(`Successfully paired with ${data?.displayName || 'Child'}!`);
      setTimeout(() => {
        setBanner(null);
        setTab('dashboard');
        // Auto-start the tour after the first successful pairing, gated by Hyperbee pref.
        if (tourStartedRef.current) return;
        window.callBare('pref:get', { key: 'onboarding:tourSeen' })
          .then((seen) => {
            if (seen || tourStartedRef.current) return;
            tourStartedRef.current = true;
            tour.start(PARENT_TOUR_AFTER_PAIR_SLIDES, {
              onFinish: () => window.callBare('pref:set', { key: 'onboarding:tourSeen', value: true }).catch(() => {}),
            });
          })
          .catch(() => {});
      }, 3000);
    });
    return unsub;
  }, [tour]);

  if (pinCheckState === 'loading') {
    return null;
  }

  if (pinCheckState === 'needed') {
    return <PinSetupOverlay onDone={() => setPinCheckState('done')} />;
  }

  const active = TABS.find((t) => t.key === tab);
  const ActiveTab = active.Component;

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      height: '100vh',
      // The Android shell leaves this room itself.
      paddingTop: window.__pearPlatform === 'ios' ? 'env(safe-area-inset-top, 0px)' : 0,
      backgroundColor: colors.surface.base,
      ...typography.body,
    }}>
      <BatteryBanner />
      {banner && (
        <div style={{
          backgroundColor: `${colors.success}22`,
          color: colors.success,
          border: `1px solid ${colors.success}44`,
          padding: `${spacing.md}px ${spacing.base}px`,
          textAlign: 'center',
          ...typography.body,
          fontWeight: '500',
        }}>
          {banner}
        </div>
      )}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {tab === 'dashboard'
          ? <Dashboard />
          : <ActiveTab />}
      </div>
      <TabBar tabs={TABS} activeTab={tab} onTabChange={setTab} />
      {/* After the welcome card, and above the what's new and donation pop-ups. */}
      {showWelcome === false && (
        <InviteLinkPrompt mode="parent" />
      )}
      {newNotes && !showWelcome && tab === 'dashboard' && <WhatsNew sections={newNotes} onClose={() => setNewNotes(null)} />}
      {showDonation && !newNotes && (
        <DonationReminderModal
          onDonate={() => {
            window.callBare('donation:dismiss').catch(() => {});
            setShowDonation(false);
            setTab('about');
          }}
          onDismiss={() => {
            window.callBare('donation:dismiss').catch(() => {});
            setShowDonation(false);
          }}
        />
      )}
      {showWelcome && (
        <WelcomeCard onDismiss={() => {
          window.callBare('pref:set', { key: 'onboarding:welcomeSeen', value: true }).catch(() => {});
          setShowWelcome(false);
        }} />
      )}
    </div>
  );
}
