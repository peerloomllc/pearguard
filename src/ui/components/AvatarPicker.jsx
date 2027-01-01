import React, { useState } from 'react'
import { useTheme } from '../theme.js'
import Modal from './primitives/Modal.jsx'
import Button from './primitives/Button.jsx'
import { PRESETS, PRESET_IDS } from './presetAvatars.js'
import Avatar from './Avatar.jsx'
import { t } from '../../i18n.js'

export default function AvatarPicker({ currentAvatar, name, onSave, onCancel }) {
  const { colors, spacing } = useTheme()
  const [selected, setSelected] = useState(currentAvatar)

  function selectPreset(id) {
    setSelected({ type: 'preset', id })
  }

  const isPresetSelected = selected && selected.type === 'preset'
  const selectedPresetId = isPresetSelected ? selected.id : null

  return (
    <Modal
      visible
      onClose={onCancel}
      title={t('Choose Avatar')}
      footer={<>
        <Button variant="secondary" style={{ flex: 1 }} onClick={onCancel}>{t('Cancel')}</Button>
        <Button style={{ flex: 1 }} onClick={() => onSave(selected)} disabled={!selected}>{t('Save')}</Button>
      </>}
    >
      <div style={{ display: 'flex', justifyContent: 'center', marginBottom: `${spacing.base}px` }}>
        <Avatar avatar={selected} name={name} size={80} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(54px, 1fr))', gap: `${spacing.xs}px`, justifyItems: 'center' }}>
        {PRESET_IDS.map((id) => (
          <button
            key={id}
            aria-label={id}
            aria-pressed={selectedPresetId === id}
            style={{
              cursor: 'pointer',
              background: 'none',
              padding: '2px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: selectedPresetId === id ? `3px solid ${colors.primary}` : '3px solid transparent',
              borderRadius: '50%',
            }}
            onClick={() => selectPreset(id)}
          >
            <Avatar avatar={{ type: 'preset', id }} name="" size={44} />
          </button>
        ))}
      </div>
    </Modal>
  )
}
