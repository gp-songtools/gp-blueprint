# GP Blueprint Companion (Chrome / Edge Extension)

Hands-free YouTube Music audio capture for [GP Blueprint](https://gp-songtools.github.io/gp-blueprint/) with **exact song-end detection**—so recording stops the instant the track finishes, even when YouTube Music queues another song right after it.

## Install (1 minute, no build step)

1. Download [gp-blueprint-companion.zip](https://gp-songtools.github.io/gp-blueprint/gp-blueprint-companion.zip) directly from GP Blueprint and unzip it (or clone [gp-songtools/gp-blueprint](https://github.com/gp-songtools/gp-blueprint) and use its `extension/` folder).
2. Open Chrome or Edge and go to `chrome://extensions` (or `edge://extensions`).
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and choose the unzipped `gp-blueprint-companion` folder, then refresh GP Blueprint.

## Two ways to use it

### 1. Directly from YouTube Music (1-click, no share dialog)
1. Open any song on `music.youtube.com` (while signed in).
2. Click the **GP Blueprint Companion** icon in your browser toolbar.
3. Click **Record song & send to GP Blueprint**.
4. The extension restarts the song at `0:00` (optional), records the tab audio while keeping it audible, pauses playback the exact moment the song ends (or the queue tries to advance), and sends the audio + artist, title, and link straight into GP Blueprint.

### 2. Directly from GP Blueprint (paste a link & walk away)
1. Open [GP Blueprint](https://gp-songtools.github.io/gp-blueprint/) — you'll see an **Extension connected** badge in the Reference Audio section.
2. Paste a `music.youtube.com` link and click **Open & record with extension**.
3. Pick the newly opened YouTube Music tab in Chrome's share prompt.
4. The extension restarts the track from `0:00`, streams live song progress to GP Blueprint, stops recording the exact moment the song ends, closes the YouTube Music tab, and switches back to GP Blueprint.
