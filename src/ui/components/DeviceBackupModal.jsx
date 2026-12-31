import React, { useState, useEffect } from 'react';
import Button from './primitives/Button.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';

// Settings: save a backup of the parent's children, rules and settings to a file.
export default function DeviceBackupModal({ visible, onClose }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(null); // number of children in the file
  const [errorPopup, showError] = useErrorPopup();

  useEffect(() => { if (!visible) setSaved(null); }, [visible]);

  async function save() {
    window.callBare('haptic:tap');
    setBusy(true);
    try {
      const res = await window.callBare('backup:export');
      await window.callBare('file:save', { filename: `pearguard-backup-${Date.now()}.json`, content: res.json });
      setSaved(res.peerCount);
    } catch (e) {
      showError(String(e?.message || e));
    }
    setBusy(false);
  }

  return (<>
    <Modal
      visible={visible}
      onClose={onClose}
      title={saved === null ? 'Save a backup?' : 'Backup saved'}
      footer={saved === null ? <>
        <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>Cancel</Button>
        <Button disabled={busy} onClick={save} style={{ flex: 1 }}>Save backup</Button>
      </> : <Button onClick={onClose} style={{ flex: 1 }}>Done</Button>}
    >
      <div style={{ textAlign: 'center' }}>
        {saved === null
          ? "The file holds your children, their rules and your settings. Anyone who has it can control your children's devices. Keep it where only you can open it, for example in a password manager. Do not send it by email or chat."
          : `It holds ${saved} ${saved === 1 ? 'child' : 'children'} and their rules. Anyone who has the file can control their ${saved === 1 ? 'device' : 'devices'}, so keep it where only you can open it.`}
      </div>
    </Modal>
    {errorPopup}
  </>);
}
