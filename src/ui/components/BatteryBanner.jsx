import React, { useState, useEffect, useCallback } from 'react';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';
import IconButton from './primitives/IconButton.jsx';
import Icon from '../icons.js';
import { useTheme } from '../theme.js';
import { t } from '../../i18n.js'

// Where some makers hide the switch
const MAKERS = [
  { name: 'Samsung', match: /samsung/i, text: t('Settings > Battery > Background usage limits > remove PearGuard from "Sleeping apps".') },
  { name: 'Xiaomi / Redmi / POCO', match: /xiaomi|redmi|poco/i, text: t('Settings > Apps > PearGuard > Autostart on, and set Battery saver to "No restrictions".') },
  { name: 'OnePlus / Oppo / Realme', match: /oneplus|oppo|realme/i, text: t('Settings > Battery > allow background activity / disable "Sleep standby optimization".') },
  { name: 'Huawei', match: /huawei/i, text: t('Settings > Apps > PearGuard > Battery > turn off "Manage automatically" and allow background.') },
];

// Generic, manufacturer-agnostic guidance. We deliberately do not deep-link into
// per-OEM autostart screens (those intents are undocumented and break across OS
// updates); instead we point the user at the system battery prompt and tell them
// where some makers hide the extra toggles.
function BatteryHelpModal({ onAllow, onClose }) {
  const { colors, spacing } = useTheme();
  const step = { color: colors.text.primary, fontWeight: '600', margin: `0 0 ${spacing.xs}px` };
  const text = { lineHeight: '1.6', margin: `0 0 ${spacing.md}px` };
  return (
    <Modal
      visible
      onClose={onClose}
      title={t('Keep PearGuard running')}
      footer={<>
        <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>{t('Close')}</Button>
        <Button onClick={onAllow} style={{ flex: 1 }}>{t('Allow background activity')}</Button>
      </>}
    >
      <p style={text}>
        {t('To keep monitoring your child\'s device, PearGuard needs to stay connected in the background. Battery saver and power management can shut it down.')}
      </p>
      <p style={step}>{t('1. Allow background activity')}</p>
      <p style={text}>
        {t('Tap the button below and choose Allow when asked to let PearGuard run without battery restrictions.')}
      </p>
      <p style={step}>{t('2. Check your phone\'s extra settings')}</p>
      <p style={text}>
        {t('Some manufacturers add their own controls that you have to enable by hand:')}
      </p>
      <ul style={{ lineHeight: '1.6', margin: 0, paddingLeft: `${spacing.lg}px` }}>
        {MAKERS.map((m) => <li key={m.name}>{m.name}: {m.text}</li>)}
      </ul>
    </Modal>
  );
}

// Shown when the phone kept PearGuard off after a restart or an update.
function AutoStartHelpModal({ maker, onOpen, onClose }) {
  const { spacing } = useTheme();
  const text = { lineHeight: '1.6', margin: `0 0 ${spacing.md}px` };
  const known = MAKERS.find((m) => m.match.test(maker));
  return (
    <Modal
      visible
      onClose={onClose}
      title={t('Let PearGuard start by itself')}
      footer={<>
        <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>{t('Close')}</Button>
        <Button onClick={onOpen} style={{ flex: 1 }}>{t('Open settings')}</Button>
      </>}
    >
      <p style={text}>
        {t('Your phone only starts the apps you allow. As long as PearGuard is not allowed, you get no alerts after a restart or an update until you open it.')}
      </p>
      <p style={{ ...text, margin: 0 }}>
        {/tcl/i.test(maker) ? t('TCL: on the page "Auto-launch", first turn off "Automatically manage", then turn on PearGuard in the list.')
          : known ? `${known.name}: ${known.text}`
            : t('Look for "Autostart", "Auto-launch" or "Background activity" and turn it on for PearGuard.')}
      </p>
    </Modal>
  );
}

function Hint({ title, text, onFix, onDismiss }) {
  const { colors, typography, spacing } = useTheme();
  return (
    <div style={{
      backgroundColor: `${colors.secondary}1A`,
      borderBottom: `1px solid ${colors.secondary}55`,
      padding: `${spacing.md}px ${spacing.base}px`,
      display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
    }}>
      <Icon name="Warning" size={20} color={colors.secondary} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ ...typography.body, color: colors.text.primary, margin: 0, fontWeight: '600' }}>
          {title}
        </p>
        <p style={{ ...typography.caption, color: colors.text.secondary, margin: 0 }}>
          {text}
        </p>
      </div>
      <Button onClick={onFix}>{t('Fix')}</Button>
      <IconButton name="X" label={t('Dismiss')} size={16} color={colors.text.secondary} onClick={onDismiss} />
    </div>
  );
}

export default function BatteryBanner() {
  const [whitelisted, setWhitelisted] = useState(true); // assume ok until checked
  const [dismissed, setDismissed] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [autoStart, setAutoStart] = useState(null); // { heldBack, maker }

  const refresh = useCallback(() => {
    window.callBare('battery:status')
      .then((s) => setWhitelisted(s?.whitelisted !== false))
      .catch(() => {});
    window.callBare('autostart:status').then(setAutoStart).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    // Re-check when the user returns from the system settings screen.
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refresh]);

  const requestAllow = useCallback(() => {
    window.callBare('battery:request')
      .then((r) => {
        if (r?.granted) setWhitelisted(true);
        // Not granted yet usually means the system prompt is open; visibilitychange
        // will re-check when the user comes back.
      })
      .catch(() => {});
  }, []);

  const endAutoStartHint = (method) => {
    window.callBare(method).catch(() => {});
    setAutoStart(null);
    setShowHelp(false);
  };

  if (whitelisted || dismissed) {
    if (!autoStart?.heldBack) return null;
    return (
      <>
        <Hint
          title={t('PearGuard did not start by itself')}
          text={t('Your phone kept it off after a restart or an update, so alerts had to wait.')}
          onFix={() => setShowHelp(true)}
          onDismiss={() => endAutoStartHint('autostart:hide')}
        />
        {showHelp && (
          <AutoStartHelpModal
            maker={autoStart.maker}
            onOpen={() => endAutoStartHint('autostart:open')}
            onClose={() => setShowHelp(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <Hint
        title={t('Battery saver may stop monitoring')}
        text={t('Allow PearGuard to run in the background so it keeps reporting.')}
        onFix={() => setShowHelp(true)}
        onDismiss={() => setDismissed(true)}
      />
      {showHelp && (
        <BatteryHelpModal
          onAllow={() => { requestAllow(); setShowHelp(false); }}
          onClose={() => setShowHelp(false)}
        />
      )}
    </>
  );
}
