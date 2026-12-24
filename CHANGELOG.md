# Changelog

All notable changes to GP Blueprint (formerly Suno Style Creator), newest first. The app has no version numbers, so entries are grouped by date.

## 2026-12-24

### Added

- **Build from a clip alone:** upload or record a song or clip and leave the artist and title empty. If the clip has no sung words, Gemini now builds a full song structure from its genre, with a fitting vocal and original lyrics, instead of an all-instrumental outline. Genres that are normally instrumental stay instrumental unless you enter a Lyrical Topic. A note above the structure says when this happened.

### Changed

- **Audio Clip** (was Reference Audio) now sits right under Artist and Song Title, followed by the YouTube link.
- A song title without an artist is no longer sent to Gemini or used to identify the song; it is only saved as a label in the song spec.

## 2026-12-22

### Fixed

- When MusicAtlas's daily request limit is used up, Blueprint now says so in one plain message (it resets within 24 hours) and stops asking MusicAtlas for the rest of that run, instead of showing the raw error for each lookup. The prompt is still written, without MusicAtlas data.

## 2026-12-19

### Added

- **Name the artist in the style**, under the Suno style prompt: puts "in the style of <artist>" at the front of the prompt you copy and save to the song spec. Suno accepts many band names there and leans into their sound. It's off by default, remembered on this device, and changes only the Suno style; the Mozart AI, ACE-Step, stem and loop prompts stay name-free.

### Changed

- Name the artist in the style now says Suno refuses some names, and warns when your artist is one Suno refused in testing (Deftones, Metallica and Daft Punk so far). The style works without the name.

## 2026-12-16

### Changed

- The Suno style, stem and loop prompts now name the era's signature gear where it defines the sound (such as a TR-808, Rhodes or Precision bass, a few at most) and describe the mix in plain words: low end, punch, space, saturation and width.

## 2026-12-15

### Changed

- The song spec keeps both lyrics copies again: "Mozart AI lyrics" (plain section tags) and "ACE-Step lyrics" (`[Name - details]` tags), next to "ACE-Step structure". Lyricpad now rewrites the two lyrics copies from its own lyrics when you copy to the spec, so they no longer keep Blueprint's draft.

## 2026-12-12

### Added

- **ACE-Step card** with a short tag prompt for ACE-Step 1.5 and the lyrics with section tags in ACE-Step's `[Name - details]` form, each with its own Copy button, plus a hint for how long to set the duration so each take sings the whole song.

### Changed

- The ACE-Step prompt is now saved to the song spec as "ACE-Step style".
- The Mozart AI lyrics (plain section tags) and the song structure as ACE-Step section tags ("ACE-Step structure": one short `[Name - details]` tag per section, no lyrics) are now saved to the song spec.
- The ACE-Step prompt and lyrics now follow ACE-Step 1.5's own guide: the prompt no longer includes BPM and key (set those in ACE-Step's own fields) and lists the vocals before the instruments, and each lyrics section tag is short, with one or two details, like `[Chorus - explosive]`, and matches the instruments in the prompt.
- The ACE-Step duration hint now also counts the lyrics (about two bars per sung line at the song's tempo, plus instrumental parts) and uses whichever is longer, the song structure or the lyrics, so songs with many lines get enough time.

## 2026-12-11

### Added

- **Help & Guide page (`help.html`)** and quick-start instructions at the top of the workspace, covering getting a Gemini API key, all ways to let Gemini listen to a song, installing the companion extension, output descriptions, and troubleshooting.
- **Record tab audio** in the new Reference Audio section: play any song in a logged-in browser tab (such as YouTube Music), capture its audio directly in the browser with a live level meter, preview it, and let Gemini listen to it for style, stems, and song structure.
- **Hands-free recording controls**: **Open YouTube tab** (auto-closes the tab when recording finishes), **Auto-stop after `m:ss`** with **Look up length** (countdown starts only when music begins playing), **Stop on 3s silence**, and **Auto-generate when done**.
- **GP Blueprint Companion Chrome/Edge extension** (`gp-blueprint-companion.zip`, downloadable directly from the Reference Audio section): optional Manifest V3 browser extension for exact song-end detection—even when YouTube Music queues a next track—supporting both **Open & record with extension** from GP Blueprint and 1-click toolbar capture directly from a YouTube Music tab with no share picker.
- **Upload audio file**: pick or drag-and-drop an MP3, WAV, M4A, FLAC, OGG, AAC, AIFF, or WebM file (up to 100 MB) for Gemini to analyze directly. Larger files upload automatically through the Gemini Files API and are cleaned up after the run.
- **Automatic public YouTube fallback**: when Gemini refuses a YouTube Music link, Blueprint now searches for a verified public `youtube.com` video of the same song and retries automatically before falling back to text-only.

### Changed

- Artist Name is now optional when you attach an audio file or tab recording, so you can analyze any recording on its own.

## 2026-12-05

### Fixed

- When Gemini refuses a YouTube link (it often refuses YouTube Music album tracks), Blueprint now runs again without the recording and says why, instead of stopping with an "API key isn't allowed" error.

### Changed

- The "YouTube Music Link" field is now "YouTube Link", and its hint suggests the song's official video from youtube.com, which Gemini accepts.

## 2026-12-01

### Changed

- Every run now writes both a Suno style prompt and a Mozart AI (Hans 2.0) prompt, so there is no more choosing between them.
- The Mozart AI prompt can now be up to 1,000 characters.
- Saving to the song spec now always keeps the stem prompts.

### Added

- Randomash's **Blueprint** button on a similar song opens GP Blueprint with that song's artist, title and YouTube link filled in. Nothing runs until you press Generate Prompt.
- Every run now also writes a loop (Sound): an instrumental loop description of the song, up to 500 characters, for Suno's sounds and loops. It's saved to the song spec as Sound, replacing a loop from a Randomash song spec without asking.
- The Mozart AI prompt is now saved to the song spec as 'Mozart AI style'.
- A "Copy for Mozart" button on the lyrics that copies them with plain section tags, and shows how close they are to Mozart's 3,000 character limit.

## 2026-11-20 — Blueprint workspace

### Changed

- Redesigned the generator and changelog with larger type, more readable arrangement details and layouts for desktop and mobile.
- The example follows the selected Suno or Mozart AI mode. A shortcut opens the example or result from the top of the workspace.
- Form errors identify the field to correct. Generation status appears next to the Generate Prompt button.

### Fixed

- The browser tab uses the same arrangement mark as the app header.

## 2026-11-18 — Song spec

### Added

- **Song spec panel** at the top of the form: the song file shared by the GP Song Tools in this browser. See which tool filled each part and when, clear a part, start a new song, open a `.songspec.md` file or download one to hand to Claude.
- **From the song spec:** when other tools have saved Idea Wizard's topic, Lyricpad's lyrics or Earprint's analysis, the form offers them. Use the topic or lyrics with one click, and tick whether to add Earprint's analysis to the prompt. When a result used any of them, the status line says which.
- **Save to song spec** under the results stores the style prompt, song structure, stem prompts and the artist, song and link you used, marked "never send to Suno". In Mozart mode the Style part holds the Mozart prompt and Stems is left empty. **Set the song's BPM and key** (on by default) also saves the tempo and key, and says when it would replace Earprint's.

## 2026-11-17 — Mozart AI prompts

### Added

- **Choose Suno or Mozart AI** at the top of the form. Mozart mode gives a short prompt for Mozart's Hans 2.0 model (genre, mood, instruments, vocals, BPM and key, and what the song is about, in up to 280 characters), plus the song structure with plain section tags like [CHORUS] and lyrics under 3,000 characters. Your choice is remembered on this device.

### Changed

- **Suno style prompts follow a clearer order**: genre with subgenre influences, mood, main and supporting instruments, vocals, how the song develops, then production.

## 2026-11-14 — Pipe-separated section tags

### Changed

- **Section tags in the song structure and lyrics now use pipes**, like `[CHORUS|euphoric|soaring vocals|full band|explosive lift|wide reverb|polished mix]`. Elements follow Suno's weighting, most important first: mood/energy, vocal style, key instruments, dynamics, space/effects, production. Each tag has at most 7 elements, never mixes contradictory ones, and always fits the style prompt.

## 2026-11-09 — Visit statistics and credits

### Added

- **Changelog** and **Privacy & credits** links at the bottom of the page.

### Changed

- The browser tab now shows GP Blueprint's own icon, 🎨, the same one as on the GP Song Tools menu, on every page.
- **Renamed to GP Blueprint** (formerly Suno Style Creator, shown in the app as SunoPrompt AI), to match the other GP Song Tools.
- **New address:** https://gp-songtools.github.io/gp-blueprint/ (was `/suno-style-creator/`). Update any bookmarks. Your saved key (if remembered), model and MusicAtlas settings carry over.
- The app now counts visits with Cloudflare Web Analytics: anonymous totals only, with no cookies. It never sees what you type or your key. The Privacy & credits page explains what it reports.

## 2026-11-08 — Changelog page

### Added

- A **Changelog page** (`changelog.html`) that shows this changelog in a readable layout, with the newest changes first.

## 2026-11-07 — Measurement sources

### Added

- The BPM and Key tiles say where each value came from: **MusicAtlas** (measured from the audio) or **Gemini** (estimate). A line under the tiles explains how each was obtained, and why MusicAtlas didn't measure when it didn't (turned off, no song title, or no data).

### Fixed

- A tab opened before a site update could fail on Generate with "Failed to fetch dynamically imported module". Older files now stay available after an update.

## 2026-11-06 — Structure for Lyricpad

### Changed

- The copied **Song structure** now gives one rhyme letter and one syllable count per lyric line, labelled, so [Lyricpad](https://github.com/gp-songtools/lyricpad) can write a whole song from it. The format is documented in `docs/structure-format.md`.

### Fixed

- At narrow widths, results scrolled underneath the form. The form now stays in place only in the two-column layout.
- A MusicAtlas "not found" error now explains that it doesn't know that artist or track yet, instead of showing the raw error.

## 2026-11-05 — Live streaming, YouTube Music, remember key

### Added

- **Optional YouTube Music link**: Gemini listens to the recording.
- Results **stream in live**, with a **Stop** button that keeps the partial output and an elapsed-time status.
- Pasted lyrics are counted in the app (lines and per-line syllables), and the generated lyrics get a **meter check**.
- Meters row and coloured section timeline.
- Labelled example output before the first run.
- **Remember key on this device** for the Gemini key. It's off by default; unticking it or pressing Forget key removes the saved key.

### Changed

- Tempo and key measured by MusicAtlas now override Gemini's estimates.
- The site moved to https://gp-songtools.github.io/suno-style-creator/.

## 2026-10-31 — MusicAtlas grounding, Gemini model choice, richer output

### Added

- **MusicAtlas grounding**: before calling Gemini, the app fetches real audio analysis (track description, similar tracks, similar artists) and shows it in a **MusicAtlas Reference Data** panel. It can be turned off or pointed at another MCP server, with a **Test** button. If the server can't be reached, the app warns and carries on without it.
- **Model dropdown**: the app lists the Gemini models your key can use and picks the newest stable Flash model by default. Your choice is remembered.
- **Busy fallback**: if the chosen model is overloaded or times out, the app retries once, then tries up to two other Flash models, showing which one it's trying and which one wrote the result.
- **Stem prompts**: one Suno stem prompt per instrument group in the song, each with its own Copy button.
- **Song structure & meter**: per section, bars, seconds, lyric lines, rhyme scheme, syllable meter, description and Suno tag, measured from pasted lyrics when given.
- **Paste Song Lyrics** box, and original **sample lyrics** on your topic that fit the structure exactly.
- **Clear** button: empties the song fields and results but keeps the key, model and MusicAtlas settings.

### Changed

- The style tags became a descriptive **Suno Style Prompt** of up to 1,000 characters, with a character counter. Over-long prompts are cut at the last full sentence that fits. The prompt never contains artist or song names.
- MusicAtlas tools are called one at a time, retrying once on server errors.

### Fixed

- The page's styles were never actually applied (Tailwind wasn't compiled). They now are.
- Requests could hang forever. Each now times out after 120 seconds.

## 2026-05-17 — Deploy to GitHub Pages

### Added

- Pushes to `main` deploy the app to GitHub Pages.

## 2026-03-11 — First version

### Added

- Generates Suno style tags, a song structure, a rhyme scheme and sample lyrics from an artist, an optional song and an optional topic, using Gemini.
