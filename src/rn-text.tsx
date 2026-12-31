// Text for the native pages. It follows the phone's text size, from 100 to 140%,
// like the WebView UI.
import { Text as RNText, TextInput as RNTextInput, TextProps, TextInputProps } from 'react-native'

const MAX_TEXT = 1.4

// The phone's text size as a percentage for the WebView UI.
export const textPercent = (fontScale: number) => Math.round(Math.min(Math.max(fontScale, 1), MAX_TEXT) * 100)

export const Text = (props: TextProps) => <RNText maxFontSizeMultiplier={MAX_TEXT} {...props} />

export const TextInput = (props: TextInputProps & { ref?: any }) => <RNTextInput maxFontSizeMultiplier={MAX_TEXT} {...props} />
