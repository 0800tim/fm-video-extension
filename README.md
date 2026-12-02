# FM.video for Chrome and Edge

**Radio stations as nonstop music videos, in a small window that floats on top of your work, with karaoke lyrics.**

The same experience as the [FM.video Omarchy plugin](https://github.com/0800tim/fm-video-omarchy), for Chrome and Edge on macOS and Windows.

![The toolbar panel lighting up a lyric line beside the music video](store/screenshot-1.png)

## What you get

- **The toolbar button is your bar.** Click it for the song on now, the karaoke line lighting up as it is sung, play, pause, previous and next, and every station.
- **Float on top.** The video plays in a small window that stays above your other windows, even other apps. Drag it anywhere and resize it from a corner. It remembers its size.
- **Or keep it in the background.** Close the floating window and the music carries on in a pinned tab. Stop ends it.
- **Listen live.** Hear a station's own broadcast, with the MilkDrop visualiser or with nothing on screen. Every station with a broadcast has a Live button in the list, and Listen live switches the station that is playing. Float it and the visualiser floats too.
- **Over 370 stations.** Your country first, then your neighbours. Search by name, style, city or country, and heart your favourites.
- **Full screen at your screen's resolution.** The player's full screen button, F or a double click puts the tab in true full screen, so the MilkDrop visualiser draws at the display's own size. From the floating window it goes back to the tab and asks for one click, because a floating window cannot go full screen.
- **Lyrics on the video**, the same as fm.video/mini.
- **Keyboard shortcuts:** Alt+Shift+Space play or pause, Alt+Shift+N next, Alt+Shift+F go to the player. Change them at chrome://extensions/shortcuts.

## Try it before it is in the stores

1. Open `chrome://extensions` (or `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Pin FM.video to the toolbar from the puzzle piece menu.

## Store listing

The listing text, privacy answers and images for the Chrome Web Store and Edge Add-ons are in [`store/`](store/listing.md). `tools/package` builds the zip to upload into `dist/`. Privacy policy: [PRIVACY.md](PRIVACY.md).

## How it works

The video is fm.video/mini, the same page the Omarchy plugin opens. The extension opens it in a pinned tab and listens in from inside the page (`src/page.js`):

- The page's title carries the song, artist, station, video id and lyric timing, the same markers the Omarchy plugin reads.
- The page reports the playing position through the Media Session API. The extension keeps a copy of each report for the karaoke line.
- Commands are the page's own keys (Space, N, P, L, M, Z for the visualiser), pressed in the page. Live mode is the page's own `live=1` (and `viz=0` for no visualiser).

**Floating** uses [Document Picture-in-Picture](https://developer.chrome.com/docs/web-platform/document-picture-in-picture), which Chrome and Edge 116 and later have on computers. The floating window belongs to the fm.video tab, so it may hold fm.video/mini in a frame even though fm.video refuses to be framed by anyone else. A browser only opens it straight after a click on the page, so Float from the toolbar brings the tab forward and asks for one click.

Lyrics for the toolbar come from the FM.video API with the public plugin key and an install token, the same as the Omarchy plugin, registered as `app: "extension"`.

`src/model.js` is a copy of the Omarchy plugin's tested `Model.js`. Change it there and run `tools/sync-model`.

| File | What it does |
|---|---|
| `src/background.js` | Tracks the player tab, talks to the API, passes commands on |
| `src/popup.*` | The toolbar panel |
| `src/page.js` | Inside the player tab: reports, presses keys, floats |
| `src/bridge.js` | Carries messages between `page.js` and the extension |

## What it does not do

- **Safari.** Safari has no Document Picture-in-Picture. A Safari port would play in a tab and float the video only, with no karaoke on it, and has to be built in Xcode with an Apple developer account.
- **Phones.** Mobile browsers have no extensions and no floating window, and YouTube stops embedded videos in the background.
- **Firefox** is not tried yet.

## Still rough

- A browser that has never played fm.video holds the sound back until a click: the page shows "Click for sound". After that it starts by itself.
- Going back from the floating window to the tab starts the song again from the top.
- The floating window reloads the video when it opens, so the song restarts there too.
- "Lyrics on video" switches the page's lyrics on and off; the button does not show which it is.
- No lyric style picker in the toolbar panel yet.

## Licence

MIT
