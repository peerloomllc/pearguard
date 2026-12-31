import React from 'react';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';

// child: { displayName }, or { all: true } for every child at once.
export default function UnlockModal({ child, visible, onClose, onUnlock }) {
  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={child?.all ? 'Unlock all children?' : `Unlock ${child?.displayName}'s device?`}
      footer={<>
        <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>Cancel</Button>
        <Button
          icon="LockSimpleOpen"
          onClick={(e) => {
            // The second half of a double tap on the button that opened this.
            if (e.detail > 1) return;
            window.callBare('haptic:tap');
            onUnlock();
          }}
          style={{ flex: 1 }}
        >
          Unlock
        </Button>
      </>}
    >
      <div style={{ textAlign: 'center' }}>
        {child?.all
          ? 'They can use their devices again right away. Limits and blocked times still apply.'
          : `${child?.displayName} can use it again right away. Limits and blocked times still apply.`}
      </div>
    </Modal>
  );
}
