import React, { useState } from 'react';
import { useTheme } from '../theme.js';
import { clock } from '../time.js';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Button from './primitives/Button.jsx';
import { t } from '../../i18n.js'
import { tx } from '../tx.js';

// Free-time / holiday mode — the inverse of a device lock. Suspends ALL
// enforcement (schedules, limits, blocks) until a chosen time. Synced to the
// child over the existing policy:update path and checked first in every block
// gate (src/policy.js isAppBlocked, native AppBlockerModule, desktop evaluator).

const DURATIONS = [
  { label: '1 hour', ms: 60 * 60 * 1000 },
  { label: '2 hours', ms: 2 * 60 * 60 * 1000 },
  { label: '4 hours', ms: 4 * 60 * 60 * 1000 },
];

function endOfToday() {
  const d = new Date();
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function formatUntil(ts) {
  try {
    const d = new Date(ts);
    const sameDay = d.toDateString() === new Date().toDateString();
    const time = clock(ts);
    return sameDay ? time : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
  } catch {
    return '';
  }
}

// `targets` (child public keys) pauses several children at once, for the
// Dashboard's "Pause all"; `child` then only supplies the display name.
export default function PauseModal({ child, targets, pauseUntil, visible, onClose, onChanged }) {
  const { colors, typography, spacing } = useTheme();
  const [busy, setBusy] = useState(false);
  const [errorPopup, showError] = useErrorPopup();

  const isPaused = pauseUntil && Date.now() < pauseUntil;

  async function setPause(until) {
    window.callBare('haptic:tap');
    setBusy(true);
    try {
      const keys = targets && targets.length ? targets : [child.publicKey];
      await Promise.all(keys.map((k) => window.callBare('policy:setPause', { childPublicKey: k, pauseUntil: until })));
      onChanged?.(until > Date.now() ? until : 0);
      onClose();
    } catch (e) {
      console.error('set pause failed:', e);
      showError();
    } finally {
      setBusy(false);
    }
  }

  return (<>
    <Modal
      visible={visible}
      onClose={onClose}
      title={isPaused ? t('{name} is on free time', { name: child?.displayName }) : t('Pause protection for {name}?', { name: child?.displayName })}
      footer={<Button variant="secondary" disabled={busy} onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>{t('Close')}</Button>}
    >
      {isPaused ? (
        <>
          <div style={{ textAlign: 'center', marginBottom: `${spacing.md}px`, ...typography.body, color: colors.text.primary }}>
            {tx('No limits and no blocked apps until {time}.', { time: <strong>{formatUntil(pauseUntil)}</strong> })}
          </div>
          <Button variant="danger" icon="LockSimple" disabled={busy} onClick={() => setPause(0)} style={{ width: '100%' }}>
            {t('Resume protection now')}
          </Button>
        </>
      ) : (
        <>
          <div style={{ textAlign: 'center', marginBottom: `${spacing.md}px`, ...typography.caption, color: colors.text.secondary }}>
            {t('Every app opens, without limits or blocked times, for example on a sick day or a trip. Protection comes back by itself.')}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.sm}px` }}>
            {DURATIONS.map((d) => (
              <Button key={d.label} variant="secondary" disabled={busy} onClick={() => setPause(Date.now() + d.ms)} style={{ width: '100%' }}>
                {d.label}
              </Button>
            ))}
            <Button variant="secondary" disabled={busy} onClick={() => setPause(endOfToday())} style={{ width: '100%' }}>
              {t('Rest of today')}
            </Button>
          </div>
        </>
      )}
    </Modal>
    {errorPopup}
  </>);
}
