# Instalace a první nastavení

## Předpoklady

Použijte vyhrazené Raspberry Pi 5 s Raspberry Pi OS **Desktop 64bit Trixie**. Instalátor odmítne jinou architekturu či verzi; pro Bookworm, Lite nebo jinou distribuci je potřeba samostatně upravený postup. Příprava microSD: [Raspberry Pi Imager](https://www.raspberrypi.com/documentation/computers/imager.html).

Přihlaste se běžným uživatelským účtem, který má být automaticky přihlášen na ploše. Nepouštějte celý instalátor jako root. Účet musí mít sudo; instalátor si je vyžádá. Připojte obrazovku a ověřte mikrofon, reproduktor a přístup k internetu. OS ponechte v časové zóně Europe/Prague; kalendář používá tuto zónu i interně.

## Spuštění

```bash
sudo apt-get update
sudo apt-get install -y git
git clone https://github.com/DavidKyjovsky/emil-sisi.git
cd emil-sisi
git checkout v0.3.0-beta.1
bash scripts/install-pi.sh
```

Zůstaňte v terminálu až do zprávy, že služba běží. Stahování modelu a balíků chvíli trvá. Potom restartujte Raspberry. Terminál na SSH se při restartu odpojí.

Instalátor:

- Doplní Chromium, zvukové nástroje, Baresip a Python podle systémových repozitářů.
- Použije vhodný Node s vestavěným SQLite, nebo stáhne ověřený Node 24 LTS pro arm64.
- Nainstaluje uzamčené npm závislosti a český Vosk model se zadaným kontrolním součtem.
- Vytvoří zvukový signál a ticho z vlastního generátoru; nestahuje rodinné nahrávky.
- Instaluje program do `/opt/sisi`, soukromá data jsou v `/var/lib/sisi`.
- Připraví omezeného pomocníka Wi-Fi, službu systemd, automatické přihlášení a kiosk Chromium.
- Při další instalaci nad existujícími daty nejprve vytvoří soukromou zálohu v domovské složce. Nastavení ani databázi nepřepisuje výchozími hodnotami.

Balíky OS se mohou aktualizovat v rámci Trixie. Jde o reprodukovatelný instalační postup s uzamčenými aplikačními závislostmi, nikoli bitově identický obraz SD karty.

## Otevření správy

Na počítači správce použijte SSH tunel. V příkladu nahraďte `uzivatel@adresa-raspberry` svými údaji z Imageru:

```bash
ssh -N -T -o ExitOnForwardFailure=yes -L 127.0.0.1:4320:127.0.0.1:4317 uzivatel@adresa-raspberry
```

Po připojení otevřete [správu](http://127.0.0.1:4320/sprava). Okno terminálu ponechte otevřené. Při prvním spojení ověřte identitu zařízení podle SSH otisku. Návod pro vzdálenou síť, Windows i Mac: [REMOTE.md](REMOTE.md).

Adresa `127.0.0.1` zde znamená počítač, na kterém právě máte prohlížeč. Port 4320 je soukromý tunel do aplikace běžící na Pi na portu 4317. Neměňte jej svévolně; rozlišení správy používá i aplikace. Správa se na domácí obrazovce nezobrazuje.

## První nastavení ve správě

1. V části **Osobnost a připojení** zvolte OpenAI, vložte vlastní API klíč a uložte. Ukázkový režim bez AI neumí skutečný rozhovor. [Účty a modely](SERVICES.md).
2. Vyplňte oslovení v 5. pádě, případně datum narození a stručný profil. Například „Ráda zahradničí, oslovovat Evo, začít vykáním.“ Nejsou předvyplněné žádné rodinné narozeniny.
3. Vyzkoušejte u zařízení „Hej Emile“ i „Hej Sisi“. Po pozdravu počkejte, až přestane mluvit, a položte otázku.
4. Volitelně připojte Telegram a telefonní službu. Telefon má tři kontaktní sloty, vlastní jména i tvar pro povel „zavolej …“. Číslo SIP linky není veřejné telefonní číslo.
5. Vyberte obec pro počasí a naplňte vlastní kalendář. Léky zadejte pouze podle skutečného rozvrhu uživatele, bez odhadování dávkování.
6. Klikněte **Připravit přirozené hlasy**. Vytvoří krátká oznámení přes placené OpenAI API a uloží je lokálně. Po změně jména kontaktu nebo textu pomoci spusťte přípravu znovu; nezměněné nahrávky se použijí z cache. Bez přípravy může krátké oznámení zaznít systémovým českým hlasem.
7. Dokončení označte až po praktickém vyzkoušení. Tlačítko pouze ukládá stav průvodce; nevytváří žádné testovací hovory ani zprávy.

## Před předáním

Ověřte restart bez ručního zásahu, slyšitelnost z obvyklého místa, probuzení obou hlasů, „ano“ i „ne“, diktovaný vzkaz s opravou, galerii, přijetí a zavěšení telefonu. Pokud používáte volání o pomoc, první test proveďte pouze s vlastním číslem a předem domluvenou osobou. Každé vyplněné číslo se skutečně volá.

Zkontrolujte spojení správy z jiné sítě, vytvořte zálohu a domluvte s uživatelem, co se ukládá a kdo smí do správy. Souhrn ověření vydání je v [VALIDATION.md](VALIDATION.md).
