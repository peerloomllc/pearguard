// Wrong guesses in the app cost the same wait as wrong guesses at the block
// screen, so the child needs to be told how long rather than just refused.
export function waitMessage (ms) {
  const mins = Math.ceil(ms / 60000)
  if (ms < 60000) return `Too many tries. Wait ${Math.ceil(ms / 1000)} seconds and try again.`
  if (mins < 60) return `Too many tries. Wait ${mins} minute${mins === 1 ? '' : 's'} and try again.`
  const hours = Math.round(mins / 60)
  return `Too many tries. Wait ${hours} hour${hours === 1 ? '' : 's'} and try again.`
}

// What to say when the worklet did not take a parent's PIN.
export function pinErrorMessage (res) {
  if (res && res.lockedForMs > 0) return waitMessage(res.lockedForMs)
  if (res && res.reason === 'no-pin') return 'Ask your parent to set a PIN in PearGuard first.'
  return 'That PIN is not right.'
}
