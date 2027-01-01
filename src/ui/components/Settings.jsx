import React, { useState, useEffect, useRef } from 'react';
import { useTheme } from '../theme.js';
import Icon from '../icons.js';
import Button from './primitives/Button.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import Chip from './primitives/Chip.jsx';
import Toggle from './primitives/Toggle.jsx';
import Avatar from './Avatar.jsx';
import AvatarPicker from './AvatarPicker.jsx';
import { pickPhoto } from './avatarUtils.js';
import { validatePin, MAX_PIN_LENGTH } from '../../pin-rules.js';
import DeviceBackupModal from './DeviceBackupModal.jsx';
import Collapsible from './primitives/Collapsible.jsx';
import { t } from '../../i18n.js'

const DEFAULT_TIME_OPTIONS = [15, 30, 60, 120];
const DEFAULT_WARNING_THRESHOLDS = [10, 5, 1];
const AVAILABLE_TIME_OPTIONS = [5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240];
const AVAILABLE_WARNING_OPTIONS = [1, 2, 3, 5, 10, 15, 20, 30];

// Long enough to collect a burst of chip taps into one sync, short enough that the
// "Saved." confirmation still feels like a response to what you just did.
const SAVE_DEBOUNCE_MS = 600;

function formatMinutes(min) {
  if (min < 60) return t('{n} min', { n: min });
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (m === 0) return t(h === 1 ? '{n} hour' : '{n} hours', { n: h });
  return h + 'h ' + m + 'm';
}

function ChipSelect({ options, selected, onChange, formatter, colors, spacing, radius }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: `${spacing.sm}px` }}>
      {options.map((val) => {
        const active = selected.includes(val);
        return (
          <Chip
            key={val}
            active={active}
            onClick={() => {
              window.callBare('haptic:tap');
              onChange(active ? selected.filter((v) => v !== val) : [...selected, val].sort((a, b) => a - b));
            }}
          >
            {formatter ? formatter(val) : val}
          </Chip>
        );
      })}
    </div>
  );
}

// A labeled band of related sections. Seven equal-weight collapsibles in a flat
// list read as a wall; grouping gives the page a shape you can skim past.
function SettingsGroup({ title, children, colors, spacing }) {
  return (
    <section style={{ marginBottom: `${spacing.xl}px` }}>
      <h3 style={{
        fontSize: '12px',
        fontWeight: 700,
        letterSpacing: '0.09em',
        textTransform: 'uppercase',
        color: colors.text.muted,
        margin: `0 0 ${spacing.sm}px`,
        paddingLeft: `${spacing.sm}px`,
      }}>
        {title}
      </h3>
      {children}
    </section>
  );
}

// Inline "Saved." line for the auto-saving sections. Rendered under the section
// that changed rather than once at the bottom of the page, so the feedback is where
// the user is actually looking.
function SaveStatus({ status, section, colors, spacing }) {
  if (!status || status.section !== section) return null;
  return (
    <p role="status" style={{ fontSize: '13px', margin: `${spacing.sm}px 0 0`, color: colors.success }}>
      {status.message}
    </p>
  );
}

export default function Settings() {
  const { colors, typography, spacing, radius, theme: currentTheme, setTheme } = useTheme();

  // Collapsible state
  const [pinOpen, setPinOpen] = useState(false);
  const [timeOptsOpen, setTimeOptsOpen] = useState(false);
  const [newAppsOpen, setNewAppsOpen] = useState(false);
  const [warningOpen, setWarningOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  // Screenshot scenes can pre-open a section; a collapsed section photographs as a
  // title bar and tells you nothing about what is inside it.
  const [connectionOpen, setConnectionOpen] = useState(() => (typeof window !== 'undefined' && window.__pearScreenshotOpenSection === 'connection'));
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupOpened, setBackupOpened] = useState(false);
  const [storageOpen, setStorageOpen] = useState(false);
  const [storageBusy, setStorageBusy] = useState(false);
  const [toFree, setToFree] = useState(null); // bytes, while the question is open
  const [freed, setFreed] = useState(null); // bytes, once it is done

  const [errorPopup, showError] = useErrorPopup();

  // Profile state
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [avatar, setAvatar] = useState(null);
  const [showPicker, setShowPicker] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [nameStatus, setNameStatus] = useState(null);
  const [photoLoading, setPhotoLoading] = useState(false);

  // PIN state
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinStatus, setPinStatus] = useState(null);
  const [currentPin, setCurrentPin] = useState(null);
  const [pinRevealed, setPinRevealed] = useState(false);
  const confirmPinRef = useRef(null);

  // Settings state
  const [timeRequestMinutes, setTimeRequestMinutes] = useState(DEFAULT_TIME_OPTIONS);
  const [warningMinutes, setWarningMinutes] = useState(DEFAULT_WARNING_THRESHOLDS);
  // Off means a newly installed app on a child device waits for approval. On means
  // it is allowed straight away and the parent just gets told about it.
  const [autoApproveNewApps, setAutoApproveNewApps] = useState(false);
  // { section: 'time'|'warning', message } or null
  const [settingsStatus, setSettingsStatus] = useState(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const saveTimer = useRef(null);
  const statusTimer = useRef(null);
  // settings:save replaces the whole parentSettings object, so every save sends
  // all three values as they are when it goes out. Building the payload when the
  // save was scheduled let a debounced chip save, firing after the auto-approve
  // toggle, put the toggle back.
  const currentSettings = useRef({ timeRequestMinutes: DEFAULT_TIME_OPTIONS, warningMinutes: DEFAULT_WARNING_THRESHOLDS, autoApproveNewApps: false });

  // Connection / relay state. `relayStatus` is null until the worklet answers, and
  // stays null on a worklet that has no relay at all.
  const [relayEnabled, setRelayEnabled] = useState(true);
  const [relayStatus, setRelayStatus] = useState(null);

  useEffect(() => {
    window.callBare('identity:getName')
      .then(({ displayName, avatar: av }) => {
        const n = displayName || '';
        setName(n);
        setSavedName(n);
        if (av) setAvatar(av);
      })
      .catch(() => {});

    window.callBare('settings:get')
      .then((s) => {
        if (s.timeRequestMinutes) setTimeRequestMinutes(s.timeRequestMinutes);
        if (s.warningMinutes) setWarningMinutes(s.warningMinutes);
        setAutoApproveNewApps(!!s.autoApproveNewApps);
        currentSettings.current = {
          timeRequestMinutes: s.timeRequestMinutes || DEFAULT_TIME_OPTIONS,
          warningMinutes: s.warningMinutes || DEFAULT_WARNING_THRESHOLDS,
          autoApproveNewApps: !!s.autoApproveNewApps,
        };
        setSettingsLoaded(true);
      })
      .catch(() => setSettingsLoaded(true));

    window.callBare('pin:get')
      .then(({ pin }) => { if (pin) setCurrentPin(pin); })
      .catch(() => {});

    window.callBare('relay:status')
      .then((s) => {
        if (!s) return;
        setRelayStatus(s);
        setRelayEnabled(s.enabled !== false);
      })
      .catch(() => {});
  }, []);

  // Refresh the relay counters while the section is open so an escalation happening
  // right now is visible, rather than frozen at whatever it was when Settings mounted.
  useEffect(() => {
    if (!connectionOpen) return undefined;
    const tick = () => window.callBare('relay:status').then((s) => { if (s) setRelayStatus(s); }).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, [connectionOpen]);

  async function handleRelayToggle(checked) {
    setRelayEnabled(checked);
    try {
      await window.callBare('pref:set', { key: 'relay:enabled', value: checked });
    } catch {
      setRelayEnabled(!checked); // put the switch back if the write failed
      showError();
    }
  }

  // Auto-hide revealed PIN when the Parent PIN section collapses.
  useEffect(() => {
    if (!pinOpen) setPinRevealed(false);
  }, [pinOpen]);

  // Leaving the tab with a debounced save still pending must not drop it - that is
  // the exact failure the old Save Settings button had. Flush it on the way out,
  // without touching state, since this component is going away.
  useEffect(() => () => {
    if (statusTimer.current) clearTimeout(statusTimer.current);
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      window.callBare('settings:save', { settings: currentSettings.current }).catch(() => {});
    }
  }, []);

  async function handleNameSave() {
    const trimmed = name.trim();
    if (!trimmed || trimmed === savedName) return;
    setSavingName(true);
    setNameStatus(null);
    try {
      await window.callBare('identity:setName', { name: trimmed });
      setSavedName(trimmed);
      setNameStatus('success');
      setTimeout(() => setNameStatus((s) => (s === 'success' ? null : s)), 2000);
    } catch {
      showError(t('Failed to save name.'));
    } finally {
      setSavingName(false);
    }
  }

  async function handleAvatarSave(newAvatar) {
    setShowPicker(false);
    try {
      await window.callBare('identity:setAvatar', { avatar: newAvatar });
      setAvatar(newAvatar);
    } catch {
      showError();
    }
  }

  async function handlePickPhoto() {
    setPhotoLoading(true);
    try {
      const av = await pickPhoto();
      if (av) {
        await window.callBare('identity:setAvatar', { avatar: av });
        setAvatar(av);
      }
    } catch (e) { if (!/cancel/i.test(e.message)) showError(); }
    setPhotoLoading(false);
  }

  async function handleRemovePhoto() {
    setPhotoLoading(true);
    try {
      await window.callBare('identity:setAvatar', { avatar: null });
      setAvatar(null);
    } catch { showError(); }
    setPhotoLoading(false);
  }

  function handlePinSubmit(e) {
    e.preventDefault();
    const pinError = validatePin(newPin);
    if (pinError) {
      showError(pinError);
      return;
    }
    if (newPin !== confirmPin) {
      showError(t('PINs do not match.'));
      return;
    }
    setPinStatus(null);
    window.callBare('pin:set', { pin: newPin })
      .then(() => {
        setPinStatus('success');
        setNewPin('');
        setConfirmPin('');
        setCurrentPin(newPin);
      })
      .catch((err) => {
        showError(err.message || t('Failed to set PIN. Please try again.'));
      });
  }

  // These two settings used to sit behind a "Save Settings" button at the foot of the
  // page. That button looked global but persisted only these two of the seven
  // sections, so a parent who changed a chip and never scrolled down silently lost
  // it. They now save on change like everything else on this page.
  //
  // Debounced because settings:save is not cheap on the worklet side: it rewrites
  // every child's policy and pushes it to each connected child. Picking four chips
  // in a row should be one sync, not four.
  function persistSettings(patch, section) {
    setSettingsStatus(null);
    currentSettings.current = { ...currentSettings.current, ...patch };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      saveTimer.current = null;
      try {
        await window.callBare('settings:save', { settings: currentSettings.current });
        setSettingsStatus({ section, message: t('Saved and synced to your children.') });
        if (statusTimer.current) clearTimeout(statusTimer.current);
        statusTimer.current = setTimeout(() => setSettingsStatus(null), 2500);
      } catch {
        showError(t('Could not save. Your children still have the previous setting.'));
      }
    }, SAVE_DEBOUNCE_MS);
  }

  // Refusing the change outright, rather than accepting it and declining to persist,
  // keeps what is on screen equal to what is stored. An empty list would leave the
  // child with no options to pick from on the block overlay.
  function handleTimeOptionsChange(v) {
    if (v.length === 0) {
      showError(t('Keep at least one option selected.'));
      return;
    }
    setTimeRequestMinutes(v);
    persistSettings({ timeRequestMinutes: v }, 'time');
  }

  function handleWarningChange(v) {
    if (v.length === 0) {
      showError(t('Keep at least one option selected.'));
      return;
    }
    setWarningMinutes(v);
    persistSettings({ warningMinutes: v }, 'warning');
  }

  // Saves on tap, with no debounce: a switch reads as applied the moment it moves.
  async function handleAutoApproveToggle(checked) {
    const previous = currentSettings.current.autoApproveNewApps;
    setAutoApproveNewApps(checked);
    currentSettings.current = { ...currentSettings.current, autoApproveNewApps: checked };
    try {
      await window.callBare('settings:save', { settings: currentSettings.current });
    } catch {
      currentSettings.current = { ...currentSettings.current, autoApproveNewApps: previous };
      setAutoApproveNewApps(previous);
      showError(t('Failed to save. Try again.'));
    }
  }


  function formatBytes(n) {
    if (!n || n < 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let u = 0;
    let v = n;
    while (v >= 1024 && u < units.length - 1) { v /= 1024; u++; }
    return v.toFixed(v < 10 && u > 0 ? 1 : 0) + ' ' + units[u];
  }

  // One button: look how much there is to free, ask, then delete.
  async function runStorage(method, show) {
    window.callBare('haptic:tap');
    setStorageBusy(true);
    try {
      show(await window.callBare(method));
    } catch {
      setToFree(null);
      showError();
    }
    setStorageBusy(false);
  }

  const inputStyle = {
    padding: '10px',
    border: `1px solid ${colors.edge}`,
    borderRadius: `${radius.md}px`,
    fontSize: '16px',
    minHeight: '44px',
    marginTop: `${spacing.xs}px`,
    backgroundColor: colors.surface.input,
    color: colors.text.primary,
    width: '100%',
    boxSizing: 'border-box',
  };

  const collapsibleProps = { colors, spacing, radius };

  return (
    <div style={{ padding: `${spacing.base}px`, overflowY: 'auto', flex: 1 }}>
      <h2 style={{ ...typography.heading, color: colors.text.primary, marginBottom: `${spacing.lg}px`, textAlign: 'center' }}>{t('Settings')}</h2>

      {/* ── Your profile ───────────────────────────────────────────────────── */}
      <SettingsGroup title={t('Your profile')} colors={colors} spacing={spacing}>

        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: `${spacing.lg}px` }}>
          <Avatar avatar={avatar} name={savedName} size={80} onClick={() => setShowPicker(true)} />
          <div style={{ display: 'flex', gap: '8px', marginTop: `${spacing.sm}px` }}>
            <Button variant="secondary" icon="ImageSquare" disabled={photoLoading} onClick={() => { window.callBare('haptic:tap'); handlePickPhoto(); }}>
              {t('Photo')}
            </Button>
            {avatar && avatar.type === 'custom' && (
              <Button variant="danger" disabled={photoLoading} onClick={() => { window.callBare('haptic:tap'); handleRemovePhoto(); }}>
                {t('Remove')}
              </Button>
            )}
          </div>
        </div>

        {showPicker && (
          <AvatarPicker
            currentAvatar={avatar}
            name={savedName}
            onSave={handleAvatarSave}
            onCancel={() => setShowPicker(false)}
          />
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.sm}px` }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, fontSize: '14px', color: colors.text.secondary }}>
            {t('Parent Name')}
            <input
              type="text"
              value={name}
              onChange={(e) => { setName(e.target.value); setNameStatus(null); }}
              onBlur={handleNameSave}
              placeholder={t('e.g. Mom')}
              style={inputStyle}
            />
          </label>
          {savingName && <p style={{ color: colors.text.muted, fontSize: '13px', margin: 0 }}>{t('Saving...')}</p>}
          {!savingName && nameStatus === 'success' && <p style={{ color: colors.success, fontSize: '13px', margin: 0 }}>{t('Saved.')}</p>}
        </div>
      </SettingsGroup>

      {/* ── What your children experience ──────────────────────────────────── */}
      <SettingsGroup title={t('What your children see')} colors={colors} spacing={spacing}>

      {settingsLoaded && (
        <Collapsible title={t('Extra time to ask for')} icon="Clock" open={timeOptsOpen} onToggle={() => setTimeOptsOpen(o => !o)} {...collapsibleProps}>
          <p style={{ fontSize: '12px', color: colors.text.muted, marginBottom: `${spacing.md}px`, marginTop: 0 }}>
            {t('Your child can ask for these amounts of extra time when an app is blocked.')}
          </p>
          <ChipSelect
            options={AVAILABLE_TIME_OPTIONS}
            selected={timeRequestMinutes}
            onChange={handleTimeOptionsChange}
            formatter={formatMinutes}
            colors={colors}
            spacing={spacing}
            radius={radius}
          />
          <SaveStatus status={settingsStatus} section="time" colors={colors} spacing={spacing} />
        </Collapsible>
      )}

      {settingsLoaded && (
        <Collapsible title={t('Warnings')} icon="Bell" open={warningOpen} onToggle={() => setWarningOpen(o => !o)} {...collapsibleProps}>
          <p style={{ fontSize: '12px', color: colors.text.muted, marginBottom: `${spacing.md}px`, marginTop: 0 }}>
            {t('Your child gets a warning this many minutes before a blocked time starts or a daily limit runs out.')}
          </p>
          <ChipSelect
            options={AVAILABLE_WARNING_OPTIONS}
            selected={warningMinutes}
            onChange={handleWarningChange}
            formatter={(v) => t('{n} min', { n: v })}
            colors={colors}
            spacing={spacing}
            radius={radius}
          />
          <SaveStatus status={settingsStatus} section="warning" colors={colors} spacing={spacing} />
        </Collapsible>
      )}

      {/* New App Installs */}
      {settingsLoaded && (
        <Collapsible title={t('New App Installs')} icon="DownloadSimple" open={newAppsOpen} onToggle={() => setNewAppsOpen(o => !o)} {...collapsibleProps}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: `${spacing.md}px` }}>
            <span style={{ ...typography.body, color: colors.text.primary }}>{t('Allow new apps automatically')}</span>
            <Toggle checked={autoApproveNewApps} onChange={handleAutoApproveToggle} ariaLabel={t('Allow new apps automatically')} />
          </div>
          <p style={{ fontSize: '12px', color: colors.text.muted, marginTop: `${spacing.sm}px`, marginBottom: 0 }}>
            {autoApproveNewApps
              ? t('Apps your child installs are allowed right away. You still get a notification and can block them from the Apps tab.')
              : t('Apps your child installs are blocked until you approve them from the Activity tab.')}
          </p>
        </Collapsible>
      )}

      <div data-tour-id="settings-override-pin">
      <Collapsible title={t('Parent PIN')} icon="LockSimple" open={pinOpen} onToggle={() => setPinOpen(o => !o)} {...collapsibleProps}>
        <p style={{ fontSize: '12px', color: colors.text.muted, marginBottom: `${spacing.md}px`, marginTop: 0 }}>
          {t('This PIN is for you. Type it on your child\'s phone to open a blocked app for a short time. Keep it to yourself: it can also remove supervision.')}
        </p>
        {currentPin && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: `${spacing.sm}px`, padding: `${spacing.sm}px ${spacing.md}px`, backgroundColor: colors.surface.base, borderRadius: `${radius.md}px`, marginBottom: `${spacing.md}px` }}>
            <span style={{ fontSize: '14px', color: colors.text.secondary }}>
              {t('Current PIN:')}{' '}<span style={{ fontFamily: 'monospace', fontSize: '16px', color: colors.text.primary, letterSpacing: '2px' }}>{pinRevealed ? currentPin : '••••'}</span>
            </span>
            <button
              type="button"
              onClick={() => { window.callBare('haptic:tap'); setPinRevealed(v => !v); }}
              style={{ display: 'flex', alignItems: 'center', gap: `${spacing.xs}px`, minHeight: '44px', background: 'none', border: 'none', padding: `${spacing.xs}px`, cursor: 'pointer', color: colors.text.muted, fontSize: '13px' }}
              aria-label={pinRevealed ? t('Hide current PIN') : t('Show current PIN')}
            >
              <Icon name={pinRevealed ? 'EyeSlash' : 'Eye'} size={18} color={colors.text.muted} />
              {pinRevealed ? t('Hide') : t('Show')}
            </button>
          </div>
        )}
        <form onSubmit={handlePinSubmit} style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.md}px` }} aria-label={t('Change PIN form')}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, fontSize: '14px', color: colors.text.secondary }}>
            {t('New PIN (4 to {max} digits)', { max: MAX_PIN_LENGTH })}
            <input
              type="text"
              value={newPin}
              onChange={(e) => {
                setNewPin(e.target.value);
                setPinStatus(null);
              }}
              placeholder={t('e.g. 1234')}
              style={inputStyle}
              aria-label={t('New PIN')}
              inputMode="numeric"
              maxLength={MAX_PIN_LENGTH}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: `${spacing.xs}px`, fontSize: '14px', color: colors.text.secondary }}>
            {t('Confirm PIN')}
            <input
              ref={confirmPinRef}
              type="text"
              value={confirmPin}
              onChange={(e) => { setConfirmPin(e.target.value); setPinStatus(null); }}
              placeholder={t('Repeat PIN')}
              style={inputStyle}
              aria-label={t('Confirm PIN')}
              inputMode="numeric"
              maxLength={MAX_PIN_LENGTH}
            />
          </label>
          {pinStatus === 'success' && (
            <p style={{ color: colors.success, fontSize: '13px', margin: 0 }} role="status">{t('PIN updated successfully.')}</p>
          )}
          <Button type="submit" style={{ alignSelf: 'center' }} aria-label={t('Save PIN')}>
            {t('Save PIN')}
          </Button>
        </form>
      </Collapsible>
      </div>

      </SettingsGroup>

      {/* ── This device ────────────────────────────────────────────────────── */}
      <SettingsGroup title={t('This device')} colors={colors} spacing={spacing}>

      {settingsLoaded && (
        <Collapsible title={t('Appearance')} icon="SunDim" open={appearanceOpen} onToggle={() => setAppearanceOpen(o => !o)} {...collapsibleProps}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: `${spacing.sm}px` }}>
              <Icon name={currentTheme === 'dark' ? 'Moon' : 'SunDim'} size={20} color={colors.text.primary} />
              <span style={{ fontSize: '14px', color: colors.text.primary }}>{currentTheme === 'dark' ? t('Dark mode') : t('Light mode')}</span>
            </div>
            <Toggle checked={currentTheme === 'dark'} onChange={(checked) => setTheme(checked ? 'dark' : 'light')} ariaLabel={t('Dark mode')} />
          </div>
        </Collapsible>
      )}

      {settingsLoaded && relayStatus && (
        <Collapsible title={t('Connection')} icon="ShareNetwork" open={connectionOpen} onToggle={() => setConnectionOpen(o => !o)} {...collapsibleProps}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: `${spacing.md}px` }}>
            <span style={{ fontSize: '14px', color: colors.text.primary }}>{t('Use our relay when the devices cannot connect directly')}</span>
            <Toggle checked={relayEnabled} onChange={handleRelayToggle} ariaLabel={t('Use our relay when the devices cannot connect directly')} />
          </div>
          <p style={{ fontSize: '12px', color: colors.text.muted, marginTop: `${spacing.sm}px`, marginBottom: 0 }}>
            {t('Your devices connect to each other directly. Some networks do not allow that. PearGuard then passes the connection through a relay that we run.')}
          </p>
          <p style={{ fontSize: '12px', color: colors.text.muted, marginTop: `${spacing.sm}px`, marginBottom: 0 }}>
            {t('The relay cannot read anything. It sees that two devices are connected and how much data they send. If you turn it off, your devices cannot connect on some networks.')}
          </p>
          {relayStatus.relaying && (
            <div style={{ marginTop: `${spacing.md}px`, fontSize: '12px', color: colors.text.secondary }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span>{t('Relay needed')}</span>
                <span style={{ color: colors.text.primary }}>{relayStatus.relaying.attempts}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}>
                <span>{t('Relay worked')}</span>
                <span style={{ color: colors.text.primary }}>{relayStatus.relaying.successes}</span>
              </div>
              {relayStatus.relaying.attempts === 0 && (
                <p style={{ marginTop: `${spacing.sm}px`, marginBottom: 0, color: colors.text.muted }}>
                  {t('Your devices have always connected directly.')}
                </p>
              )}
            </div>
          )}
          {relayStatus.randomized && (
            <p style={{ fontSize: '12px', color: colors.text.muted, marginTop: `${spacing.sm}px`, marginBottom: 0 }}>
              {t('This network does not allow direct connections, so PearGuard always uses the relay here.')}
            </p>
          )}
        </Collapsible>
      )}

      </SettingsGroup>

      {/* ── Data ───────────────────────────────────────────────────────────── */}
      <SettingsGroup title={t('Data')} colors={colors} spacing={spacing}>

      {settingsLoaded && (
        <Collapsible title={t('Backup')} icon="Export" open={backupOpen} onToggle={() => setBackupOpen(o => !o)} {...collapsibleProps}>
          <div style={{ fontSize: '13px', color: colors.text.muted, marginBottom: `${spacing.sm}px` }}>
            {t('Save your children, their rules and your settings to a file, for example for a new phone. To restore it, install PearGuard on the new phone and tap "Restore parent from backup" on the first page.')}
          </div>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <Button variant="secondary" icon="Export" onClick={() => { window.callBare('haptic:tap'); setBackupOpened(true); }}>{t('Save backup')}</Button>
          </div>
        </Collapsible>
      )}

      <Collapsible title={t('Free up space')} icon="Trash" open={storageOpen} onToggle={() => setStorageOpen(o => !o)} {...collapsibleProps}>
        <p style={{ fontSize: '12px', color: colors.text.muted, marginBottom: `${spacing.md}px`, marginTop: 0 }}>
          {t('PearGuard keeps old usage reports and alerts on this phone. You can delete them to free up space.')}
        </p>
        <div style={{ display: 'flex', justifyContent: 'center' }}>
          <Button variant="secondary" onClick={() => runStorage('storage:analyze', (res) => setToFree(res.reclaimableBytes))} disabled={storageBusy}>{t('Free up space')}</Button>
        </div>
      </Collapsible>

      </SettingsGroup>

      {/* Modals live outside the groups: they render nothing until opened. */}
      {errorPopup}
      <DeviceBackupModal
        visible={backupOpened}
        onClose={() => setBackupOpened(false)}
      />

      <Modal
        visible={toFree !== null}
        onClose={() => setToFree(null)}
        title={t('Free up about {size}?', { size: formatBytes(toFree || 0) })}
        footer={<>
          <Button variant="secondary" onClick={() => { window.callBare('haptic:tap'); setToFree(null); }} style={{ flex: 1 }}>{t('Cancel')}</Button>
          <Button variant="danger" disabled={storageBusy} onClick={() => runStorage('storage:rebuild', (res) => { setToFree(null); setFreed(res.freed); })} style={{ flex: 1 }}>{t('Delete')}</Button>
        </>}
      >
        <div style={{ textAlign: 'center' }}>
          {t('This deletes all usage reports, alerts and answered requests on this phone for good. Your children, their rules, your PIN and open requests stay.')}
        </div>
      </Modal>
      <Modal
        visible={freed !== null}
        onClose={() => setFreed(null)}
        title={t('{size} freed', { size: formatBytes(freed || 0) })}
        footer={<Button onClick={() => { window.callBare('haptic:tap'); setFreed(null); }} style={{ flex: 1 }}>{t('OK')}</Button>}
      >
        <div style={{ textAlign: 'center' }}>{t('Your children and their rules are still here.')}</div>
      </Modal>

      {/* No global save button: every section on this page persists on change. */}
      <div style={{ height: `${spacing.xxl}px` }} />
    </div>
  );
}
