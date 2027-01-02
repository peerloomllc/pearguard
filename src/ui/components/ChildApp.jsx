import React, { useState, useEffect, useRef } from 'react';
import { useTheme } from '../theme.js';
import TabBar from './TabBar.jsx';
import ChildHome from './ChildHome.jsx';
import Profile from './Profile.jsx';
import InviteLinkPrompt from './InviteLinkPrompt.jsx';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';
import { TourProvider, useTour } from './Tour.jsx';
import { CHILD_TOUR_AFTER_PAIR_SLIDES } from './childTourSlides.js';
import { t } from '../../i18n.js'

const TABS = [
  { key: 'home', label: t('Home'), icon: 'House', Component: () => <ChildHome openDetail /> },
  { key: 'profile', label: t('Profile'), icon: 'User', Component: () => <Profile mode="child" /> },
];

function WelcomeCard({ onDismiss }) {
  return (
    <Modal visible onClose={onDismiss} title={t('Welcome to PearGuard')} footer={<Button onClick={onDismiss} style={{ flex: 1 }}>{t('Got it')}</Button>}>
      <div style={{ textAlign: 'center' }}>
        {t('Your parent uses PearGuard to help manage screen time on this device. Once you pair with them, we\'ll show you around.')}
      </div>
    </Modal>
  );
}

export default function ChildApp() {
  return (
    <TourProvider>
      <ChildAppInner />
    </TourProvider>
  );
}

function ChildAppInner() {
  const { colors, typography } = useTheme();
  const [tab, setTab] = useState(() => (typeof window !== 'undefined' && window.__pearScreenshotChildTab) || 'home');
  const [openRequestsSeq, setOpenRequestsSeq] = useState(0);
  const [showWelcome, setShowWelcome] = useState(null); // null until the pref is read
  const tour = useTour();
  const tourStartedRef = useRef(false);

  useEffect(() => {
    window.__pearTourNavigate = (target) => {
      if (target === 'home' || target === 'profile') setTab(target);
    };
    return () => { delete window.__pearTourNavigate; };
  }, []);

  useEffect(() => {
    // Notification tap: switch to home and signal ChildHome to open the requests sheet
    const unsub = window.onBareEvent('navigate:child:requests', () => {
      setTab('home');
      setOpenRequestsSeq((n) => n + 1);
    });
    return unsub;
  }, []);

  // Welcome card on first launch (gated by pref).
  useEffect(() => {
    window.callBare('pref:get', { key: 'onboarding:welcomeSeen' })
      .then((seen) => setShowWelcome(!seen))
      .catch(() => setShowWelcome(false));
  }, []);

  // Auto-start tour on first pairing.
  useEffect(() => {
    const unsub = window.onBareEvent('peer:paired', () => {
      if (tourStartedRef.current) return;
      window.callBare('pref:get', { key: 'onboarding:tourSeen' })
        .then((seen) => {
          if (seen || tourStartedRef.current) return;
          tourStartedRef.current = true;
          setTab('home');
          tour.start(CHILD_TOUR_AFTER_PAIR_SLIDES, {
            onFinish: () => window.callBare('pref:set', { key: 'onboarding:tourSeen', value: true }).catch(() => {}),
          });
        })
        .catch(() => {});
    });
    return unsub;
  }, [tour]);

  const ActiveTab = TABS.find((t) => t.key === tab)?.Component || TABS[0].Component;

  return (
    <div style={{
      display: 'flex', flexDirection: 'column', height: '100vh',
      // The Android shell leaves this room itself.
      paddingTop: window.__pearPlatform === 'ios' ? 'env(safe-area-inset-top, 0px)' : 0,
      backgroundColor: colors.surface.base, ...typography.body,
    }}>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {tab === 'home' ? <ChildHome openRequestsSeq={openRequestsSeq} /> : <ActiveTab />}
      </div>
      <TabBar tabs={TABS} activeTab={tab} onTabChange={setTab} />
      {/* After the welcome card, which would cover the question. */}
      {showWelcome === false && <InviteLinkPrompt mode="child" />}
      {showWelcome && (
        <WelcomeCard onDismiss={() => {
          window.callBare('pref:set', { key: 'onboarding:welcomeSeen', value: true }).catch(() => {});
          setShowWelcome(false);
        }} />
      )}
    </div>
  );
}
