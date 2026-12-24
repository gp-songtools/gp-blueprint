import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Mic2, Disc, Copy, Check, Sparkles, AlertCircle, Loader2, Play, FileText, MessageSquare, Key, Plug, Radio, Users, ChevronDown, Layers, ListMusic, Eraser, ClipboardList, Headphones, Square, Save, Repeat, Upload, X, FileAudio, Volume2, ExternalLink, Clock, Download, AudioLines } from 'lucide-react';
import { DEFAULT_MCP_URL, DIRECT_MUSICATLAS_URL } from './mcpConfig';

// The MCP SDK is loaded on demand so it doesn't weigh down the first page load.
const loadMcp = () => import('./mcp');
import { listModels, pickDefaultModel, fallbackModels, linkInputs, withArtistName, sunoRefusedArtist, buildPrompt, generateSunoPrompt, parseSunoText, normalizeYouTubeUrl, fitStylePrompt, STYLE_PROMPT_MAX, HANS_PROMPT_MAX, ACE_PROMPT_MAX, SOUND_PROMPT_MAX } from './gemini';
import { AUDIO_ACCEPT, validateAudioFile, formatBytes, canCaptureTabAudio, startTabAudioCapture, base64ToBlob } from './audio';
import { resolveAlternateYouTubeVideos, lookupTrackDuration, parseDurationInput, formatDurationInput } from './youtube';
import { connectExtensionBridge } from './extensionBridge';
import { splitBlocks, applyCounts, sectionHeader, meterCheck, formatStructure, plainTags, aceLyrics, aceDuration, formatDuration } from './lyrics';
import { SongSpec, specInputs, usedSections, usedText, analysisBlock, bpmKeyNote, overwriteNotes, specWrite, canSaveMozart, canSaveAce, canSaveMozartLyrics, canSaveAceStructure, canSaveSound } from './spec';

const readPref = (key, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : JSON.parse(v);
  } catch { return fallback; }
};
const writePref = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
};

// One plain line saying where the tempo, key and length shown in the result came from.
const originText = (v, hasLength) => {
  const atlas = 'measured by MusicAtlas from the audio';
  const tempo = v.bpm && (v.measured?.bpm ? atlas : v.origin?.gemini);
  const key = v.key && (v.measured?.key ? atlas : v.origin?.gemini);
  const parts = [];
  if (tempo && tempo === key) parts.push(`Tempo and key: ${tempo}.`);
  else {
    if (tempo) parts.push(`Tempo: ${tempo}.`);
    if (key) parts.push(`Key: ${key}.`);
  }
  if ((v.bpm && !v.measured?.bpm) || (v.key && !v.measured?.key)) parts.push(v.origin?.why || '');
  if (hasLength) parts.push("Length: Gemini's bars for each section at this tempo.");
  return parts.filter(Boolean).join(' ');
};

// Turn MCP tool output into a reference block for the Gemini prompt.
const buildReferenceBlock = (ctx) => {
  if (!ctx) return '';
  const sections = [];
  if (ctx.trackAnalysis) sections.push(`AUDIO ANALYSIS OF THE REFERENCE TRACK:\n${ctx.trackAnalysis}`);
  if (ctx.similarTracks) sections.push(`SONICALLY SIMILAR TRACKS:\n${ctx.similarTracks}`);
  if (ctx.similarArtists) sections.push(`SONICALLY SIMILAR ARTISTS:\n${ctx.similarArtists}`);
  if (!sections.length) return '';
  return `
MUSICATLAS AUDIO ANALYSIS (measured from the actual recording). Use the measured tempo and key exactly. Let the loudness, intensity and density inform the production description. Classifier and genre labels are automatic guesses: trust them only where they fit what you know. Similar tracks and artists are stylistic context only; never name them in your answer.
<musicatlas>
${sections.join('\n\n')}
</musicatlas>
`;
};

// Shown before the first run, clearly labelled as an example.
const EXAMPLE = {
  example: true,
  style: 'french house, filter disco, late 90s, 123 BPM, G major, vocoder lead, euphoric\nChopped disco horn and string samples loop through a slowly opening low-pass filter over a four-on-the-floor kick. A side-chained bassline pumps against the kick while a talk-box vocal carries a simple, repeated hook. The arrangement drops to filtered loops in the breakdown, then the full band slams back in. Warm, saturated mix with heavy compression and a wide stereo chorus.',
  styleTrimmed: false,
  bpm: '123', key: 'G major', measured: {},
  stems: [
    { group: 'Drums & Percussion', prompt: 'Isolated drum stem: four-on-the-floor kick at 123 BPM, open hi-hats on the offbeat, handclaps on 2 and 4, heavily compressed with a short room.' },
    { group: 'Bass', prompt: 'Isolated bass stem: round synth bass in G major playing a syncopated disco line, side-chained to the kick so it pumps on every beat.' },
    { group: 'Vocals', prompt: 'Isolated vocal stem: talk-box lead singing a short, repetitive hook, bright and slightly robotic, doubled an octave up in the choruses.' },
  ],
  sections: [
    { name: 'Intro', bars: 8, seconds: 16, lines: 0, rhyme: '-', meter: '-', description: 'A filtered loop slowly opens up.', tags: '[INTRO|hypnotic|filtered disco loop|slow build|swirling phaser]' },
    { name: 'Verse 1', bars: 16, seconds: 31, lines: 4, rhyme: 'AABB', meter: '6.6.7.7', description: 'The groove settles in under the talk-box.', tags: '[VERSE 1|laid-back|talk-box vocal|steady groove]' },
    { name: 'Chorus', bars: 16, seconds: 31, lines: 4, rhyme: 'AAAA', meter: '5.5.5.5', description: 'The full band hits with the repeated hook.', tags: '[CHORUS|euphoric|repeated vocoder hook|full band|big lift]' },
    { name: 'Breakdown', bars: 16, seconds: 31, lines: 0, rhyme: '-', meter: '-', description: 'Everything drops to a filtered loop before the return.', tags: '[BREAKDOWN|tense|sparse filtered loop|rising build]' },
  ],
  lyrics: '[Intro: filtered disco loop, building]\n\n[Verse 1: talk-box vocal, steady groove]\nHarbor lights are low\nWaiting for the show\nCity calling through the rain\nPulling me back home again\n\n[Chorus: full band, euphoric, repeated hook]\nOne more night out\nOne more night out\nOne more night out\nOne more night out\n\n[Breakdown: filtered, sparse, rising tension]',
  mozart: 'French house at 123 BPM in G major, with filtered disco strings, four-on-the-floor drums and a bright talk-box hook about a night in the city. Let the breakdown narrow to the loop before the full groove returns.',
  ace: 'french house, filter disco, late 90s, euphoric, nocturnal, disco strings, talk-box vocals, analog bass, male vocals, sidechain compression, 123 BPM, G major',
  sound: 'French house loop: four-on-the-floor kick with open hi-hats, a rubbery filtered disco bassline, chopped string stabs and a phased electric piano riff, warm sidechain-pumped mix, 123 BPM, G major, instrumental loop.',
  source: 'Example: structure of a typical french house track',
  check: '',
};


const STEM_COLORS = ['#f0c040', '#a78bfa', '#40c080', '#f87171', '#60a5fa', '#fb923c', '#34d399', '#e879f9', '#facc15', '#38bdf8', '#4ade80', '#f472b6'];

// Read once: a song handed over in the address (e.g. from Randomash) fills the form.
const LINKED = typeof window !== 'undefined' ? linkInputs(window.location.search) : null;
const FROM_NAMES = { randomash: 'Randomash' };

export default function App() {
  const [artist, setArtist] = useState(LINKED?.artist || '');
  const [song, setSong] = useState(LINKED?.song || '');
  const [topic, setTopic] = useState('');
  const [lyrics, setLyrics] = useState('');
  // Opt-in: the key is saved in this browser's localStorage only while "Remember key" is checked.
  const [rememberKey, setRememberKey] = useState(() => readPref('gemini.rememberKey', false));
  const [customKey, setCustomKey] = useState(() => (rememberKey ? readPref('gemini.key', '') : ''));
  useEffect(() => {
    writePref('gemini.rememberKey', rememberKey);
    if (rememberKey) writePref('gemini.key', customKey);
    else try { localStorage.removeItem('gemini.key'); } catch { /* storage unavailable */ }
  }, [rememberKey, customKey]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [validation, setValidation] = useState(null);
  const [result, setResult] = useState(null);
  const [copiedSection, setCopiedSection] = useState(null);
  const [youtube, setYoutube] = useState(LINKED?.youtube || '');
  // Attached audio: either an uploaded file or a recording captured from a browser tab.
  const [audioClip, setAudioClip] = useState(null); // { blob, mimeType, name, size, source: 'file' | 'tab', durationSec?, stopNote?, url }
  const [audioError, setAudioError] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordStartedAt, setRecordStartedAt] = useState(0);
  const [recordNow, setRecordNow] = useState(0);
  const [recordLabel, setRecordLabel] = useState('');
  const [recordLevel, setRecordLevel] = useState(0);
  const [heardSound, setHeardSound] = useState(false);
  const [recordRemainingSec, setRecordRemainingSec] = useState(0);
  // Option A: hands-free pure-browser auto-stop controls.
  const [autoStopInput, setAutoStopInput] = useState('');
  const [durationLookupLoading, setDurationLookupLoading] = useState(false);
  const [durationNote, setDurationNote] = useState('');
  const [stopOnSilence, setStopOnSilence] = useState(true);
  const [autoGenerate, setAutoGenerate] = useState(false);
  // Option B: optional GP Blueprint Companion Chrome/Edge extension state.
  const [extVersion, setExtVersion] = useState('');
  const [extWatchActive, setExtWatchActive] = useState(false);
  const [extProgress, setExtProgress] = useState(null);

  const recorderRef = useRef(null);
  const fileInputRef = useRef(null);
  const audioUrlRef = useRef(null);
  const openedTabRef = useRef(null);
  const extBridgeRef = useRef(null);
  const autoGenerateRef = useRef(false);
  const customKeyRef = useRef('');
  const generateRef = useRef(null);
  const tabCaptureSupported = useMemo(() => canCaptureTabAudio(), []);
  const [status, setStatus] = useState(LINKED ? `Filled in from ${FROM_NAMES[LINKED.from] || 'a link'}. Add your Gemini key if needed, then press Generate Prompt.` : null); // "Done.", "Stopped." after a run
  const [showExample, setShowExample] = useState(true);
  const [startedAt, setStartedAt] = useState(0);
  const [now, setNow] = useState(0);
  const [writing, setWriting] = useState(false); // Gemini has started sending text
  const [mcpStep, setMcpStep] = useState('');
  const abortRef = useRef(null);

  useEffect(() => { autoGenerateRef.current = autoGenerate; }, [autoGenerate]);
  useEffect(() => { customKeyRef.current = customKey; }, [customKey]);

  // The GP Song Tools song spec, shared with the other tools in this browser (see src/spec.js).
  const [specText, setSpecText] = useState(() => SongSpec.store.load());
  const specDoc = useMemo(() => SongSpec.parse(specText || SongSpec.create()), [specText]);
  const specIn = useMemo(() => specInputs(specDoc), [specDoc]);
  const [useAnalysis, setUseAnalysis] = useState(true);
  const [setBpmKey, setSetBpmKey] = useState(true);
  // Opt-in: put "in the style of <artist>" at the front of the Suno style (shown, copied and saved).
  const [nameArtist, setNameArtist] = useState(() => readPref('suno.nameArtist', false));
  useEffect(() => { writePref('suno.nameArtist', nameArtist); }, [nameArtist]);
  const styleFor = (r) => (nameArtist && r && !r.example && r.run?.artist && r.style
    ? withArtistName(r.style, r.run.artist) : { text: r?.style || '', trimmed: false });
  const [specMsg, setSpecMsg] = useState(null); // { ok, text }
  const panelRef = useRef(null);
  useEffect(() => {
    const panel = SongSpec.mountPanel(panelRef.current, { onChange: () => setSpecText(SongSpec.store.load()) });
    return () => panel.destroy();
  }, []);

  // Tick once a second while generating, for the elapsed-time status.
  useEffect(() => {
    if (!loading) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [loading]);

  // Tick while recording tab audio, for the live recording clock.
  useEffect(() => {
    if (!recording) return;
    const t = setInterval(() => setRecordNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [recording]);

  const closeOpenedTab = () => {
    try {
      if (openedTabRef.current && !openedTabRef.current.closed) openedTabRef.current.close();
    } catch { /* ignore cross-origin window close restrictions */ }
    openedTabRef.current = null;
  };

  // Release any active recording stream, extension watch, or object URL on unmount.
  useEffect(() => () => {
    recorderRef.current?.cancel();
    extBridgeRef.current?.stopWatch({ closeTab: false });
    closeOpenedTab();
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
  }, []);

  const attachAudioClip = (next) => {
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(next.blob);
    audioUrlRef.current = url;
    const attached = { ...next, url };
    setAudioClip(attached);
    setAudioError(null);
    setValidation((v) => (v && (v.field === 'reference-artist' || v.field === 'audio-input') ? null : v));
    return attached;
  };

  const removeAudioClip = () => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setAudioClip(null);
    setAudioError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleAudioFile = (file) => {
    if (!file) return;
    const check = validateAudioFile(file);
    if (!check.ok) {
      setAudioError(check.error);
      return;
    }
    attachAudioClip({
      blob: file,
      mimeType: check.mimeType,
      name: file.name || 'Audio file',
      size: file.size,
      source: 'file',
    });
  };

  const stopReasonText = (reason) => {
    if (reason === 'extension-ended' || reason === 'track-changed') return 'Stopped automatically at song end';
    if (reason === 'duration') return 'Stopped automatically at target length';
    if (reason === 'silence') return 'Stopped automatically after 3s of silence';
    return '';
  };

  const finalizeCapturedClip = (clip, { allowAutoGenerate = true, meta = null } = {}) => {
    closeOpenedTab();
    setExtWatchActive(false);
    setExtProgress(null);
    setRecordRemainingSec(0);
    if (!clip?.blob?.size) {
      setAudioError('No audio was captured. Make sure the song is playing in the shared tab.');
      return;
    }
    const label = meta?.title
      ? `${meta.title}${meta.artist ? ` — ${meta.artist}` : ''}`
      : `Tab recording · ${clip.label}`;
    const attached = attachAudioClip({
      blob: clip.blob,
      mimeType: clip.mimeType,
      name: label,
      size: clip.blob.size,
      durationSec: clip.durationSec,
      stopNote: stopReasonText(clip.stopReason),
      source: 'tab',
    });
    const wantGen = allowAutoGenerate && (meta?.autoGenerate || autoGenerateRef.current);
    if (wantGen) {
      if (customKeyRef.current.trim()) {
        setTimeout(() => {
          generateRef.current?.({
            overrideAudio: attached,
            overrideArtist: meta?.artist,
            overrideSong: meta?.title,
            overrideYoutube: meta?.url,
          });
        }, 60);
      } else {
        setStatus('Audio captured. Paste your Gemini API key, then press Generate Prompt.');
      }
    }
  };

  const finishTabRecording = async (reason = 'manual', meta = null) => {
    const ctrl = recorderRef.current;
    if (!ctrl) return;
    recorderRef.current = null;
    setRecording(false);
    setRecordLevel(0);
    extBridgeRef.current?.stopWatch({ closeTab: true });
    try {
      const clip = await ctrl.stop(reason);
      finalizeCapturedClip(clip, { allowAutoGenerate: reason !== 'manual' || autoGenerateRef.current, meta });
    } catch (err) {
      closeOpenedTab();
      setExtWatchActive(false);
      setExtProgress(null);
      setAudioError(err?.message || 'Could not finish recording.');
    }
  };

  const cancelTabRecording = () => {
    const ctrl = recorderRef.current;
    recorderRef.current = null;
    ctrl?.cancel();
    extBridgeRef.current?.stopWatch({ closeTab: true });
    closeOpenedTab();
    setRecording(false);
    setRecordLevel(0);
    setHeardSound(false);
    setRecordRemainingSec(0);
    setExtWatchActive(false);
    setExtProgress(null);
  };

  // Connect to the optional GP Blueprint Companion Chrome/Edge extension if installed.
  const finishRef = useRef(finishTabRecording);
  useEffect(() => { finishRef.current = finishTabRecording; });

  useEffect(() => {
    const bridge = connectExtensionBridge({
      onReady: ({ version }) => setExtVersion(version || '1.0.0'),
      onProgress: (data) => {
        setExtProgress(data);
        if (data?.artist) setArtist((prev) => (prev.trim() ? prev : data.artist));
        if (data?.title) setSong((prev) => (prev.trim() ? prev : data.title));
      },
      onSongEnded: (data) => {
        if (recorderRef.current) {
          finishRef.current(data?.reason === 'track-changed' ? 'track-changed' : 'extension-ended', data);
        } else {
          setExtWatchActive(false);
          setExtProgress(null);
        }
      },
      onAudioDelivered: (msg) => {
        if (!msg?.base64) return;
        const mimeType = msg.mimeType || 'audio/webm';
        const blob = base64ToBlob(msg.base64, mimeType);
        if (msg.artist) setArtist((prev) => (prev.trim() ? prev : msg.artist));
        if (msg.title) setSong((prev) => (prev.trim() ? prev : msg.title));
        if (msg.url) setYoutube((prev) => (prev.trim() ? prev : msg.url));
        setStatus(`Received “${msg.title || 'YouTube Music recording'}” from GP Blueprint Companion.`);
        finalizeCapturedClip(
          {
            blob,
            mimeType,
            durationSec: msg.durationSec || 1,
            label: msg.title || 'YouTube Music',
            stopReason: msg.stopReason === 'track-changed' ? 'track-changed' : 'extension-ended',
          },
          { allowAutoGenerate: true, meta: msg },
        );
      },
      onError: (errMsg) => setAudioError(errMsg),
    });
    extBridgeRef.current = bridge;
    return () => {
      bridge.destroy();
      extBridgeRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleLookupDuration = async ({ silent = false } = {}) => {
    const yt = normalizeYouTubeUrl(youtube);
    if (!yt && !artist.trim() && !song.trim()) {
      if (!silent) setDurationNote('Enter an artist/song or YouTube link first.');
      return;
    }
    setDurationLookupLoading(true);
    if (!silent) setDurationNote('');
    try {
      const hit = await lookupTrackDuration({ youtubeUrl: yt, artist, song });
      if (hit?.durationSec) {
        setAutoStopInput(formatDurationInput(hit.durationSec));
        setDurationNote(`Found ${formatDurationInput(hit.durationSec)} for “${hit.title}”.`);
      } else if (!silent) {
        setDurationNote('Length not found — enter m:ss manually or use 3s silence stop.');
      }
    } finally {
      setDurationLookupLoading(false);
    }
  };

  const openYouTubeTab = () => {
    const raw = youtube.trim();
    if (!normalizeYouTubeUrl(raw)) {
      showValidation('youtube-link', 'Paste a YouTube or YouTube Music link first.');
      return;
    }
    setAudioError(null);
    const win = window.open(raw, 'gp-blueprint-yt');
    if (win) openedTabRef.current = win;
    if (!autoStopInput.trim()) handleLookupDuration({ silent: true });
  };

  const beginTabRecording = async ({ useExtensionWatch = false } = {}) => {
    if (recording || loading) return;
    setAudioError(null);
    setValidation((v) => (v?.field === 'audio-input' ? null : v));

    const rawYt = youtube.trim();
    if (useExtensionWatch) {
      if (!normalizeYouTubeUrl(rawYt)) {
        showValidation('youtube-link', 'Paste a YouTube or YouTube Music link first.');
        return;
      }
      extBridgeRef.current?.openAndWatch({ url: rawYt, restartFromZero: true });
      setExtWatchActive(true);
      setExtProgress(null);
    }

    const maxDurationSec = useExtensionWatch ? 0 : parseDurationInput(autoStopInput);
    const silenceStopSec = useExtensionWatch ? 0 : (stopOnSilence ? 3 : 0);

    try {
      const ctrl = await startTabAudioCapture({
        maxDurationSec,
        silenceStopSec,
        onLevel: (lvl) => {
          setRecordLevel(lvl);
          if (lvl > 0.015) setHeardSound(true);
        },
        onProgress: (state) => {
          if (state.heardSound) setHeardSound(true);
          if (maxDurationSec > 0) setRecordRemainingSec(state.remainingSec);
        },
        onAutoStop: (clip) => {
          recorderRef.current = null;
          setRecording(false);
          setRecordLevel(0);
          extBridgeRef.current?.stopWatch({ closeTab: true });
          finalizeCapturedClip(clip, { allowAutoGenerate: true });
        },
      });
      recorderRef.current = ctrl;
      setRecordLabel(ctrl.label);
      setRecordStartedAt(Date.now());
      setRecordNow(Date.now());
      setRecordLevel(0);
      setHeardSound(false);
      setRecordRemainingSec(maxDurationSec);
      setRecording(true);
    } catch (err) {
      if (useExtensionWatch) {
        extBridgeRef.current?.stopWatch({ closeTab: true });
        setExtWatchActive(false);
        setExtProgress(null);
      }
      if (err?.cancelled) return;
      setAudioError(err?.message || 'Could not start tab audio recording.');
    }
  };

  // Gemini model: discovered from the API so retired model names can't break the app.
  const [models, setModels] = useState([]);
  const [model, setModel] = useState(() => readPref('gemini.model', ''));
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState(null);
  const [genStatus, setGenStatus] = useState(null); // e.g. "x is busy. Trying y..."
  const [modelUsed, setModelUsed] = useState(null);

  useEffect(() => { if (model) writePref('gemini.model', model); }, [model]);

  const loadModels = async (key) => {
    setModelsLoading(true);
    setModelsError(null);
    try {
      const ids = await listModels(key);
      setModels(ids);
      const chosen = ids.includes(model) ? model : pickDefaultModel(ids);
      setModel(chosen);
      return { chosen, ids };
    } catch (err) {
      setModelsError(err.message);
      return { chosen: '', ids: [] };
    } finally {
      setModelsLoading(false);
    }
  };

  // Look up available models shortly after a key is pasted.
  useEffect(() => {
    const key = customKey.trim();
    if (key.length < 30) return;
    const t = setTimeout(() => loadModels(key), 600);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customKey]);

  // MCP enrichment
  const [useMcp, setUseMcp] = useState(() => readPref('mcp.enabled', true));
  const [mcpUrl, setMcpUrl] = useState(() => {
    const saved = readPref('mcp.url', DEFAULT_MCP_URL);
    return saved === DIRECT_MUSICATLAS_URL ? DEFAULT_MCP_URL : saved;
  });
  const [mcpStage, setMcpStage] = useState(null); // null | 'mcp' | 'llm'
  const [mcpContext, setMcpContext] = useState(null);
  const [mcpWarning, setMcpWarning] = useState(null);
  const [mcpTest, setMcpTest] = useState(null); // { ok, text }
  const [testing, setTesting] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  useEffect(() => writePref('mcp.enabled', useMcp), [useMcp]);
  useEffect(() => writePref('mcp.url', mcpUrl), [mcpUrl]);

  const testMcp = async () => {
    setTesting(true);
    setMcpTest(null);
    try {
      const { connectMcp } = await loadMcp();
      const { client, tools } = await connectMcp(mcpUrl.trim());
      client.close().catch(() => {});
      setMcpTest({ ok: true, text: `Connected. ${tools.length} tools: ${tools.map(t => t.name).join(', ')}` });
    } catch (err) {
      setMcpTest({ ok: false, text: err.message });
    }
    setTesting(false);
  };


  const showValidation = (field, message) => {
    setValidation({ field, message });
    document.getElementById(field)?.focus();
  };
  const fieldValidation = (field) => validation?.field === field;
  const validationMessage = (field) => fieldValidation(field) && (
    <p id={`${field}-error`} role="alert" className="text-xs text-red-300">{validation.message}</p>
  );

  const generatePrompt = async (maybeOpts) => {
    if (loading) return;
    const opts = maybeOpts && !maybeOpts.nativeEvent ? maybeOpts : {};
    const activeAudio = opts.overrideAudio ?? audioClip;
    const artistValue = (opts.overrideArtist ?? artist).trim();
    const songValue = (opts.overrideSong ?? song).trim();
    const youtubeRaw = (opts.overrideYoutube ?? youtube).trim();

    if (recording && !opts.overrideAudio) {
      showValidation('audio-input', 'Stop recording tab audio first, then press Generate Prompt.');
      return;
    }
    if (!artistValue && !activeAudio) {
      showValidation('reference-artist', 'Enter an artist name, or add an audio clip (no artist needed).');
      return;
    }
    if (!customKey.trim()) {
      showValidation('gemini-key', 'Please paste your Gemini API key.');
      return;
    }
    const youtubeUrl = youtubeRaw ? normalizeYouTubeUrl(youtubeRaw) : '';
    if (youtubeRaw && !youtubeUrl) {
      showValidation('youtube-link', 'Use a public YouTube link. Copy the link from the song’s Share menu.');
      return;
    }

    setValidation(null);
    const ctl = new AbortController();
    abortRef.current = ctl;
    setLoading(true);
    setError(null);
    setStatus(null);
    setShowExample(false);
    setModelUsed(null);
    setGenStatus(null);
    setMcpContext(null);
    setMcpWarning(null);
    setShowRaw(false);
    setWriting(false);
    setStartedAt(Date.now());
    setNow(Date.now());

    const effectiveYoutube = activeAudio ? '' : youtubeUrl;
    let listenedYoutube = youtubeUrl;
    const clipLabel = activeAudio?.source === 'tab' ? 'recorded tab audio' : 'uploaded audio file';

    const pasted = lyrics.trim();
    const specUsed = usedSections(specIn, { topic, lyrics, analysis: useAnalysis });
    setSpecMsg(null);
    const blocks = pasted ? splitBlocks(pasted).slice(0, 40) : [];
    const noAudioSource = songValue ? "Gemini's estimate from its knowledge of the song. Paste the lyrics for exact counts."
      : 'Typical structure for this artist (no song given)';
    let source = blocks.length ? 'Lines and syllables (green) counted from your pasted lyrics. Section names, rhyme and tags by Gemini.'
      : activeAudio ? `Heard by Gemini from your ${clipLabel}. Paste the lyrics for exact line and syllable counts.`
      : effectiveYoutube ? 'Heard by Gemini from the YouTube recording. Paste the lyrics for exact line and syllable counts.'
      : songValue ? "Gemini's estimate from its knowledge of the song. Paste the lyrics for exact counts."
      : 'Typical structure for this artist (no song given)';
    let measured = {};
    // Where tempo/key come from when MusicAtlas didn't measure them (shown under the tiles).
    const origin = {
      gemini: activeAudio ? `Gemini's estimate from listening to your ${clipLabel}`
        : effectiveYoutube ? "Gemini's estimate from listening to the YouTube link"
        : songValue ? "Gemini's estimate from what it knows about the song"
        : "Gemini's guess for this artist's typical sound",
      why: !useMcp ? 'MusicAtlas is turned off, so nothing was measured.'
        : !artistValue ? 'MusicAtlas was skipped because no artist was given.'
        : !songValue ? 'Add a song title to get MusicAtlas measurements.'
        : 'MusicAtlas had no measurement for this song.',
    };
    // Parsed text + the app's own counts + MusicAtlas's measured tempo/key.
    const compose = (text, final) => {
      const p = parseSunoText(text, final);
      const sections = applyCounts(p.sections, blocks);
      const style = final ? fitStylePrompt(p.style) : { text: p.style, trimmed: false };
      const mozart = final ? fitStylePrompt(p.mozart, HANS_PROMPT_MAX) : { text: p.mozart, trimmed: false };
      const ace = final ? fitStylePrompt(p.ace, ACE_PROMPT_MAX) : { text: p.ace, trimmed: false };
      const sound = final ? fitStylePrompt(p.sound, SOUND_PROMPT_MAX) : { text: p.sound, trimmed: false };
      return {
        ...p, sections, style: style.text, styleTrimmed: style.trimmed, mozart: mozart.text, mozartTrimmed: mozart.trimmed,
        ace: ace.text, aceTrimmed: ace.trimmed, sound: sound.text, soundTrimmed: sound.trimmed,
        bpm: measured.bpm || p.bpm, key: measured.key || p.key,
        measured: { bpm: !!measured.bpm, key: !!measured.key }, origin,
        source: p.noVocals && activeAudio && !artistValue && !blocks.length ? `No sung words heard in your ${clipLabel}, so Gemini built this structure from its genre.` : source, streaming: !final, check: final ? meterCheck(sections, p.lyrics) : '',
        run: { artist: artistValue, song: songValue, youtube: listenedYoutube, used: specUsed },
      };
    };
    setResult(compose('', false));
    const finish = () => { setGenStatus(null); setLoading(false); setMcpStage(null); abortRef.current = null; };

    // Step 1: ground the request in real audio data via MCP (best effort).
    let ctx = null;
    if (useMcp && mcpUrl.trim() && artistValue) {
      setMcpStage('mcp');
      setMcpStep('connecting');
      try {
        const { gatherMusicContext } = await loadMcp();
        ctx = await gatherMusicContext(mcpUrl.trim(), { artist: artistValue, song: songValue }, setMcpStep);
        measured = ctx.measured || {};
        setMcpContext(ctx);
        if (ctx.warnings.length) setMcpWarning(ctx.warnings.join(' | '));
      } catch (err) {
        setMcpWarning(`${err.message} Continuing without MusicAtlas data.`);
      }
      if (ctl.signal.aborted) {
        setResult(null);
        setStatus('Stopped.');
        return finish();
      }
      setResult(compose('', false));
    }
    setMcpStage('llm');
    setStartedAt(Date.now());
    let audioNote = '';

    try {
      let chosenModel = models.includes(model) ? model : '';
      let available = models;
      if (!chosenModel) ({ chosen: chosenModel, ids: available } = await loadModels(customKey.trim()));
      if (!chosenModel) throw new Error('Could not find a Gemini model for this API key. Check the key.');
      const request = ({ link = '', clip = null }) => generateSunoPrompt({
        apiKey: customKey.trim(),
        model: chosenModel,
        fallbacks: fallbackModels(available, chosenModel),
        youtubeUrl: link,
        audio: clip ? { blob: clip.blob, mimeType: clip.mimeType, name: clip.name } : null,
        signal: ctl.signal,
        onStatus: setGenStatus,
        onText: (t) => { setWriting(true); setResult(compose(t, false)); },
        prompt: buildPrompt({
          artist: artistValue,
          song: songValue,
          topic: topic.trim(),
          lyrics: pasted,
          blocks,
          reference: buildReferenceBlock(ctx) + (specUsed.includes('analysis') ? analysisBlock(specIn.analysis.text) : ''),
          hasAudio: !!(clip || link),
        }),
      });
      const isYouTubeReject = (err) => (
        !err.cancelled && !err.partial && [400, 403].includes(err.status) && !/^Invalid Gemini API key/.test(err.message)
      );
      let reply;
      try {
        reply = await request({ link: effectiveYoutube, clip: activeAudio });
      } catch (err) {
        // Gemini refuses some YouTube videos (often YouTube Music album tracks) with 403/400.
        // First try to resolve a verified public youtube.com video for the same song; if none work, run without the recording.
        if (!effectiveYoutube || !isYouTubeReject(err)) throw err;
        setGenStatus("Gemini couldn't open that YouTube link. Looking for a public YouTube video instead…");
        const alternates = await resolveAlternateYouTubeVideos({
          apiKey: customKey.trim(),
          model: chosenModel,
          rejectedUrl: effectiveYoutube,
          artist: artistValue,
          song: songValue,
          signal: ctl.signal,
        });
        for (const alt of alternates) {
          setGenStatus(`Found “${alt.title}”. Letting Gemini listen…`);
          setWriting(false);
          setResult(compose('', false));
          try {
            reply = await request({ link: alt.url });
            listenedYoutube = alt.url;
            if (!blocks.length) source = `Heard by Gemini from an alternate public YouTube video (“${alt.title}”). Paste the lyrics for exact line and syllable counts.`;
            origin.gemini = `Gemini's estimate from listening to “${alt.title}” on YouTube`;
            const switchedNote = `Gemini couldn't open the original YouTube link, so it listened to “${alt.title}” (${alt.url}) instead.`;
            setMcpWarning((w) => (w ? `${w} | ` : '') + switchedNote);
            break;
          } catch (altErr) {
            if (!isYouTubeReject(altErr)) throw altErr;
          }
        }
        if (!reply) {
          audioNote = /music\.youtube\.com/i.test(youtubeRaw)
            ? "Gemini can't open this YouTube Music track and no public youtube.com fallback worked, so this result is without the recording. To let Gemini hear it, use Record tab audio or Upload audio file under Audio Clip. "
            : "Gemini couldn't open that YouTube video or find a working public alternate, so this result is without the recording. ";
          if (!blocks.length) source = noAudioSource;
          origin.gemini = songValue ? "Gemini's estimate from what it knows about the song" : "Gemini's guess for this artist's typical sound";
          setGenStatus(`${audioNote}Trying again without it…`);
          setMcpWarning((w) => (w ? `${w} | ` : '') + audioNote.trim());
          setWriting(false);
          setResult(compose('', false));
          reply = await request({});
        }
      }
      const { text, truncated, modelUsed: used } = reply;
      const r = compose(text, true);
      setResult(r);
      setModelUsed(used);
      if (!r.style || !r.sections.length) setError("Gemini's answer was missing some parts. Press Generate to try again.");
      else if (truncated) setError('Gemini ran out of room before finishing. Press Generate to try again.');
      else setStatus(specUsed.length ? `Done. Used from the song spec: ${usedText(specDoc, specUsed)}.` : 'Done.');
    } catch (err) {
      console.error(err);
      setResult(err.partial ? compose(err.partial, true) : null);
      if (err.cancelled) setStatus('Stopped.');
      else {
        setError(err.message + (effectiveYoutube && err.status === 400
          ? ' Gemini could not open the YouTube Music link: the track must be public, not age-restricted, and available in your region.'
          : ''));
      }
    }
    finish();
  };

  useEffect(() => { generateRef.current = generatePrompt; });

  const stopGenerating = () => abortRef.current?.abort();

  // Writes this result's Style, Mozart AI style, Structure, Stems, Sound and Reference (and BPM/key if ticked) into the song spec.
  const saveToSpec = () => {
    if (!result?.run || result.streaming) return;
    const notes = overwriteNotes(SongSpec.parse(SongSpec.store.load() || SongSpec.create()));
    if (notes.length && !window.confirm(`${notes.join('\n')}\n\nReplace them with this result?`)) return;
    const doc = SongSpec.store.update((d) => specWrite(d, { ...result, style: styleFor(result).text }, result.run, { setBpmKey }));
    const saved = SongSpec.store.load() === SongSpec.serialize(doc);
    setSpecText(SongSpec.store.load());
    const parts = ['Style', canSaveMozart && result.mozart ? 'Mozart AI style' : '', canSaveAce && result.ace ? 'ACE-Step style' : '', 'Structure', canSaveAceStructure && result.sections?.length ? 'ACE-Step structure' : '', result.stems?.length ? 'Stems' : '', canSaveMozartLyrics && result.lyrics?.trim() ? 'Mozart AI lyrics' : '', canSaveSound && result.sound ? 'Sound' : '', 'Reference', setBpmKey ? 'BPM and key' : ''].filter(Boolean);
    setSpecMsg(saved
      ? { ok: true, text: `Saved to the song spec: ${parts.join(', ')}.${!canSaveMozart && result.mozart ? " The Mozart AI prompt isn't saved yet: this song spec version has no section for it." : ''}${!canSaveAce && result.ace ? " The ACE-Step prompt isn't saved yet: this song spec version has no section for it." : ''}` }
      : { ok: false, text: 'This browser blocked saving the song spec (private mode or storage full). Use Download in the Song spec panel instead.' });
  };

  // Clears the song inputs and results; keeps the API key, model and MCP settings.
  const clearAll = () => {
    cancelTabRecording();
    removeAudioClip();
    setAutoStopInput(''); setDurationNote('');
    setArtist(''); setSong(''); setTopic(''); setLyrics(''); setYoutube('');
    setResult(null); setError(null); setValidation(null); setModelUsed(null); setGenStatus(null);
    setMcpContext(null); setMcpWarning(null); setShowRaw(false);
    setShowExample(false); setStatus('Cleared. Enter an artist or attach audio and press Generate.');
  };

  const copyToClipboard = async (text, section) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedSection(section);
      setTimeout(() => setCopiedSection(null), 2000);
      return;
    } catch { /* clipboard API blocked: fall back to a hidden textarea */ }
    const textArea = document.createElement("textarea");
    textArea.value = text;
    document.body.appendChild(textArea);
    textArea.select();
    try {
      document.execCommand('copy');
      setCopiedSection(section);
      setTimeout(() => setCopiedSection(null), 2000);
    } catch (err) {
      console.error('Failed to copy', err);
    }
    document.body.removeChild(textArea);
  };

  const view = result || (showExample ? EXAMPLE : null);
  const total = view ? view.sections.reduce((a, sec) => a + (Number(sec.seconds) || 0), 0) : 0;
  const styleMax = STYLE_PROMPT_MAX;
  const shown = styleFor(view);
  const shownStyle = shown.text;
  const shownTrimmed = shown.trimmed || !!view?.styleTrimmed;
  const elapsed = Math.max(0, Math.round((now - startedAt) / 1000));
  const recordElapsed = Math.max(0, Math.round((recordNow - recordStartedAt) / 1000));
  const liveStatus = mcpStage === 'mcp' ? `Asking MusicAtlas: ${mcpStep}…`
    : `${model || 'Gemini'} is ${writing ? 'writing' : (audioClip || youtube.trim()) ? 'listening' : 'thinking'}… ${elapsed}s`;
  const waiting = (text) => <span className="text-sm italic text-slate-500">{text}</span>;
  const copyButton = (text, id, label, accessibleLabel = label) => (
    <button
      onClick={() => copyToClipboard(text, id)}
      aria-label={copiedSection === id ? `Copied: ${accessibleLabel}` : accessibleLabel}
      className="text-xs font-medium px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors flex items-center gap-2 border border-slate-700 shrink-0"
    >
      {copiedSection === id ? <Check aria-hidden="true" className="w-3 h-3 text-green-400" /> : <Copy aria-hidden="true" className="w-3 h-3" />}
      {copiedSection === id ? 'Copied' : label}
    </button>
  );

  return (
    <div className="blueprint">
      <a className="bp-skip" href="#workspace">Skip to workspace</a>
      <header className="bp-header">
        <nav className="bp-nav bp-shell" aria-label="Site">
          <a className="bp-brand" href="./" translate="no">
            <img src="blueprint-mark.svg" width="36" height="36" alt="" /> GP Blueprint
          </a>
          <div className="flex items-center gap-5">
            <a href="help.html">Help &amp; Guide</a>
            <a href="changelog.html">Changelog</a>
          </div>
        </nav>
      </header>

      <main className="bp-main bp-shell" id="workspace" tabIndex={-1}>
        <section className="bp-intro" aria-labelledby="page-title">
          <div>
            <h1 id="page-title" className="bp-title">From reference to arrangement.</h1>
            <p>Start with an artist, or attach an audio file, browser tab recording, or YouTube link. Use Gemini to build a style prompt, arrangement and original lyrics, plus instrument prompts for Suno.</p>
            <ol className="mt-4 space-y-1.5 text-sm text-slate-300 list-decimal pl-5 max-w-[52ch]">
              <li>Paste your <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="text-purple-300 underline hover:text-white">Gemini API key</a> below.</li>
              <li>Enter an artist, paste a YouTube link, record a YouTube Music tab, or upload an audio file.</li>
              <li>Press <strong className="text-slate-100">Generate Prompt</strong>, then copy any section or save to the song spec.</li>
            </ol>
            <p className="mt-3 text-sm">
              <a href="help.html" className="text-purple-300 underline hover:text-white font-medium">Read the Help &amp; Guide</a>
              <span className="text-slate-600 mx-2" aria-hidden="true">·</span>
              <a href="help.html#extension" className="text-purple-300 underline hover:text-white">Chrome/Edge extension setup</a>
            </p>
          </div>
          <aside className="bp-preview" aria-label="Example arrangement">
            <div className="bp-preview-head">
              <span className="bp-preview-title">French house example</span>
              <span className="bp-preview-meta">{EXAMPLE.bpm} BPM / {EXAMPLE.key}</span>
            </div>
            <ol>
              {EXAMPLE.sections.map((section, i) => (
                <li key={section.name} style={{ '--section-color': STEM_COLORS[i] }}>
                  <span>{section.name}</span>
                  <span>{section.bars} bars</span>
                </li>
              ))}
            </ol>
            <a href="#blueprint-output">{view?.example ? 'Explore the sample blueprint' : 'Go to blueprint output'}</a>
          </aside>
        </section>

        <div className="bp-workspace">
          <section className="bp-form" aria-labelledby="reference-title">
            <div className="bp-form-panel">
              <h2 className="bp-form-heading" id="reference-title">Track reference</h2>
              <p>Enter an artist, or just add an audio clip. You’ll also need a Gemini API key.</p>
              <div ref={panelRef} className="bp-song-spec" />
              <div className="space-y-4 mb-4">
                <div className="space-y-2">
                  <label htmlFor="reference-artist" className="text-sm font-medium text-slate-300 flex items-center gap-2">
                    <Mic2 aria-hidden="true" className="w-4 h-4 text-purple-400" /> Artist Name{' '}
                    {audioClip ? <span className="text-xs text-slate-500">(Optional with an audio clip)</span> : <span className="text-red-400">*</span>}
                  </label>
                  <input
                    type="text"
                    id="reference-artist" name="reference-artist" autoComplete="off" value={artist}
                    aria-invalid={fieldValidation('reference-artist') || undefined}
                    aria-describedby={fieldValidation('reference-artist') ? 'reference-artist-error' : undefined}
                    onChange={(e) => {
                      setArtist(e.target.value);
                      if (fieldValidation('reference-artist')) setValidation(null);
                    }}
                    placeholder="e.g. Daft Punk…"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500"
                    onKeyDown={(e) => e.key === 'Enter' && generatePrompt()}
                  />
                  {validationMessage('reference-artist')}
                </div>
                <div className="space-y-2">
                  <label htmlFor="reference-song" className="text-sm font-medium text-slate-300 flex items-center gap-2">
                    <Disc aria-hidden="true" className="w-4 h-4 text-indigo-400" /> Song Title <span className="text-xs text-slate-500">(Optional, needs the artist)</span>
                  </label>
                  <input
                    type="text"
                    id="reference-song" name="reference-song" autoComplete="off" value={song}
                    aria-describedby={song.trim() && !artist.trim() ? 'reference-song-help' : undefined}
                    onChange={(e) => setSong(e.target.value)}
                    placeholder="e.g. One More Time…"
                    className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500"
                    onKeyDown={(e) => e.key === 'Enter' && generatePrompt()}
                  />
                  {song.trim() && !artist.trim() && (
                    <p id="reference-song-help" className="text-xs text-amber-300">
                      Without an artist, the title is only saved as a label in the song spec. It isn’t used to look up the song.
                    </p>
                  )}
                </div>
              </div>
              
              <div className="mb-6 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium text-slate-300 flex items-center gap-2">
                    <FileAudio aria-hidden="true" className="w-4 h-4 text-purple-400" /> Audio Clip <span className="text-xs text-slate-500">(Optional, no artist or title needed)</span>
                  </span>
                  {extVersion && (
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                      Extension connected
                    </span>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  id="audio-file-input"
                  name="audio-file-input"
                  accept={AUDIO_ACCEPT}
                  className="sr-only"
                  onChange={(e) => {
                    handleAudioFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <p className="text-xs text-slate-500">
                  Gemini listens to the clip and writes the prompts, structure and lyrics from it. If it has no sung words, the structure comes from its genre.
                </p>
                {recording ? (
                  <div className="p-3.5 rounded-lg border border-red-500/50 bg-red-950/20 space-y-3" role="status">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-red-200 flex items-center gap-2 min-w-0">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          {extWatchActive && extProgress?.title
                            ? `Recording “${extProgress.title}”`
                            : `Recording ${recordLabel}`} · {formatDuration(recordElapsed)}
                        </span>
                      </span>
                      {extWatchActive && extProgress?.duration > 0 ? (
                        <span className="text-xs text-emerald-300 font-mono shrink-0">
                          {formatDuration(Math.round(extProgress.currentTime || 0))} / {formatDuration(Math.round(extProgress.duration))}
                        </span>
                      ) : recordRemainingSec > 0 ? (
                        <span className="text-xs text-amber-300 font-mono shrink-0">
                          {heardSound ? `Auto-stops in ${formatDuration(recordRemainingSec)}` : `Auto-stop armed (${formatDuration(recordRemainingSec)})`}
                        </span>
                      ) : null}
                    </div>
                    <div className="space-y-1.5">
                      <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden" aria-hidden="true">
                        <div
                          className="h-full bg-emerald-400 transition-all duration-75"
                          style={{ width: `${Math.max(4, Math.round(recordLevel * 100))}%` }}
                        />
                      </div>
                      <p className="text-xs text-slate-400">
                        {extWatchActive
                          ? (extProgress?.isAd
                            ? 'Ad playing in YouTube Music — waiting for the song to start…'
                            : 'Watching YouTube Music player — recording will stop automatically at the exact end of the song.')
                          : heardSound
                            ? (recordRemainingSec > 0
                              ? 'Audio detected — recording will stop automatically at the target length (or click Stop & use audio now).'
                              : stopOnSilence
                                ? 'Audio detected — recording will stop automatically after 3s of silence, or click Stop & use audio.'
                                : 'Audio detected — play through the song, then click Stop & use audio.')
                            : 'Play the song in the shared tab — waiting for audio…'}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        id="audio-input"
                        onClick={() => finishTabRecording('manual')}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5"
                      >
                        <Square aria-hidden="true" className="w-3.5 h-3.5 fill-current" /> Stop &amp; use audio
                      </button>
                      <button
                        type="button"
                        onClick={cancelTabRecording}
                        className="px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : audioClip ? (
                  <div className="p-3.5 rounded-lg border border-purple-500/40 bg-slate-800/70 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-100 truncate">{audioClip.name}</p>
                        <p className="text-xs text-slate-400">
                          {[audioClip.durationSec ? formatDuration(audioClip.durationSec) : '', formatBytes(audioClip.size), audioClip.source === 'tab' ? 'Tab recording' : 'Audio file', audioClip.stopNote || ''].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={removeAudioClip}
                        aria-label="Remove attached audio"
                        title="Remove attached audio"
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 shrink-0"
                      >
                        <X aria-hidden="true" className="w-4 h-4" />
                      </button>
                    </div>
                    <audio controls src={audioClip.url} className="w-full h-9" />
                    {youtube.trim() && (
                      <p className="text-xs text-purple-300">
                        Gemini will listen to this audio instead of the YouTube link (the link is still saved in Reference).
                      </p>
                    )}
                  </div>
                ) : (
                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                    onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOver(false);
                      handleAudioFile(e.dataTransfer?.files?.[0]);
                    }}
                    className={`p-3.5 rounded-lg border border-dashed transition-colors space-y-3 ${
                      dragOver ? 'border-purple-400 bg-purple-950/30' : 'border-slate-700 bg-slate-800/40'
                    }`}
                  >
                    <div className="flex flex-wrap gap-2">
                      {extVersion && normalizeYouTubeUrl(youtube) && (
                        <button
                          type="button"
                          onClick={() => beginTabRecording({ useExtensionWatch: true })}
                          disabled={loading || !tabCaptureSupported}
                          className="px-3.5 py-2 text-xs font-medium rounded-lg bg-purple-600 hover:bg-purple-500 text-white flex items-center gap-2 disabled:opacity-50"
                        >
                          <ExternalLink aria-hidden="true" className="w-4 h-4" /> Open &amp; record with extension
                        </button>
                      )}
                      {!extVersion && normalizeYouTubeUrl(youtube) && tabCaptureSupported && (
                        <button
                          type="button"
                          onClick={openYouTubeTab}
                          disabled={loading}
                          title="Opens your pasted YouTube link in a tab that Blueprint can close automatically when recording ends"
                          className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-2 disabled:opacity-50"
                        >
                          <ExternalLink aria-hidden="true" className="w-4 h-4 text-red-400" /> Open YouTube tab
                        </button>
                      )}
                      <button
                        type="button"
                        id="audio-input"
                        onClick={() => beginTabRecording({ useExtensionWatch: false })}
                        disabled={loading || !tabCaptureSupported}
                        title={tabCaptureSupported ? 'Record audio playing in another browser tab (such as YouTube Music)' : 'Tab audio capture requires a desktop browser such as Chrome or Edge'}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-2 disabled:opacity-50"
                      >
                        <Volume2 aria-hidden="true" className="w-4 h-4 text-purple-400" /> Record tab audio
                      </button>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={loading}
                        className="px-3.5 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 flex items-center gap-2 disabled:opacity-50"
                      >
                        <Upload aria-hidden="true" className="w-4 h-4 text-sky-400" /> Upload audio file
                      </button>
                    </div>

                    {tabCaptureSupported && (
                      <div className="pt-2.5 border-t border-slate-700/70 space-y-2 text-xs text-slate-400">
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor="auto-stop-duration" className="flex items-center gap-1.5 text-slate-300 shrink-0">
                            <Clock aria-hidden="true" className="w-3.5 h-3.5 text-slate-400" /> Auto-stop after
                          </label>
                          <input
                            id="auto-stop-duration"
                            name="auto-stop-duration"
                            type="text"
                            inputMode="numeric"
                            value={autoStopInput}
                            onChange={(e) => { setAutoStopInput(e.target.value); setDurationNote(''); }}
                            placeholder="m:ss"
                            aria-label="Auto-stop recording after duration (m:ss)"
                            className="w-20 bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-xs text-white placeholder-slate-500 font-mono"
                          />
                          <button
                            type="button"
                            onClick={() => handleLookupDuration()}
                            disabled={durationLookupLoading || loading}
                            className="px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 disabled:opacity-50"
                          >
                            {durationLookupLoading ? 'Looking up…' : 'Look up length'}
                          </button>
                          {autoStopInput && (
                            <button
                              type="button"
                              onClick={() => { setAutoStopInput(''); setDurationNote(''); }}
                              className="text-slate-500 hover:text-slate-300 underline"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                        {durationNote && <p className="text-slate-400">{durationNote}</p>}
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              name="stop-on-silence"
                              checked={stopOnSilence}
                              onChange={(e) => setStopOnSilence(e.target.checked)}
                              className="accent-purple-500"
                            />
                            Stop on 3s silence
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              name="auto-generate-after-record"
                              checked={autoGenerate}
                              onChange={(e) => setAutoGenerate(e.target.checked)}
                              className="accent-emerald-500"
                            />
                            Auto-generate when done
                          </label>
                        </div>
                      </div>
                    )}

                    <p className="text-xs text-slate-500">
                      {extVersion
                        ? 'With the companion extension active, Blueprint stops at the exact end of the song (even with YouTube Music queues) and closes the tab—or click the extension toolbar icon on any YouTube Music tab for 1-click capture with no share dialog.'
                        : tabCaptureSupported
                          ? <>Open your pasted link with <strong>Open YouTube tab</strong> (auto-closes when done) and click <strong>Record tab audio</strong> with “Also share tab audio” on, or drop an MP3/WAV/M4A/FLAC file here.</>
                          : 'Drop or pick an MP3, WAV, M4A, or FLAC file here (up to 100 MB). Tab audio recording requires a desktop browser. Audio uses about 32 tokens per second.'}
                    </p>
                    {!extVersion && tabCaptureSupported && (
                      <details className="pt-2 border-t border-slate-700/70 text-xs text-slate-400">
                        <summary className="cursor-pointer text-purple-300 hover:text-purple-200 font-medium">
                          Want exact song-end stop (even with YouTube Music queues)? Get the Chrome/Edge extension
                        </summary>
                        <div className="mt-2.5 space-y-2.5 text-slate-300">
                          <a
                            href="gp-blueprint-companion.zip"
                            download="gp-blueprint-companion.zip"
                            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white font-medium no-underline"
                          >
                            <Download aria-hidden="true" className="w-3.5 h-3.5" /> Download extension (.zip)
                          </a>
                          <ol className="list-decimal pl-5 space-y-1 text-slate-400">
                            <li>Unzip <code className="text-slate-200">gp-blueprint-companion.zip</code>.</li>
                            <li>Open <code className="text-slate-200">chrome://extensions</code> (or <code className="text-slate-200">edge://extensions</code>) and turn on <strong className="text-slate-200">Developer mode</strong>.</li>
                            <li>Click <strong className="text-slate-200">Load unpacked</strong>, select the unzipped <code className="text-slate-200">gp-blueprint-companion</code> folder, then refresh this page.</li>
                          </ol>
                        </div>
                      </details>
                    )}
                  </div>
                )}
                {audioError && <p role="alert" className="text-xs text-red-300">{audioError}</p>}
                {validationMessage('audio-input')}
              </div>

              <div className="mb-6 space-y-2">
                <label className="text-sm font-medium text-slate-300 flex items-center gap-2" htmlFor="youtube-link">
                  <Headphones aria-hidden="true" className="w-4 h-4 text-red-400" /> YouTube Link <span className="text-xs text-slate-500">(Optional, Gemini listens to it)</span>
                </label>
                <input
                  id="youtube-link"
                  name="youtube-link" spellCheck={false}
                  type="url"
                  inputMode="url"
                  value={youtube}
                  aria-invalid={fieldValidation('youtube-link') || undefined}
                  aria-describedby={fieldValidation('youtube-link') ? 'youtube-link-error' : 'youtube-help'}
                  onChange={(e) => {
                    setYoutube(e.target.value);
                    if (fieldValidation('youtube-link')) setValidation(null);
                  }}
                  placeholder="https://youtu.be/…"
                  autoComplete="off"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-3 text-sm text-white placeholder-slate-500 font-mono"
                  onKeyDown={(e) => e.key === 'Enter' && generatePrompt()}
                />
                {validationMessage('youtube-link')}
                <p id="youtube-help" className="text-xs text-slate-500">
                  Gemini hears the actual recording for instruments, vocals, production and structure. Free on Gemini's free tier (Google allows about 8 hours of YouTube audio a day); a key with billing turned on pays for roughly 25,000 tokens per 4-minute song. If Gemini refuses a YouTube Music link, Blueprint automatically looks for a public youtube.com video of the song—or you can record/upload the audio above.
                </p>
              </div>

              {(specIn.topic || specIn.lyrics || specIn.analysis) && (
                <div className="mb-6 p-3 rounded-lg border border-slate-700 bg-slate-800/40 space-y-2 text-xs text-slate-300">
                  <p className="font-medium text-slate-200">From the song spec <span className="text-slate-500 font-normal">(optional)</span></p>
                  {specIn.topic && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex-1 min-w-0 break-words">Topic from {SongSpec.toolName(specIn.topic.by)}: “{specIn.topic.text}”</span>
                      {topic.trim() === specIn.topic.text
                        ? <span className="text-emerald-400">In use</span>
                        : <button type="button" onClick={() => setTopic(specIn.topic.text)} className="px-2 py-1 rounded border border-slate-600 hover:bg-slate-700">Use as topic</button>}
                    </div>
                  )}
                  {specIn.lyrics && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex-1 min-w-0">Lyrics from {SongSpec.toolName(specIn.lyrics.by)} ({specIn.lyrics.text.split('\n').filter((l) => l.trim() && !/^\s*\[[^\]]*\]\s*$/.test(l)).length} lines)</span>
                      {lyrics.trim() && SongSpec.normalize(lyrics) === SongSpec.normalize(specIn.lyrics.text)
                        ? <span className="text-emerald-400">In use</span>
                        : <button type="button" onClick={() => setLyrics(specIn.lyrics.text)} className="px-2 py-1 rounded border border-slate-600 hover:bg-slate-700">Use for the structure</button>}
                    </div>
                  )}
                  {specIn.analysis && (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" name="include-song-analysis" checked={useAnalysis} onChange={(e) => setUseAnalysis(e.target.checked)} className="accent-purple-500" />
                      Add {SongSpec.toolName(specIn.analysis.by)}'s analysis to the prompt (tempo, key, mood, instruments)
                    </label>
                  )}
                </div>
              )}

              <div className="mb-6 space-y-2">
                <label htmlFor="reference-topic" className="text-sm font-medium text-slate-300 flex items-center gap-2">
                  <MessageSquare aria-hidden="true" className="w-4 h-4 text-pink-400" /> Lyrical Topic <span className="text-xs text-slate-500">(Optional)</span>
                </label>
                <input
                  type="text"
                  id="reference-topic" name="reference-topic" autoComplete="off" value={topic}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="e.g. A robot learning to dance…"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500"
                  onKeyDown={(e) => e.key === 'Enter' && generatePrompt()}
                />
              </div>

              <div className="mb-6 space-y-2">
                <label htmlFor="reference-lyrics" className="text-sm font-medium text-slate-300 flex items-center gap-2">
                  <ClipboardList aria-hidden="true" className="w-4 h-4 text-sky-400" /> Paste Song Lyrics <span className="text-xs text-slate-500">(Optional, for an accurate structure)</span>
                </label>
                <textarea
                  id="reference-lyrics" name="reference-lyrics" autoComplete="off" value={lyrics}
                  onChange={(e) => setLyrics(e.target.value)}
                  rows={5}
                  placeholder={'Paste the reference song\'s lyrics to measure its real line counts, rhyme and meter.\nThey are only analyzed, never copied into the results.'}
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-3 text-sm text-white placeholder-slate-500 font-mono leading-relaxed resize-y"
                />
                {lyrics.trim() && (
                  <p className="text-xs text-sky-400">
                    {lyrics.trim().split('\n').filter((l) => l.trim()).length} lines pasted. The app will count their lines and syllables exactly.
                  </p>
                )}
              </div>

              <div className="mb-6 space-y-3 border-t border-slate-800 pt-6">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-sm font-medium text-slate-300 flex items-center gap-2">
                    <Plug aria-hidden="true" className="w-4 h-4 text-emerald-400" /> Ground with MCP audio analysis
                  </span>
                  <input
                    type="checkbox"
                    name="musicatlas-enabled" checked={useMcp}
                    onChange={(e) => setUseMcp(e.target.checked)}
                    className="w-5 h-5 accent-emerald-500"
                  />
                </label>
                {useMcp && (
                  <>
                    <p className="text-xs text-slate-500">
                      Use MusicAtlas measurements and similar tracks to ground the prompt in the reference recording.
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="url"
                        name="musicatlas-url" aria-label="MusicAtlas server URL" autoComplete="off" spellCheck={false}
                        value={mcpUrl}
                        onChange={(e) => setMcpUrl(e.target.value)}
                        placeholder={DEFAULT_MCP_URL}
                        className="flex-1 min-w-0 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 font-mono"
                      />
                      <button
                        type="button"
                        onClick={testMcp}
                        disabled={testing}
                        className="px-3 py-2 text-xs font-medium rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 flex items-center gap-1 disabled:opacity-50"
                      >
                        {testing ? <Loader2 aria-hidden="true" className="w-3 h-3 animate-spin" /> : <Radio aria-hidden="true" className="w-3 h-3" />} Test
                      </button>
                    </div>
                    {mcpUrl.trim() !== DEFAULT_MCP_URL && (
                      <button type="button" onClick={() => setMcpUrl(DEFAULT_MCP_URL)} className="text-xs text-slate-500 hover:text-slate-300 underline">
                        Reset to default (MusicAtlas via proxy)
                      </button>
                    )}
                    {mcpTest && (
                      <p role="status" className={`text-xs break-words ${mcpTest.ok ? 'text-emerald-400' : 'text-amber-400'}`}>{mcpTest.text}</p>
                    )}
                  </>
                )}
              </div>

              <div className="mb-6 space-y-2 border-t border-slate-800 pt-6">
                <label htmlFor="gemini-key" className="text-sm font-medium text-slate-300 flex items-center gap-2">
                  <Key aria-hidden="true" className="w-4 h-4 text-yellow-400" /> Gemini API Key <span className="text-red-400">*</span>
                </label>
                <input
                  type="password"
                  id="gemini-key" name="gemini-key" spellCheck={false} value={customKey}
                  aria-invalid={fieldValidation('gemini-key') || undefined}
                    aria-describedby={fieldValidation('gemini-key') ? 'gemini-key-error' : undefined}
                    onChange={(e) => {
                      setCustomKey(e.target.value);
                      if (fieldValidation('gemini-key')) setValidation(null);
                    }}
                  placeholder="Paste your Gemini API key…"
                  autoComplete="off"
                  className="w-full bg-slate-800 border border-slate-700 rounded-lg px-4 py-3 text-white placeholder-slate-500"
                />
                {validationMessage('gemini-key')}
                <div className="flex items-center justify-between gap-2">
                  <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                    <input type="checkbox" name="remember-key" checked={rememberKey} onChange={(e) => setRememberKey(e.target.checked)} className="accent-yellow-500" />
                    Remember key on this device
                  </label>
                  {rememberKey && customKey && (
                    <button type="button" onClick={() => setCustomKey('')} className="text-xs text-slate-500 hover:text-slate-300 underline">
                      Forget key
                    </button>
                  )}
                </div>
                {rememberKey && (
                  <p className="text-xs text-slate-500">Saved unencrypted in this browser only. Use a key restricted to the Gemini API, and don't check this on a shared computer.</p>
                )}
                <div className="bp-model-row flex items-center gap-2 pt-1">
                  <label className="text-xs text-slate-400 shrink-0" htmlFor="gemini-model">Model</label>
                  <select
                    id="gemini-model" name="gemini-model"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    disabled={!models.length}
                    className="flex-1 min-w-0 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono disabled:opacity-50"
                  >
                    {!models.length && <option value={model}>{modelsLoading ? 'Loading models…' : (model || 'Paste your key to load models')}</option>}
                    {models.map((id) => <option key={id} value={id}>{id}</option>)}
                  </select>
                  {modelsLoading && <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin text-slate-500" />}
                </div>
                {modelsError && <p role="alert" className="text-xs text-amber-400 break-words">{modelsError}</p>}
              </div>

              {mcpWarning && (
                <div className="mb-6 p-3 bg-amber-900/20 border border-amber-800/60 rounded-lg flex items-start gap-3 text-amber-200">
                  <AlertCircle aria-hidden="true" className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <p className="text-xs break-words">{mcpWarning}</p>
                </div>
              )}

              {error && (
                <div role="alert" className="mb-6 p-4 bg-red-900/20 border border-red-800 rounded-lg flex items-center gap-3 text-red-200">
                  <AlertCircle aria-hidden="true" className="w-5 h-5 flex-shrink-0" />
                  <p className="text-sm">{error}</p>
                </div>
              )}

              <div className="flex flex-wrap gap-3">
              <button
                onClick={generatePrompt}
                disabled={loading}
                className="bp-action flex items-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin" /> {mcpStage === 'mcp' ? 'Listening via MusicAtlas…' : 'Analyzing & Writing…'}
                  </>
                ) : (
                  <>
                    <Sparkles aria-hidden="true" className="w-5 h-5" /> Generate Prompt
                  </>
                )}
              </button>
              {loading ? (
                <button
                  type="button"
                  onClick={stopGenerating}
                  title="Stop generating and keep what has been written so far"
                  className="px-5 rounded-xl border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium flex items-center gap-2"
                >
                  <Square aria-hidden="true" className="w-4 h-4 fill-current" /> Stop
                </button>
              ) : (
              <button
                type="button"
                onClick={clearAll}
                title="Clear the song fields and results (keeps your key and settings)"
                className="px-5 rounded-xl border border-slate-700 bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium flex items-center gap-2"
              >
                <Eraser aria-hidden="true" className="w-4 h-4" /> Clear
              </button>
              )}
              </div>
              <div className="bp-form-feedback" role="status">
                {loading ? (genStatus || (writing ? 'Writing your blueprint…' : 'Preparing your blueprint…')) : status}
              </div>
              {result && !loading && <a className="bp-form-jump" href="#blueprint-output">View blueprint output</a>}
            </div>
          </section>

          <section className="bp-output space-y-5" aria-labelledby="blueprint-output">
            <div className="bp-output-head" id="blueprint-output" tabIndex={-1}>
              <h2 className="bp-output-title">Blueprint output</h2>
            </div>
            {(loading || status || view?.example) && (
              <div className="flex items-center gap-3 flex-wrap text-sm text-slate-400 min-h-6">
                {view?.example && !loading && (
                  <span className="text-xs font-medium px-2 py-1 rounded-md bg-amber-400/10 text-amber-300">Example output</span>
                )}
                {loading && <span className="w-2 h-2 rounded-full bg-purple-400 animate-pulse" aria-hidden="true" />}
                <span>{loading ? liveStatus : status || 'Sample results for the French house arrangement.'}</span>
              </div>
            )}
            {result?.run && !result.streaming && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 bg-slate-900 border border-slate-800 rounded-xl px-4 py-3 text-sm">
                <button
                  type="button"
                  onClick={saveToSpec}
                  title="Write this result's style, structure, stems and reference into the song spec the other GP Song Tools read"
                  className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-600 hover:bg-slate-700 text-slate-100 font-medium flex items-center gap-2"
                >
                  <Save aria-hidden="true" className="w-4 h-4" /> Save to song spec
                </button>
                <label className="flex items-center gap-2 text-xs text-slate-400 cursor-pointer">
                  <input type="checkbox" name="set-song-tempo-and-key" checked={setBpmKey} onChange={(e) => setSetBpmKey(e.target.checked)} className="accent-purple-500" />
                  Set the song's BPM and key{bpmKeyNote(specDoc) ? ` (${bpmKeyNote(specDoc)})` : ''}
                </label>
                {specMsg && <span role="status" className={`w-full text-xs ${specMsg.ok ? 'text-emerald-400' : 'text-red-400'}`}>{specMsg.text}</span>}
              </div>
            )}
            {view ? (
              <div className="space-y-4">
                <article className="bg-slate-900 border border-slate-700">
                  <div className="bp-result-actions px-6 py-4 border-b border-slate-700">
                    <h3 className="bp-result-heading flex items-center gap-2">
                      <Play aria-hidden="true" className="w-4 h-4 fill-current" /> Suno Style Prompt
                    </h3>
                    {copyButton(shownStyle, 'tags', 'Copy', 'Copy style prompt')}
                  </div>
                  <div className="p-6">
                    {shownStyle ? (
                      <p className="text-base leading-relaxed text-slate-200 whitespace-pre-wrap">
                        <span className="block mb-2 font-medium text-slate-100">{shownStyle.split('\n')[0]}</span>
                        {shownStyle.split('\n').slice(1).join('\n').trim()}
                      </p>
                    ) : waiting(view.streaming ? 'Writing the style prompt…' : 'No style prompt.')}
                    {shownStyle && (
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={
                        shownStyle.length > styleMax ? 'text-red-400 font-medium'
                          : shownStyle.length > styleMax * 0.9 ? 'text-amber-300 font-medium'
                          : 'text-emerald-400 font-medium'
                      }>
                        {shownStyle.length.toLocaleString()} / {styleMax.toLocaleString()} chars
                      </span>
                      {shownTrimmed && (
                        <>
                          <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                          <span className="text-amber-300">Shortened to fit</span>
                        </>
                      )}
                      <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                      <span>Ready for Suno.ai "Style of Music" box</span>
                      {modelUsed && (
                        <>
                          <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                          <span className={modelUsed !== model ? 'text-amber-300' : ''}>
                            {modelUsed !== model ? `Written by ${modelUsed} (${model} was busy)` : `Written by ${modelUsed}`}
                          </span>
                        </>
                      )}
                    </div>
                    )}
                    {!view.example && view.run?.artist && (
                    <label className="mt-3 flex items-start gap-2 text-xs text-slate-400 cursor-pointer">
                      <input type="checkbox" name="name-artist-in-style" checked={nameArtist} onChange={(e) => setNameArtist(e.target.checked)} className="mt-0.5 accent-purple-500" />
                      <span>Name the artist in the style (“in the style of {view.run.artist}”). Suno accepts many artist names and leans into their sound, but refuses some; if it refuses this one, untick this and send the style without it. Only this style prompt changes: copy and Save to song spec use it, while the Mozart AI, ACE-Step, stem and loop prompts stay name-free.</span>
                    </label>
                    )}
                    {!view.example && view.run?.artist && sunoRefusedArtist(view.run.artist) && (
                    <p className="mt-2 text-xs text-amber-300">Suno refused “{view.run.artist}” in a test on December 19, 2026, so it will probably refuse this name. The style works without it.</p>
                    )}
                  </div>
                </article>

                {(view.mozart || view.streaming) && (
                <article className="bg-slate-900 border border-slate-700">
                  <div className="bp-result-actions px-6 py-4 border-b border-slate-700">
                    <h3 className="bp-result-heading flex items-center gap-2">
                      <Play aria-hidden="true" className="w-4 h-4 fill-current" /> Mozart AI Prompt · Hans 2.0
                    </h3>
                    {copyButton(view.mozart, 'mozart', 'Copy', 'Copy Mozart AI prompt')}
                  </div>
                  <div className="p-6">
                    {view.mozart ? (
                      <p className="text-base leading-relaxed text-slate-200 whitespace-pre-wrap">{view.mozart}</p>
                    ) : waiting(view.streaming ? 'Writing the Mozart AI prompt…' : 'No Mozart AI prompt.')}
                    {view.mozart && (
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={
                        view.mozart.length > HANS_PROMPT_MAX ? 'text-red-400 font-medium'
                          : view.mozart.length > HANS_PROMPT_MAX * 0.9 ? 'text-amber-300 font-medium'
                          : 'text-emerald-400 font-medium'
                      }>
                        {view.mozart.length.toLocaleString()} / {HANS_PROMPT_MAX.toLocaleString()} chars
                      </span>
                      {view.mozartTrimmed && (
                        <>
                          <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                          <span className="text-amber-300">Shortened to fit</span>
                        </>
                      )}
                      <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                      <span>Paste into Mozart's prompt box with Hans 2.0 selected. Hans treats tempo and key as suggestions.</span>
                    </div>
                    )}
                  </div>
                </article>
                )}

                {(view.ace || view.lyrics || view.streaming) && (
                <article className="bg-slate-900 border border-slate-700">
                  <div className="bp-result-actions px-6 py-4 border-b border-slate-700">
                    <h3 className="bp-result-heading flex items-center gap-2">
                      <AudioLines aria-hidden="true" className="w-4 h-4" /> ACE-Step
                    </h3>
                  </div>
                  <div className="p-6">
                    <div className="bp-result-actions mb-2">
                      <h4 className="text-sm font-medium text-slate-300">Prompt (tags)</h4>
                      {copyButton(view.ace, 'ace', 'Copy', 'Copy ACE-Step prompt')}
                    </div>
                    {view.ace ? (
                      <p className="text-base leading-relaxed text-slate-200 whitespace-pre-wrap">{view.ace}</p>
                    ) : waiting(view.streaming ? 'Writing the ACE-Step prompt…' : 'No ACE-Step prompt.')}
                    {view.ace && (() => {
                      const tagCount = view.ace.split(',').filter((t) => t.trim()).length;
                      return (
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={
                        view.ace.length > ACE_PROMPT_MAX ? 'text-red-400 font-medium'
                          : view.ace.length > ACE_PROMPT_MAX * 0.9 ? 'text-amber-300 font-medium'
                          : 'text-emerald-400 font-medium'
                      }>
                        {view.ace.length.toLocaleString()} / {ACE_PROMPT_MAX.toLocaleString()} chars
                      </span>
                      <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                      <span className={tagCount < 8 || tagCount > 15 ? 'text-amber-300 font-medium' : 'text-emerald-400 font-medium'}>{tagCount} tags</span>
                      {view.aceTrimmed && (
                        <>
                          <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                          <span className="text-amber-300">Shortened to fit</span>
                        </>
                      )}
                      <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                      <span>Paste into ACE-Step's prompt (caption) box.</span>
                    </div>
                      );
                    })()}
                    <div className="bp-result-actions mt-6 mb-2">
                      <h4 className="text-sm font-medium text-slate-300">Lyrics</h4>
                      {copyButton(aceLyrics(view.lyrics, view.aceTags), 'ace-lyrics', 'Copy', 'Copy ACE-Step lyrics')}
                    </div>
                    <div className="bp-lyrics-sheet">
                      {view.lyrics ? (
                        <pre className="text-slate-300 whitespace-pre-wrap font-mono text-sm leading-relaxed">
                          {aceLyrics(view.lyrics, view.aceTags).split('\n').map((line, i) => (
                            <React.Fragment key={i}>
                              {/^\s*\[.*\]\s*$/.test(line) ? <span className="text-amber-300">{line}</span> : line}{'\n'}
                            </React.Fragment>
                          ))}
                        </pre>
                      ) : waiting(view.streaming ? 'Waiting for lyrics…' : 'No lyrics.')}
                    </div>
                    <p className="text-xs text-slate-500 mt-3">
                      Section tags in ACE-Step's short [Name - details] form, with one or two details each. Set the BPM and key in ACE-Step's own fields.
                      {aceDuration(view.sections, view.lyrics, view.bpm) > 0 && ` Set the duration to at least ${aceDuration(view.sections, view.lyrics, view.bpm)} seconds so each take sings the whole song.`}
                    </p>
                  </div>
                </article>
                )}

                <article className="bg-slate-900 border border-slate-700 p-6">
                  <h3 className="bp-result-heading flex items-center gap-2 mb-1">
                    <Layers aria-hidden="true" className="w-4 h-4" /> Stem Layer Prompts
                  </h3>
                  <p className="text-xs text-slate-500 mb-4">One prompt per instrument group, each for generating that layer on its own in Suno.</p>
                  {view.stems.length === 0 && waiting(view.streaming ? 'Waiting for stem prompts…' : 'No stem prompts.')}
                  <div className="space-y-3">
                    {view.stems.map((stem, i) => (
                      <div key={i} className="bp-stem">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold min-w-0" style={{ color: STEM_COLORS[i % STEM_COLORS.length] }}>
                            {stem.group}
                          </span>
                          {copyButton(stem.prompt, `stem-${i}`, 'Copy', `Copy ${stem.group} prompt`)}
                        </div>
                        <p className="mt-2 text-sm text-slate-300 leading-relaxed">{stem.prompt}</p>
                      </div>
                    ))}
                  </div>
                </article>

                {(view.sound || view.streaming) && (
                <article className="bg-slate-900 border border-slate-700">
                  <div className="bp-result-actions px-6 py-4 border-b border-slate-700">
                    <h3 className="bp-result-heading flex items-center gap-2">
                      <Repeat aria-hidden="true" className="w-4 h-4" /> Loop (Sound)
                    </h3>
                    {copyButton(view.sound, 'sound', 'Copy', 'Copy loop description')}
                  </div>
                  <div className="p-6">
                    {view.sound ? (
                      <p className="text-base leading-relaxed text-slate-200 whitespace-pre-wrap">{view.sound}</p>
                    ) : waiting(view.streaming ? 'Writing the loop description…' : 'No loop description.')}
                    {view.sound && (
                    <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={
                        view.sound.length > SOUND_PROMPT_MAX ? 'text-red-400 font-medium'
                          : view.sound.length > SOUND_PROMPT_MAX * 0.9 ? 'text-amber-300 font-medium'
                          : 'text-emerald-400 font-medium'
                      }>
                        {view.sound.length.toLocaleString()} / {SOUND_PROMPT_MAX.toLocaleString()} chars
                      </span>
                      {view.soundTrimmed && (
                        <>
                          <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                          <span className="text-amber-300">Shortened to fit</span>
                        </>
                      )}
                      <span className="w-1 h-1 rounded-full bg-slate-600"></span>
                      <span>An instrumental loop of this song for Suno's sounds and loops. Saved to the song spec as Sound.</span>
                    </div>
                    )}
                  </div>
                </article>
                )}

                <article className="bg-slate-900 border border-slate-700 p-6">
                  <div className="bp-result-actions mb-4">
                    <h3 className="bp-result-heading flex items-center gap-2">
                      <ListMusic aria-hidden="true" className="w-4 h-4" /> Song Structure & Meter
                    </h3>
                    {copyButton(formatStructure(view), 'struct', 'Copy', 'Copy song structure')}
                  </div>
                  <div className="bp-metrics mb-4">
                    {[
                      [view.bpm, view.example ? 'Tempo (BPM)' : view.measured?.bpm ? 'Tempo (MusicAtlas)' : 'Tempo (Gemini)'],
                      [view.key, view.example ? 'Key' : view.measured?.key ? 'Key (MusicAtlas)' : 'Key (Gemini)'],
                      [total ? formatDuration(total) : '', 'Duration'],
                      [view.sections.length ? String(view.sections.length) : '', 'Sections'],
                    ].filter(([v]) => v).map(([v, label]) => (
                      <div key={label} className="bp-metric flex flex-col">
                        <span className="bp-readout text-slate-100">{v}</span>
                        <span className={`bp-label ${label.includes('MusicAtlas') ? 'text-emerald-400' : 'text-slate-500'}`}>{label}</span>
                      </div>
                    ))}
                  </div>
                  {!view.example && (view.bpm || view.key || total > 0) && (
                    <p className="text-xs text-slate-500 -mt-2 mb-4">{!view.example && originText(view, total > 0)}</p>
                  )}
                  {total > 0 && (
                    <>
                      <div className="bp-timeline flex rounded-sm overflow-hidden" aria-hidden="true">
                        {view.sections.map((sec, i) => (
                          <div
                            key={i}
                            title={`${sec.name} · ${sec.seconds}s`}
                            style={{ flex: `0 0 ${((Number(sec.seconds) || 0) / total) * 100}%`, background: STEM_COLORS[i % STEM_COLORS.length] }}
                            className="min-w-[2px] border-r border-slate-950"
                          />
                        ))}
                      </div>
                      <div className="flex justify-between text-xs text-slate-500 mt-1 mb-4" aria-hidden="true">
                        <span>0:00</span><span>{formatDuration(total)}</span>
                      </div>
                    </>
                  )}
                  {view.sections.length === 0 && waiting(view.streaming ? 'Waiting for the structure…' : 'No structure.')}
                  <div className="space-y-3">
                    {view.sections.map((sec, i) => (
                      <div key={i} className="bp-section-row">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                          <span className="text-sm text-slate-100 flex items-start gap-2 min-w-0 break-words">
                            <i className="w-2.5 h-2.5 rounded-sm shrink-0 mt-1" style={{ background: STEM_COLORS[i % STEM_COLORS.length] }} />
                            {sectionHeader(sec)}
                          </span>
                          <span className="text-xs text-slate-400">
                            <b className="text-slate-200 font-medium">{sec.bars} bars</b> · {sec.seconds}s · {sec.lines > 0
                              ? (sec.counted
                                ? <><span className="text-emerald-400" title="Counted by the app from your pasted lyrics">{sec.lines} lines · {sec.meter}</span> · {sec.rhyme}</>
                                : `${sec.lines} lines · ${sec.rhyme} · ${sec.meter}`)
                              : 'instrumental'}
                          </span>
                        </div>
                        {sec.description && <p className="text-sm text-slate-400 mt-1.5">{sec.description}</p>}
                        {sec.counted && (
                          <details className="mt-2 text-xs">
                            <summary className="cursor-pointer text-slate-500">Syllables per line</summary>
                            <ol className="mt-1.5 font-mono text-slate-500 space-y-0.5">
                              {sec.counted.lines.map((line, k) => (
                                <li key={k}><b className="inline-block min-w-[2.2em] text-slate-200 font-medium">{sec.counted.syl[k]}</b>{line}</li>
                              ))}
                            </ol>
                          </details>
                        )}
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500 mt-3">
                    {view.source ? `${view.source} · ` : ''}Rhyme letters mark end-rhyme groups · meter is syllables per line
                  </p>
                </article>

                <article className="bg-slate-900 border border-slate-700 p-6">
                  <div className="bp-result-actions mb-4">
                    <h3 className="bp-result-heading flex items-center gap-2">
                      <FileText aria-hidden="true" className="w-4 h-4" /> Sample Lyrics
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {copyButton(view.lyrics, 'lyrics', 'Copy Lyrics')}
                      {copyButton(plainTags(view.lyrics), 'lyrics-mozart', 'Copy for Mozart')}
                    </div>
                  </div>
                  <div className="bp-lyrics-sheet">
                    {view.lyrics ? (
                      <pre className="text-slate-300 whitespace-pre-wrap font-mono text-sm leading-relaxed">
                        {view.lyrics.split('\n').map((line, i) => (
                          <React.Fragment key={i}>
                            {/^\s*\[.*\]\s*$/.test(line) ? <span className="text-amber-300">{line}</span> : line}{'\n'}
                          </React.Fragment>
                        ))}
                      </pre>
                    ) : waiting(view.streaming ? 'Waiting for lyrics…' : 'No lyrics.')}
                  </div>
                  <p className="text-xs text-slate-500 mt-3">
                    Original lyrics written to fit the structure above, with Suno section tags. Paste into Suno's lyrics box.
                    {view.check && <span className="text-slate-400"> · {view.check}</span>}
                  </p>
                  {view.lyrics && (
                    <p className={`text-xs mt-1 ${plainTags(view.lyrics).length > 3000 ? 'text-red-400 font-medium' : 'text-slate-500'}`}>
                      Mozart copy: plain section tags, {plainTags(view.lyrics).length.toLocaleString()} / 3,000 chars
                    </p>
                  )}
                </article>

                {mcpContext && mcpContext.toolsUsed.length > 0 && (
                  <div className="bg-slate-900 rounded-2xl border border-emerald-500/20 p-6 shadow-lg">
                    <h3 className="bp-result-heading">
                    <button
                      type="button"
                      onClick={() => setShowRaw(!showRaw)} aria-expanded={showRaw} aria-controls="musicatlas-data"
                      className="w-full flex justify-between items-center text-left"
                    >
                      <span className="flex items-center gap-2">
                        <Users aria-hidden="true" className="w-4 h-4" /> MusicAtlas Data Gemini Used
                      </span>
                      <ChevronDown aria-hidden="true" className={`w-4 h-4 text-slate-500 transition-transform ${showRaw ? 'rotate-180' : ''}`} />
                    </button>
                    </h3>
                    <p className="text-xs text-slate-500 mt-2">Grounded with: {mcpContext.toolsUsed.join(', ')}</p>
                      <div id="musicatlas-data" hidden={!showRaw} className="mt-4 space-y-4">
                        {[['Track analysis', mcpContext.trackAnalysis], ['Similar tracks', mcpContext.similarTracks], ['Similar artists', mcpContext.similarArtists]]
                          .filter(([, v]) => v)
                          .map(([label, v]) => (
                            <div key={label}>
                              <p className="text-xs text-slate-400 mb-1">{label}</p>
                              <p className="text-sm text-slate-300 whitespace-pre-wrap bg-slate-950 p-4 rounded-xl border border-slate-800/50 max-h-72 overflow-auto">{v}</p>
                            </div>
                          ))}
                      </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="min-h-64 flex flex-col items-center justify-center border border-dashed border-slate-700 rounded-xl px-5 py-10 text-slate-500 text-center bg-slate-900/20">
                {loading ? (
                  <div className="flex flex-col items-center animate-in fade-in duration-300">
                    <Loader2 aria-hidden="true" className="w-12 h-12 animate-spin text-purple-500 mb-6" />
                    <p className="text-lg text-slate-300 font-medium">{mcpStage === 'mcp' ? 'Fetching audio analysis over MCP…' : 'Analyzing Musical Style…'}</p>
                    <p className="text-sm mt-2 max-w-sm">Generating the style prompt, song structure, and writing original lyrics.</p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center animate-in fade-in zoom-in-95 duration-500">
                    <Sparkles aria-hidden="true" className="w-12 h-12 text-slate-500 mb-6" />
                    <p className="text-lg text-slate-400 font-medium">No results generated yet.</p>
                    <p className="text-sm mt-2 max-w-sm">Add a track reference and select Generate Prompt to see your blueprint here.</p>
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </main>
      <footer className="bp-footer bp-shell">
        <a href="help.html" className="underline">Help &amp; Guide</a>
        <a href="changelog.html" className="underline">Changelog</a>
        <a href="https://gp-songtools.github.io/toolsmenu/privacy.html" className="underline">Privacy &amp; credits</a>
      </footer>
    </div>
  );
}
