import React, { useState, useEffect, useCallback } from 'react';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';
import IconButton from './primitives/IconButton.jsx';
import Icon from '../icons.js';
import { useTheme } from '../theme.js';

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
      title="Keep PearGuard running"
      footer={<>
        <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>Close</Button>
        <Button onClick={onAllow} style={{ flex: 1 }}>Allow background activity</Button>
      </>}
    >
      <p style={text}>
        To keep monitoring your child's device, PearGuard needs to stay
        connected in the background. Battery saver and power management can
        shut it down.
      </p>
      <p style={step}>1. Allow background activity</p>
      <p style={text}>
        Tap the button below and choose Allow when asked to let PearGuard run
        without battery restrictions.
      </p>
      <p style={step}>2. Check your phone's extra settings</p>
      <p style={text}>
        Some manufacturers add their own controls that you have to enable by
        hand:
      </p>
      <ul style={{ lineHeight: '1.6', margin: 0, paddingLeft: `${spacing.lg}px` }}>
        <li>Samsung: Settings &gt; Battery &gt; Background usage limits &gt; remove PearGuard from "Sleeping apps".</li>
        <li>Xiaomi / Redmi / POCO: Settings &gt; Apps &gt; PearGuard &gt; Autostart on, and set Battery saver to "No restrictions".</li>
        <li>OnePlus / Oppo / Realme: Settings &gt; Battery &gt; allow background activity / disable "Sleep standby optimization".</li>
        <li>Huawei: Settings &gt; Apps &gt; PearGuard &gt; Battery &gt; turn off "Manage automatically" and allow background.</li>
      </ul>
    </Modal>
  );
}

export default function BatteryBanner() {
  const { colors, typography, spacing, radius } = useTheme();
  const [whitelisted, setWhitelisted] = useState(true); // assume ok until checked
  const [dismissed, setDismissed] = useState(false);
  const [showHelp, setShowHelp] = useState(false);

  const refresh = useCallback(() => {
    window.callBare('battery:status')
      .then((s) => setWhitelisted(s?.whitelisted !== false))
      .catch(() => {});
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

  if (whitelisted || dismissed) return null;

  return (
    <>
      <div style={{
        backgroundColor: `${colors.secondary}1A`,
        borderBottom: `1px solid ${colors.secondary}55`,
        padding: `${spacing.md}px ${spacing.base}px`,
        display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
      }}>
        <Icon name="Warning" size={20} color={colors.secondary} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ ...typography.body, color: colors.text.primary, margin: 0, fontWeight: '600' }}>
            Battery saver may stop monitoring
          </p>
          <p style={{ ...typography.caption, color: colors.text.secondary, margin: 0 }}>
            Allow PearGuard to run in the background so it keeps reporting.
          </p>
        </div>
        <Button onClick={() => setShowHelp(true)}>Fix</Button>
        <IconButton name="X" label="Dismiss" size={16} color={colors.text.secondary} onClick={() => setDismissed(true)} />
      </div>
      {showHelp && (
        <BatteryHelpModal
          onAllow={() => { requestAllow(); setShowHelp(false); }}
          onClose={() => setShowHelp(false)}
        />
      )}
    </>
  );
}
