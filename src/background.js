// The extension's background worker. It keeps track of the player tab,
// talks to the FM.video API (stations, lyrics), and passes commands from the
// toolbar panel to the player.

import * as Model from "./model.js"

const API = "https://api.fm.video"
const SITE = "https://fm.video"
// The public, read only key for the FM.video API, the same one the Omarchy
// plugin uses. It only allows reading what the website already shows.
const KEY = "fmv_4b3ce31ca24ef80f1faebdb26ccf1db3508f785a9d9a7921"
const VERSION = chrome.runtime.getManifest().version

let host = null // the player tab's port
let hostTabId = null
let latest = null // the last thing the player told us, made sense of
let lyrics = { video: "", lines: [], loading: false }
const panels = new Set()

// ---- Settings and saved state

async function settings() {
  const s = await chrome.storage.local.get({ station: "", favourites: [], lyricsOnVideo: true, visualiser: true })
  return s
}

// ---- The API

async function token(forceNew) {
  const s = await chrome.storage.local.get({ installToken: "", registeredAt: 0 })
  if (s.installToken && !forceNew) return s.installToken
  if (Date.now() - s.registeredAt < 3600000 && !forceNew) return ""
  await chrome.storage.local.set({ registeredAt: Date.now() })
  try {
    const r = await fetch(API + "/api/plugin/register", {
      method: "POST",
      headers: { "X-FMV-Key": KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ app: "extension", version: VERSION })
    })
    if (!r.ok) return ""
    const data = await r.json()
    const t = String((data && data.token) || "")
    if (!/^fmi_[A-Za-z0-9_-]{8,200}$/.test(t)) return ""
    await chrome.storage.local.set({ installToken: t })
    return t
  } catch (e) {
    return ""
  }
}

async function api(path, retried) {
  const headers = { "X-FMV-Key": KEY }
  const t = await token(false)
  if (t) headers["X-FMV-Install"] = t
  let r
  try {
    r = await fetch(API + path, { headers })
  } catch (e) {
    return { status: 0, data: null }
  }
  // The server forgot this install: register again, once.
  if ((r.status === 401 || r.status === 403) && !retried) {
    await chrome.storage.local.remove("installToken")
    await token(true)
    return api(path, true)
  }
  let data = null
  try { data = await r.json() } catch (e) {}
  return { status: r.status, data }
}

async function stations() {
  const c = await chrome.storage.local.get({ stationsCache: null, stationsAt: 0, country: "" })
  if (c.stationsCache && Date.now() - c.stationsAt < 1800000) return { list: c.stationsCache, country: c.country }
  const [s, g] = await Promise.all([api("/api/stations"), fetch(API + "/api/geo").then((r) => r.json()).catch(() => null)])
  const list = Array.isArray(s.data) ? Model.clip(s.data, 2000).map(slim) : c.stationsCache || []
  const country = (g && /^[A-Z]{2}$/.test(g.country) && g.country) || c.country || "NZ"
  await chrome.storage.local.set({ stationsCache: list, stationsAt: Date.now(), country })
  return { list, country }
}

// Keep only what the panel uses.
function slim(s) {
  return {
    id: s.id, slug: s.slug, name: s.name, country: s.country, city: s.city || "", genre: s.genre || "",
    isActive: s.isActive, sortOrder: s.sortOrder || 0, logoUrl: s.logoUrl || "", streamUrl: s.streamUrl ? "1" : ""
  }
}

// ---- Lyrics for the video on now

async function loadLyrics(video, duration, info, stationKey) {
  lyrics = { video, lines: [], loading: true }
  let path = "/api/lyrics/video/" + encodeURIComponent(video)
  if (duration >= 20) path += "?d=" + Math.round(duration)
  let r = await api(path)
  if (lyrics.video !== video) return
  if (r.status === 404 && info && info.song) {
    // Find the song in the station's recent plays, and ask by song.
    const { list } = await stations()
    const station = Model.findStation(list, stationKey)
    const id = station ? station.id : stationKey
    if (id) {
      const feed = await api("/api/feed/" + encodeURIComponent(id) + "/10")
      const play = Array.isArray(feed.data) ? Model.findPlay(feed.data, info.song, info.artist) : null
      if (play && play.songId) r = await api("/api/lyrics/" + encodeURIComponent(play.songId))
    }
  }
  if (lyrics.video !== video) return
  const synced = r.status === 200 && r.data && r.data.synced
  lyrics = { video, lines: synced ? Model.parseLrc(r.data.synced) : [], loading: false }
  broadcast()
}

// ---- What the player says

function takeState(s) {
  const info = Model.parseTitle(s.title) || { song: "", artist: "", station: "", live: false }
  const video = Model.titleVideo(s.title)
  let stationKey = ""
  let viz = true
  try {
    const q = new URL(s.href).searchParams
    stationKey = q.get("station") || ""
    viz = q.get("viz") !== "0"
  } catch (e) {}
  latest = {
    song: info.song, artist: info.artist, station: info.station, live: info.live,
    video, offset: Model.titleLyricOffset(s.title),
    state: s.state, position: s.position, floating: s.floating, canFloat: s.canFloat,
    stationKey, viz, at: Date.now()
  }
  const duration = s.position ? s.position.duration : 0
  if (video && video !== lyrics.video) {
    // Wait a moment for the length, which times the lyrics to this cut.
    if (duration > 0 || Date.now() - (takeState.firstSeen[video] || (takeState.firstSeen[video] = Date.now())) > 4000) {
      loadLyrics(video, duration, info, stationKey)
    }
  }
  if (stationKey) chrome.storage.local.set({ station: stationKey })
  const label = info.song ? `${info.song} · ${info.artist}` : info.station || "FM.video"
  chrome.action.setTitle({ title: label })
  broadcast()
}
takeState.firstSeen = {}

function view() {
  return { playing: !!host, now: latest, lyrics: lyrics.video === (latest && latest.video) ? lyrics.lines : [] }
}

function broadcast() {
  const v = view()
  for (const p of panels) {
    try { p.postMessage({ type: "view", view: v }) } catch (e) {}
  }
}

function tell(cmd) {
  if (host) {
    try { host.postMessage(cmd); return true } catch (e) {}
  }
  return false
}

async function focusPlayer() {
  if (hostTabId === null) return
  try {
    const tab = await chrome.tabs.update(hostTabId, { active: true })
    await chrome.windows.update(tab.windowId, { focused: true })
  } catch (e) {}
}

// ---- Starting and stopping the player

async function start(station, live) {
  const s = await settings()
  const key = station || s.station || ""
  if (host) {
    if (live) tell({ cmd: "live", on: true, station: station || "", viz: s.visualiser })
    else if (station) tell({ cmd: "station", value: station })
    else if (latest && latest.state !== "playing") tell({ cmd: "key", name: "toggle" })
    return
  }
  const q = new URLSearchParams()
  if (key) q.set("station", key)
  if (live) {
    q.set("live", "1")
    if (!s.visualiser) q.set("viz", "0")
  } else if (s.lyricsOnVideo) q.set("lyrics", "1")
  q.set("shell", "extension")
  // Opened in front the first time, so a click can start the sound if the
  // browser held it back. After that it can sit in the background.
  const tab = await chrome.tabs.create({ url: `${SITE}/mini?${q}`, pinned: true, active: true })
  hostTabId = tab.id
  await chrome.storage.session.set({ hostTabId })
}

async function stop() {
  tell({ cmd: "stop" })
  if (hostTabId !== null) {
    try { await chrome.tabs.remove(hostTabId) } catch (e) {}
  }
  host = null
  hostTabId = null
  latest = null
  await chrome.storage.session.remove("hostTabId")
  chrome.action.setTitle({ title: "FM.video" })
  broadcast()
}

// ---- Commands from the panel and the keyboard

async function command(c) {
  switch (c.cmd) {
    case "play": return start(c.station || "", false)
    case "stationLive":
      await chrome.storage.local.set({ station: c.value })
      return start(c.value, true)
    case "live": {
      // Switch between the station's broadcast and its music videos.
      if (!host) return start("", true)
      const s = await settings()
      return tell({ cmd: "live", on: !(latest && latest.live), viz: s.visualiser })
    }
    case "visualiser": {
      const s = await settings()
      await chrome.storage.local.set({ visualiser: !s.visualiser })
      return tell({ cmd: "key", name: "visualiser" })
    }
    case "stop": return stop()
    case "toggle": case "next": case "previous": case "mute": case "favourite":
      if (!host) return start("")
      return tell({ cmd: "key", name: c.cmd })
    case "lyrics": {
      const s = await settings()
      await chrome.storage.local.set({ lyricsOnVideo: !s.lyricsOnVideo })
      return tell({ cmd: "key", name: "lyrics" })
    }
    case "station":
      await chrome.storage.local.set({ station: c.value })
      return host ? tell({ cmd: "station", value: c.value }) : start(c.value)
    case "float":
      if (!host) { await start(""); return }
      tell({ cmd: "float" })
      return
    case "unfloat": return tell({ cmd: "unfloat" })
    case "show": return focusPlayer()
    case "favouriteStation": {
      const s = await settings()
      await chrome.storage.local.set({ favourites: Model.toggleFavourite(s.favourites, c.value) })
      return
    }
  }
}

chrome.commands.onCommand.addListener((name) => {
  if (name === "toggle" || name === "next") command({ cmd: name })
  else if (name === "show") focusPlayer()
})

// ---- Connections

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === "host") {
    const tabId = port.sender && port.sender.tab ? port.sender.tab.id : null
    if (host && host !== port) { try { host.disconnect() } catch (e) {} }
    host = port
    hostTabId = tabId
    chrome.storage.session.set({ hostTabId })
    port.onMessage.addListener((msg) => {
      if (port !== host) return
      if (msg.type === "state") takeState(msg.state)
      else if (msg.type === "needClick") focusPlayer()
    })
    port.onDisconnect.addListener(() => {
      if (host === port) { host = null; broadcast() }
    })
    return
  }
  if (port.name === "panel") {
    panels.add(port)
    port.onDisconnect.addListener(() => panels.delete(port))
    port.onMessage.addListener(async (msg) => {
      if (msg.type === "command") await command(msg.command)
      else if (msg.type === "stations") {
        const [{ list, country }, s] = await Promise.all([stations(), settings()])
        port.postMessage({ type: "stations", list, country, favourites: s.favourites, current: s.station })
      }
    })
    port.postMessage({ type: "view", view: view() })
  }
})

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === hostTabId) {
    host = null
    hostTabId = null
    latest = null
    chrome.storage.session.remove("hostTabId")
    chrome.action.setTitle({ title: "FM.video" })
    broadcast()
  }
})
