// GP Blueprint's side of the GP Song Tools song spec (format: gp-songtools/toolsmenu songspec/SPEC.md).
// Reads optional inputs (Idea's topic, Lyrics, Earprint's analysis) and writes the sections Blueprint
// owns: Style, Mozart AI style and ACE-Step style, Mozart AI lyrics and ACE-Step lyrics (when the library has those sections), Structure, Stems, Sound (library 1.4.0+), Reference,
// plus bpm/key when asked. No React here.
import './songspec.js'; // vendored copy; sets globalThis.SongSpec
import { formatStructure, plainTags, aceLyrics } from './lyrics.js';

export const SongSpec = globalThis.SongSpec;
export const TOOL = 'gp-blueprint';
const S = SongSpec;

// The vendored songspec library may not know this section yet; it is saved only when it does.
export const MOZART_SECTION = 'mozart-style';
export const canSaveMozart = S.SECTIONS.some((s) => s.id === MOZART_SECTION);
export const ACE_SECTION = 'ace-step-style';
export const canSaveAce = S.SECTIONS.some((s) => s.id === ACE_SECTION);
// The Lyrics in Mozart AI's plain-tag form and ACE-Step's [Name - details] form (library 1.6.0+).
export const MOZART_LYRICS_SECTION = 'mozart-lyrics';
export const canSaveMozartLyrics = S.SECTIONS.some((s) => s.id === MOZART_LYRICS_SECTION);
export const ACE_LYRICS_SECTION = 'ace-step-lyrics';
export const canSaveAceLyrics = S.SECTIONS.some((s) => s.id === ACE_LYRICS_SECTION);
export const ACE_STRUCTURE_SECTION = 'ace-step-structure';
export const canSaveAceStructure = S.SECTIONS.some((s) => s.id === ACE_STRUCTURE_SECTION);
// Sound is shared with the person from library 1.4.0; older libraries don't let Blueprint write it.
const soundOwner = S.SECTIONS.find((s) => s.id === 'sound')?.owner;
export const canSaveSound = Array.isArray(soundOwner) ? soundOwner.includes(TOOL) : soundOwner === TOOL;

const LABELS = { idea: 'Topic', lyrics: 'Lyrics', analysis: 'Analysis' };

/** What the song spec offers as optional inputs; each is null when missing or empty. */
export function specInputs(doc) {
  const idea = S.section(doc, 'idea');
  const topic = idea?.body.match(/^Topic:\s*(.+)$/m)?.[1]?.trim() || '';
  const lyrics = S.section(doc, 'lyrics');
  const analysis = S.section(doc, 'analysis');
  return {
    topic: topic ? { text: topic, by: idea.by } : null,
    lyrics: lyrics ? { text: lyrics.body, by: lyrics.by } : null,
    analysis: analysis ? { text: analysis.body, by: analysis.by } : null,
  };
}

const same = (a, b) => S.normalize(a) === S.normalize(b);

/**
 * Which song spec sections a run actually used: the topic and lyrics fields count only when they
 * still hold the spec's text; the analysis counts when it was added to the prompt.
 */
export function usedSections(inputs, { topic, lyrics, analysis }) {
  const used = [];
  if (inputs.topic && topic.trim() && same(topic, inputs.topic.text)) used.push('idea');
  if (inputs.lyrics && lyrics.trim() && same(lyrics, inputs.lyrics.text)) used.push('lyrics');
  if (inputs.analysis && analysis) used.push('analysis');
  return used;
}

/** "Topic (Idea Wizard), Analysis (Earprint)" for the status line. */
export function usedText(doc, used) {
  return used.map((id) => `${LABELS[id]} (${S.toolName(S.section(doc, id)?.by)})`).join(', ');
}

/** Earprint's analysis as a prompt block (reference only, like MusicAtlas data). */
export function analysisBlock(text) {
  return text ? `
EARPRINT ANALYSIS (measured by the user's own analyzer, usually from their own recording; tempo and key were measured from the audio, the rest is an AI review). Use it as reference for tempo, key, mood, instruments and vocals. Never name any track, artist or file it mentions.
<earprint>
${text}
</earprint>
` : '';
}

/** "replaces 89 BPM, Ab minor from Earprint" when another tool set them, else ''. */
export function bpmKeyNote(doc) {
  const by = S.setting(doc, 'bpm_key_by');
  const bpm = S.setting(doc, 'bpm');
  const key = S.setting(doc, 'key');
  if (!by || by === TOOL || !(bpm || key)) return '';
  return `replaces ${[bpm && `${bpm} BPM`, key].filter(Boolean).join(', ')} from ${S.toolName(by)}`;
}

/** Reasons to ask before saving over sections Blueprint owns (hand edits, locks). */
export function overwriteNotes(doc) {
  const ids = ['style', ...(canSaveMozart ? [MOZART_SECTION] : []), ...(canSaveAce ? [ACE_SECTION] : []), 'structure', ...(canSaveAceStructure ? [ACE_STRUCTURE_SECTION] : []), 'stems', ...(canSaveMozartLyrics ? [MOZART_LYRICS_SECTION] : []), ...(canSaveAceLyrics ? [ACE_LYRICS_SECTION] : []), ...(canSaveSound ? ['sound'] : []), 'reference'];
  // A Randomash loop file's Sound (no marker, bpm_key_by: gp-randomash) is replaced without asking (owner's choice).
  const fromRandomash = (id) => id === 'sound' && S.setting(doc, 'bpm_key_by') === 'gp-randomash' && !S.section(doc, 'sound')?.by;
  return ids.filter((id) => !fromRandomash(id)).map((id) => S.confirmReason(doc, id, TOOL)).filter(Boolean);
}

/**
 * Write one finished result into the spec. Replaces all of Blueprint's sections so they always come
 * from the same run. `run` = what the run used:
 * { artist, song, youtube, used: [section ids] }.
 */
export function specWrite(doc, r, run, { setBpmKey = true, at } = {}) {
  const from = run.used || [];
  const opts = { by: TOOL, from, at };
  S.setSection(doc, 'style', r.style || '', opts);
  if (canSaveMozart) S.setSection(doc, MOZART_SECTION, r.mozart || '', opts);
  if (canSaveAce) S.setSection(doc, ACE_SECTION, r.ace || '', opts);
  const lyr = (r.lyrics || '').trim() ? r.lyrics : '';
  if (canSaveMozartLyrics) S.setSection(doc, MOZART_LYRICS_SECTION, lyr ? plainTags(lyr) : '', opts);
  if (canSaveAceLyrics) S.setSection(doc, ACE_LYRICS_SECTION, lyr ? aceLyrics(lyr, r.aceTags) : '', opts);
  S.setSection(doc, 'structure', r.sections?.length ? formatStructure(r) : '', opts);
  // The song structure as ACE-Step's short section tags, one per section, no lyrics: Gemini's own tags when there is one per section, else converted.
  if (canSaveAceStructure) S.setSection(doc, ACE_STRUCTURE_SECTION, r.sections?.length ? aceLyrics(r.sections.map((s) => s.tags).filter(Boolean).join('\n'), r.aceTags) : '', opts);
  S.setSection(doc, 'stems', (r.stems || []).map((s) => `${s.group} || ${s.prompt}`).join('\n'), opts);
  if (canSaveSound) S.setSection(doc, 'sound', r.sound || '', opts);
  S.setSection(doc, 'reference', [
    run.artist && `Artist: ${run.artist}`, run.song && `Song: ${run.song}`, run.youtube && `YouTube: ${run.youtube}`,
  ].filter(Boolean).join('\n'), { by: TOOL, at });
  if (setBpmKey) {
    const bpm = Math.round(Number(String(r.bpm || '').replace(/[^\d.]/g, '')));
    const key = String(r.key || '').trim();
    if ((bpm >= 1 && bpm <= 300) || key) {
      S.setSetting(doc, 'bpm', bpm >= 1 && bpm <= 300 ? String(bpm) : '', { by: TOOL });
      S.setSetting(doc, 'key', key, { by: TOOL });
      S.setSetting(doc, 'bpm_key_by', TOOL, { by: TOOL });
    }
  }
  return doc;
}
