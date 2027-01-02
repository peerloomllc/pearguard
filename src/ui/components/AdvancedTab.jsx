import React, { useState, useEffect } from 'react';
import { useTheme } from '../theme.js';
import Icon from '../icons.js';
import Button from './primitives/Button.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import RulesTransferModal from './RulesTransferModal.jsx';

export default function AdvancedTab({ child, onUnpair }) {
  const { colors, spacing, typography, radius } = useTheme();
  const [transferMode, setTransferMode] = useState(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [parentsState, setParentsState] = useState({ myPublicKey: null, synced: false, parents: [] });
  const [removeParentTarget, setRemoveParentTarget] = useState(null);
  const [removingParentKey, setRemovingParentKey] = useState(null);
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

  useEffect(() => {
    let active = true;
    const loadParents = () => {
      window.callBare('child:listParents', { childPublicKey: child.publicKey })
        .then((res) => {
          if (active && res) setParentsState(res);
        })
        .catch(() => {});
    };
    loadParents();
    const unsub = window.onBareEvent('parents:updated', (data) => {
      if (!data || !data.childPublicKey || data.childPublicKey === child.publicKey) loadParents();
    });
    return () => { active = false; unsub(); };
  }, [child.publicKey]);

  async function handleRemoveCoParent() {
    if (!removeParentTarget) return;
    window.callBare('haptic:tap');
    const target = removeParentTarget;
    setRemovingParentKey(target.publicKey);
    try {
      const res = await window.callBare('parent:remove', {
        childPublicKey: child.publicKey,
        targetParentKey: target.publicKey,
      });
      if (!res || !res.ok) {
        if (res && res.reason === 'last-parent') showError('You cannot remove the last parent on this device.');
        else showError('Could not remove that parent. Please try again.');
        return;
      }
      setRemoveParentTarget(null);
      const refreshed = await window.callBare('child:listParents', { childPublicKey: child.publicKey }).catch(() => null);
      if (refreshed) setParentsState(refreshed);
    } catch {
      showError('Could not remove that parent. Please try again.');
    } finally {
      setRemovingParentKey(null);
    }
  }

  async function restoreArchive(a) {
    setRestoring(a.key);
    setRestoreNote(null);
    try {
      const res = await window.callBare('rules:restoreArchive', { archiveKey: a.key, targetChildPubKey: child.publicKey });
      if (res && res.ok) setRestoreNote(`Restored ${a.displayName}'s rules to the ${res.appCount} app${res.appCount === 1 ? '' : 's'} on this device.`);
      else showError('Those rules are no longer available.');
    } catch {
      showError('Could not restore those rules.');
    } finally {
      setRestoring(null);
    }
  }

  return (
    <div style={{ padding: `${spacing.base}px`, display: 'flex', flexDirection: 'column', gap: `${spacing.lg}px` }}>
      <Section title="Copy rules" colors={colors} spacing={spacing} typography={typography} radius={radius}>
        <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
          Save {child.displayName}'s rules to a file, or use the rules from a saved file.
        </p>
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, justifyContent: 'center' }}>
          <Button variant="secondary" icon="Export" onClick={() => openTransfer('export')} style={{ flex: 1 }}>Save to file</Button>
          <Button variant="secondary" icon="DownloadSimple" onClick={() => openTransfer('import')} style={{ flex: 1 }}>Use a file</Button>
        </div>
      </Section>

      {archives.length > 0 && (
        <Section title="Restore Kept Rules" colors={colors} spacing={spacing} typography={typography} radius={radius}>
          <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
            Rules kept from a device you unpaired. Applying a set only affects apps installed on {child.displayName}'s device.
          </p>
          {archives.map((a) => (
            <div key={a.key} style={{
              display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
              padding: `${spacing.sm}px 0`, borderTop: `1px solid ${colors.divider}`,
            }}>
              <div style={{ flex: 1 }}>
                <div style={{ ...typography.body, color: colors.text.primary }}>{a.displayName}</div>
                <div style={{ ...typography.caption, color: colors.text.muted }}>
                  {a.appCount} app{a.appCount === 1 ? '' : 's'}
                  {a.scheduleCount > 0 ? `, ${a.scheduleCount} blocked time${a.scheduleCount === 1 ? '' : 's'}` : ''}
                  {a.hasScreenTimeLimit ? ', screen time limit' : ''}
                  {a.archivedAt ? ` \u00b7 unpaired ${new Date(a.archivedAt).toLocaleDateString()}` : ''}
                </div>
              </div>
              <Button
                variant="secondary"
                disabled={restoring === a.key}
                onClick={() => { window.callBare('haptic:tap'); restoreArchive(a); }}
              >
                {restoring === a.key ? 'Restoring...' : 'Restore'}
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

      {parentsState.synced && parentsState.parents.length > 0 && (
        <Section title="Parents" colors={colors} spacing={spacing} typography={typography} radius={radius}>
          <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
            Parents paired with {child.displayName}'s device. Removing another parent cuts off their access right away.
          </p>
          {parentsState.parents.map((p) => {
            const isSelf = p.publicKey === parentsState.myPublicKey;
            const canRemove = !isSelf && parentsState.parents.length > 1 && !p.removalPending && removingParentKey !== p.publicKey;
            const statusText = p.isOnline ? 'Online' : 'Offline';
            const pairedText = p.pairedAt ? `paired ${new Date(p.pairedAt).toLocaleDateString()}` : '';
            const meta = [statusText, pairedText, p.removalPending ? 'Removal pending' : ''].filter(Boolean).join(' \u00b7 ');
            return (
              <div key={p.publicKey} style={{
                display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`,
                padding: `${spacing.sm}px 0`, borderTop: `1px solid ${colors.divider}`,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ ...typography.body, color: colors.text.primary, wordBreak: 'break-word' }}>
                    {p.displayName}{isSelf ? ' (You)' : ''}
                  </div>
                  <div style={{ ...typography.caption, color: colors.text.muted }}>
                    {meta}
                  </div>
                </div>
                {!isSelf && (
                  <Button
                    variant="danger"
                    disabled={!canRemove}
                    onClick={() => { window.callBare('haptic:tap'); setRemoveParentTarget(p); }}
                  >
                    {p.removalPending ? 'Pending...' : 'Remove'}
                  </Button>
                )}
              </div>
            );
          })}
        </Section>
      )}

      <Section title="Unpair" colors={colors} spacing={spacing} typography={typography} radius={radius}>
        <p style={{ ...typography.body, color: colors.text.muted, margin: 0, marginBottom: `${spacing.md}px`, textAlign: 'center' }}>
          Removing {child.displayName} unpairs this device. You'll need to re-pair to monitor it again.
          Their rules are kept, so you can put them back if you do.
        </p>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Button variant="danger" icon="Trash" onClick={() => { window.callBare('haptic:tap'); setConfirmRemove(true); }}>
            Unpair {child.displayName}
          </Button>
        </div>
      </Section>

      <Modal
        visible={confirmRemove}
        onClose={() => setConfirmRemove(false)}
        title={`Unpair from ${child.displayName}?`}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setConfirmRemove(false); }} style={{ flex: 1 }}>Cancel</Button>
          <Button variant="danger" icon="Trash" onClick={handleRemove} style={{ flex: 1 }}>Unpair</Button>
        </>}
      >
        This removes {child.displayName} from your dashboard and deletes their app history, alerts and requests from this phone. The rules are kept. To monitor this device again, you need to pair it again.
      </Modal>

      <Modal
        visible={removeParentTarget !== null}
        onClose={() => setRemoveParentTarget(null)}
        title={removeParentTarget ? `Remove ${removeParentTarget.displayName}?` : ''}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setRemoveParentTarget(null); }} style={{ flex: 1 }}>Cancel</Button>
          <Button variant="danger" icon="Trash" disabled={removingParentKey !== null} onClick={handleRemoveCoParent} style={{ flex: 1 }}>Remove</Button>
        </>}
      >
        {removeParentTarget && (
          <span>
            {removeParentTarget.displayName} will immediately lose access to {child.displayName}'s device
            {removeParentTarget.pairedAt ? ` (paired ${new Date(removeParentTarget.pairedAt).toLocaleDateString()})` : ''}.
            {' '}If you shared a PIN with them, change yours after removing them.
          </span>
        )}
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
