# Vývoj a příspěvky

Základ je malá aplikace Node.js bez sestavování frontendu. Server a integrace jsou v `server.mjs` a `lib/`, obrazovka i správa v `public/`, systémová instalace v `scripts/` a `config/`.

## Lokální spuštění

Potřebujete Node s vestavěným SQLite (minimálně 22.13, vydání se ověřuje s Node 24), npm a Python 3 pro generování dvou PCM souborů.

```bash
npm ci --ignore-scripts
npm run prepare:assets
npm test
npm run audit:public
npm run dev
```

Otevřete http://127.0.0.1:4317. Vývojový režim zpřístupňuje správu na stejném loopback hostu; není totožný s nasazenou oddělenou správou. Při vývoji nepoužívejte produkční databázi nebo klíče. Výchozí prázdná instalace je v ukázkovém režimu. Při potřebě browseru nastavte `BROWSER_EXECUTABLE` na Chromium, nebo do vývojového prostředí nainstalujte browser Playwrightu.

Na Macu/Windows nebudou bez Pi fungovat lokální Vosk/PipeWire, Wi-Fi pomocník a SIP transport. Automatické testy mají tyto služby zachycené a nikomu skutečně nevolají. Nové testy musí zachovat tuto vlastnost.

Na Raspberry navíc spusťte `python3 test/wifi-helper.test.py` (offline validace Wi-Fi, bez přepínání sítě). Izolovaný test obrazovky spustí `BROWSER_EXECUTABLE=/usr/bin/chromium node scripts/check-ui.mjs`; používá dočasnou databázi, zakázané externí požadavky a nezapíná telefonní transport.

## Pravidla změn

Přečtěte [AGENTS.md](AGENTS.md). Při změně nástrojů či ovládání upravte zároveň [návod předávaný AI](lib/assistant-guide.md); textový i hlasový model jej musí dostat. Reálné výsledky nástrojů mají přednost před slibem modelu. Souhlas musí být nová a jednoznačná odpověď k aktuální akci. Vzkaz, smazání poznámky a potvrzení léku mají rozdílné postupy.

Veřejné testy obsahují smyšlené údaje. Nepřidávejte sem data domácnosti ani kopie produkčního SQLite. Vnitřní ID kontaktů `david`, `honza`, `third` zůstávají kvůli kompatibilitě úložiště; skutečná jména jsou nastavovaná přes `contacts`.

Testy běží přes `node --test`. CI ověřuje kód na Linuxu, syntax pomocných skriptů, syntetické zvukové soubory a základní audit veřejných souborů. Fyzickou srozumitelnost mikrofonu a obousměrný telefon je potřeba ověřit na hardware; samotné CI je nenahrazuje.

## Vydání

Používejte čistý git stav. Zkontrolujte `npm test` a `npm run audit:public`, aktualizujte `docs/VALIDATION.md`, `CHANGELOG.md` a verzi balíčku. Skript `scripts/package-release.sh` vytvoří zdrojový archiv z aktuálního commitu a SHA-256 součet. Soukromé datové adresáře ani pracovní změny se do něj nedostanou.

Hlášení chyb a návrhy patří do [Issues](https://github.com/DavidKyjovsky/emil-sisi/issues). Neposílejte hesla ani soukromé diagnostické výpisy. Příspěvek má popsat konkrétní změnu chování a způsob ověření.
