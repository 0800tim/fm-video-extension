// Runs inside the FM.video player tab, in the page's own world, so it can
// reach the mini player directly. Only acts on a tab the extension opened
// (its address carries shell=extension), and only in the top frame.
//
// What it does:
//   - reports what is playing: the page's title carries the song, artist,
//     station, video id and lyric timing, and the page reports the playing
//     position through the Media Session API, which we listen in on
//   - passes on commands from the extension as the page's own keys
//   - floats the player in a Document Picture-in-Picture window, which stays
//     on top of every other window on macOS and Windows. That window is part
//     of this page, so it may hold fm.video/mini in a frame. Closing it keeps
//     the music going here, in the tab.
//
// It talks to the extension only through bridge.js, with window.postMessage.

(() => {
  if (window.top !== window) return
  if (new URLSearchParams(location.search).get("shell") !== "extension") return

  const positions = new WeakMap()
  let pip = null // { win, frame }
  // What the floating window last showed. Its frame is gone by the time it
  // closes, so this is kept up to date while it is open.
  let floated = { href: "", title: "" }
  let stopping = false
  let fullscreenAfterFloat = false
  // The page counts clicks on its full screen button in its title (" [fs:3]")
  // and leaves full screen to whoever opened it. This is the count last seen.
  let fsSeen = -1
  // Back from the floating window to go full screen: ask for the click.
  const wantFullscreen = new URLSearchParams(location.search).get("fmvfs") === "1"
  let lastSent = ""
  let lastSentAt = 0

  // The page calls setPositionState four times a second while a video plays.
  // Keep a copy of the latest call for each window.
  function listenForPosition(win) {
    try {
      const session = win.navigator.mediaSession
      if (!session || session.__fmv) return
      const original = session.setPositionState.bind(session)
      session.setPositionState = (state) => {
        if (state && Number.isFinite(state.position)) {
          positions.set(win, { position: state.position, duration: state.duration, at: Date.now() })
        } else {
          positions.delete(win)
        }
        return original(state)
      }
      session.__fmv = true
    } catch (e) {}
  }
  listenForPosition(window)

  const player = () => (pip && pip.frame.contentWindow) || window

  function send(msg) {
    window.postMessage({ fmv: "page", msg }, location.origin)
  }

  function snapshot() {
    const w = player()
    const out = { title: "", state: "none", position: null, href: location.href, floating: !!pip }
    try {
      out.title = w.document.title
      out.state = w.navigator.mediaSession.playbackState
      out.position = positions.get(w) || null
      out.href = w.location.href
    } catch (e) {}
    if (pip && out.title) floated = { href: out.href, title: out.title }
    out.canFloat = "documentPictureInPicture" in window
    return out
  }

  function fullscreenCount(title) {
    const m = /\s\[fs:(\d+)\]/.exec(String(title || ""))
    return m ? parseInt(m[1], 10) : 0
  }

  // The full screen button (or a double click) on the player.
  function onFullscreenClick() {
    if (pip) {
      // A floating window cannot go full screen. Back to the tab, then full
      // screen there after a click.
      fullscreenAfterFloat = true
      send({ type: "needClick" })
      pip.win.close()
      return
    }
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {})
      return
    }
    // Straight after the click on the page, so the browser allows it. The
    // MilkDrop canvas follows the window, so it draws at the screen's size.
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {
      askForClick("Click to go full screen", goFullscreen)
    })
  }

  function goFullscreen() {
    document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {})
  }

  // Send when something changes, and every two seconds for the position.
  setInterval(() => {
    const s = snapshot()
    const count = fullscreenCount(s.title)
    if (fsSeen >= 0 && count > fsSeen) onFullscreenClick()
    fsSeen = count
    const key = [s.title, s.state, s.floating, s.href].join("|")
    if (key !== lastSent || Date.now() - lastSentAt > 2000) {
      lastSent = key
      lastSentAt = Date.now()
      send({ type: "state", state: s })
    }
  }, 250)

  const keys = {
    toggle: [" ", "Space"],
    next: ["n", "KeyN"],
    previous: ["p", "KeyP"],
    lyrics: ["l", "KeyL"],
    mute: ["m", "KeyM"],
    live: ["v", "KeyV"],
    favourite: ["h", "KeyH"],
    visualiser: ["z", "KeyZ"]
  }

  function press(name, win) {
    const k = keys[name]
    if (!k) return
    const w = win || player()
    for (const type of ["keydown", "keyup"]) {
      w.dispatchEvent(new w.KeyboardEvent(type, { key: k[0], code: k[1], bubbles: true, cancelable: true }))
    }
  }

  // The mini player's address with some settings changed. A null removes one.
  function miniUrl(from, changes) {
    const u = new URL(from, location.origin)
    u.pathname = "/mini"
    for (const [k, v] of Object.entries(changes || {})) {
      if (v === null || v === undefined || v === "") u.searchParams.delete(k)
      else u.searchParams.set(k, String(v))
    }
    u.searchParams.set("shell", "extension")
    return u.href
  }

  function currentVideo(title) {
    const m = /\s\[v:([A-Za-z0-9_-]{6,20})\]/.exec(String(title || ""))
    return m ? m[1] : ""
  }

  function go(changes) {
    const w = player()
    let from = location.href
    try { from = w.location.href } catch (e) {}
    const url = miniUrl(from, changes)
    if (pip) pip.frame.src = url
    else location.replace(url)
  }

  // ---- The floating window

  function savedSize() {
    try {
      const s = JSON.parse(localStorage.getItem("fmv-float-size") || "null")
      if (s && s.width >= 200 && s.height >= 112) return s
    } catch (e) {}
    return { width: 480, height: 270 }
  }

  async function float() {
    if (pip) return true
    if (!("documentPictureInPicture" in window)) return false
    const video = currentVideo(document.title)
    const url = miniUrl(location.href, video ? { v: video } : {})
    let win
    try {
      win = await documentPictureInPicture.requestWindow(savedSize())
    } catch (e) {
      // Needs a click on this page first.
      askForClick()
      return false
    }
    const doc = win.document
    doc.title = "FM.video"
    const style = doc.createElement("style")
    style.textContent = "html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}"
    doc.head.append(style)
    const frame = doc.createElement("iframe")
    frame.allow = "autoplay; fullscreen; encrypted-media; picture-in-picture"
    frame.src = url
    frame.addEventListener("load", () => listenForPosition(frame.contentWindow))
    doc.body.append(frame)
    pip = { win, frame }
    fsSeen = -1

    // The tab stops while the floating window plays.
    if (navigator.mediaSession.playbackState === "playing") press("toggle", window)

    let resizeTimer = 0
    win.addEventListener("resize", () => {
      clearTimeout(resizeTimer)
      resizeTimer = setTimeout(() => {
        try { localStorage.setItem("fmv-float-size", JSON.stringify({ width: win.innerWidth, height: win.innerHeight })) } catch (e) {}
      }, 400)
    })

    win.addEventListener("pagehide", () => {
      let { href, title } = floated
      try {
        if (frame.contentDocument && frame.contentDocument.title) {
          href = frame.contentWindow.location.href
          title = frame.contentDocument.title
        }
      } catch (e) {}
      pip = null
      floated = { href: "", title: "" }
      if (stopping) return
      // Carry on in the tab with the video that was playing.
      const v = currentVideo(title)
      const changes = v ? { v } : {}
      if (fullscreenAfterFloat) changes.fmvfs = "1"
      location.replace(miniUrl(href || location.href, changes))
    })
    hideClickPrompt()
    send({ type: "state", state: snapshot() })
    return true
  }

  function unfloat() {
    if (pip) pip.win.close()
  }

  // A browser only opens a floating window straight after a click on the
  // page. When the extension asks without one, show a prompt to click.
  let prompt = null
  function askForClick(text, action) {
    if (prompt || !document.body) return
    const then = action || float
    prompt = document.createElement("div")
    prompt.setAttribute("role", "button")
    prompt.textContent = text || "Click to float the video on top of your other windows"
    prompt.style.cssText = [
      "position:fixed", "inset:0", "z-index:2147483647", "display:flex", "align-items:center",
      "justify-content:center", "padding:24px", "text-align:center", "cursor:pointer",
      "font:600 20px/1.4 system-ui,sans-serif", "color:#fff", "background:rgba(10,0,20,.72)"
    ].join(";")
    prompt.addEventListener("click", (e) => {
      e.stopPropagation()
      e.preventDefault()
      hideClickPrompt()
      then()
    }, true)
    document.body.append(prompt)
    send({ type: "needClick" })
  }
  function hideClickPrompt() {
    if (prompt) prompt.remove()
    prompt = null
  }
  window.addEventListener("keydown", (e) => { if (prompt && e.key === "Escape") hideClickPrompt() }, true)

  // Chrome can float the player by itself when you switch to another tab,
  // if the browser's automatic picture-in-picture setting allows it.
  function offerAutoFloat() {
    try { navigator.mediaSession.setActionHandler("enterpictureinpicture", () => { float() }) } catch (e) {}
  }
  offerAutoFloat()
  window.addEventListener("load", offerAutoFloat)

  if (wantFullscreen) {
    // Take the marker out of the address, then wait for the click.
    try {
      const u = new URL(location.href)
      u.searchParams.delete("fmvfs")
      history.replaceState(history.state, "", u.href)
    } catch (e) {}
    const ask = () => askForClick("Click to go full screen", goFullscreen)
    if (document.body) ask()
    else document.addEventListener("DOMContentLoaded", ask)
  }

  // ---- Commands from the extension

  window.addEventListener("message", (e) => {
    if (e.source !== window || !e.data || e.data.fmv !== "bridge") return
    const c = e.data.msg || {}
    switch (c.cmd) {
      case "key": press(c.name); break
      case "station": go({ station: c.value, v: null, live: null, channel: null, playlist: null, favourites: null }); break
      case "video": go({ v: c.value, live: null }); break
      case "live": {
        // Listen to a station's own broadcast, with or without the MilkDrop
        // visualiser, or go back to its music videos.
        const changes = { live: c.on ? "1" : null, v: null, viz: c.on && c.viz === false ? "0" : null }
        if (c.station) Object.assign(changes, { station: c.station, channel: null, playlist: null, favourites: null })
        go(changes)
        break
      }
      case "lyricsOn": go({ lyrics: c.value ? "1" : null }); break
      case "style": go({ style: c.value && c.value !== "plain" ? c.value : null }); break
      case "float":
        if (navigator.userActivation && navigator.userActivation.isActive) float()
        else askForClick()
        break
      case "unfloat": unfloat(); break
      case "stop": stopping = true; if (pip) pip.win.close(); break
      case "ping": send({ type: "state", state: snapshot() }); break
    }
  })
})()
