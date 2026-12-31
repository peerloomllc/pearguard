import React, { useState } from 'react';
import { useTheme } from '../theme.js';
import Button from './primitives/Button.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';

// Unified modal for exporting and importing a child's rules via clipboard.
// mode: 'export' | 'import'
export default function RulesTransferModal({ visible, mode, child, onClose }) {
  const { colors, spacing, typography } = useTheme();
  const [stage, setStage] = useState('idle'); // idle | working | preview | applied
  const [json, setJson] = useState('');
  const [preview, setPreview] = useState(null);
  const [errorPopup, showError] = useErrorPopup();

  React.useEffect(() => {
    if (!visible) {
      setStage('idle'); setJson(''); setPreview(null);
    }
  }, [visible]);

  async function handleExport() {
    window.callBare('haptic:tap');
    setStage('working');
    try {
      const res = await window.callBare('rules:export', { childPubKey: child.publicKey });
      const safeName = (child.displayName || 'child').replace(/[^a-z0-9_-]+/gi, '_');
      const filename = `pearguard-rules-${safeName}-${Date.now()}.json`;
      await window.callBare('file:save', { filename, content: res.json });
      setStage('applied');
    } catch (e) {
      showError(String(e?.message || e));
      setStage('idle');
    }
  }

  async function handlePickAndPreview() {
    window.callBare('haptic:tap');
    setStage('working');
    try {
      const picked = await window.callBare('file:pick');
      if (!picked || picked.canceled) { setStage('idle'); return; }
      const text = picked.content || '';
      if (!text.trim()) throw new Error('Selected file is empty.');
      const prev = await window.callBare('rules:import:preview', {
        jsonString: text,
        targetChildPubKey: child.publicKey,
      });
      setJson(text);
      setPreview(prev);
      setStage('preview');
    } catch (e) {
      showError(String(e?.message || e));
      setStage('idle');
    }
  }

  async function handleApply() {
    window.callBare('haptic:tap');
    setStage('working');
    try {
      await window.callBare('rules:import:apply', {
        jsonString: json,
        targetChildPubKey: child.publicKey,
      });
      setStage('applied');
    } catch (e) {
      showError(String(e?.message || e));
      setStage('preview');
    }
  }

  const isExport = mode === 'export';
  const title = stage === 'applied'
    ? (isExport ? 'Rules saved' : 'Rules changed')
    : (isExport ? `Save ${child.displayName}'s rules?` : `Use a rules file for ${child.displayName}?`);

  return (<>
    <Modal
      visible={visible}
      onClose={onClose}
      title={title}
      footer={renderFooter()}
    >
      {renderBody()}
    </Modal>
    {errorPopup}
  </>);

  function renderBody() {
    if (stage === 'working') {
      return <div style={{ textAlign: 'center', color: colors.text.muted }}>Working...</div>;
    }
    if (isExport) {
      if (stage === 'applied') {
        return (
          <div style={{ textAlign: 'center' }}>
            To use them for another child, open that child, tap Advanced and then "Use a file".
          </div>
        );
      }
      return (
        <div style={{ textAlign: 'center' }}>
          The file holds {child.displayName}'s apps, limits and blocked times. Your PIN is not in it.
        </div>
      );
    }
    // Import mode
    if (stage === 'applied') {
      return (
        <div style={{ textAlign: 'center' }}>
          {child.displayName}'s device gets them the next time it connects.
        </div>
      );
    }
    if (stage === 'preview' && preview) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.sm}px`, ...typography.body, color: colors.text.primary }}>
          <div>Importing from <strong>{short(preview.sourceChildPubKey)}</strong> into <strong>{child.displayName}</strong>.</div>
          <Row color={colors.success} label="Apps added" count={preview.appsAdded.length} items={preview.appsAdded} />
          <Row color={colors.error}   label="Apps removed" count={preview.appsRemoved.length} items={preview.appsRemoved} />
          <Row color={colors.primary} label="Apps changed" count={preview.appsChanged.length} items={preview.appsChanged} />
          <Row color={colors.text.muted} label="Left out, not on this device" count={(preview.appsSkipped || []).length} items={preview.appsSkipped || []} />
          <div>Blocked times: {preview.schedulesChanged ? 'replaced' : 'unchanged'}</div>
          <div style={{ color: colors.text.muted, marginTop: `${spacing.sm}px` }}>
            Your PIN and the lock stay as they are.
          </div>
        </div>
      );
    }
    return (
      <div style={{ textAlign: 'center' }}>
        Choose the file. You see the changes before anything happens.
      </div>
    );
  }

  function renderFooter() {
    if (stage === 'working') return null;
    if (isExport) {
      if (stage === 'applied') {
        return <Button onClick={onClose} style={{ flex: 1 }}>Done</Button>;
      }
      return (
        <>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>Cancel</Button>
          <Button icon="Export" onClick={handleExport} style={{ flex: 1 }}>Save file</Button>
        </>
      );
    }
    // Import
    if (stage === 'applied') {
      return <Button onClick={onClose} style={{ flex: 1 }}>Done</Button>;
    }
    if (stage === 'preview') {
      return (
        <>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>Cancel</Button>
          <Button icon="Check" onClick={handleApply} style={{ flex: 1 }}>Apply</Button>
        </>
      );
    }
    return (
      <>
        <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); onClose(); }} style={{ flex: 1 }}>Cancel</Button>
        <Button icon="ClipboardText" onClick={handlePickAndPreview} style={{ flex: 1 }}>Choose file</Button>
      </>
    );
  }
}

function Row({ color, label, count, items }) {
  if (count === 0) return <div style={{ color: 'inherit', opacity: 0.6 }}>{label}: 0</div>;
  const names = items.map(i => i.appName || i.packageName);
  return (
    <div>
      <span style={{ color, fontWeight: 600 }}>{label}: {count}</span>
      <span style={{ opacity: 0.7, marginLeft: 8 }}>{names.slice(0, 3).join(', ')}{names.length > 3 ? ` +${names.length - 3} more` : ''}</span>
    </div>
  );
}

function short(k) { return (k || '').slice(0, 8); }
