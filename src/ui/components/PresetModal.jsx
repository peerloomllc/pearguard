import React, { useState } from 'react';
import { useTheme } from '../theme.js';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Button from './primitives/Button.jsx';
import { PRESET_LIST, composePreset } from '../../presets.js';
import { t } from '../../i18n.js'
import { tx } from '../tx.js';

// Onboarding setup presets. Composes a starting policy (daily cap + category
// limits + bedtime by age, or a strict allowlist-only mode) and pushes it over
// the existing policy:update path. Reachable from RulesTab.
export default function PresetModal({ childPublicKey, policy, visible, onClose, onApplied }) {
  const { colors, typography, spacing, radius } = useTheme();
  const [selected, setSelected] = useState(null);
  const [applying, setApplying] = useState(false);
  const [applied, setApplied] = useState(null);
  const [errorPopup, showError] = useErrorPopup();

  function close() {
    setSelected(null);
    setApplying(false);
    setApplied(null);
    onClose();
  }

  async function apply(preset) {
    window.callBare('haptic:tap');
    setApplying(true);
    try {
      const composed = composePreset(preset.id, policy || {});
      await window.callBare('policy:update', { childPublicKey, policy: composed });
      setApplied(preset);
      onApplied?.();
    } catch (e) {
      console.error('apply preset failed:', e);
      showError();
    } finally {
      setApplying(false);
    }
  }

  const cardStyle = {
    width: '100%', textAlign: 'left', cursor: 'pointer',
    background: colors.surface.card, border: `1px solid ${colors.border}`,
    borderRadius: `${radius.md}px`, padding: `${spacing.md}px`,
    marginBottom: `${spacing.sm}px`,
  };

  let title = t('Quick setup');
  if (applied) title = t('Preset applied');
  else if (selected) title = t('Apply the {label} preset?', { label: selected.label });

  return (<>
    <Modal
      visible={visible}
      onClose={close}
      title={title}
      footer={applied
        ? <Button onClick={() => { window.callBare('haptic:tap'); close(); }} style={{ flex: 1 }}>{t('Done')}</Button>
        : selected
          ? <>
              <Button variant="secondary" disabled={applying} onClick={() => { window.callBare('haptic:tap'); setSelected(null); }} style={{ flex: 1 }}>{t('Back')}</Button>
              <Button disabled={applying} onClick={() => apply(selected)} style={{ flex: 1 }}>{t('Apply')}</Button>
            </>
          : <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); close(); }} style={{ flex: 1 }}>{t('Cancel')}</Button>}
    >
      {applied ? (
        <div style={{ textAlign: 'center', ...typography.body, color: colors.text.primary }}>
          {tx('The {label} rules are on. You can change them in Rules and Apps.', { label: <strong>{applied.label}</strong> })}
        </div>
      ) : selected ? (
        <div style={{ ...typography.body, color: colors.text.secondary }}>
          <p style={{ marginTop: 0 }}>{selected.description}</p>
          <p style={{ ...typography.caption, color: colors.text.muted }}>
            {selected.id === 'allowlist'
              ? t('This blocks every app now and clears limits and bedtime. You then approve the apps you want in the Apps tab.')
              : t('This replaces the daily limit, the category limits and bedtime. Apps you approved stay approved.')}
          </p>
        </div>
      ) : (
        <>
          <div style={{ ...typography.caption, color: colors.text.secondary, marginBottom: `${spacing.md}px` }}>
            {t('Choose an age. You can change everything later.')}
          </div>
          {PRESET_LIST.map((preset) => (
            <button key={preset.id} style={cardStyle} onClick={() => { window.callBare('haptic:tap'); setSelected(preset); }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: `${spacing.sm}px` }}>
                <span style={{ ...typography.body, color: colors.text.primary, fontWeight: '600' }}>{preset.label}</span>
                <span style={{ ...typography.caption, color: colors.text.muted }}>{preset.ageHint}</span>
              </div>
              <div style={{ ...typography.caption, color: colors.text.secondary, marginTop: '2px' }}>{preset.description}</div>
            </button>
          ))}
        </>
      )}
    </Modal>
    {errorPopup}
  </>);
}
