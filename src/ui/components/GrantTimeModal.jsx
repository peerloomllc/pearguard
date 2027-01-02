import React, { useState } from 'react';
import { useTheme } from '../theme.js';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Button from './primitives/Button.jsx';
import Chip from './primitives/Chip.jsx';
import { t } from '../../i18n.js'
import { tx } from '../tx.js';

// Bonus-time durations offered when a parent hands out screen time.
const GRANT_OPTIONS = [
  { label: '15 min', seconds: 15 * 60 },
  { label: '30 min', seconds: 30 * 60 },
  { label: '1 hour', seconds: 60 * 60 },
  { label: '2 hours', seconds: 120 * 60 },
];

// Proactive "grant bonus time" sheet, shared by the dashboard cards and the
// child-detail header. Grants a device-wide screen-time top-up for today with no
// pending request (bare's time:grantGeneral synthesizes an id for child-side
// idempotency). Schedules, per-app limits and blocked apps are unaffected.
export default function GrantTimeModal({ child, visible, onClose }) {
  const { spacing } = useTheme();
  const [granting, setGranting] = useState(false);
  const [picked, setPicked] = useState(null);
  const [done, setDone] = useState(false);
  const [errorPopup, showError] = useErrorPopup();

  function close() {
    setGranting(false);
    setPicked(null);
    setDone(false);
    onClose();
  }

  async function handleGrant() {
    window.callBare('haptic:tap');
    setGranting(true);
    try {
      await window.callBare('time:grantGeneral', { childPublicKey: child.publicKey, extraSeconds: picked.seconds });
      setDone(true);
    } catch (e) {
      console.error('grant bonus time failed:', e);
      showError();
    } finally {
      setGranting(false);
    }
  }

  return (<>
    <Modal
      visible={visible}
      onClose={close}
      title={done ? t('Bonus time given') : t('Give {name} bonus time?', { name: child?.displayName })}
      footer={done
        ? <Button onClick={() => { window.callBare('haptic:tap'); close(); }} style={{ flex: 1 }}>{t('Done')}</Button>
        : <>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); close(); }} style={{ flex: 1 }}>{t('Cancel')}</Button>
          {picked && <Button disabled={granting} onClick={handleGrant} style={{ flex: 1 }}>{t('Give {time}', { time: picked.label })}</Button>}
        </>}
    >
      {done ? (
        <div style={{ textAlign: 'center' }}>
          {tx('{name} has {time} more screen time today.', { name: child?.displayName, time: <strong>{picked.label}</strong> })}
        </div>
      ) : (
        <>
          <div style={{ textAlign: 'center', marginBottom: `${spacing.md}px` }}>
            {t('Adds to today\'s screen time. Blocked times, app limits and blocked apps stay as they are.')}
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: `${spacing.sm}px` }}>
            {GRANT_OPTIONS.map((opt) => (
              <Chip key={opt.seconds} active={picked === opt} disabled={granting} onClick={() => { window.callBare('haptic:tap'); setPicked(opt); }}>
                {opt.label}
              </Chip>
            ))}
          </div>
        </>
      )}
    </Modal>
    {errorPopup}
  </>);
}
