import React from 'react';
import Icon from '../../icons.js';

export default function Collapsible({ title, icon, open, onToggle, children, colors, spacing, radius }) {
  return (
    <div style={{
      backgroundColor: colors.surface.elevated,
      borderRadius: `${radius.lg}px`,
      marginBottom: `${spacing.md}px`,
      overflow: 'hidden',
    }}>
      <button
        type="button"
        aria-expanded={!!open}
        onClick={() => { window.callBare('haptic:tap'); onToggle(); }}
        style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          width: '100%', minHeight: '44px', padding: '14px 16px',
          border: 'none', background: 'none', textAlign: 'left', cursor: 'pointer',
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`, fontSize: '14px', fontWeight: '600', color: colors.text.primary }}>
          {icon && <Icon name={icon} size={18} color={colors.text.secondary} />}
          {title}
        </span>
        <span aria-hidden="true" style={{
          fontSize: '16px', color: colors.text.muted, transition: 'transform 0.3s',
          transform: open ? 'rotate(90deg)' : 'rotate(0deg)', display: 'inline-block',
        }}>&rsaquo;</span>
      </button>
      {/* A grid row grows to whatever the content needs, also with larger text. */}
      <div style={{
        display: 'grid', gridTemplateRows: open ? '1fr' : '0fr',
        visibility: open ? 'visible' : 'hidden',
        transition: 'grid-template-rows 0.35s cubic-bezier(0.4, 0, 0.2, 1), visibility 0.35s',
      }}>
        <div style={{ overflow: 'hidden', minHeight: 0 }}>
          <div style={{ padding: '0 16px 14px' }}>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}
