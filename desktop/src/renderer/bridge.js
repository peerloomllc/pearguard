// The same globals the phone app gives src/ui: requests go out as a JSON string, answers
// and events come back through __pearResponse and __pearEvent.

window.__pear24h = window.pearguardDesktop.clock24h

window.ReactNativeWebView = {
  postMessage (json) {
    const { id, method, args } = JSON.parse(json)
    window.pearguardDesktop.call(method, args).then(
      (result) => window.__pearResponse(id, result, null),
      (err) => window.__pearResponse(id, null, err.message || String(err))
    )
  },
}

window.pearguardDesktop.onEvent((event, data) => {
  if (window.__pearEvent) window.__pearEvent(event, data)
})
