import React, { useState, useEffect } from 'react';
import { useTheme } from '../theme.js';
import Icon from '../icons.js';
import Button from './primitives/Button.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import RulesTransferModal from './RulesTransferModal.jsx';
import { t } from '../../i18n.js'

export default function AdvancedTab({ child, onUnpair }) {
  const { colors, spacing, typography, radius } = useTheme();
  const [transferMode, setTransferMode] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [errorPopup, showError] = useErrorPopup();

  function openTransfer(mode) {
    window.callBare('haptic:tap');
    setTransferMode(mode);
  }

  async function handleRemove() {
    window.callBare('haptic:tap');
    try {
      await window.callBare('child:unpair', { childPublicKey: child.publicKey });
    } catch {
      showError();
      return;
    }
    setConfirmRemove(false);
    onUnpair?.();
  }

  // Rule sets kept from children that were unpaired. A child rotates its
  // identity when it is unpaired, so it comes back as a new device and its old
  // rules cannot be matched to it automatically: the parent picks.
  const [archives, setArchives] = useState([]);
  const [restoring, setRestoring] = useState(null);
  const [restoreNote, setRestoreNote] = useState(null);

  useEffect(() => {
    window.callBare('rules:archives')
      .then((r) => setArchives((r && r.archives) || []))
      .catch(() => {});
  }, [child.publicKey]);

  async function restoreArchive(a) {
    setRestoring(a.key);
    setRestoreNote(null);
    try {
      const res = await window.callBare('rules:restoreArchive', { archiveKey: a.key, targetChildPubKey: child.publicKey });
      if (res && res.ok) setRestoreNote(t(res.appCount === 1 ? 'Restored {name}\'s rules to the 1 app on this device.' : 'Restored {name}\'s rules to the {n} apps on this device.', { name: a.displayName, n: res.appCount }));
      else showError(t('Those rules are no longer available.'));
    } catch {
      showError(t('Could not restore those rules.'));
    } finally {
      setRestoring(null);
    }
  }

  return (
    <div style={{ padding: `${spacing.base}px`, display: 'flex', flexDirection: 'column', gap: `${spacing.lg}px` }}>
      <Section title={t('Copy rules')} colors={colors} spacing={spacing} typography={typography} radius={radius}>
        <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
          {t('Save {name}\'s rules to a file, or use the rules from a saved file.', { name: child.displayName })}
        </p>
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, justifyContent: 'center' }}>
          <Button variant="secondary" icon="Export" onClick={() => openTransfer('export')} style={{ flex: 1 }}>{t('Save to file')}</Button>
          <Button variant="secondary" icon="DownloadSimple" onClick={() => openTransfer('import')} style={{ flex: 1 }}>{t('Use a file')}</Button>
        </div>
      </Section>

      {archives.length > 0 && (
        <Section title={t('Restore Kept Rules')} colors={colors} spacing={spacing} typography={typography} radius={radius}>
          <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
            {t('Rules kept from a device you unpaired. Applying a set only affects apps installed on {name}\'s device.', { name: child.displayName })}
          </p>
          {archives.map((a) => (
            <div key={a.key} style={{
              display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
              padding: `${spacing.sm}px 0`, borderTop: `1px solid ${colors.divider}`,
            }}>
              <div style={{ flex: 1 }}>
                <div style={{ ...typography.body, color: colors.text.primary }}>{a.displayName}</div>
                <div style={{ ...typography.caption, color: colors.text.muted }}>
                  {t(a.appCount === 1 ? '1 app' : '{n} apps', { n: a.appCount })}
                  {a.scheduleCount > 0 ? t(a.scheduleCount === 1 ? ', 1 blocked time' : ', {n} blocked times', { n: a.scheduleCount }) : ''}
                  {a.hasScreenTimeLimit ? t(', screen time limit') : ''}
                  {a.archivedAt ? ' ' + t('· unpaired {date}', { date: new Date(a.archivedAt).toLocaleDateString() }) : ''}
                </div>
              </div>
              <Button
                variant="secondary"
                disabled={restoring === a.key}
                onClick={() => { window.callBare('haptic:tap'); restoreArchive(a); }}
              >
                {restoring === a.key ? t('Restoring...') : t('Restore')}
              </Button>
            </div>
          ))}
          {restoreNote && (
            <p role="status" style={{ ...typography.caption, color: colors.text.secondary, marginBottom: 0, textAlign: 'center' }}>
              {restoreNote}
            </p>
          )}
        </Section>
      )}

      <Section title={t('Unpair')} colors={colors} spacing={spacing} typography={typography} radius={radius}>
        <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
          {t('Removing {name} unpairs this device. You\'ll need to re-pair to monitor it again. Their rules are kept, so you can put them back if you do.', { name: child.displayName })}
        </p>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Button variant="danger" icon="Trash" onClick={() => { window.callBare('haptic:tap'); setConfirmRemove(true); }}>
            {t('Unpair {name}', { name: child.displayName })}
          </Button>
        </div>
      </Section>

      <Modal
        visible={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={t('Unpair from {name}?', { name: child.displayName })}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setConfirmRemove(false); }} style={{ flex: 1 }}>{t('Cancel')}</Button>
          <Button variant="danger" icon="Trash" onClick={handleRemove} style={{ flex: 1 }}>{t('Unpair')}</Button>
        </>}
      >
        {t('This removes {name} from your dashboard and deletes their app history, alerts and requests from this phone. The rules are kept. To monitor this device again, you need to pair it again.', { name: child.displayName })}
      </Modal>

      <RulesTransferModal
        visible={transferMode !== null}
        mode={transferMode || 'export'}
        child={child}
        onClose={() => setTransferMode(null)}
      />
      {errorPopup}
    </div>
  );
}

function Section({ title, colors, spacing, typography, radius, children }) {
  return (
    <div style={{
      backgroundColor: colors.surface.elevated,
      borderRadius: `${radius.lg}px`,
      padding: `${spacing.base}px`,
    }}>
      <div style={{ ...typography.subheading, color: colors.text.primary, fontWeight: 600, marginBottom: `${spacing.sm}px`, textAlign: 'center' }}>
        {title}
      </div>
      {children}
    </div>
  );
}
