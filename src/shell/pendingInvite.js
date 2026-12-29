// An invite link that opened the app and still has to be asked about. The page
// shows the question, so the link waits here until setup is done and a page is up.
// Shared by app/index.tsx and app/child-setup.tsx.
let _url = null

const pendingInvite = {
  set (url) { _url = url },
  peek () { return _url },
  take () { const url = _url; _url = null; return url },
}

module.exports = { pendingInvite }
