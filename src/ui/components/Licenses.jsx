// About > Open source licenses: the packages in the app with the full text of their
// licenses, one row per license. The list comes from scripts/licenses.mjs.

import React, { useState } from 'react';
import { useTheme } from '../theme.js';
import Button from './primitives/Button.jsx';
import BottomSheet from './primitives/BottomSheet.jsx';
import Icon from '../icons.js';
import LICENSES from '../../../licenses.json';
import { t } from '../../i18n.js'

export default function Licenses({ onClose }) {
  const { colors, typography, spacing } = useTheme();
  const [shown, setShown] = useState(null);
  const count = { ...typography.caption, color: colors.text.secondary };
  return (
    <BottomSheet
      onClose={onClose}
      title={t('Open source licenses')}
      footer={(close) => <Button style={{ width: '100%' }} onClick={() => { window.callBare('haptic:tap'); close(); }}>{t('OK')}</Button>}
    >
      {LICENSES.map(({ license, texts }) => {
        const on = shown === license;
        return (
          <div key={license} style={{ borderTop: `1px solid ${colors.border}` }}>
            <button
              onClick={() => { window.callBare('haptic:tap'); setShown(on ? null : license); }}
              aria-expanded={on}
              style={{ width: '100%', minHeight: '48px', display: 'flex', alignItems: 'center', gap: `${spacing.sm}px`, padding: `${spacing.sm}px 0`, background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', ...typography.body, color: colors.text.primary }}
            >
              <span style={{ flex: 1 }}>{license}</span>
              <span style={count}>{texts.reduce((n, t) => n + t.packages.length, 0)}</span>
              <Icon name={on ? 'CaretDown' : 'CaretRight'} size={16} color={colors.text.muted} />
            </button>
            {on && texts.map((t) => (
              <div key={t.packages[0]} style={{ ...typography.caption, lineHeight: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere', color: colors.text.secondary, paddingBottom: `${spacing.lg}px` }}>
                <div style={{ color: colors.text.primary, paddingBottom: `${spacing.sm}px` }}>{t.packages.join('\n')}</div>
                {t.text}
              </div>
            ))}
          </div>
        );
      })}
    </BottomSheet>
  );
}
