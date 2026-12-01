export const elevenVoices = [
  {
    "id": "vJgbDlz9CHkac60MKS9e",
    "label": "Martin · klidný a vřelý"
  },
  {
    "id": "OVcqkf93Kar3iP6mnEkA",
    "label": "Mirek · pomalejší vypravěč"
  },
  {
    "id": "A4QaWrc6j9wnj1l191pm",
    "label": "Jiří · hlubší, lehce chraplavý"
  }
];

export const sampleText = 'Dobrý den, tady Sisi. Co říkáte na šálek čaje? Můžu vám k němu přečíst krátký příběh.';
const model = 'eleven_flash_v2_5';

export function createElevenSampler(store, fetcher) {
  const pending = new Map();
  const cacheId = id => JSON.stringify([id, model, sampleText]);
  const read = store.db.prepare('SELECT mp3 FROM voice_samples WHERE id = ?');
  const save = store.db.prepare('INSERT OR REPLACE INTO voice_samples (id, mp3) VALUES (?, ?)');

  async function generate(id) {
    if (!store.secrets.elevenlabs) throw new Error('Pro tuto větu vložte do správy API klíč ElevenLabs.');
    const response = await fetcher('https://api.elevenlabs.io/v1/text-to-speech/' + id + '?output_format=mp3_44100_128', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'xi-api-key': store.secrets.elevenlabs, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: sampleText, model_id: model, language_code: 'cs' }),
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      const code = detail.detail?.status;
      if (code === 'quota_exceeded' || response.status === 402) throw new Error('Na účtu ElevenLabs chybí kredit pro vytvoření ukázky.');
      if (response.status === 401 || response.status === 403 || response.status === 404) {
        throw new Error('ElevenLabs odmítlo požadavek. Zkontrolujte klíč, oprávnění Text to Speech a dostupnost hlasu ve své knihovně.');
      }
      throw new Error('ElevenLabs nyní nemůže ukázku vytvořit (HTTP ' + response.status + ').');
    }
    if (!response.headers.get('content-type')?.startsWith('audio/')) throw new Error('ElevenLabs nevrátilo zvuk.');
    const mp3 = Buffer.from(await response.arrayBuffer());
    if (mp3.length < 3 || mp3.length > 2_000_000 || !(mp3.subarray(0, 3).toString() === 'ID3' || (mp3[0] === 255 && (mp3[1] & 224) === 224))) {
      throw new Error('Zvuková ukázka není platná.');
    }
    save.run(cacheId(id), mp3);
    return mp3;
  }

  return {
    catalogue() {
      return { text: sampleText, voices: elevenVoices.map(voice => ({ ...voice,
        cached: Boolean(store.db.prepare('SELECT 1 FROM voice_samples WHERE id = ?').get(cacheId(voice.id))),
      })) };
    },
    async play(id) {
      if (!elevenVoices.some(voice => voice.id === id)) throw new Error('Vyberte hlas z nabídky ElevenLabs.');
      const cached = read.get(cacheId(id));
      if (cached) return Buffer.from(cached.mp3);
      if (!pending.has(id)) pending.set(id, generate(id).finally(() => pending.delete(id)));
      return pending.get(id);
    },
  };
}
