// The toolbar panel: what is playing, the karaoke line, controls, and the
// station picker. It holds no state of its own; the background worker does.

import * as Model from "./model.js"

const $ = (id) => document.getElementById(id)
const port = chrome.runtime.connect({ name: "panel" })
let view = null
let stationData = null

function send(command) {
  port.postMessage({ type: "command", command })
}

port.onMessage.addListener((msg) => {
  if (msg.type === "view") { view = msg.view; render() }
  if (msg.type === "stations") { stationData = msg; renderStations(); render() }
})
port.postMessage({ type: "stations" })

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cmd]")
  if (!b) return
  send({ cmd: b.dataset.cmd })
  if (b.dataset.cmd === "float" || b.dataset.cmd === "show") window.close()
})
$("start").addEventListener("click", () => send({ cmd: "play" }))
$("search").addEventListener("input", renderStations)

// ---- Now playing

function render() {
  const n = view && view.now
  const playing = !!(view && view.playing && n)
  $("now").hidden = !playing
  $("idle").hidden = playing
  if (!playing) return
  $("song").textContent = n.song || n.station || "Starting…"
  $("artist").textContent = n.artist || ""
  $("station").textContent = n.song ? n.station + (n.live ? " (live)" : "") : ""
  const art = n.video ? `https://i.ytimg.com/vi/${n.video}/mqdefault.jpg` : ""
  if ($("art").dataset.src !== art) { $("art").dataset.src = art; $("art").src = art || "../icons/icon-128.png" }
  const icon = n.state === "playing" ? "pause" : "play"
  if ($("toggle").dataset.icon !== icon) {
    $("toggle").dataset.icon = icon
    $("toggle").innerHTML = icon === "pause"
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z"/></svg>'
  }
  const f = $("float")
  f.textContent = n.floating ? "Back to the tab" : "Float on top"
  f.dataset.cmd = n.floating ? "unfloat" : "float"
  f.hidden = !n.canFloat
  $("floatNote").hidden = n.canFloat !== false
  const station = stationData && Model.findStation(stationData.list, n.stationKey)
  $("live").hidden = !n.live && !(station && station.streamUrl)
  $("live").textContent = n.live ? "Music videos" : "Listen live"
  $("viz").hidden = !n.live
  $("viz").textContent = n.viz ? "Visualiser off" : "Visualiser on"
  $("lyricsBtn").hidden = !!n.live
  highlightCurrent()
}

// Where the song is now, in seconds, counting on from the last report.
function position() {
  const n = view && view.now
  if (!n || !n.position) return null
  const p = n.position
  const extra = n.state === "playing" ? (Date.now() - p.at) / 1000 : 0
  return { t: Math.min(p.position + extra, p.duration || Infinity), duration: p.duration }
}

function tick() {
  const n = view && view.now
  const p = position()
  $("bar").style.width = p && p.duration ? `${(100 * p.t / p.duration).toFixed(2)}%` : "0"
  const lines = (view && view.lyrics) || []
  const lit = $("lyric").querySelector(".lit")
  const unlit = $("lyric").querySelector(".unlit")
  if (n && n.live) {
    lit.textContent = ""
    unlit.textContent = "Live on " + (n.station || "the radio")
    $("nextLine").textContent = n.viz ? "With the MilkDrop visualiser" : ""
    return
  }
  if (!n || !p || lines.length === 0) {
    lit.textContent = ""
    unlit.textContent = n && n.song ? "No timed lyrics for this song" : ""
    $("nextLine").textContent = ""
    return
  }
  const t = p.t + (typeof n.offset === "number" ? n.offset : 0)
  const at = Model.activeLine(lines, t)
  const line = at >= 0 ? lines[at].text : ""
  const words = line.split(/(\s+)/)
  const count = words.filter((w) => w.trim() !== "").length
  const share = Model.lineProgress(lines, at, t)
  let lightUp = Math.round(share * count)
  let split = 0
  for (; split < words.length && lightUp > 0; split++) if (words[split].trim() !== "") lightUp--
  lit.textContent = words.slice(0, split).join("")
  unlit.textContent = words.slice(split).join("") || (at < 0 ? "♪" : "")
  $("nextLine").textContent = at + 1 < lines.length ? lines[at + 1].text : ""
}
setInterval(tick, 100)

// ---- Stations

function renderStations() {
  if (!stationData) return
  const box = $("stations")
  const rows = Model.stationRows(stationData.list, stationData.country, $("search").value, stationData.favourites)
  box.textContent = ""
  if (rows.length === 0) {
    const p = document.createElement("p")
    p.className = "hint"
    p.textContent = "No stations match."
    box.append(p)
    return
  }
  for (const r of rows.slice(0, 400)) {
    if (r.kind === "heading") {
      const h = document.createElement("div")
      h.className = "heading"
      h.textContent = r.label
      box.append(h)
      continue
    }
    const row = document.createElement("div")
    row.className = "row"
    row.dataset.key = r.key
    row.setAttribute("role", "listitem")
    const play = document.createElement("button")
    play.className = "play"
    const name = document.createElement("span")
    name.className = "name"
    name.textContent = r.label
    const detail = document.createElement("span")
    detail.className = "detail"
    detail.textContent = r.detail
    play.append(name, detail)
    play.addEventListener("click", () => {
      stationData.current = r.key
      send({ cmd: "station", value: r.key })
      highlightCurrent()
    })
    const fav = document.createElement("button")
    fav.className = "fav" + (r.favourite ? " on" : "")
    fav.textContent = r.favourite ? "♥" : "♡"
    fav.title = r.favourite ? "Take out of favourites" : "Add to favourites"
    fav.setAttribute("aria-label", fav.title + ": " + r.label)
    fav.addEventListener("click", () => {
      send({ cmd: "favouriteStation", value: r.key })
      stationData.favourites = Model.toggleFavourite(stationData.favourites, r.key)
      renderStations()
    })
    row.append(play)
    const station = r.key && Model.findStation(stationData.list, r.key)
    if (station && station.streamUrl) {
      const live = document.createElement("button")
      live.className = "liveBtn"
      live.textContent = "Live"
      live.title = "Listen to " + r.label + " live, with the visualiser"
      live.setAttribute("aria-label", live.title)
      live.addEventListener("click", () => {
        stationData.current = r.key
        send({ cmd: "stationLive", value: r.key })
        highlightCurrent()
      })
      row.append(live)
    }
    row.append(fav)
    box.append(row)
  }
  highlightCurrent()
}

function highlightCurrent() {
  const current = (view && view.now && view.now.stationKey) || (stationData && stationData.current) || ""
  for (const row of document.querySelectorAll(".row")) row.classList.toggle("current", row.dataset.key === current)
}
