import { useState } from 'react';
import { useTheme } from '../theme.js';
import { pinErrorMessage } from './pinMessages.js';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Button from './primitives/Button.jsx';
import Input from './primitives/Input.jsx';
import { t } from '../../i18n.js'

// Asks for the PIN of a parent who is already paired before another one is added.
//   reason   - why the worklet asked: 'pin-required' or 'no-pin'
//   onSubmit - called with the PIN, resolves to the worklet's answer. The caller
//              closes this on { ok: true } or an invite; anything else is shown here.
export default function ParentPinModal({ reason, onSubmit, onClose }) {
  const { spacing } = useTheme();
  const [pin, setPin] = useState('');
  const [errorPopup, showError] = useErrorPopup();
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!pin.trim() || busy) return;
    window.callBare('haptic:tap');
    setBusy(true);
    try {
      const res = await onSubmit(pin.trim());
      if (res && res.ok === false) {
        setPin('');
        showError(pinErrorMessage(res));
      }
    } catch (err) {
      showError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (reason === 'no-pin') {
    return (
      <Modal visible onClose={onClose} title={t('Add another parent?')} footer={<Button style={{ flex: 1 }} onClick={onClose}>{t('OK')}</Button>}>
        <p style={{ margin: 0, textAlign: 'center' }}>{pinErrorMessage({ reason })}</p>
      </Modal>
    );
  }

  return (<>
    <Modal visible atTop onClose={onClose} title={t('Add another parent?')}>
      <form onSubmit={submit}>
        <p style={{ margin: 0, marginBottom: `${spacing.base}px`, textAlign: 'center' }}>
          {t('The new parent can see and change everything. A parent who is already paired must enter their PIN here. All parents are told.')}
        </p>
        <Input
          type="password"
          inputMode="numeric"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder={t('Parent PIN')}
          aria-label={t('Parent PIN')}
          autoFocus
        />
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, marginTop: `${spacing.base}px` }}>
          <Button type="button" variant="secondary" style={{ flex: 1 }} onClick={onClose}>{t('Cancel')}</Button>
          <Button type="submit" style={{ flex: 1 }} disabled={!pin.trim() || busy}>{t('Continue')}</Button>
        </div>
      </form>
    </Modal>
    {errorPopup}
  </>);
}
