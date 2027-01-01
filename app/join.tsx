// app/join.tsx
//
// Expo Router screen for pearguard://join?t=<encoded> deep links.
// Android intent filter routes pearguard://join?... to this screen.
// This screen reconstructs the invite URL and forwards it to app/index.tsx, which
// asks before anything is joined.

import { useEffect } from 'react'
import { View, StyleSheet, DeviceEventEmitter } from 'react-native'
import { Text } from '../src/rn-text'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { t } from '../src/rn-i18n'

export default function JoinRoute () {
  const params = useLocalSearchParams<{ t?: string }>()
  const router = useRouter()

  useEffect(() => {
    let emitTimer: ReturnType<typeof setTimeout> | null = null
    const t = params.t
    if (t) {
      let decoded = t
      try { decoded = decodeURIComponent(t) } catch {}
      const inviteUrl = `pear://pearguard/join?t=${decoded}`
      // Delay slightly to ensure the main screen worklet is ready
      emitTimer = setTimeout(() => {
        DeviceEventEmitter.emit('pearguardLink', inviteUrl)
      }, 1500)
    } else {
      console.warn('[join] no invite param found in URL')
    }

    const navTimer = setTimeout(() => router.replace('/'), 2000)
    return () => {
      if (emitTimer) clearTimeout(emitTimer)
      clearTimeout(navTimer)
    }
  }, [])

  return (
    <View style={styles.container}>
      <Text style={styles.text}>{t('Opening…')}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' },
  text:      { color: '#6FCF97', fontSize: 18 },
})
