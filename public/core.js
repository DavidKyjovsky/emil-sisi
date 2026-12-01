import {matchPhoneRequest} from './contacts.js';
export const profiles = Object.freeze({
  emil: Object.freeze({ name: 'Emil', voice: 'ash' }),
  sisi: Object.freeze({ name: 'Sisi', voice: 'sage' }),
});

export function profileId(config) {
  return Object.keys(profiles).find(id => profiles[id].name === config.name && profiles[id].voice === config.voice) ?? '';
}

// Change only standalone Czech words in the copy sent to the voice.
export function spokenCzech(text) {
  return text.replace(/(?<![\p{L}\p{M}\p{N}_])jsem(?![\p{L}\p{M}\p{N}_])/giu, word =>
    word === 'JSEM' ? 'SEM' : word.startsWith('J') ? 'Sem' : 'sem');
}

export const speechSpeed = config => profileId(config) === 'emil' ? 0.9 : 1;

export const openingAudioInput = {
  noise_reduction: { type: 'far_field' },
  transcription: { model: 'gpt-transcribe', language: 'cs' },
  turn_detection: { type: 'server_vad', threshold: 0.5, prefix_padding_ms: 400, silence_duration_ms: 1800, create_response: false, interrupt_response: false },
};
// Wait for the transcript so local commands finish before the voice answers.
export const conversationTurns = { type: 'semantic_vad', eagerness: 'low', create_response: false, interrupt_response: false };
// Short confirmations must not wait for a semantic continuation of a one-word
// answer. Still keep 1.8 s of silence for corrections such as "ano ... vlastně ne".
export const confirmationTurns = { ...openingAudioInput.turn_detection };
export function conversationTurnDetection({draft=false,deletion=false,spoken=''}={}) {
  return draft || deletion || /(?:stačí říct ano|(?:mám|mohu|můžu)\b[^?]{0,180}\?)/iu.test(spoken)
    ? confirmationTurns : conversationTurns;
}

// Switching Sage's output stream can reject the previous play() with AbortError.
// Only the current output may report a failure; recover transient starts locally.
export async function playAudio(audio, {valid, prepare=()=>{}, failed, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
  for (const pause of [0,200,600]) {
    if(pause)await wait(pause);
    if(!valid())return false;
    try {await prepare();if(!valid())return false;await audio.play();return valid();}
    catch {if(!valid())return false;}
  }
  if(valid())failed();
  return false;
}

// Speech and transcription events can finish in different orders. Keep listening
// if another part of the first question starts before its transcript arrives.
export class OpeningQuestion {
  parts = new Map();
  start(id) {
    if (id && !this.parts.has(id)) this.parts.set(id, { stopped: false, text: null });
  }
  stop(id) {
    const part = this.parts.get(id);
    if (part) part.stopped = true;
  }
  transcribe(id, text) {
    const part = this.parts.get(id);
    if (part) part.text = text;
  }
  take() {
    const parts = [...this.parts.values()];
    if (!parts.length || parts.some(part => !part.stopped || part.text === null)) return;
    this.parts.clear();
    if (parts.some(part => part.text === undefined)) return { retry: true };
    const text = parts.map(part => part.text.trim()).join(' ').trim();
    if (/[\p{L}\p{N}]/u.test(text)) return { text };
  }
}

export const statusLabels = {
  offline: 'Připojuji se', standby: 'Jsem tady pro vás', connecting: 'Chvilku, připojuji se',
  listening: 'Poslouchám vás', thinking: 'Přemýšlím', speaking: 'Povídáme si',
  paused: 'Mikrofon je vypnutý', error: 'Spojení se nepodařilo',
};

export function activationHint(provider, wake, permission) {
  if (provider === 'demo') return 'V ukázce se mikrofon nezapíná.';
  if (permission === 'denied') return 'Prohlížeč nepovolil mikrofon pro rozhovor. Obrazovku můžete dál ovládat dotykem.';
  if (wake?.status === 'listening') return wake.label === 'Hej Emile / Hej Sisi'
    ? '' : 'Místní detektor čeká na své nastavené oslovení.';
  if (wake?.status === 'paused') return 'Po rozhovoru budu zase čekat na oslovení.';
  return 'Rozhovor můžete začít dotykem obličeje.';
}

export function microphoneFailure(error) {
  if (['NotAllowedError', 'SecurityError'].includes(error.name)) return 'Prohlížeč nepovolil mikrofon pro rozhovor. Obrazovku můžete dál ovládat dotykem.';
  if (['NotFoundError', 'DevicesNotFoundError'].includes(error.name)) return 'Mikrofon není připojený. Obrazovku můžete dál ovládat dotykem.';
  if (['NotReadableError', 'TrackStartError', 'AbortError'].includes(error.name)) return 'Mikrofon se teď nepodařilo spustit. Za chvilku to zkuste znovu.';
  return 'Mikrofon teď není dostupný. Za chvilku to zkuste znovu.';
}
export function sceneDocument(html) {
  // Unique-origin iframe, no scripts, forms, network, or parent access.
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; form-action 'none'; base-uri 'none'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:16px;font:20px system-ui;color:#17291f;overflow-wrap:anywhere}*{box-sizing:border-box}img,svg{max-width:100%}</style></head><body>${html}</body></html>`;
}
export function wantsWebHome(text, panelVisible) {
  const phrase = String(text || '').toLocaleLowerCase('cs').replace(/[.,!?]/gu, ' ').trim()
    .replace(/^(?:hej )?(?:emile|sisi)\s+/u,'').trim().replace(/^prosím\s+|\s+prosím$/gu,'').trim().replace(/\s+/gu,' ');
  return (panelVisible && phrase === 'domů') ||
    /^(?:(?:jdi|jděte|přejdi|přejděte) (?:zpět |zpátky )?na (?:hlavní|úvodní|domovskou) (?:stránku|obrazovku)|zavř(?:i|ete) (?:ten |tu )?(?:web|stránku)|(?:zpět|zpátky) (?:domů|k obličeji|na (?:hlavní|úvodní|domovskou) (?:obrazovku|stránku))|(?:vrať|vraťte) (?:mě |se )?(?:zpět |zpátky )?(?:domů|k obličeji|na (?:hlavní|úvodní|domovskou) (?:obrazovku|stránku))|(?:ukaž|ukažte) (?:mi )?(?:zase )?(?:obličej|hlavní obrazovku))$/u.test(phrase);
}
export function safeHTTPS(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; } catch { return ''; }
}
export class OperationGate {
  constructor() { this.version = 0; this.controller = null; }
  begin() { this.cancel(); this.controller = new AbortController(); return { version: this.version, signal: this.controller.signal }; }
  current(version) { return version === this.version; }
  cancel() { this.version++; this.controller?.abort(); this.controller = null; }
}

// With a system mixer, the speaker applies the saved level exactly once.
export const playbackGain = (config) => config?.systemVolume ? 1 : (config?.volume ?? 0.7);

// Sage needs a little more presence on the USB speaker. Leave quiet syllables
// linear and gently round strong peaks below full scale.
export function sageSample(input) {
  const level = Math.abs(input) * 10 ** (4 / 20);
  const knee = 0.78;
  return Math.sign(input) * (level <= knee ? level : knee + 0.2 * Math.tanh((level - knee) / 0.2));
}

export function sagePlayback(context, source) {
  const shaper = context.createWaveShaper();
  shaper.curve = Float32Array.from({length: 4097}, (_, i) => sageSample(i / 2048 - 1));
  shaper.oversample = '2x';
  const output = context.createMediaStreamDestination();
  source.connect(shaper);
  shaper.connect(output);
  return output.stream;
}

// A disabled WebRTC audio track sends silence. Keep the connection, discard room audio.
export class ReplyMicrophone {
  constructor(stream, onReady) {
    this.tracks = stream.getAudioTracks();
    this.onReady = onReady;
    this.responses = new Map();
    this.muted = false;
    this.awaitReply(); // Silence from the first RTP packet, including the greeting.
  }
  apply() {
    const enabled = !this.muted && !this.waiting && !this.responses.size && !this.localGreeting && !this.tail && !this.closed;
    for (const track of this.tracks) track.enabled = enabled;
  }
  setMuted(value) { this.muted = value; this.apply(); }
  awaitReply() {
    clearTimeout(this.tail);
    this.tail = null;
    this.waiting = true;
    this.apply();
  }
  responseCreated(id) {
    this.waiting = false;
    this.responses.set(id, { done: false, playing: false, drained: false });
    this.apply();
  }
  playbackStarted(id) {
    const response = this.responses.get(id);
    if (response) response.playing = true;
    this.apply();
  }
  playbackEnded(id) {
    const response = this.responses.get(id);
    if (!response) return;
    response.drained = true;
    response.playing = false;
    if (response.done) this.release(id);
  }
  responseDone(response) {
    const turn = this.responses.get(response.id);
    if (!turn) return;
    turn.done = true;
    const hasAudio = response.status === 'completed' && response.output?.some(item =>
      item.content?.some(part => part.type === 'output_audio' || part.type === 'audio'));
    // Generation can finish while several seconds of speech are still queued.
    if (turn.drained || (!turn.playing && !hasAudio)) this.release(response.id);
  }
  startLocalGreeting() {
    this.localGreeting = true;
    this.waiting = false;
    this.apply();
  }
  endLocalGreeting() {
    this.localGreeting = false;
    this.resumeAfterEcho();
  }
  whenPlaybackEnds(id) {
    const turn = this.responses.get(id);
    if (turn) return turn.finished ??= new Promise(resolve => { turn.resolve = resolve; });
  }
  release(id) {
    this.responses.get(id)?.resolve?.();
    this.responses.delete(id);
    this.resumeAfterEcho();
  }
  resumeAfterEcho() {
    if (this.closed || this.waiting || this.responses.size || this.localGreeting) return;
    clearTimeout(this.tail);
    this.tail = setTimeout(() => {
      this.tail = null;
      if (this.closed || this.waiting || this.responses.size || this.localGreeting) return;
      this.apply();
      this.onReady();
    }, 300); // Allow the speaker and room echo to decay.
  }
  close() {
    this.closed = true;
    for (const turn of this.responses.values()) turn.resolve?.();
    this.responses.clear();
    clearTimeout(this.tail);
    this.apply();
  }
}

// Call only a saved contact named in an explicit request. Quoted commands and
// longer requests (such as asking for a callback) stay in the conversation.
export function requestedPhoneContact(text,config={}) { return matchPhoneRequest(text,config.contacts); }

export function callbackAnswer(text = '') {
  const answer = text.toLocaleLowerCase('cs').replace(/[.,!?]/gu, ' ').trim().replace(/\s+/gu,' ');
  if (['ano','ano prosím'].includes(answer)) return true;
  if (['ne','ne díky','ne děkuji','ne děkuju','ne neposílej','zrušit','zruš to','neposílej'].includes(answer)) return false;
  return null;
}
