import { useState } from 'react';
import Modal from './Modal.jsx';
import Button from './Button.jsx';
import { t } from '../../../i18n.js'

export default function ErrorPopup({ title = t('That did not work'), text = 'Please try again.', onClose }) {
  return (
    <Modal visible role="alertdialog" onClose={onClose} title={title} footer={<Button style={{ flex: 1 }} onClick={onClose}>{t('OK')}</Button>}>
      <div style={{ textAlign: 'center' }}>{text}</div>
    </Modal>
  );
}

// const [errorPopup, showError] = useErrorPopup();   showError('Text', 'Title'), both optional
export function useErrorPopup() {
  const [error, setError] = useState(null);
  return [
    error && <ErrorPopup {...error} onClose={() => setError(null)} />,
    (text, title) => setError({ text, title }),
  ];
}
