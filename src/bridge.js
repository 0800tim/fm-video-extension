// Carries messages between page.js (in the page's world, no extension APIs)
// and the extension's background worker. Only for the player tab the
// extension opened, in the top frame.

(() => {
  if (window.top !== window) return
  if (new URLSearchParams(location.search).get("shell") !== "extension") return

  let port = null

  function connect() {
    try {
      port = chrome.runtime.connect({ name: "host" })
    } catch (e) {
      return // the extension was reloaded or removed
    }
    port.onMessage.addListener((msg) => window.postMessage({ fmv: "bridge", msg }, location.origin))
    port.onDisconnect.addListener(() => {
      port = null
      // The background worker restarts when the browser idles it. Come back.
      setTimeout(connect, 1000)
    })
    window.postMessage({ fmv: "bridge", msg: { cmd: "ping" } }, location.origin)
  }

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.fmv !== "page") return
    if (port) {
      try { port.postMessage(e.data.msg) } catch (err) {}
    }
  })

  connect()
})()
