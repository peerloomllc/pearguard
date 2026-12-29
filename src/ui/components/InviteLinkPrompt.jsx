import { useEffect, useRef, useState } from 'react';
import { useBackToClose } from '../useBackToClose.js';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';
import ParentPinModal from './ParentPinModal.jsx';

export const NO_ANSWER_TIMEOUT_MS = 30000;
export const NO_ANSWER_TEXT = "No answer from the other device. Links and codes work once, for 15 minutes. Open PearGuard there and try again, or ask for a new one.";

// A link that opened the app. Nothing is joined, sent or saved until the person
// agrees here. The shell leaves the link in window.__pendingInvite and fires
// 'invite:link'; the link may be there before this mounts.
export default function InviteLinkPrompt({ mode }) {
  const [url, setUrl] = useState(null);
  const [invite, setInvite] = useState(null); // what invite:check says about it
  const [step, setStep] = useState('ask');    // 'ask' | 'connecting' | 'done'
  const [message, setMessage] = useState(null);
  // True from the moment the person agrees until the devices are paired. That can
  // happen before the accept call returns.
  const waitingRef = useRef(false);

  useEffect(() => {
    function open() {
      const link = window.__pendingInvite;
      if (!link) return;
      window.__pendingInvite = null;
      window.callBare('invite:check', [link])
        .catch(() => ({ ok: false }))
        .then((res) => { waitingRef.current = false; setUrl(link); setInvite(res); setStep('ask'); setMessage(null); });
    }
    open();
    return window.onBareEvent('invite:link', open);
  }, []);

  function close() {
    setUrl(null);
    setInvite(null);
  }

  useEffect(() => {
    if (!invite?.ok) return;
    return window.onBareEvent(mode === 'parent' ? 'child:connected' : 'peer:paired', (data) => {
      if (!waitingRef.current || data?.publicKey !== invite.hostKey) return;
      waitingRef.current = false;
      if (invite.pinReason) {
        setStep('done');
        setMessage(`${data.displayName || 'The new parent'} is now a parent on this device.`);
      } else {
        close();
      }
    });
  }, [invite, mode]);

  useEffect(() => {
    if (step !== 'connecting') return;
    const timer = setTimeout(() => { setStep('done'); setMessage(NO_ANSWER_TEXT); }, NO_ANSWER_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [step]);

  // Closing while it connects only hides the pop-up: the person has agreed.
  useBackToClose(!!invite, close);

  async function accept(pin) {
    const method = mode === 'parent' ? 'acceptChildInvite' : 'acceptInvite';
    waitingRef.current = true;
    const res = await window.callBare(method, [url, ...(pin ? [{ pin }] : [])]);
    if (res && res.ok === false) {
      waitingRef.current = false;
      return res;
    }
    if (res && res.alreadyPaired) {
      waitingRef.current = false;
      setStep('done');
      setMessage(mode === 'parent' ? 'This child is already paired.' : 'Already paired with this parent.');
    } else if (waitingRef.current) {
      setStep('connecting');
    }
    return res;
  }

  function handleAccept() {
    window.callBare('haptic:tap');
    setStep('connecting');
    accept()
      .then((res) => {
        if (!res || res.ok !== false) return;
        // A parent was added since the link was checked.
        setStep('ask');
        setInvite({ ...invite, pinReason: res.reason });
      })
      .catch((e) => { setStep('done'); setMessage(e.message); });
  }

  if (!invite) return null;

  function notice(title, text) {
    return (
      <Modal visible onClose={close} title={title} footer={<Button style={{ flex: 1 }} onClick={close}>OK</Button>}>
        <p style={{ margin: 0, textAlign: 'center' }}>{text}</p>
      </Modal>
    );
  }

  if (!invite.ok) return notice('This link does not work', 'Ask for a new one in PearGuard.');
  if (mode === 'parent' && invite.role === 'p') {
    return notice("This link is for your child's device", 'Open it on the device you want to supervise.');
  }
  if (mode === 'child' && invite.role === 'c') {
    return notice("This link is for a parent's device", "Open it on your parent's phone.");
  }
  if (step === 'done') return notice(mode === 'parent' ? 'Add a child' : 'Pair with a parent', message);
  if (step === 'connecting') {
    return notice(mode === 'parent' ? 'Add a child' : 'Pair with a parent', 'Connecting...');
  }
  if (invite.pinReason) return <ParentPinModal reason={invite.pinReason} onSubmit={accept} onClose={close} />;

  return (
    <Modal
      visible
      onClose={close}
      title={mode === 'parent' ? "Add this child's device?" : 'Pair with a parent?'}
      footer={<>
        <Button variant="secondary" style={{ flex: 1 }} onClick={close}>Cancel</Button>
        <Button style={{ flex: 1 }} onClick={handleAccept}>{mode === 'parent' ? 'Add' : 'Pair'}</Button>
      </>}
    >
      <p style={{ margin: 0, textAlign: 'center' }}>
        {mode === 'parent'
          ? "Only continue if this link comes from your child's device."
          : 'The person who sent this link will see which apps are used on this device and can set rules and lock it. Only continue if your parent gave you this link.'}
      </p>
    </Modal>
  );
}
