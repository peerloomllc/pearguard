import React, { useState, useEffect, useRef } from 'react';
import { useTheme } from '../theme.js';
import { dateAndClock } from '../time.js';
import Icon from '../icons.js';
import Card from './primitives/Card.jsx';
import Button from './primitives/Button.jsx';
import IconButton from './primitives/IconButton.jsx';
import Input from './primitives/Input.jsx';
import Badge from './primitives/Badge.jsx';
import Modal from './primitives/Modal.jsx';
import { useErrorPopup } from './primitives/ErrorPopup.jsx';
import { t } from '../../i18n.js'

const TYPE_META = {
  bypass:          { label: t('Bypass Attempt'),  icon: 'Warning' },
  // Enforcement is off, but the child did not do it (an extension that failed to
  // load, an unsupported compositor). Same urgency, no accusation - badging these
  // as a "Bypass Attempt" in red told parents their kid defeated protection when
  // PearGuard had simply failed. See src/bypass-reasons.js.
  enforcement_off: { label: t('Protection Off'),   icon: 'Warning' },
  pin_use:         { label: t('PIN Used'),         icon: 'LockSimpleOpen' },
  time_request:    { label: t('Time Request'),     icon: 'Clock' },
  app_installed:   { label: t('App Installed'),    icon: 'Plus' },
  app_uninstalled: { label: t('App Uninstalled'),  icon: 'Trash' },
  pin_override:    { label: t('Opened with PIN'),    icon: 'LockSimpleOpen' },
  pin_failure:     { label: t('PIN Guessing'),     icon: 'Warning' },
  grant_undelivered: { label: t('Time Not Delivered'), icon: 'Clock' },
  parent_added:    { label: t('Parent Added'),     icon: 'User' },
};

// A request row's badge depends on what is actually being asked, not just on the
// record type. Every request rendered as "Time Request", including approvals -
// so a newly installed app awaiting a decision claimed the child had asked for
// more screen time.
function metaFor(item) {
  if (item.type === 'time_request' && (item.requestType || 'approval') === 'approval') {
    return { label: item.origin === 'install' ? t('New App') : t('App Request'), icon: 'Plus' };
  }
  return TYPE_META[item.type] || { label: item.type, icon: 'Bell' };
}

function typeColor(type, colors) {
  // Amber, not red: the parent must still act, but nobody is being accused.
  if (type === 'enforcement_off' || type === 'grant_undelivered' || type === 'parent_added') return colors.secondary;
  if (type === 'bypass' || type === 'app_uninstalled' || type === 'pin_failure') return colors.error;
  if (type === 'time_request' || type === 'pin_use' || type === 'pin_override') return colors.secondary;
  if (type === 'app_installed') return colors.success;
  return colors.text.muted;
}

function formatTime(ts) {
  try { return dateAndClock(ts); } catch { return ts; }
}

function formatSeconds(s) {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

function PendingRequestCard({ req, childPublicKey, onResolved }) {
  const { colors, typography, spacing } = useTheme();
  const [acting, setActing] = useState(false);
  // Denying a time request asks first whether to add a note for the child.
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [errorPopup, showError] = useErrorPopup();

  // General time tops up the whole daily budget; extra time overrides one app.
  const isGeneralTime = req.requestType === 'general_time';
  const isExtraTime = req.requestType === 'extra_time' || isGeneralTime;
  // A bedtime extension: the grant lifts schedule rules for every app.
  const isBedtime = req.requestType === 'extra_time' && req.scope === 'device';

  async function handleApprove() {
    setActing(true);
    try {
      if (isGeneralTime) {
        await window.callBare('time:grantGeneral', {
          childPublicKey,
          requestId: req.id,
          extraSeconds: req.extraSeconds || 1800,
        });
      } else if (isExtraTime) {
        await window.callBare('time:grant', {
          childPublicKey,
          requestId: req.id,
          packageName: req.packageName,
          extraSeconds: req.extraSeconds || 1800,
        });
      } else {
        await window.callBare('app:decide', { childPublicKey, packageName: req.packageName, decision: 'approve' });
      }
      onResolved();
    } catch (e) {
      console.error('approve failed:', e);
      showError();
    } finally {
      setActing(false);
    }
  }

  async function handleDeny() {
    setActing(true);
    try {
      if (isExtraTime) {
        await window.callBare('time:deny', {
          childPublicKey,
          requestId: req.id,
          packageName: req.packageName,
          appName: req.appDisplayName || req.packageName,
          ...(note.trim() && { note: note.trim() }),
        });
      } else {
        await window.callBare('app:decide', { childPublicKey, packageName: req.packageName, decision: 'deny' });
      }
      onResolved();
    } catch (e) {
      console.error('deny failed:', e);
      showError();
    } finally {
      setActing(false);
    }
  }

  function approveLabel() {
    if (!isExtraTime) return t('Approve');
    if (!req.extraSeconds) return t('Grant Time');
    const mins = req.extraSeconds / 60;
    return mins >= 60 ? t('Grant {n}h', { n: mins / 60 }) : t('Grant {n}m', { n: mins });
  }

  // A general-time request is about the whole day's budget, so lead with that
  // and demote the app that happened to trigger it to context.
  const appLabel = req.appDisplayName || req.packageName || t('Unknown app');
  const title = isGeneralTime ? t('More screen time')
    : isBedtime ? t('Bedtime extension (all apps)')
    : appLabel;
  // Requests raised from the child's home screen carry no real app, just the
  // 'general' sentinel — there is no "blocked while opening X" to show.
  const triggeredBy = (isGeneralTime && req.packageName !== 'general') || isBedtime ? appLabel : null;
  // Say WHY we're asking. An install is not the child pleading for an app — it
  // appeared on their device and now needs a decision. Wording that implied they
  // asked for it would misrepresent them to their own parent.
  // The child stopped waiting on this one and can ask again, but the parent can
  // still answer it, so say which it is rather than showing a bare card.
  const lapsed = req.status === 'expired';

  const askedBecause = req.origin === 'install' ? t('just installed, not yet approved')
    : lapsed ? t('no answer yet, they can ask again')
    : null;

  const badgeColor = typeColor(req.type, colors);
  const meta = metaFor(req);

  return (
    <Card style={{ marginBottom: `${spacing.sm}px` }}>
      <div>
        <div>
          <div style={{ ...typography.body, color: colors.text.primary, fontWeight: '600', marginBottom: '4px' }}>
            {title}
          </div>
          {triggeredBy && (
            <div style={{ ...typography.caption, color: colors.text.secondary, marginBottom: '4px' }}>
              {t('blocked while opening {app}', { app: triggeredBy })}
            </div>
          )}
          {askedBecause && (
            <div style={{ ...typography.caption, color: colors.text.secondary, marginBottom: '4px' }}>
              {askedBecause}
            </div>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
            <Badge color={badgeColor}>{meta.label}</Badge>
            {isExtraTime && (req.requestedSeconds || req.extraSeconds)
              ? <span style={{ ...typography.caption, color: colors.text.secondary }}>
                  {t('requesting {time}', { time: formatSeconds(req.requestedSeconds || req.extraSeconds) })}
                </span>
              : null}
          </div>
          <div style={{ ...typography.micro, color: colors.text.muted }}>{formatTime(req.timestamp)}</div>
        </div>
        <div style={{ display: 'flex', gap: `${spacing.sm}px`, marginTop: `${spacing.sm}px` }}>
          <Button
            variant="primary"
            style={{ flex: 1 }}
            disabled={acting}
            onClick={handleApprove}
            aria-label={t('Approve request for {app}', { app: req.packageName })}
          >
            {approveLabel()}
          </Button>
          <Button
            variant="danger"
            style={{ flex: 1 }}
            disabled={acting}
            onClick={isExtraTime ? () => setNoteOpen(true) : handleDeny}
            aria-label={t('Deny request for {app}', { app: req.packageName })}
          >
            {t('Deny')}
          </Button>
        </div>
      </div>
      {errorPopup}
      <Modal
        visible={noteOpen}
        onClose={() => setNoteOpen(false)}
        title={t('Add a note to this denial?')}
        footer={<>
          <Button variant="secondary" onClick={() => setNoteOpen(false)} style={{ flex: 1 }}>{t('Cancel')}</Button>
          <Button
            variant="danger"
            disabled={acting}
            onClick={() => { setNoteOpen(false); handleDeny(); }}
            aria-label={t('Confirm deny')}
            style={{ flex: 1 }}
          >
            {t('Deny')}
          </Button>
        </>}
      >
        <div style={{ ...typography.caption, color: colors.text.secondary, marginBottom: `${spacing.sm}px`, textAlign: 'center' }}>
          {t('Your child sees it with the answer. Leave it empty to just say no.')}
        </div>
        <Input
          type="text"
          value={note}
          maxLength={140}
          autoFocus
          placeholder={t('e.g. Homework first')}
          aria-label={t('Reason for saying no')}
          onChange={(e) => setNote(e.target.value)}
        />
      </Modal>
    </Card>
  );
}

// A time_request row is a record of a request the child made, and the parent's
// answer to it lives on the child. Dismissing history is fine; making a request
// disappear from the parent's side is not, so only alert rows get an X.
function isDismissible(item) {
  return item.type !== 'time_request';
}

function ActivityRow({ item, onDismiss }) {
  const { colors, typography, spacing } = useTheme();

  const meta = metaFor(item);
  const iconColor = typeColor(item.type, colors);

  return (
    <div style={{
      display: 'flex',
      alignItems: 'flex-start',
      gap: `${spacing.sm}px`,
      padding: `${spacing.sm}px 0`,
      borderBottom: `1px solid ${colors.divider}`,
    }}>
      <div style={{ paddingTop: '2px', flexShrink: 0 }}>
        <Icon name={meta.icon} size={18} color={iconColor} />
      </div>
      <div style={{ flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginBottom: '2px' }}>
          <Badge color={iconColor}>{meta.label}</Badge>
          <span style={{ ...typography.body, color: colors.text.primary }}>
            {item.appDisplayName || item.packageName || t('Unknown app')}
          </span>
          {item.type === 'time_request' && item.requestedSeconds
            ? <span style={{ ...typography.caption, color: colors.text.secondary }}>
                {t('requested {time}', { time: formatSeconds(item.requestedSeconds) })}
              </span>
            : null}
          {item.type === 'app_installed' && item.autoApproved
            ? <span style={{ ...typography.caption, color: colors.text.secondary }}>
                {t('allowed automatically')}
              </span>
            : null}
          {item.type === 'app_installed' && item.keptStatus && item.keptStatus !== 'pending'
            ? <span style={{ ...typography.caption, color: colors.text.secondary }}>
                {t('its old rules are back')}
              </span>
            : null}
          {item.type === 'pin_failure' && item.failCount
            ? <span style={{ ...typography.caption, color: colors.text.secondary }}>
                {t('{count} wrong attempts', { count: item.failCount })}
                {item.lockoutMs ? t(', locked {minutes} min', { minutes: Math.max(1, Math.round(item.lockoutMs / 60000)) }) : ''}
              </span>
            : null}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: `${spacing.sm}px` }}>
          <span style={{ ...typography.micro, color: colors.text.muted }}>{formatTime(item.timestamp)}</span>
          {item.type === 'time_request' && item.status === 'denied' && item.denyNote
            ? <span style={{ ...typography.micro, color: colors.text.secondary, fontStyle: 'italic' }}>"{item.denyNote}"</span>
            : null}
          {item.type === 'time_request' && item.resolved
            ? <span style={{ ...typography.micro, color: colors.text.muted, fontStyle: 'italic' }}>
                {item.status === 'approved' ? t('Approved')
                  : item.status === 'denied' ? t('Denied')
                  : item.status === 'expired' ? t('No answer')
                  : t('Resolved')}
              </span>
            : null}
        </div>
      </div>
      {isDismissible(item) && (
        <IconButton name="X" label={t('Dismiss {label}', { label: meta.label })} size={16} color={colors.text.muted} onClick={() => onDismiss(item)} />
      )}
    </div>
  );
}

export default function ActivityTab({ childPublicKey }) {
  const { colors, typography, spacing } = useTheme();
  const [allAlerts, setAllAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [clearing, setClearing] = useState(false);
  const [errorPopup, showError] = useErrorPopup();
  const reqIdRef = useRef(0);

  function reload() {
    const reqId = ++reqIdRef.current;
    window.callBare('alerts:list', { childPublicKey })
      .then((list) => {
        if (reqId !== reqIdRef.current) return;
        setAllAlerts(list || []);
        setLoading(false);
        window.callBare('alerts:markSeen', { childPublicKey }).catch(() => {});
      })
      .catch(() => {
        if (reqId !== reqIdRef.current) return;
        setLoading(false);
      });
  }

  useEffect(() => {
    reload();
    const unsubBypass      = window.onBareEvent('alert:bypass',          reload);
    const unsubRequest     = window.onBareEvent('time:request:received', reload);
    const unsubInstalled   = window.onBareEvent('app:installed',         reload);
    const unsubUninstalled = window.onBareEvent('app:uninstalled',       reload);
    const unsubUpdated     = window.onBareEvent('request:updated',       reload);
    const unsubOverride    = window.onBareEvent('alert:pin_override',    reload);
    const unsubFailure     = window.onBareEvent('alert:pin_failure',     reload);
    const unsubUndelivered = window.onBareEvent('alert:grant_undelivered', reload);
    const unsubParent      = window.onBareEvent('alert:parent_added',    reload);
    return () => { unsubBypass(); unsubRequest(); unsubInstalled(); unsubUninstalled(); unsubUpdated(); unsubOverride(); unsubFailure(); unsubUndelivered(); unsubParent(); };
  }, [childPublicKey]);

  function handleDismiss(item) {
    window.callBare('haptic:tap');
    // Drop it from the list immediately; a failed delete just reappears on the
    // next reload rather than leaving the row in a wedged half-dismissed state.
    setAllAlerts((prev) => prev.filter((a) => a !== item));
    window.callBare('alerts:dismiss', { childPublicKey, timestamp: item.timestamp })
      .catch((e) => { console.error('[ActivityTab] dismiss failed:', e); showError(); reload(); });
  }

  function handleClearAll() {
    window.callBare('haptic:tap');
    setClearing(false);
    window.callBare('alerts:clear', { childPublicKey })
      .then(reload)
      .catch((e) => { console.error('[ActivityTab] clear failed:', e); showError(); reload(); });
  }

  // An expired request is still answerable. Expiry frees the CHILD to ask again;
  // it must not take away the parent's ability to say yes. Dropping these into
  // history left a parent who opened the notification late looking at a row with
  // nothing to press, which is what happened on the Pixel during testing.
  const isAnswerable = (a) => a.type === 'time_request' && (!a.resolved || a.status === 'expired');
  const pendingRequests = allAlerts.filter(isAnswerable);
  const history = allAlerts.filter((a) => !isAnswerable(a));
  // Clearing only removes alert rows, so only offer it when there are some.
  const clearableCount = history.filter(isDismissible).length;

  if (loading) {
    return (
      <div style={{ padding: `${spacing.base}px`, ...typography.body, color: colors.text.muted }}>
        {t('Loading activity...')}
      </div>
    );
  }

  return (
    <div style={{ padding: `${spacing.base}px` }}>
      {errorPopup}
      {pendingRequests.length > 0 && (
        <div style={{ marginBottom: `${spacing.lg}px` }}>
          <div style={{ ...typography.subheading, color: colors.text.primary, marginBottom: `${spacing.sm}px` }}>
            {t('Pending Requests')}
          </div>
          {pendingRequests.map((req) => (
            <PendingRequestCard
              key={req.id}
              req={req}
              childPublicKey={childPublicKey}
              onResolved={reload}
            />
          ))}
        </div>
      )}

      <div>
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: `${spacing.sm}px`, marginBottom: `${spacing.sm}px`,
        }}>
          {/* Spacer keeps the title optically centred against the button. */}
          <div style={{ width: '60px', flexShrink: 0 }} />
          <div style={{ ...typography.subheading, color: colors.text.primary, textAlign: 'center' }}>
            {t('Activity Log')}
          </div>
          <div style={{ width: '60px', flexShrink: 0, textAlign: 'right' }}>
            {clearableCount > 0 && !clearing && (
              <button
                onClick={() => { window.callBare('haptic:tap'); setClearing(true); }}
                aria-label={t('Clear activity log')}
                style={{
                  background: 'none', border: 'none', cursor: 'pointer', padding: 0,
                  minWidth: '44px', minHeight: '44px',
                  ...typography.caption, color: colors.text.secondary,
                }}
              >
                {t('Clear')}
              </button>
            )}
          </div>
        </div>

        {/* Clearing is irreversible, so confirm — but inline, not behind a modal
            the parent has to dismiss. Pending requests are never cleared. */}
        {clearing && (
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            gap: `${spacing.sm}px`, marginBottom: `${spacing.sm}px`,
            padding: `${spacing.sm}px`,
            backgroundColor: colors.surface.elevated,
            borderRadius: `${spacing.xs}px`,
          }}>
            <span style={{ ...typography.caption, color: colors.text.secondary }}>
              {t(clearableCount === 1 ? 'Clear 1 activity entry? Pending requests are kept.' : 'Clear {n} activity entries? Pending requests are kept.', { n: clearableCount })}
            </span>
            <div style={{ display: 'flex', gap: `${spacing.xs}px`, flexShrink: 0 }}>
              <Button variant="secondary" onClick={() => setClearing(false)}>
                {t('Cancel')}
              </Button>
              <Button variant="danger" onClick={handleClearAll}>
                {t('Clear')}
              </Button>
            </div>
          </div>
        )}
        {history.length === 0 ? (
          <div style={{ ...typography.body, color: colors.text.muted, textAlign: 'center' }}>{t('No activity yet.')}</div>
        ) : (
          history.map((item) => (
            <ActivityRow key={item.id} item={item} onDismiss={handleDismiss} />
          ))
        )}
      </div>
    </div>
  );
}
