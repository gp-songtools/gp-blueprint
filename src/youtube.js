// Public YouTube helpers: oEmbed lookup, URL extraction, relevance checks,
// and ranking alternate public youtube.com videos when Gemini refuses a track
// (typically YouTube Music Art Tracks on "- Topic" channels).

import { normalizeYouTubeUrl, searchPublicYouTubeUrls } from './gemini.js';

const OEMBED_API = 'https://www.youtube.com/oembed';
const OEMBED_TIMEOUT_MS = 5000;

/**
 * Fetch public title and channel name for a YouTube URL via YouTube's oEmbed endpoint.
 * Returns { title, author } or null if unavailable/private/non-embeddable.
 */
export async function fetchYouTubeMeta(url, signal) {
  const canonical = normalizeYouTubeUrl(url);
  if (!canonical) return null;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), OEMBED_TIMEOUT_MS);
  try {
    const res = await fetch(`${OEMBED_API}?url=${encodeURIComponent(canonical)}&format=json`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const title = String(data?.title || '').trim();
    const author = String(data?.author_name || '').trim();
    return title ? { title, author } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/**
 * Infer missing artist and song names from a YouTube oEmbed result.
 * Strips YouTube Music's " - Topic" channel suffix and splits "Artist - Title".
 */
export function parseTrackFromMeta(meta, { artist = '', song = '' } = {}) {
  let outArtist = artist.trim();
  let outSong = song.trim();
  if (!meta?.title) return { artist: outArtist, song: outSong };

  const cleanAuthor = String(meta.author || '')
    .replace(/\s*-\s*Topic$/i, '')
    .replace(/VEVO$/i, '')
    .trim();

  // Common music video format: "Artist - Song Title (Official Video)"
  const dashMatch = meta.title.match(/^(.+?)\s+[–—-]\s+(.+)$/);
  if (dashMatch) {
    if (!outArtist) outArtist = dashMatch[1].trim();
    if (!outSong) outSong = cleanVideoTitle(dashMatch[2]);
  } else {
    if (!outArtist && cleanAuthor) outArtist = cleanAuthor;
    if (!outSong) outSong = cleanVideoTitle(meta.title);
  }
  return { artist: outArtist, song: outSong };
}

function cleanVideoTitle(title) {
  return String(title || '')
    .replace(/\s*[([]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|audio|lyrics?|hd|4k|remastered[^)\]]*)\s*[)\]]/gi, '')
    .trim();
}

/**
 * Extract all unique canonical youtube.com/watch?v=... URLs from arbitrary text
 * (or grounding chunks), optionally excluding a rejected canonical URL.
 */
export function extractYouTubeUrls(text, { excludeUrl = '' } = {}) {
  const excluded = normalizeYouTubeUrl(excludeUrl);
  const found = [];
  const seen = new Set(excluded ? [excluded] : []);
  const re = /https?:\/\/(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?[^\s"'<>)\]]+|(?:shorts|embed|live)\/[\w-]+)|youtu\.be\/[\w-]+)/gi;
  let m;
  while ((m = re.exec(String(text || '')))) {
    const cleaned = m[0].replace(/[.,;:!?)}\]]+$/, '');
    const canonical = normalizeYouTubeUrl(cleaned);
    if (canonical && !seen.has(canonical)) {
      seen.add(canonical);
      found.push(canonical);
    }
  }
  return found;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'feat', 'ft', 'official', 'video',
  'audio', 'lyric', 'lyrics', 'music', 'version', 'remaster', 'remastered', 'live',
]);

function significantTokens(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * Sanity check that an alternate video's oEmbed title/channel plausibly matches
 * the requested track so we don't analyze an unrelated video.
 */
export function matchesTrack(meta, { artist = '', song = '' } = {}) {
  if (!meta?.title) return false;
  const hay = `${meta.title} ${meta.author || ''}`.toLowerCase();
  const hayTokens = new Set(significantTokens(hay));

  const songTokens = significantTokens(song);
  const artistTokens = significantTokens(artist);

  const hasOverlap = (tokens) => {
    if (!tokens.length) return true;
    const hits = tokens.filter((t) => hayTokens.has(t) || hay.includes(t)).length;
    return hits >= Math.ceil(tokens.length * 0.5);
  };

  if (songTokens.length) return hasOverlap(songTokens);
  if (artistTokens.length) return hasOverlap(artistTokens);
  return true;
}

/**
 * Score verified alternate videos: strongly prefer non-"- Topic" channels
 * (since "- Topic" Art Tracks are what Gemini typically refuses), and prefer
 * studio/official audio or lyric videos over live performances or covers.
 */
export function rankAlternateVideos(candidates) {
  const score = (c) => {
    const title = (c.title || '').toLowerCase();
    const author = (c.author || '').toLowerCase();
    let s = 0;
    if (/\s-\s*topic$/i.test(author)) s -= 50; // Art Tracks often fail in Gemini too
    if (/official\s+audio/i.test(title)) s += 25;
    else if (/official\s+lyric/i.test(title)) s += 22;
    else if (/official\s+(music\s+)?video/i.test(title)) s += 18;
    else if (/\blyrics?\b|\baudio\b/i.test(title)) s += 10;
    if (/\b(cover|karaoke|instrumental|nightcore|slowed|reverb|8d|reaction|tutorial|lesson|piano version)\b/i.test(title)) s -= 30;
    if (/\blive\b|\bconcert\b/i.test(title)) s -= 12;
    return s;
  };
  return [...candidates].sort((a, b) => score(b) - score(a));
}

/**
 * Given a rejected YouTube / YouTube Music URL, find up to `limit` verified
 * public youtube.com alternatives for the same song using Gemini's Google Search
 * grounding plus YouTube oEmbed verification.
 * Returns [{ url, title, author }].
 */
export async function resolveAlternateYouTubeVideos({
  apiKey,
  model,
  rejectedUrl,
  artist = '',
  song = '',
  signal,
  limit = 2,
}) {
  let track = { artist: artist.trim(), song: song.trim() };
  if (!track.song || !track.artist) {
    const meta = await fetchYouTubeMeta(rejectedUrl, signal);
    if (meta) track = parseTrackFromMeta(meta, track);
  }
  if (!track.artist && !track.song) return [];

  const raw = await searchPublicYouTubeUrls({
    apiKey,
    model,
    artist: track.artist,
    song: track.song,
    excludeUrl: rejectedUrl,
    signal,
  });
  const urls = extractYouTubeUrls(raw, { excludeUrl: rejectedUrl }).slice(0, 4);
  if (!urls.length) return [];

  const checked = await Promise.all(
    urls.map(async (url) => {
      const meta = await fetchYouTubeMeta(url, signal);
      return meta ? { url, title: meta.title, author: meta.author } : null;
    }),
  );

  const valid = checked.filter((c) => c && matchesTrack(c, track));
  return rankAlternateVideos(valid).slice(0, limit);
}

const ITUNES_API = 'https://itunes.apple.com/search';
const ITUNES_TIMEOUT_MS = 5000;

/**
 * Parse a user-entered duration string like "3:45", "03:45", or "225" into whole
 * seconds, or 0 if empty/invalid. Caps at 1 hour (3600s).
 */
export function parseDurationInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return 0;
  const mmss = s.match(/^(\d{1,2}):(\d{2})$/);
  if (mmss) {
    const mins = Number(mmss[1]);
    const secs = Number(mmss[2]);
    if (secs >= 60) return 0;
    const total = mins * 60 + secs;
    return total > 0 && total <= 3600 ? total : 0;
  }
  if (/^\d{1,4}$/.test(s)) {
    const total = Number(s);
    return total > 0 && total <= 3600 ? total : 0;
  }
  return 0;
}

/** Format whole seconds as "m:ss" (or '' if <= 0). */
export function formatDurationInput(seconds) {
  const n = Math.round(Number(seconds) || 0);
  if (n <= 0) return '';
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

/**
 * Best-effort lookup of a song's studio duration via YouTube oEmbed (to infer
 * title/artist from a link if needed) + the free CORS-enabled iTunes Search API.
 * Returns { durationSec, title, artist } or null.
 */
export async function lookupTrackDuration({ youtubeUrl = '', artist = '', song = '', signal } = {}) {
  let track = { artist: artist.trim(), song: song.trim() };
  if ((!track.artist || !track.song) && youtubeUrl) {
    const meta = await fetchYouTubeMeta(youtubeUrl, signal);
    if (meta) track = parseTrackFromMeta(meta, track);
  }
  const term = [track.artist, track.song].filter(Boolean).join(' ').trim();
  if (!term) return null;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), ITUNES_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${ITUNES_API}?term=${encodeURIComponent(term)}&entity=song&limit=5`,
      { signal: controller.signal },
    );
    if (!res.ok) return null;
    const data = await res.json();
    const results = Array.isArray(data?.results) ? data.results : [];
    const match = results.find((r) => (
      r?.trackTimeMillis > 10000 &&
      matchesTrack({ title: r.trackName, author: r.artistName }, track)
    ));
    if (!match) return null;
    return {
      durationSec: Math.round(match.trackTimeMillis / 1000),
      title: match.trackName || track.song,
      artist: match.artistName || track.artist,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
