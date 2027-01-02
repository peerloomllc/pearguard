// app/child-setup.tsx
//
// Mandatory wizard shown to child device users on first launch
// and whenever Accessibility Service, Usage Stats or Device Admin is missing.
// Step 1: Enable Accessibility Service
// Step 2: Grant Usage Access
// Step 3: Switch on Device Admin (skipped on a device that has none)
// Step 4: Allow background running (battery optimization whitelist)
// Step 5: Pair with parent (skipped if already paired). The child either scans
//         the parent's QR code or, on a device without a camera, shows its own
//         code for the parent to scan (Add Child -> Scan on the parent).
// No back button (gestureEnabled: false in _layout.tsx).

import { useState, useEffect, useRef } from 'react'
import { View, TouchableOpacity, StyleSheet, Linking, NativeModules, ActivityIndicator, Share, ScrollView, BackHandler, DeviceEventEmitter } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text } from '../src/rn-text'
import ErrorPopup from '../src/rn-error-popup'
import { useLocalSearchParams, useRouter } from 'expo-router'
import ScannerModal from './QrScannerModal'
import { SvgXml } from 'react-native-svg'
// @ts-ignore - qrcode ships no types; only toString() is used here
import QRCode from 'qrcode'
import { getBareCaller } from './setup'
import { pendingInvite } from '../src/shell/pendingInvite'
import NativeIcon from './NativeIcon'
import { BlockPicture, UsagePicture, KeepPicture, SleepPicture } from '../src/rn-setup-pictures'
import { colors, spacing, radius, typography, fontFamily } from '../src/rn-theme'
import { t } from '../src/rn-i18n'

type Permissions = { accessibility: boolean; usageStats: boolean; deviceAdmin: boolean; batteryOptimization: boolean; batteryOptAsked: boolean }

function IconPair() {
  return (
    <View style={[styles.iconCircle, styles.iconCirclePair]}>
      <NativeIcon name="QrCode" size={32} color={colors.accent} />
    </View>
  )
}

// Picture cards: see src/rn-setup-pictures.tsx. Step 1's description is the
// Accessibility disclosure Google Play asks for; keep its facts when rewording.
// It needs two buttons, one to agree and one to decline, before any settings open.
const PERMISSION_STEPS = {
  1: {
    Picture: BlockPicture,
    title: t('Block apps'),
    lead: t('When your child opens an app you blocked, PearGuard covers it with a screen where they can ask you for more time.'),
    description:
      t('PearGuard uses Android\'s Accessibility Service to see which app is open, so it can cover an app you blocked. The name of the open app and the time spent in it are sent, encrypted, to the paired parents and to nobody else. PearGuard does not read what is on the screen and does not record what is typed.'),
    points: [],
    hint: t('If you agree, Android opens its Accessibility settings. Find PearGuard in the list and turn it on, then come back.'),
    buttonLabel: t('Agree'),
    settingsAction: 'android.settings.ACCESSIBILITY_SETTINGS',
  },
  2: {
    Picture: UsagePicture,
    title: t('Count time in each app'),
    lead: t('PearGuard adds up how long each app is open, so the daily limits you set end on time. You see the totals on your phone.'),
    description: '',
    points: [
      { icon: 'Clock', text: t('Only which app and for how long') },
      { icon: 'EyeSlash', text: t('Not what they watch, read or send') },
    ],
    hint: t('Android calls this "Usage access". Find PearGuard in the list and turn it on, then come back.'),
    buttonLabel: t('Open Usage Access Settings'),
    settingsAction: 'android.settings.USAGE_ACCESS_SETTINGS',
  },
  3: {
    Picture: KeepPicture,
    title: t('Keep PearGuard installed'),
    lead: t('With this on, Android asks for one more step before PearGuard can be uninstalled. A child can still switch it off. An alert then goes to your phone. On an iPhone you may only see it when you open PearGuard.'),
    description: '',
    points: [
      { icon: 'Shield', text: t('Only protects PearGuard from being uninstalled') },
      { icon: 'EyeSlash', text: t('Gives PearGuard no other rights on this phone') },
    ],
    hint: t('Android calls this "Device admin app". Tap the button, then tap Activate. You come back here by yourself.'),
    buttonLabel: t('Protect PearGuard'),
    settingsAction: '',
  },
  4: {
    Picture: SleepPicture,
    title: t('Keep working while it sleeps'),
    lead: t('When the phone sits in a bag at school, Android pauses apps to save battery. Allowing this keeps the rules working and your phone up to date.'),
    description: '',
    points: [
      { icon: 'Shield', text: t('Without it, your phone may stop getting updates after a few hours') },
    ],
    hint: t('Tap the button, then tap Allow. You come back here by yourself.'),
    buttonLabel: t('Allow Background Running'),
    settingsAction: '',
  },
} as const

type StepConfig = typeof PERMISSION_STEPS[1 | 2 | 3 | 4]

// The top of each permission step: progress, picture, title and what it is for.
function StepHead ({ step, total, config }: { step: number; total: number; config: StepConfig }) {
  return (
    <>
      <View style={styles.progressHead}>
        <Text style={styles.progressText}>{t('Setting up your child\'s phone')}</Text>
        <Text style={styles.progressText}>{t('{visible} of {total}', { visible: step, total })}</Text>
      </View>
      <View style={styles.progressBar}>
        {Array.from({ length: total }, (_, i) => (
          <View key={i} style={[styles.progressSeg, i < step && styles.progressSegDone]} />
        ))}
      </View>
      <Text style={styles.title} accessibilityRole="header">{config.title}</Text>
      <config.Picture />
      <Text style={styles.lead}>{config.lead}</Text>
      <View style={styles.points}>
        {config.description ? <Text style={styles.pointText}>{config.description}</Text> : null}
        {config.points.map((p) => (
          <View key={p.text} style={styles.point}>
            <NativeIcon name={p.icon} size={20} color={colors.primaryLight} />
            <Text style={styles.pointText}>{p.text}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.hint}>{config.hint}</Text>
    </>
  )
}

export default function ChildSetupScreen() {
  // Large text scrolls, but not under the status bar or the navigation bar.
  const insets = useSafeAreaInsets()
  const scrollStyle = [styles.scroll, { marginTop: insets.top, marginBottom: insets.bottom }]
  const router = useRouter()
  const { step: stepParam, source } = useLocalSearchParams<{ step?: string; source?: string }>()
  const initialStep = stepParam === '2' ? 2 : stepParam === '3' ? 3 : stepParam === '4' ? 4 : 1
  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(initialStep)
  const [totalSteps, setTotalSteps] = useState<4 | 5>(4)
  const [polling, setPolling] = useState(false)
  // "Not now" on the Accessibility disclosure.
  const [declined, setDeclined] = useState(false)
  const [showScanner, setShowScanner] = useState(false)
  const [pairState, setPairState] = useState<'idle' | 'connecting' | 'error'>('idle')
  const [pairError, setPairError] = useState<string | null>(null)
  // Child-hosted invite for devices without a camera: the parent scans this.
  const [childInvite, setChildInvite] = useState<{ link: string; svg: string; expiresAt: number } | null>(null)
  const [childInviteLoading, setChildInviteLoading] = useState(false)
  const pairPollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const isBypassRecovery = source === 'bypass_recovery'

  useEffect(() => {
    if (step !== 2) return
    NativeModules.UsageStatsModule?.checkChildPermissions?.()
      .then((p: Permissions) => { if (!p.accessibility) { setPolling(false); setStep(1) } })
      .catch(() => {})
  }, [step])

  // Mark battery-opt step as shown the moment the user lands on it. Prevents
  // index.tsx from redirecting them back here on every app launch if they
  // decline the prompt.
  useEffect(() => {
    if (step !== 4) return
    NativeModules.UsageStatsModule?.markBatteryOptAsked?.()
  }, [step])

  useEffect(() => {
    if (step === 5) return
    const timerId = setInterval(async () => {
      try {
        const p: Permissions = await NativeModules.UsageStatsModule?.checkChildPermissions?.()
        if (!p) return
        if (step === 1 && p.accessibility) {
          setPolling(false)
          setStep(2)
        } else if (step === 2 && p.usageStats) {
          setPolling(false)
          setStep(p.deviceAdmin ? 4 : 3)
        } else if (step === 3 && p.deviceAdmin) {
          setPolling(false)
          setStep(4)
        } else if (step === 4 && p.batteryOptimization) {
          clearInterval(timerId)
          setPolling(false)
          await advanceFromBatteryStep()
        }
      } catch (e) {
        console.warn('[child-setup] checkChildPermissions error:', e)
      }
    }, 1500)
    return () => clearInterval(timerId)
  }, [step, router])

  // A waiting invite link is asked about on the main screen, so go there instead of
  // asking the child to scan a code.
  useEffect(() => {
    if (step !== 5) return
    const goAsk = () => { if (pendingInvite.peek()) router.replace('/') }
    goAsk()
    const sub = DeviceEventEmitter.addListener('inviteWaiting', goAsk)
    return () => sub.remove()
  }, [step, router])

  // A code works for 15 minutes; do not leave a dead one on the screen.
  useEffect(() => {
    if (!childInvite) return
    const timer = setTimeout(() => {
      hideChildInvite()
      setPairError(t('That code has ended. Show a new one.'))
    }, Math.max(0, childInvite.expiresAt - Date.now()))
    return () => clearTimeout(timer)
  }, [childInvite])

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true)
    return () => {
      sub.remove()
      if (pairPollRef.current) clearInterval(pairPollRef.current)
    }
  }, [])

  // Leave the wizard once the bare worklet reports a paired parent.
  function waitForParent(callBare: (method: string, args: any) => Promise<any>) {
    if (pairPollRef.current) clearInterval(pairPollRef.current)
    pairPollRef.current = setInterval(async () => {
      try {
        const r = await callBare('peers:hasParent', {})
        if (r?.hasPeers) {
          if (pairPollRef.current) clearInterval(pairPollRef.current)
          pairPollRef.current = null
          router.replace('/')
        }
      } catch (_e) {}
    }, 1500)
  }

  async function advanceFromBatteryStep() {
    const callBare = getBareCaller()
    if (!callBare) {
      router.replace('/')
      return
    }
    try {
      const result = await callBare('peers:hasParent', {})
      if (result?.hasPeers) {
        router.replace('/')
      } else {
        setTotalSteps(5)
        setStep(5)
      }
    } catch (_e) {
      router.replace('/')
    }
  }

  async function requestBatteryOpt() {
    setPolling(true)
    try {
      const granted = await NativeModules.UsageStatsModule?.requestIgnoreBatteryOptimizations?.()
      if (granted === true) {
        // Already whitelisted (or pre-Android 6) — advance immediately.
        await advanceFromBatteryStep()
      }
      // Otherwise the OS dialog is now visible; the polling effect will detect
      // when the user grants it.
    } catch (e) {
      console.warn('[child-setup] requestIgnoreBatteryOptimizations failed:', e)
      setPolling(false)
    }
  }

  async function skipBatteryOpt() {
    await advanceFromBatteryStep()
  }

  async function handleScanned(url: string) {
    setShowScanner(false)
    if (!url.startsWith('pear://pearguard/join')) {
      setPairError(t('That QR code is not a valid PearGuard invite. Ask your parent to share their invite again.'))
      return
    }
    setPairError(null)
    setPairState('connecting')
    const callBare = getBareCaller()
    if (!callBare) {
      setPairState('error')
      setPairError(t('PearGuard is still starting. Please try again in a moment.'))
      return
    }
    try {
      const result = await callBare('acceptInvite', [url])
      if (result?.ok === false) throw new Error(t('This device already has a parent. Add another one from Profile.'))
    } catch (e: any) {
      setPairState('error')
      setPairError(e.message || t('Failed to process invite. Please try again.'))
      return
    }
    waitForParent(callBare)
  }

  async function showChildInvite() {
    setPairError(null)
    const callBare = getBareCaller()
    if (!callBare) {
      setPairError(t('PearGuard is still starting. Please try again in a moment.'))
      return
    }
    setChildInviteLoading(true)
    try {
      const { inviteLink, expiresAt } = await callBare('child-invite:generate', [])
      const svg = await QRCode.toString(inviteLink, { type: 'svg', margin: 2, color: { dark: '#000000', light: '#ffffff' } })
      setChildInvite({ link: inviteLink, svg, expiresAt })
      waitForParent(callBare)
    } catch (_e) {
      setPairError(t('Failed to generate invite. Please try again.'))
    } finally {
      setChildInviteLoading(false)
    }
  }

  function hideChildInvite() {
    if (pairPollRef.current) clearInterval(pairPollRef.current)
    pairPollRef.current = null
    setChildInvite(null)
  }

  function shareChildInvite() {
    if (!childInvite) return
    Share.share({ message: t('Tap this link on the parent device to pair with PearGuard:') + `\n\n${childInvite.link}` }).catch(() => {})
  }

  function openSettings() {
    if (step === 4 || step === 5) return
    setPolling(true)
    if (step === 3) {
      NativeModules.UsageStatsModule?.requestDeviceAdmin?.().catch((e: unknown) => {
        console.warn('[child-setup] requestDeviceAdmin failed:', e)
      })
      return
    }
    Linking.sendIntent(PERMISSION_STEPS[step as 1 | 2].settingsAction).catch(() => {
      console.warn('[child-setup] sendIntent failed for:', PERMISSION_STEPS[step as 1 | 2].settingsAction)
    })
  }

  if (step === 4) {
    const config = PERMISSION_STEPS[4]
    return (
      <ScrollView style={scrollStyle} contentContainerStyle={styles.container}>
        <StepHead step={4} total={totalSteps} config={config} />

        <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={requestBatteryOpt} activeOpacity={0.8}>
          <Text style={styles.buttonText}>{config.buttonLabel} →</Text>
        </TouchableOpacity>

        <TouchableOpacity accessibilityRole="button" style={styles.skipButton} onPress={skipBatteryOpt} activeOpacity={0.8}>
          <Text style={styles.skipButtonText}>{t('Skip for now')}</Text>
        </TouchableOpacity>

        {polling ? (
          <View style={styles.waitingRow}>
            <ActivityIndicator size="small" color={colors.text.muted} />
            <Text style={styles.waitingText}>{t('Waiting for permission…')}</Text>
          </View>
        ) : null}
      </ScrollView>
    )
  }

  if (step === 5 && childInvite) {
    return (
      <ScrollView style={scrollStyle} contentContainerStyle={styles.container}>
        <Text style={styles.stepLabel}>{t('Step 5 of 5')}</Text>

        <Text style={styles.title} accessibilityRole="header">{t('Pair with your parent')}</Text>
        <Text style={styles.description}>
          {t('On the parent\'s device, open PearGuard, tap "Add Child" on the Dashboard and choose Scan. Then scan this code.')}
        </Text>

        <View style={styles.qrBox}>
          <SvgXml xml={childInvite.svg} width={220} height={220} />
        </View>

        <TouchableOpacity accessibilityRole="button" style={styles.buttonPair} onPress={shareChildInvite} activeOpacity={0.8}>
          <Text style={styles.buttonPairText}>{t('Share Link Instead')}</Text>
        </TouchableOpacity>

        <View style={styles.waitingRow}>
          <ActivityIndicator size="small" color={colors.text.muted} />
          <Text style={styles.waitingText}>{t('Waiting for parent to scan... Works once, for 15 minutes.')}</Text>
        </View>

        <TouchableOpacity accessibilityRole="button" style={styles.skipButton} onPress={hideChildInvite} activeOpacity={0.8}>
          <Text style={styles.skipButtonText}>{t('Back')}</Text>
        </TouchableOpacity>
      </ScrollView>
    )
  }

  if (step === 5) {
    return (
      <ScrollView style={scrollStyle} contentContainerStyle={styles.container}>
        <Text style={styles.stepLabel}>{t('Step 5 of 5')}</Text>

        <IconPair />

        <Text style={styles.title} accessibilityRole="header">{t('Pair with your parent')}</Text>
        <Text style={styles.description}>
          {t('Ask your parent to open PearGuard and tap "Add Child" on their Dashboard. Then scan the QR code they show you.')}
        </Text>

        <ErrorPopup text={pairError} onClose={() => setPairError(null)} />

        {pairState === 'connecting' ? (
          <View style={styles.connectingBox}>
            <ActivityIndicator size="large" color={colors.accent} />
            <Text style={styles.connectingText}>{t('Connecting to parent...')}</Text>
            <Text style={styles.connectingSubText}>{t('This may take up to 30 seconds.')}</Text>
            <TouchableOpacity accessibilityRole="button"
              style={styles.skipButton}
              onPress={() => {
                if (pairPollRef.current) { clearInterval(pairPollRef.current); pairPollRef.current = null }
                setPairState('idle')
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.skipButtonText}>{t('Cancel')}</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <TouchableOpacity accessibilityRole="button"
              style={styles.buttonPair}
              onPress={() => { setPairError(null); setShowScanner(true) }}
              activeOpacity={0.8}
            >
              <Text style={styles.buttonPairText}>{t('Scan Parent\'s QR Code')}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button"
              style={styles.skipButton}
              onPress={showChildInvite}
              disabled={childInviteLoading}
              activeOpacity={0.8}
            >
              {childInviteLoading
                ? <ActivityIndicator size="small" color={colors.text.muted} />
                : <Text style={styles.skipButtonText}>{t('No camera? Show a code for your parent to scan')}</Text>}
            </TouchableOpacity>
          </>
        )}

        <ScannerModal
          visible={showScanner}
          onScanned={handleScanned}
          onCancel={() => setShowScanner(false)}
          onPermissionDenied={() => {
            setShowScanner(false)
            setPairError(t('Camera permission denied. Enable it in Settings or show a code for your parent to scan.'))
          }}
        />
      </ScrollView>
    )
  }

  if (step === 1 && declined) {
    return (
      <ScrollView style={scrollStyle} contentContainerStyle={styles.container}>
        <Text style={styles.title} accessibilityRole="header">{t('Blocking is off')}</Text>
        <Text style={styles.lead}>{t('PearGuard can\'t cover blocked apps on this phone until you agree. You can do that at any time.')}</Text>
        <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={() => setDeclined(false)} activeOpacity={0.8}>
          <Text style={styles.buttonText}>{t('Show it again')}</Text>
        </TouchableOpacity>
      </ScrollView>
    )
  }

  const config = PERMISSION_STEPS[step as 1 | 2 | 3]

  return (
    <ScrollView style={scrollStyle} contentContainerStyle={styles.container}>

      {isBypassRecovery && step === 1 && (
        <View style={styles.notifyBanner}>
          <Text style={styles.notifyText}>{t('Your parent has been notified of this change.')}</Text>
        </View>
      )}

      <StepHead step={step} total={totalSteps} config={config} />

      {step === 1 ? (
        <>
          <Text style={styles.lead}>{t('Do you agree that PearGuard uses the Accessibility Service for this?')}</Text>
          <View style={styles.choice}>
            <TouchableOpacity accessibilityRole="button" style={[styles.button, styles.choiceButton, styles.declineButton]} onPress={() => { setPolling(false); setDeclined(true) }} activeOpacity={0.8}>
              <Text style={[styles.buttonText, styles.declineText]}>{t('Not now')}</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.button, styles.choiceButton]} onPress={openSettings} activeOpacity={0.8}>
              <Text style={styles.buttonText}>{config.buttonLabel}</Text>
            </TouchableOpacity>
          </View>
        </>
      ) : (
        <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={openSettings} activeOpacity={0.8}>
          <Text style={styles.buttonText}>{config.buttonLabel} →</Text>
        </TouchableOpacity>
      )}

      {polling ? (
        <View style={styles.waitingRow}>
          <ActivityIndicator size="small" color={colors.text.muted} />
          <Text style={styles.waitingText}>{t('Waiting for permission…')}</Text>
        </View>
      ) : (
        <Text style={styles.waitingText}>{step === 2 ? t('Tap the button above to open Settings') : ''}</Text>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll:           { flex: 1, backgroundColor: colors.surface.base },
  container:        { flexGrow: 1, backgroundColor: colors.surface.base, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl },
  progressHead:     { flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginBottom: spacing.sm },
  progressText:     { color: colors.text.secondary, fontSize: 12, fontFamily: fontFamily.regular },
  progressBar:      { flexDirection: 'row', gap: 6, width: '100%', marginBottom: spacing.xl },
  progressSeg:      { flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.border },
  progressSegDone:  { backgroundColor: colors.primary },
  lead:             { color: colors.text.primary, fontSize: 15, fontFamily: fontFamily.regular, textAlign: 'center', lineHeight: 22, marginBottom: spacing.base },
  points:           { backgroundColor: colors.surface.card, borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.base, gap: spacing.sm, width: '100%', marginBottom: spacing.base },
  point:            { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  pointText:        { color: colors.text.primary, fontSize: typography.body.fontSize, fontFamily: fontFamily.regular, flex: 1 },
  hint:             { color: colors.text.secondary, fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center', marginBottom: spacing.base },
  stepLabel:        { color: colors.text.muted, fontSize: 13, fontFamily: fontFamily.semibold, marginBottom: spacing.xl, textTransform: 'uppercase', letterSpacing: 1 },
  iconCircle:       { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.surface.tintedGreen, borderWidth: 2, borderColor: colors.primary, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.lg },
  iconCirclePair:   { backgroundColor: colors.surface.tintedBlue, borderColor: colors.accent },
  title:            { color: colors.text.primary, fontSize: typography.heading.fontSize, fontFamily: fontFamily.light, textAlign: 'center', marginBottom: spacing.md },
  description:      { color: colors.text.secondary, fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center', lineHeight: 19, marginBottom: spacing.base },
  button:           { backgroundColor: colors.surface.tintedGreen, borderWidth: 1, borderColor: colors.primary, borderRadius: radius.lg, paddingVertical: 14, paddingHorizontal: spacing.lg, width: '100%', alignItems: 'center', marginBottom: spacing.base },
  buttonText:       { color: colors.primary, fontSize: 15, fontFamily: fontFamily.semibold },
  choice:           { flexDirection: 'row', gap: spacing.md, width: '100%' },
  choiceButton:     { flex: 1, width: 'auto' },
  declineButton:    { backgroundColor: 'transparent', borderColor: colors.edge },
  declineText:      { color: colors.text.primary },
  skipButton:       { backgroundColor: 'transparent', borderRadius: radius.lg, minHeight: 44, paddingVertical: 12, paddingHorizontal: spacing.lg, width: '100%', alignItems: 'center', marginBottom: spacing.base },
  skipButtonText:   { color: colors.text.muted, fontSize: 14, fontFamily: fontFamily.regular },
  buttonPair:       { backgroundColor: colors.surface.tintedBlue, borderWidth: 1, borderColor: colors.accent, borderRadius: radius.lg, paddingVertical: 14, paddingHorizontal: spacing.lg, width: '100%', alignItems: 'center', marginBottom: spacing.base },
  buttonPairText:   { color: colors.accent, fontSize: 15, fontFamily: fontFamily.semibold },
  qrBox:            { backgroundColor: '#ffffff', borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.xl },
  waitingRow:       { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  waitingText:      { color: colors.text.muted, fontSize: 13, fontFamily: fontFamily.regular },
  connectingBox:    { alignItems: 'center', gap: spacing.md, marginBottom: spacing.base },
  connectingText:   { color: colors.accent, fontSize: 15, fontFamily: fontFamily.semibold },
  connectingSubText:{ color: colors.text.muted, fontSize: 13, fontFamily: fontFamily.regular },
  notifyBanner:     { backgroundColor: colors.surface.tintedRed, borderWidth: 1, borderColor: colors.error, borderRadius: radius.md, paddingVertical: spacing.sm, paddingHorizontal: 14, marginBottom: spacing.lg, width: '100%' },
  notifyText:       { color: colors.error, fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center' },
})
