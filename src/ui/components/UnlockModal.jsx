import React from 'react';
import Modal from './primitives/Modal.jsx';
import Button from './primitives/Button.jsx';
import { t } from '../../i18n.js'

// child: { displayName }, or { all: true } for every child at once.
export default function UnlockModal({ child, visible, onClose, onUnlock }) {
  return (
    <Modal
      visible={visible}
      onClose={onClose}
      title={child?.all ? t('Unlock all children?') : t('Unlock {name}\'s device?', { name: child?.displayName })}
      footer={<>
        <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>{t('Cancel')}</Button>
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
          {t('Unlock')}
        </Button>
      </>}
    >
      <div style={{ textAlign: 'center' }}>
        {child?.all
          ? t('They can use their devices again right away. Limits and blocked times still apply.')
          : t('{name} can use it again right away. Limits and blocked times still apply.', { name: child?.displayName })}
      </div>
    </Modal>
  );
}
