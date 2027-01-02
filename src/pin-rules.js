const { t } = require('./i18n.js')
// Single source of truth for override-PIN length rules, shared by the RN setup
// wizard, the WebView parent UI and the bare worklet's pin:set handler.
//
// The child-side verifiers (AppBlockerModule.java, desktop pin-verify.js) do NOT
// consult these bounds: they hash whatever was entered and compare. That's
// deliberate. `policy.pinHashes` is keyed per parent and co-parents may hold
// PINs of different lengths, so a child device can't know the expected length
// and must let the user submit explicitly.
//
// Existing 4-digit PINs stay valid — only the upper bound moved.

const MIN_PIN_LENGTH = 4
const MAX_PIN_LENGTH = 10

const lengthError = () => t('PIN must be {min} to {max} digits.', { min: MIN_PIN_LENGTH, max: MAX_PIN_LENGTH })
const DIGITS_ERROR = 'PIN must contain only digits.'

// Returns null when valid, otherwise a user-facing error string.
function validatePin(pin) {
  if (typeof pin !== 'string' || pin.length < MIN_PIN_LENGTH || pin.length > MAX_PIN_LENGTH) {
    return lengthError()
  }
  if (!/^\d+$/.test(pin)) return t(DIGITS_ERROR)
  return null
}

module.exports = {
  MIN_PIN_LENGTH,
  MAX_PIN_LENGTH,
  get LENGTH_ERROR () { return lengthError() },
  DIGITS_ERROR,
  validatePin,
}
