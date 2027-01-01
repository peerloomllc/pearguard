// The error pop-up for the native pages, same look as src/ui/components/primitives/Modal.jsx.
import { Modal, View, TouchableOpacity, ScrollView, StyleSheet } from 'react-native'
import { Text } from './rn-text'
import { colors, spacing, radius, typography, fontFamily } from './rn-theme'
import { t } from './rn-i18n'

export default function ErrorPopup ({ text, onClose }: { text: string | null; onClose: () => void }) {
  return (
    <Modal visible={!!text} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <View style={styles.back}>
        <View style={styles.card} accessibilityViewIsModal accessibilityRole="alert">
          <ScrollView alwaysBounceVertical={false}>
            <Text style={styles.title}>{t('That did not work')}</Text>
            <Text style={styles.text}>{text}</Text>
          </ScrollView>
          <TouchableOpacity style={styles.button} onPress={onClose} accessibilityRole="button">
            <Text style={styles.buttonText}>{t('OK')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

const styles = StyleSheet.create({
  back:       { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  card:       { backgroundColor: colors.surface.card, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: spacing.xl, width: '100%', maxWidth: 360, maxHeight: '100%' },
  title:      { color: colors.text.primary, fontSize: typography.heading.fontSize, fontFamily: fontFamily.light, textAlign: 'center', marginBottom: spacing.base },
  text:       { color: colors.text.secondary, fontSize: typography.body.fontSize, fontFamily: fontFamily.regular, textAlign: 'center' },
  button:     { backgroundColor: colors.primary, borderRadius: radius.md, minHeight: 44, alignItems: 'center', justifyContent: 'center', padding: spacing.sm, marginTop: spacing.base },
  buttonText: { color: colors.primaryOn, fontSize: typography.body.fontSize, fontFamily: fontFamily.semibold },
})
