# Součásti třetích stran

MIT licence tohoto repozitáře se týká vlastního kódu. Nepřevádí licence knihoven, modelů, systémových balíků ani práva k přehrávanému obsahu.

| Součást | Použití a podmínky |
| --- | --- |
| [Node.js](https://github.com/nodejs/node/blob/main/LICENSE) | Runtime, vlastní licence MIT a seznam licencí přibalených součástí |
| [Playwright](https://github.com/microsoft/playwright/blob/main/LICENSE) | Ovládání browseru, Apache-2.0; verze v package-lock.json |
| [Chromium](https://www.chromium.org/developers/how-tos/get-the-code/) | Systémový prohlížeč, více licencí; viz `chrome://credits` a Debian copyright |
| [Vosk API](https://github.com/alphacep/vosk-api/blob/master/COPYING) | Místní rozpoznávání, Apache-2.0 |
| [vosk-model-small-cs-0.4-rhasspy](https://alphacephei.com/vosk/models) | Český model Rhasspy, katalog Vosk uvádí MIT; stahuje se samostatně z připnutého [zrcadla Rhasspy](https://huggingface.co/rhasspy/vosk-models) |
| [Baresip](https://github.com/baresip/baresip) | SIP telefonování, BSD licence; konkrétní systémový balík a moduly mají vlastní copyright |
| [eSpeak NG](https://github.com/espeak-ng/espeak-ng/blob/master/COPYING) | Nouzová místní syntéza českého hlasu, GPL-3.0-or-later; samostatný systémový program |
| [FFmpeg](https://ffmpeg.org/legal.html) | Převod zvuku, LGPL/GPL podle sestavení; zde systémový balík |
| PipeWire, WirePlumber, ALSA, NetworkManager, Python a další | Balíky distribuce; licence najdete v `/usr/share/doc/<balík>/copyright` |
| OpenAI, OpenRouter, ElevenLabs, Telegram, Odorik, Tailscale | Externí služby; vlastní smluvní podmínky, účty a případné ceny |

Python závislosti Vosk jsou připnuté v `scripts/wake-requirements.txt`. Instalují se přímo od PyPI do odděleného prostředí; jejich licence jsou v metadatech distribucí. Systémové balíky se nepřibalují do repozitáře ani vydávaného zdrojového archivu.

Syntetický jednobarevný JPEG v testech vytvořil projekt výhradně pro testování. Zvukový signál a ticho vytváří `scripts/generate-assets.py` matematicky. Neobsahují rodinné nebo převzaté nahrávky. Přirozená oznámení vzniknou až na zařízení s jeho vlastním účtem OpenAI a zvolenými kontakty.

Audioknihy, podcasty, fotografie a webové stránky nejsou součástí udělené licence projektu. Jejich dostupnost zdarma sama o sobě neuděluje právo na další veřejné šíření. Před publikací odvozeného balíčku do něj nepřidávejte vlastní soukromou galerii, stažené nahrávky ani hlasové cache.
