// app/setup.tsx
//
// First-launch mode selection screen.
// Shown only when no mode is stored in Hyperbee (new device / fresh install).
// User taps "I'm a Parent" or "I'm a Child".
// Parent path: calls setMode then shows PIN setup step before navigating to /.
// Child path: calls setMode then navigates directly to /child-setup.

import { useState, useRef } from 'react'
import { View, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform, InputAccessoryView, Keyboard } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Text, TextInput } from '../src/rn-text'
import ErrorPopup from '../src/rn-error-popup'
import { useRouter } from 'expo-router'
import * as DocumentPicker from 'expo-document-picker'
import * as FileSystem from 'expo-file-system/legacy'
import NativeIcon from './NativeIcon'
import { RolePicture } from '../src/rn-setup-pictures'
import { validatePin, MAX_PIN_LENGTH } from '../src/pin-rules'
import { colors, spacing, radius, typography, fontFamily } from '../src/rn-theme'
import { t } from '../src/rn-i18n'

let _callBare: ((method: string, args: any) => Promise<any>) | null = null

export function setBareCaller (fn: (method: string, args: any) => Promise<any>) {
  _callBare = fn
}

export function getBareCaller() { return _callBare }

let _stopEngine = () => {}
export function setEngineStopper (fn: () => void) { _stopEngine = fn }

export default function SetupScreen () {
  // Large text scrolls, but not under the status bar or the navigation bar.
  const insets = useSafeAreaInsets()
  const scrollStyle = [styles.scroll, { marginTop: insets.top, marginBottom: insets.bottom }]
  const [step, setStep]               = useState<'mode' | 'name' | 'pin' | 'restored'>('mode')
  const [selectedMode, setSelectedMode] = useState<'parent' | 'child' | null>(null)
  const [loading, setLoading]         = useState(false)
  const [error, setError]             = useState<string | null>(null)
  const [name, setName]               = useState('')
  const [pin, setPin]                 = useState('')
  const [confirmPin, setConfirmPin]   = useState('')
  const confirmPinRef                 = useRef<any>(null)
  const pinScrollRef                  = useRef<ScrollView>(null)
  const [pinShifted, setPinShifted]   = useState(false)
  const router = useRouter()
  const pinAccessoryID = 'pinAccessoryDone'

  async function restoreFromBackup () {
    if (!_callBare) { setError(t('PearGuard is still starting. Please try again in a moment.')); return }
    setError(null)
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: ['application/json', 'text/plain', '*/*'],
        copyToCacheDirectory: true,
        multiple: false,
      })
      if (res.canceled) return
      const asset = res.assets && res.assets[0]
      if (!asset) { setError(t('No file selected.')); return }
      setLoading(true)
      const content = await FileSystem.readAsStringAsync(asset.uri, { encoding: FileSystem.EncodingType.UTF8 })
      if (!content.trim()) throw new Error(t('Selected file is empty.'))
      await _callBare('backup:import', { jsonString: content, allowOverwrite: true })
      setLoading(false)
      setStep('restored')
      _stopEngine()
      setTimeout(() => router.replace('/'), 2500)
    } catch (e: any) {
      setError(e?.message || t('Failed to restore backup.'))
      setLoading(false)
    }
  }

  async function selectMode (mode: 'parent' | 'child') {
    if (!_callBare) { setError(t('PearGuard is still starting. Please try again in a moment.')); return }
    setLoading(true)
    try {
      await _callBare('setMode', [mode])
      setSelectedMode(mode)
      setLoading(false)
      setStep('name')
    } catch (e: any) {
      setError(e.message)
      setLoading(false)
    }
  }

  async function handleSetName () {
    if (!_callBare) return
    if (!name.trim()) { setError(t('Name is required.')); return }
    setError(null)
    setLoading(true)
    try {
      await _callBare('identity:setName', { name: name.trim() })
      setLoading(false)
      if (selectedMode === 'parent') {
        setStep('pin')
      } else {
        router.replace('/child-setup')
      }
    } catch (e: any) {
      setError(e.message || t('Failed to save name. Please try again.'))
      setLoading(false)
    }
  }

  async function handleSetPin () {
    if (!_callBare) return
    const pinError = validatePin(pin)
    if (pinError) { setError(pinError); return }
    if (pin !== confirmPin) { setError(t('PINs do not match.')); setConfirmPin(''); return }
    setError(null)
    setLoading(true)
    try {
      await _callBare('pin:set', { pin })
      router.replace('/')
    } catch (e: any) {
      setError(e.message || t('Failed to set PIN. Please try again.'))
      setLoading(false)
    }
  }

  if (step === 'restored') {
    return (
      <View style={styles.container}>
        <View style={[styles.iconCircle, styles.iconCircleGreen]}>
          <NativeIcon name="DownloadSimple" size={32} color={colors.primaryLight} />
        </View>
        <Text style={styles.title} accessibilityRole="header">{t('Backup restored')}</Text>
        <Text style={styles.subtitle}>
          {t('Your children and their rules are back. PearGuard is starting again.')}
        </Text>
      </View>
    )
  }

  if (step === 'name') {
    // The parent usually sets up the child's phone too, so ask for the child's
    // name there. The name is what the other phone shows for this one.
    const forChild = selectedMode === 'child'
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface.base }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView style={scrollStyle} contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={[styles.iconCircle, forChild ? styles.iconCircleBlue : styles.iconCircleGreen]}>
            <NativeIcon name="User" size={32} color={forChild ? colors.accent : colors.primaryLight} />
          </View>
          <Text style={styles.title} accessibilityRole="header">{forChild ? t('What\'s your child\'s name?') : t('What\'s your name?')}</Text>
          <Text style={styles.subtitle}>
            {forChild ? t('Your phone shows this name for this phone.') : t('Your child\'s phone shows this name for you.')}
          </Text>

          <ErrorPopup text={error} onClose={() => setError(null)} />

          {loading ? (
            <ActivityIndicator color={colors.primary} size="large" />
          ) : (
            <View style={styles.form}>
              <Text style={styles.label}>{forChild ? t('Child\'s name') : t('Your name')}</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel={forChild ? t('Child\'s name') : t('Your name')}
                value={name}
                onChangeText={setName}
                placeholder={forChild ? t('Their name') : t('Your name')}
                placeholderTextColor={colors.text.muted}
                maxLength={30}
                autoFocus
              />
              <TouchableOpacity accessibilityRole="button" style={styles.btnSave} onPress={handleSetName}>
                <Text style={styles.btnSaveText}>{t('Continue')}</Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    )
  }

  if (step === 'pin') {
    return (
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface.base }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView ref={pinScrollRef} style={scrollStyle} contentContainerStyle={[styles.container, pinShifted ? { justifyContent: 'flex-start', paddingTop: 20, paddingBottom: 20 } : { justifyContent: 'center' }]} keyboardShouldPersistTaps="handled">
          <View style={[styles.iconCircle, styles.iconCircleGreen]}>
            <NativeIcon name="LockSimple" size={32} color={colors.primaryLight} />
          </View>
          <Text style={styles.title} accessibilityRole="header">{t('Set a parent PIN')}</Text>
          <Text style={styles.subtitle}>
            {t('This PIN is for you. Type it on your child\'s phone to open a blocked app for a short time. Keep it to yourself: it can also remove supervision. You can change it later in Settings.')}
          </Text>

          <ErrorPopup text={error} onClose={() => setError(null)} />

          {loading ? (
            <ActivityIndicator color={colors.primary} size="large" />
          ) : (
            <View style={styles.form}>
              <Text style={styles.label}>{t('PIN (4 to {max} digits)', { max: MAX_PIN_LENGTH })}</Text>
              <TextInput
                style={styles.input}
                accessibilityLabel="PIN (4 to 10 digits)"
                value={pin}
                onChangeText={setPin}
                placeholder={t('e.g. 1234')}
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                secureTextEntry
                maxLength={MAX_PIN_LENGTH}
                inputAccessoryViewID={Platform.OS === 'ios' ? pinAccessoryID : undefined}
              />
              <Text style={styles.label}>{t('Confirm PIN')}</Text>
              <TextInput
                ref={confirmPinRef}
                style={styles.input}
                accessibilityLabel={t('Confirm PIN')}
                value={confirmPin}
                onChangeText={setConfirmPin}
                onFocus={() => {
                  setPinShifted(true);
                  setTimeout(() => pinScrollRef.current?.scrollToEnd({ animated: true }), 50);
                }}
                placeholder={t('Repeat PIN')}
                placeholderTextColor={colors.text.muted}
                keyboardType="numeric"
                secureTextEntry
                maxLength={MAX_PIN_LENGTH}
                inputAccessoryViewID={Platform.OS === 'ios' ? pinAccessoryID : undefined}
              />
              <TouchableOpacity accessibilityRole="button" style={styles.btnSave} onPress={handleSetPin}>
                <Text style={styles.btnSaveText}>{t('Save PIN')}</Text>
              </TouchableOpacity>
            </View>
          )}
        </ScrollView>
        {Platform.OS === 'ios' && (
          <InputAccessoryView nativeID={pinAccessoryID}>
            <View style={styles.accessoryBar}>
              <TouchableOpacity accessibilityRole="button" onPress={() => Keyboard.dismiss()} style={styles.accessoryBtn}>
                <Text style={styles.accessoryBtnText}>{t('Done')}</Text>
              </TouchableOpacity>
            </View>
          </InputAccessoryView>
        )}
      </KeyboardAvoidingView>
    )
  }

  return (
    <ScrollView style={scrollStyle} contentContainerStyle={styles.container}>
      <Text style={styles.title} accessibilityRole="header">{t('Welcome to PearGuard')}</Text>
      <Text style={[styles.subtitle, styles.subtitleRole]}>{t('Which phone is this?')}</Text>

      <RolePicture />
      <Text style={styles.roleLead}>{t('You set the rules on your phone. Your child\'s phone follows them, even with no signal.')}</Text>

      <ErrorPopup text={error} onClose={() => setError(null)} />

      {loading ? (
        <ActivityIndicator color={colors.primary} size="large" />
      ) : (
        <View style={styles.buttons}>
          <TouchableOpacity accessibilityRole="button" style={[styles.btn, styles.btnParent]} onPress={() => selectMode('parent')}>
            <NativeIcon name="Shield" size={36} color={colors.primary} />
            <Text style={styles.btnTitle}>{t('This is my phone')}</Text>
            <Text style={styles.btnSub}>{t('I\'m the parent. I set the rules.')}</Text>
          </TouchableOpacity>

          {Platform.OS === 'android' && (
            <TouchableOpacity accessibilityRole="button" style={[styles.btn, styles.btnChild]} onPress={() => selectMode('child')}>
              <NativeIcon name="User" size={36} color={colors.accent} />
              <Text style={styles.btnTitle}>{t('This is my child\'s phone')}</Text>
              <Text style={styles.btnSub}>{t('It follows the rules from my phone.')}</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity accessibilityRole="button" style={styles.restoreLink} onPress={restoreFromBackup}>
            <NativeIcon name="DownloadSimple" size={16} color={colors.text.secondary} />
            <Text style={styles.restoreLinkText}>{t('Restore parent from backup')}</Text>
          </TouchableOpacity>
        </View>
      )}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  scroll:      { flex: 1, backgroundColor: colors.surface.base },
  container:   { flexGrow: 1, backgroundColor: colors.surface.base, alignItems: 'center', justifyContent: 'center', padding: spacing.xxl },
  title:       { color: colors.text.primary, fontSize: 26, fontFamily: fontFamily.light, marginBottom: spacing.sm, textAlign: 'center' },
  subtitle:    { color: colors.text.secondary, fontSize: typography.subheading.fontSize, fontFamily: fontFamily.regular, marginBottom: spacing.xxxl - 8, textAlign: 'center' },
  subtitleRole:{ marginBottom: spacing.xl },
  roleLead:    { color: colors.text.secondary, fontSize: typography.body.fontSize, fontFamily: fontFamily.regular, lineHeight: 21, marginBottom: spacing.xl, textAlign: 'center' },
  buttons:     { width: '100%', gap: spacing.base },
  btn:         { borderRadius: radius.xl, padding: spacing.xl, alignItems: 'center', gap: spacing.md - 2 },
  iconCircle:  { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.base },
  iconCircleGreen: { backgroundColor: colors.surface.tintedGreen, borderWidth: 2, borderColor: colors.primary },
  iconCircleBlue:  { backgroundColor: colors.surface.tintedBlue, borderWidth: 2, borderColor: colors.accent },
  btnParent:   { backgroundColor: colors.surface.tintedGreen, borderWidth: 1, borderColor: colors.primary },
  btnChild:    { backgroundColor: colors.surface.tintedBlue, borderWidth: 1, borderColor: colors.accent },
  btnTitle:    { color: colors.text.primary, fontSize: 18, fontFamily: fontFamily.semibold },
  btnSub:      { color: colors.text.secondary, fontSize: 13, fontFamily: fontFamily.regular, textAlign: 'center' },
  form:        { width: '100%', gap: spacing.md },
  label:       { color: colors.text.secondary, fontSize: typography.body.fontSize, fontFamily: fontFamily.regular, marginBottom: 2 },
  input:       { backgroundColor: colors.surface.input, color: colors.text.primary, borderRadius: radius.md, padding: 14, fontSize: typography.subheading.fontSize, fontFamily: fontFamily.regular, borderWidth: 1, borderColor: colors.edge, width: '100%' },
  btnSave:     { backgroundColor: colors.primary, borderRadius: radius.lg, padding: spacing.base, alignItems: 'center', marginTop: spacing.sm },
  btnSaveText: { color: colors.primaryOn, fontSize: 17, fontFamily: fontFamily.bold },
  accessoryBar: { backgroundColor: colors.surface.card, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: spacing.base, paddingVertical: spacing.sm },
  accessoryBtn: { paddingHorizontal: spacing.md, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  accessoryBtnText: { color: colors.primary, fontSize: 16, fontFamily: fontFamily.semibold },
  restoreLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.xs, minHeight: 44, paddingVertical: spacing.md, marginTop: spacing.sm },
  restoreLinkText: { color: colors.text.secondary, fontSize: typography.body.fontSize, fontFamily: fontFamily.regular, textDecorationLine: 'underline' },
})
