// What's new (../proposals/2026-12-22-whats-new.md in the suite folder): the
// notes since the last version this phone saw, once after an update, and every
// version from About. whats-new.json is written by scripts/release.sh,
// whatsNew.js decides what to show.
//
// Parents only: the notes are written for them, and a child's phone has no About.

import React, { useEffect } from 'react';
import { useTheme } from '../theme.js';
import Button from './primitives/Button.jsx';
import BottomSheet from './primitives/BottomSheet.jsx';
import { whatsNew, boldParts } from '../whatsNew.js';
import RELEASE_NOTES from '../../../whats-new.json';
import { t } from '../../i18n.js'

const SEEN = 'whatsNew:seen';
const version = () => window.__pearVersion || '';
const setSeen = (value) => window.callBare('pref:set', { key: SEEN, value }).catch(() => {});

// The sections to show after an update, or null. A phone that has never seen
// the welcome card is a new install.
export async function readWhatsNew() {
  if (!version()) return null;
  const seen = await window.callBare('pref:get', { key: SEEN });
  const used = await window.callBare('pref:get', { key: 'onboarding:welcomeSeen' });
  const next = whatsNew(RELEASE_NOTES, { version: version(), seen: seen || null, used: !!used });
  if (!next.sections && next.seen && next.seen !== seen) setSeen(next.seen);
  return next.sections;
}

function Sections({ sections }) {
  const { colors, typography, spacing } = useTheme();
  return sections.map((s) => (
    <div key={s.title}>
      <div style={{ ...typography.subheading, color: colors.primary, textAlign: 'center', margin: `${spacing.md}px 0 ${spacing.sm}px` }}>{s.title}</div>
      <ul style={{ margin: 0, paddingLeft: '20px', color: colors.text.secondary, lineHeight: 1.5 }}>
        {s.items.map((item, i) => (
          <li key={i} style={{ marginBottom: `${spacing.sm}px` }}>
            {boldParts(item).map((p, j) => (p.bold ? <b key={j} style={{ color: colors.text.primary }}>{p.text}</b> : p.text))}
          </li>
        ))}
      </ul>
    </div>
  ));
}

// Without sections: every version, for About.
export default function WhatsNew({ sections, onClose }) {
  const { colors, typography, spacing } = useTheme();
  // Seen once it is on screen.
  useEffect(() => { if (version()) setSeen(version()); }, []);
  return (
    <BottomSheet
      onClose={onClose}
      title={t('What\'s new in PearGuard')}
      footer={(close) => <Button style={{ width: '100%' }} onClick={() => { window.callBare('haptic:tap'); close(); }}>{t('OK')}</Button>}
    >
      {sections
        ? <Sections sections={sections} />
        : RELEASE_NOTES.map((e) => (
          <div key={e.version} style={{ marginBottom: `${spacing.lg}px` }}>
            <div style={{ ...typography.heading, color: colors.text.primary, textAlign: 'center' }}>{e.version}</div>
            <Sections sections={e.sections} />
          </div>
        ))}
    </BottomSheet>
  );
}
