import { useState } from 'react';
import { useTheme } from '../theme.js';
import { useBackToClose } from '../useBackToClose.js';
import { pinErrorMessage } from './pinMessages.js';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';
import Input from './primitives/Input.jsx';

// Asks for the PIN of a parent who is already paired before another one is added.
//   reason   - why the worklet asked: 'pin-required' or 'no-pin'
//   onSubmit - called with the PIN, resolves to the worklet's answer. The caller
//              closes this on { ok: true } or an invite; anything else is shown here.
export default function ParentPinModal({ reason, onSubmit, onClose }) {
  const { colors, spacing } = useTheme();
  const [pin, setPin] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  useBackToClose(true, onClose);

  async function submit(e) {
    e.preventDefault();
    if (!pin.trim() || busy) return;
    window.callBare('haptic:tap');
    setBusy(true);
    setError(null);
    try {
      const res = await onSubmit(pin.trim());
      if (res && res.ok === false) {
        setPin('');
        setError(pinErrorMessage(res));
      }
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (reason === 'no-pin') {
    return (
      <Modal visible onClose={onClose} title="Add another parent?" footer={<Button style={{ flex: 1 }} onClick={onClose}>OK</Button>}>
        <p style={{ margin: 0, textAlign: 'center' }}>{pinErrorMessage({ reason })}</p>
      </Modal>
    );
  }

  return (
    <Modal visible atTop onClose={onClose} title="Add another parent?">
      <form onSubmit={submit}>
        <p style={{ margin: 0, marginBottom: `${spacing.base}px`, textAlign: 'center' }}>
          The new parent can see and change everything. A parent who is already paired must enter their PIN here. All parents are told.
        </p>
        <Input
          type="password"
          inputMode="numeric"
          value={pin}
          onChange={(e) => { setPin(e.target.value); setError(null); }}
          placeholder="Parent PIN"
          aria-label="Parent PIN"
          autoFocus
        />
        {error && <p role="alert" style={{ color: colors.error, margin: 0, marginTop: `${spacing.sm}px`, textAlign: 'center' }}>{error}</p>}
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, marginTop: `${spacing.base}px` }}>
          <Button type="button" variant="secondary" style={{ flex: 1 }} onClick={onClose}>Cancel</Button>
          <Button type="submit" style={{ flex: 1 }} disabled={!pin.trim() || busy}>Continue</Button>
        </div>
      </form>
    </Modal>
  );
}
