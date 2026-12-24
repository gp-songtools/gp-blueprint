// Gemini API client (REST, called from the browser with the user's own key).
import { INLINE_AUDIO_MAX_BYTES, blobToBase64 } from './audio.js';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const UPLOAD_API = 'https://generativelanguage.googleapis.com/upload/v1beta/files';

export class GeminiError extends Error {
  constructor(message, { retryable = false, busy = false, status = 0, cancelled = false, partial = '' } = {}) {
    super(message);
    this.retryable = retryable;
    this.busy = busy; // the model is overloaded or not answering: another model may work
    this.status = status; // HTTP status, 0 when there was none
    this.cancelled = cancelled; // the user pressed Stop
    this.partial = partial; // text already streamed before the failure
  }
}

async function readError(response) {
  const data = await response.json().catch(() => ({}));
  const msg = data.error?.message || response.statusText || 'Unknown error';
  const s = response.status;
  if (s === 400 && /api key/i.test(msg)) return new GeminiError('Invalid Gemini API key. Check the key you pasted.', { status: s });
  if (s === 401 || s === 403) return new GeminiError(`This Gemini API key isn't allowed to do that (HTTP ${s}): ${msg}`, { status: s });
  if (s === 404) return new GeminiError(`Model not found (HTTP 404). Pick another model from the list. ${msg}`, { status: s });
  if (s === 429) return new GeminiError(`Gemini rate limit or quota reached (HTTP 429): ${msg}`, { retryable: true, busy: true, status: s });
  if (s === 503) return new GeminiError(`Gemini is overloaded (HTTP 503): ${msg}`, { retryable: true, busy: true, status: s });
  if (s >= 500) return new GeminiError(`Gemini server error (HTTP ${s}): ${msg}`, { retryable: true, status: s });
  return new GeminiError(`Gemini API error (HTTP ${s}): ${msg}`, { status: s });
}

/** Models this key can call generateContent on, as plain ids like "gemini-x-flash". */
export async function listModels(apiKey) {
  const ids = [];
  let pageToken = '';
  do {
    const url = `${API}/models?pageSize=1000&key=${encodeURIComponent(apiKey)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
    const response = await fetch(url);
    if (!response.ok) throw await readError(response);
    const data = await response.json();
    for (const m of data.models || []) {
      if (m.supportedGenerationMethods?.includes('generateContent') && m.name?.startsWith('models/gemini')) {
        ids.push(m.name.slice('models/'.length));
      }
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return ids;
}

const SPECIALIZED = /lite|image|tts|live|audio|embedding|native|robotics|computer|learnlm/i;
const UNSTABLE = /preview|exp|latest|\d{2}-\d{4}$/i;
const version = (id) => parseFloat(id.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] || '0');

/** General-purpose Flash models, best first: stable newest-first, then preview newest-first. */
export function rankFlashModels(ids) {
  const flash = ids.filter((id) => /^gemini-[\d.]+-flash/.test(id) && !SPECIALIZED.test(id));
  const byNewest = (a, b) => version(b) - version(a) || a.length - b.length;
  return [
    ...flash.filter((id) => !UNSTABLE.test(id)).sort(byNewest),
    ...flash.filter((id) => UNSTABLE.test(id)).sort(byNewest),
  ];
}

/** Newest general-purpose Flash model, preferring stable over preview. */
export function pickDefaultModel(ids) {
  return rankFlashModels(ids)[0] || ids[0] || '';
}

/** Models to fall back to when `model` is busy: the next best Flash models. */
export function fallbackModels(ids, model, count = 2) {
  return rankFlashModels(ids).filter((id) => id !== model).slice(0, count);
}

export const STYLE_PROMPT_MAX = 1000;
export const HANS_PROMPT_MAX = 1000;
export const ACE_PROMPT_MAX = 400;
export const SOUND_PROMPT_MAX = 500; // Suno's sounds/loop description limit

/**
 * Keep the style prompt within STYLE_PROMPT_MAX characters, cutting at the
 * last sentence end (or comma) that fits so it never ends mid-phrase.
 */
export function fitStylePrompt(text, max = STYLE_PROMPT_MAX) {
  const clean = (text || '').trim();
  if (clean.length <= max) return { text: clean, trimmed: false };
  const head = clean.slice(0, max);
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('.\n'), head.endsWith('.') ? max - 1 : -1);
  const cut = sentenceEnd > max * 0.5 ? sentenceEnd + 1 : head.lastIndexOf(',');
  return { text: (cut > 0 ? head.slice(0, cut) : head).trim(), trimmed: true };
}

/**
 * Opt-in: "in the style of <artist>, " at the front of the style prompt, still within `max`.
 * Suno accepts a band name in a custom style since about December 2026 (owner's test, 2026-12-19:
 * Radiohead and Nirvana both went through unflagged and sounded like the band). Off by default;
 * Gemini's own style text stays name-free, so turning it off restores the old prompt.
 */
// Names Suno refused in the owner's tests (2026-12-19), with or without lyrics; Radiohead, Nirvana, Journey,
// Foreigner and Curtis Mayfield went through. Suno changes this list without notice, so it is only a hint.
export const SUNO_REFUSED_ARTISTS = ['deftones', 'metallica', 'daft punk'];
export const sunoRefusedArtist = (artist) => SUNO_REFUSED_ARTISTS.includes(String(artist || '').replace(/\s+/g, ' ').trim().toLowerCase());

export function withArtistName(style, artist, max = STYLE_PROMPT_MAX) {
  const name = String(artist || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const text = String(style || '').trim();
  if (!name || !text) return { text, trimmed: false };
  const prefix = `in the style of ${name}, `;
  const fit = fitStylePrompt(text, max - prefix.length);
  return { text: prefix + fit.text, trimmed: fit.trimmed };
}

/**
 * A YouTube or YouTube Music track link as the canonical watch URL Gemini
 * accepts, or '' if `input` isn't one.
 */
export function normalizeYouTubeUrl(input) {
  let url;
  try { url = new URL((input || '').trim()); } catch { return ''; }
  const host = url.hostname.replace(/^(www|m)\./, '');
  let id = '';
  if (host === 'youtu.be') id = url.pathname.slice(1);
  else if (host === 'youtube.com' || host === 'music.youtube.com') {
    id = url.searchParams.get('v') || (url.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/) || [])[1] || '';
  }
  return /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : '';
}

/**
 * Inputs handed over in the page address by another tool (e.g. Randomash's similar songs):
 * ?artist=…&song=…&youtube=…&from=randomash. Only fills the form; nothing runs until Generate.
 */
export function linkInputs(search) {
  let q;
  try { q = new URLSearchParams(search || ''); } catch { return null; }
  const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const artist = clip(q.get('artist'), 200);
  const song = clip(q.get('song'), 200);
  const youtube = normalizeYouTubeUrl(clip(q.get('youtube'), 300));
  if (!artist && !song && !youtube) return null;
  return { artist, song, youtube, from: /^[\w-]{1,40}$/.test(q.get('from') || '') ? q.get('from') : '' };
}

export function buildPrompt({ artist, song, topic, lyrics, blocks = [], reference = '', hasAudio = false }) {
  // A title without an artist says nothing reliable (often the person's own unlisted track), so Gemini never sees it.
  const subject = artist
    ? (song ? `the song "${song}" by ${artist}` : `the artist ${artist}`)
    : 'the attached recording';
  const recordingName = artist
    ? (song ? `"${song}" by ${artist}` : `a track by ${artist}`)
    : 'the reference track';
  // Audio alone: with no words in it to follow, Gemini builds the song structure from the genre.
  const clipOnly = hasAudio && !artist && !blocks.length;
  const structureRule = blocks.length
    ? `The app has already split the REFERENCE LYRICS into ${blocks.length} sung blocks and counted their lines and syllables exactly (MEASURED BLOCKS below); do not recount them. Write one STRUCTURE line for every block, in order, and in the <lyric lines> field write the block's number ("#1", "#2", ...) instead of a count. Add instrumental sections the song has (intro, solo, outro...) where they occur, with lyric lines 0. For each block, work out the rhyme letters from its listed end words and copy its measured meter. Name each block (Verse 1, Chorus, Bridge...) from its position, its header if it has one, and repetition.${hasAudio ? ' Take bars and seconds from the attached recording.' : ''} Never quote or reproduce any of the reference lyrics.`
    : clipOnly
      ? `First listen for sung or rapped words. If the recording has them, describe its structure as you hear it: every section in order, including instrumental ones, with bars and seconds measured from the audio. If it has none (an instrumental, beat, loop or wordless vocals), do not copy its layout: build your own complete song structure, from intro to ending, typical of the genre you hear, with bars and seconds at the recording's tempo, and give the sung sections lyric lines, rhyme and meter. ${topic ? 'A lyrics topic is given, so it must have sung sections.' : 'Only when that genre is normally instrumental (e.g. ambient, techno, classical) keep every section instrumental.'}`
    : hasAudio
      ? 'Describe the structure of the attached recording as you hear it: every section in order, including instrumental ones, with bars and seconds measured from the audio.'
      : song
        ? `Describe the real structure of "${song}" from your knowledge of it. Include only sections that exist in the song. Give your best estimate where unsure.`
        : "Describe a typical song structure for this artist's style (for example Intro, Verse, Pre-Chorus, Chorus, Bridge, Outro).";
  const audioText = hasAudio ? `
ATTACHED RECORDING: the audio attached to this message is ${recordingName}. Listen to it and base the style, stems and structure on what you actually hear: the instruments and how they are played, the vocal timbre and delivery, the groove, how the arrangement builds and drops, and the mix and production. ${reference ? 'Where the MusicAtlas analysis gives a measured tempo or key, use those over your own estimate.' : 'Estimate tempo and key from the audio, and make sure the tempo is not half or double the real one.'}${clipOnly ? ' If it has no sung or rapped words and you write sung sections for it, choose one lead vocal that suits the genre and describe that same vocal in STYLE, MOZART, ACE and a Vocals line in STEMS, even though it is not in the recording.' : ''}
` : '';
  // Named, era-accurate gear and a plain-words mix description carry a lot of sound in few characters.
  // Numbers such as sample rate, bit depth or LUFS are left out: Suno doesn't render to a requested spec.
  const gearText = 'Name instruments the way a producer would, true to the era and to what you hear: name a specific model or classic piece of gear where it defines the sound (e.g. TR-808 drums, Rhodes electric piano, Juno pads, Precision bass, Telecaster through spring reverb), at most three or four named pieces in all, and plain names otherwise. Describe the mix in plain words (low end, transients, space, saturation, width); never use technical numbers such as sample rate, bit depth or LUFS.';
  const styleText = `One line of comma-separated core style tags: genre and subgenre, era, tempo in BPM, key, vocal type, mood.
Then a few complete sentences that follow this order, each element supporting the same musical vision rather than competing: <genre> with <subgenre> influences, <mood> atmosphere, <main instruments> supported by <additional instruments> (say how they are played), <vocal style or instrumental>, <arrangement: how the song develops, e.g. intimate intro, building verses, powerful chorus, outro>, <production and mix: e.g. tape-saturated warmth, deep round low end, crisp punchy transients, wide stereo with spacious reverb>. ${gearText} Describe the sound, not just the subject; leave out elements that do not apply (e.g. vocals for an instrumental). The whole STYLE section must be 750 to 950 characters and never more than ${STYLE_PROMPT_MAX}.`;
  const aceText = `A third prompt, for ACE-Step 1.5: ONE line of 8 to 15 short comma-separated tags (never sentences), at most ${ACE_PROMPT_MAX} characters, in this order: <genre>, <subgenre>, <era>, <one or two mood words>, <vocal type and timbre, e.g. male vocals, breathy female vocals, or instrumental>, <three or four key instruments>, <one or two production or mix tags>. Never put tempo, BPM, key, time signature or length in it: ACE-Step takes those as separate settings. Example: "dark synth-pop, post-punk revival, 2020s, nocturnal, brooding, male baritone vocals, analog synth bass, drum machine, chorus guitar, gated reverb, wide polished mix"`;
  const aceTagsText = `One line per STRUCTURE section, in the same order and the same number of lines: that section's ACE-Step 1.5 section tag, in square brackets, as [Name - descriptor]. Name: the section name in Title Case (Intro, Verse 1, Pre-Chorus, Chorus, Bridge, Build, Drop, Breakdown, Outro); an instrumental section may be named for what plays, such as Guitar Solo or Piano Interlude. Descriptor: one or two short words or phrases for its energy, mood or vocal delivery, separated by a comma, or none at all: [Chorus - explosive], [Bridge - whispered], [Verse 1 - sparse, bass-driven], [Verse 2]. Never more than two descriptors; the full sound belongs in the ACE prompt, not here. Each tag must agree with the ACE prompt: never name an instrument or vocal it does not have (no [Guitar Solo] when it lists no guitar).`;
  const mozartText = `This is a second prompt, for Mozart AI's Hans 2.0 model, which reads it like a producer reads a creative brief. Write it as a few vivid, front-loaded sentences of 400 to 900 characters and never more than ${HANS_PROMPT_MAX} (anything essential goes first), keeping this order: <precise genre, with an era anchor (e.g. 90s R&B, 80s synthpop)> + <one or two mood words> + <two or three named instruments and how they play, and how the arrangement builds> + <vocal description: gender, attitude, delivery, or "no vocals"> + <bpm> BPM, <key> + <a closing image of what the song is about${topic ? ' (use the topic)' : ''}>. Give each element a little more detail, but never reorder them. Genre first: it is the strongest signal. Name the genre precisely; anchor a niche genre with instruments and an era so it does not drift to the mainstream. Describe what you would hear, not what you would feel. Write it independently of STYLE; do not copy its sentences.
Example: "Upbeat funky disco, confident and glamorous, punchy horns and a walking bassline, female lead vocals, 118 BPM, A minor, made for a packed dancefloor"`;
  const soundText = `One short paragraph of 250 to 450 characters and never more than ${SOUND_PROMPT_MAX}, describing an instrumental loop of this song's sound for Suno's sound and loop tool: <genre>, <the core groove: drum pattern and bassline>, <two or three instruments, named gear where it defines the sound, and how they play>, <texture and mix in plain words>, <bpm> BPM, <key>, instrumental loop. No vocals, no lyrics, no song sections or arrangement changes: one repeating groove.`;
  const stemsText = 'Each prompt is 200 to 350 characters of complete sentences describing ONLY that group in isolation, as if generating just that stem: specific instruments (the era-accurate model or gear where it defines the sound, e.g. TR-808, Rhodes, Precision bass), playing style, tone and mix character in plain words, role in the mix, and tempo and key where relevant. Start with "Isolated <group> stem:".';
  const tagText = `- suno tag: the Suno section header in square brackets: the section name in upper case, then style elements, ALL separated by the pipe symbol | (never commas, colons or other punctuation between elements). Suno gives more weight to earlier elements, so always use this order and leave out any slot that does not apply (e.g. no vocal style in an instrumental section): [SECTION|mood/energy|vocal style|key instruments|dynamic/movement|spatial/effects|production style], such as [CHORUS|euphoric|soaring belted vocals|full band and stacked synths|explosive lift|wide stereo reverb|polished arena mix]. Never more than 7 elements in total, counting the section name. Never put contradictory elements in the same tag (e.g. whispered and belted, sparse and wall of sound). Never use an element that fights the STYLE section: it must fit its genre, instruments, vocal type, mood and production.`;
  return `You are a music producer and lyricist who writes prompts for Suno, the AI music generator. Analyze ${subject} and write a complete Suno prompt kit in its style.

Never write any artist name, band name or song title anywhere in your answer: Suno rejects prompts that contain them. Describe the sound instead.
${audioText}${reference}
Reply in EXACTLY this plain-text format, with each marker alone on its own line, no markdown, and nothing before the first marker:

@@STYLE
${styleText}
@@MOZART
${mozartText}
@@ACE
${aceText}
@@TEMPO
bpm: <tempo as a whole number>
key: <key, e.g. G major>${clipOnly ? '\nvocals: <yes if the recording has sung or rapped words, otherwise no>' : ''}
@@STEMS
One line per instrument group actually present, chosen from: Drums & Percussion, Bass, Rhythm Guitar, Lead Guitar, Piano / Keys, Synthesizers, Strings / Orchestral, Brass / Horns, Vocals, Backing Vocals / Choir, Pads & Atmosphere, FX & Transitions.
Format: <group> || <prompt>
${stemsText}
@@SOUND
${soundText}
@@STRUCTURE
One line per section, in song order. ${structureRule}
Format: <section name> || <bars> || <seconds> || <lyric lines> || <rhyme> || <meter> || <description> || <suno tag>
- seconds: the section's length at the song's tempo (in 4/4: bars x 4 x 60 / BPM, rounded).
- lyric lines: 0 for instrumental sections.
- rhyme: one end-rhyme letter per lyric line, such as ABABCDCD for 8 lines; "-" if instrumental.
- meter: syllables for every lyric line as a dot-separated list, one number per line, such as 8.7.8.7.8.7.8.7 for 8 lines; "-" if instrumental. Never leave it out for a sung section.
- description: one plain sentence on what the section does emotionally or structurally, noting variations (e.g. "Chorus 2 adds a second vocal layer").
${tagText}
@@ACETAGS
${aceTagsText}
@@LYRICS
Complete ORIGINAL lyrics ${topic ? `about this topic: "${topic}"` : (artist ? 'on a theme typical for this artist' : 'on a theme that fits the mood and style of the attached recording')}, written to fit STRUCTURE exactly: the same sections in the same order, each starting with its suno tag exactly as written in STRUCTURE on its own line, the same number of lines per section, the same rhyme scheme, and the meter line by line: the first line of a section has the first number of syllables in its meter pattern, the second line the second number, and so on. Count syllables as you write each line. Leave a blank line between sections. Instrumental sections get only their tag line. Do not reuse or paraphrase lines from any existing song${lyrics ? ', including the reference lyrics' : ''}.
@@END
${blocks.length ? `
MEASURED BLOCKS (counted by the app; exact):
${blocks.map((b, i) => `#${i + 1}${b.name ? ` (labelled "${b.name}")` : ''}: ${b.lines.length} lines; syllables per line ${b.syl.join('.')}; end words: ${b.ends.join(' / ')}`).join('\n')}
` : ''}${lyrics ? `
REFERENCE LYRICS (for naming the sections only; never reproduce them):
<reference_lyrics>
${lyrics.slice(0, 20000)}
</reference_lyrics>` : ''}`;
}

/**
 * Parse Gemini's marker-formatted answer (@@STYLE, @@MOZART, @@ACE, @@TEMPO, @@STEMS, @@SOUND,
 * @@STRUCTURE, @@ACETAGS, @@LYRICS, @@END). With `final` false the last, still-being-written
 * line of the open part is dropped so half lines never render.
 */
export function parseSunoText(text, final) {
  const parts = {};
  const re = /^@@(STYLE|MOZART|ACE|TEMPO|STEMS|SOUND|STRUCTURE|ACETAGS|LYRICS|END)\s*$/gm;
  let m;
  let last = null;
  let lastIdx = 0;
  while ((m = re.exec(text))) {
    if (last) parts[last] = text.slice(lastIdx, m.index);
    last = m[1];
    lastIdx = m.index + m[0].length;
  }
  if (last) parts[last] = text.slice(lastIdx);
  const names = Object.keys(parts);
  const done = (name) => final || names.indexOf(name) < names.length - 1;
  const lines = (name) => {
    const raw = (parts[name] || '').split('\n');
    if (!done(name)) raw.pop();
    return raw.map((l) => l.trim()).filter(Boolean);
  };
  const tempo = {};
  for (const l of lines('TEMPO')) {
    const [k, ...v] = l.split(':');
    tempo[k.trim().toLowerCase()] = v.join(':').trim();
  }
  const stems = lines('STEMS').map((l) => l.split('||').map((x) => x.trim())).filter((a) => a.length >= 2 && a[1])
    .map(([group, prompt]) => ({ group, prompt }));
  const sections = lines('STRUCTURE').map((l) => l.split('||').map((x) => x.trim())).filter((a) => a.length >= 7)
    .map((a) => ({
      name: a[0],
      bars: a[1],
      seconds: Number(a[2]) || 0,
      linesRaw: a[3],
      lines: /^#/.test(a[3]) ? 1 : Number(a[3]) || 0,
      rhyme: a[4],
      meter: a[5],
      description: a.length >= 8 ? a[6] : '',
      tags: a[a.length - 1],
    }));
  return {
    style: (parts.STYLE || '').trim(),
    mozart: (parts.MOZART || '').trim(),
    ace: (parts.ACE || '').trim(),
    aceTags: lines('ACETAGS').filter((l) => /^\[[^\]]+\]$/.test(l)),
    sound: (parts.SOUND || '').trim(),
    bpm: tempo.bpm || '',
    key: tempo.key || '',
    noVocals: /^no\b/i.test(tempo.vocals || ''), // only asked for when the audio is the only reference
    stems,
    sections,
    lyrics: (parts.LYRICS || '').replace(/^\n+/, '').trimEnd(),
    complete: 'END' in parts,
  };
}

const delay = (ms) => new Promise((res) => setTimeout(res, ms));

const REQUEST_TIMEOUT_MS = 120000; // with no new data for this long, give up
const BUSY_DELAYS = [2000]; // retries on the same model before moving on when it is busy
const OTHER_DELAYS = [1000, 3000]; // retries for network errors and other 5xx

async function streamOnce({ apiKey, model, body, signal, onText }) {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS); };
  let text = '';
  let finishReason = '';
  let blockReason = '';
  const handleLine = (line) => {
    if (!line.startsWith('data:')) return;
    let chunk;
    try { chunk = JSON.parse(line.slice(5)); } catch { return; }
    if (chunk.error) throw new GeminiError(`Gemini stopped with an error: ${chunk.error.message || 'unknown'}`, { retryable: !text });
    if (chunk.promptFeedback?.blockReason) blockReason = chunk.promptFeedback.blockReason;
    const c = chunk.candidates?.[0];
    if (c?.finishReason) finishReason = c.finishReason;
    const piece = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    if (piece) { text += piece; onText?.(text); }
  };
  try {
    arm();
    const response = await fetch(`${API}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw await readError(response);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handleLine(buf.slice(0, nl).trim());
        buf = buf.slice(nl + 1);
      }
    }
    handleLine(buf.trim());
  } catch (err) {
    if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true, partial: text });
    if (err instanceof GeminiError) { err.partial = text; throw err; }
    if (err?.name === 'AbortError') {
      throw new GeminiError(`${model} stopped answering for ${REQUEST_TIMEOUT_MS / 1000}s.`, { retryable: !text, busy: !text, partial: text });
    }
    throw new GeminiError(`Could not reach the Gemini API: ${err.message}`, { retryable: !text, partial: text });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  if (!text) {
    throw new GeminiError(`Gemini returned no result (${blockReason || finishReason || 'no content'}). Try a different artist, song or topic.`);
  }
  return { text, truncated: finishReason === 'MAX_TOKENS' };
}

const FILE_POLL_DELAY_MS = 1500;
const FILE_POLL_MAX = 40;

/**
 * Upload a larger audio blob (> 14 MB) to Gemini's Files API via multipart/related
 * and wait until it is ACTIVE. Returns { name, uri, mimeType }.
 */
export async function uploadAudioFile({ apiKey, blob, mimeType, displayName = 'audio', signal, onStatus }) {
  if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });
  onStatus?.('Uploading audio to Gemini…');
  const boundary = `bp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const metadata = JSON.stringify({ file: { display_name: displayName } });
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    blob,
    `\r\n--${boundary}--\r\n`,
  ]);

  let response;
  try {
    response = await fetch(`${UPLOAD_API}?uploadType=multipart&key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
      signal,
    });
  } catch (err) {
    if (signal?.aborted || err?.name === 'AbortError') throw new GeminiError('Stopped.', { cancelled: true });
    throw new GeminiError(`Could not upload audio to Gemini: ${err.message}`);
  }
  if (!response.ok) throw await readError(response);
  const data = await response.json();
  let file = data.file || data;
  if (!file?.uri) throw new GeminiError('Gemini did not return a file URI after uploading the audio.');

  // Wait if Gemini is still indexing the uploaded audio file.
  for (let i = 0; file.state === 'PROCESSING' && i < FILE_POLL_MAX; i++) {
    if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });
    onStatus?.('Gemini is preparing your audio…');
    await delay(FILE_POLL_DELAY_MS);
    if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });
    const poll = await fetch(`${API}/${file.name}?key=${encodeURIComponent(apiKey)}`, { signal });
    if (!poll.ok) throw await readError(poll);
    const pollData = await poll.json();
    file = pollData.file || pollData;
  }
  if (file.state === 'FAILED') {
    throw new GeminiError('Gemini could not process that audio file. Try converting it to MP3 or WAV.');
  }
  if (file.state === 'PROCESSING') {
    throw new GeminiError('Gemini took too long to prepare that audio file. Try a smaller file or try again.');
  }
  return { name: file.name, uri: file.uri, mimeType: file.mimeType || mimeType };
}

/** Best-effort deletion of a temporary Gemini Files API upload. */
export async function deleteUploadedFile({ apiKey, name }) {
  if (!apiKey || !name) return;
  try {
    await fetch(`${API}/${name}?key=${encodeURIComponent(apiKey)}`, { method: 'DELETE' });
  } catch { /* ignore cleanup errors */ }
}

const SEARCH_TIMEOUT_MS = 20000;

/**
 * Use Gemini's built-in Google Search grounding to find alternate public
 * youtube.com video URLs when Gemini refuses a YouTube Music track.
 * Returns raw text containing candidate URLs (or '' on any non-abort error).
 */
export async function searchPublicYouTubeUrls({ apiKey, model, artist = '', song = '', excludeUrl = '', signal }) {
  const query = [artist, song].filter(Boolean).join(' - ').trim();
  if (!apiKey || !model || !query) return '';
  if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);

  const prompt = [
    `Search YouTube for up to 3 public www.youtube.com/watch?v= URLs for the song "${song || query}"${artist ? ` by "${artist}"` : ''}.`,
    'Prefer the Official Audio, Official Lyric Video, or Official Music Video on www.youtube.com (avoid music.youtube.com and "- Topic" auto-generated tracks when a regular video exists).',
    excludeUrl ? `Do not return ${excludeUrl}.` : '',
    'Reply ONLY with the full https://www.youtube.com/watch?v=... URLs, one per line, with no other text.',
  ].filter(Boolean).join(' ');

  try {
    const response = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        tools: [{ google_search: {} }],
      }),
      signal: controller.signal,
    });
    if (!response.ok) return '';
    const data = await response.json();
    const candidate = data?.candidates?.[0];
    const text = (candidate?.content?.parts || [])
      .filter((p) => !p.thought)
      .map((p) => p.text || '')
      .join('\n');
    const chunkUrls = (candidate?.groundingMetadata?.groundingChunks || [])
      .map((c) => c?.web?.uri || '')
      .filter(Boolean)
      .join('\n');
    return `${text}\n${chunkUrls}`.trim();
  } catch {
    if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });
    return '';
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Stream from `model`, calling onText(fullTextSoFar) as text arrives. If the
 * model stays overloaded (503/429) or doesn't answer before writing anything,
 * move on to each of `fallbacks` in turn. With `audio` or `youtubeUrl`, Gemini
 * also listens to that recording.
 * @returns {Promise<{ text: string, truncated: boolean, modelUsed: string }>}
 */
export async function generateSunoPrompt({ apiKey, model, fallbacks = [], prompt, youtubeUrl = '', audio = null, onStatus, onText, signal }) {
  let uploaded = null;
  let mediaPart = null;
  if (audio?.blob) {
    if (audio.blob.size <= INLINE_AUDIO_MAX_BYTES) {
      onStatus?.('Preparing audio for Gemini…');
      const data = await blobToBase64(audio.blob);
      if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });
      mediaPart = { inlineData: { mimeType: audio.mimeType, data } };
    } else {
      uploaded = await uploadAudioFile({
        apiKey,
        blob: audio.blob,
        mimeType: audio.mimeType,
        displayName: audio.name || 'audio',
        signal,
        onStatus,
      });
      mediaPart = { fileData: { mimeType: uploaded.mimeType, fileUri: uploaded.uri } };
    }
  } else if (youtubeUrl) {
    mediaPart = { fileData: { fileUri: youtubeUrl } };
  }

  const parts = mediaPart ? [mediaPart, { text: prompt }] : [{ text: prompt }];
  const body = JSON.stringify({
    contents: [{ parts }],
    // Low resolution keeps a YouTube track to roughly 100 tokens a second; the audio is unaffected.
    ...(!audio?.blob && youtubeUrl ? { generationConfig: { mediaResolution: 'MEDIA_RESOLUTION_LOW' } } : {}),
  });
  const candidates = [model, ...fallbacks.filter((m) => m && m !== model)];
  let lastError;

  try {
    for (let i = 0; i < candidates.length; i++) {
      const current = candidates[i];
      if (i > 0) onStatus?.(`${candidates[i - 1]} is busy. Trying ${current}...`);
      let busyTries = 0;
      let otherTries = 0;
      for (;;) {
        if (signal?.aborted) throw new GeminiError('Stopped.', { cancelled: true });
        try {
          const res = await streamOnce({ apiKey, model: current, body, signal, onText });
          return { ...res, modelUsed: current };
        } catch (err) {
          lastError = err;
          if (!err.retryable) throw err;
          if (err.busy) {
            if (busyTries >= BUSY_DELAYS.length) break; // give up on this model
            onStatus?.(`${current} is busy. Retrying...`);
            await delay(BUSY_DELAYS[busyTries++]);
          } else {
            if (otherTries >= OTHER_DELAYS.length) throw err;
            onStatus?.('Gemini request failed. Retrying...');
            await delay(OTHER_DELAYS[otherTries++]);
          }
        }
      }
    }
    throw new GeminiError(
      `${lastError.message} Tried: ${candidates.join(', ')}. Wait a few minutes or pick another model.`,
      { status: lastError.status },
    );
  } finally {
    if (uploaded?.name) deleteUploadedFile({ apiKey, name: uploaded.name });
  }
}
