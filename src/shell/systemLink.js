// Where expo-router goes when the system hands the app a link.
//
// The join, coparent and +not-found routes only forward the link and then
// replace to / after 1.5 to 2 s. On a WARM link that replace remounts the
// shell and reloads the WebView, so a call the page was waiting on
// (acceptChildInvite, acceptInvite) loses its reply or error. Same bug as
// PearPetal PR #193. So a warm link does not navigate at all: expo-router 6
// skips navigation when redirectSystemPath returns a falsy value, and the
// module-level Linking listener in app/index.tsx hands the link on instead.
//
// A COLD link is left alone so the routes run exactly as before: nothing is
// running yet, so there is no page to lose.
function routeForSystemLink (path, initial) {
  return initial ? path : null
}

// Link kinds in app.json's intent filters. All of them go to acceptInvite.
const INVITE_PREFIXES = ['pear://pearguard/join', 'pear://pearguard/coparent']

function isInviteLink (url) {
  return typeof url === 'string' && INVITE_PREFIXES.some((p) => url.startsWith(p))
}

module.exports = { routeForSystemLink, isInviteLink }
