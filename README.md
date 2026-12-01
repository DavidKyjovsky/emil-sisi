# Emil a Sisi

Český hlasový domácí asistent pro seniory na Raspberry Pi. Uživatel řekne **„Hej Emile“** nebo **„Hej Sisi“**, případně se dotkne obličeje na obrazovce. Rodina zařízení nastavuje a spravuje na dálku.

Emil odpovídá stručněji, Sisi je více zaměřená na lidi. Oba sdílejí paměť a nastavení. Projekt vznikl pro skutečnou domácnost; veřejná verze začíná bez osobních údajů, telefonních čísel, fotografií a API klíčů.

**Stav: veřejná beta.** Běžící původní zařízení bylo zkoušeno v domácnosti. Veřejná varianta má automatické testy a oddělené ověření na Raspberry; úplná instalace na nově nahranou kartu ještě vyžaduje praktické ověření. [Rozsah ověření a známá omezení](docs/VALIDATION.md).

![Ukázka obrazovky v demonstračním režimu bez rodinných dat](docs/assets/home.png)

## Co umí

- Český hlasový rozhovor, dvě osobnosti, nastavitelná hlasitost a stručné odpovědi.
- Paměť rozhovorů, důležitá fakta a osobní profil; vodítka lze číst a upravovat ve správě.
- Vyhledávání na webu a prohlížeč pro čtení stránek a klikání podporovanými nástroji.
- Rodinné zprávy a fotografie přes Telegram. Diktovaný vzkaz se před odesláním zobrazí a čeká na potvrzení.
- Galerie s dotykovým listováním, promítáním a hledáním podle času, popisku nebo automatického vizuálního popisu.
- Kalendář, hlasový zápisník, připomínky a rozvrh léků s potvrzením užití.
- Poslech rozhlasu a audioknih s uloženou pozicí.
- Odchozí i příchozí telefonování přes Odorik. Příchozí hovor lze přijmout slovem „ano“.
- Dlaždice **Zavolat pomoc**: odpočet a postupné volání až třem kontaktům s předem nastavenou zprávou.
- Automatický start po zapnutí, dotykové nastavení Wi-Fi, soukromá vzdálená administrace.

Volání o pomoc vyžaduje fungující napájení, internet a telefonní službu. Není náhradou certifikovaného tísňového zařízení. Potvrzení léku zaznamenává sdělení uživatele, neověřuje skutečné užití. Rozvrh zadává pečující osoba; AI neurčuje dávkování.

## Co připravit

Doporučená sestava: Raspberry Pi 5, **8 GB RAM pro rezervu**, microSD alespoň 32 GB (prakticky 64 GB a více pro média), originální 27W napájecí zdroj, chlazení, přibližně 7″ dotykový displej, USB mikrofon a reproduktor. Velký jazykový model běží v cloudu; 8 GB není podmínkou jeho lokálního běhu. Menší paměťovou variantu v této veřejné verzi zatím nezaručujeme.

Samostatná deska není hotový počítač: ověřte, co prodejce přibalil. MicroSD s operačním systémem, napájení a příslušenství mohou být součástí sady, nebo se pořizují zvlášť. Přípravu karty neopisujeme: použijte [oficiální průvodce Raspberry Pi](https://www.raspberrypi.com/documentation/computers/getting-started.html) a [Raspberry Pi Imager](https://www.raspberrypi.com/documentation/computers/imager.html). Pro tento instalátor vyberte **Raspberry Pi OS Desktop, 64 bit, Trixie (Debian 13)**. Verze Lite nestačí.

[Podrobnosti hardwaru a zapojení](docs/HARDWARE.md) · [Instalace krok za krokem](docs/INSTALL.md)

## Rychlý začátek

Na připraveném Raspberry se přihlaste jako běžný uživatel plochy, připojte internet a v terminálu spusťte:

```bash
sudo apt-get update
sudo apt-get install -y git
git clone https://github.com/DavidKyjovsky/emil-sisi.git
cd emil-sisi
git checkout v0.3.0-beta.1
bash scripts/install-pi.sh
```

Instalátor doplní závislosti, místní české rozpoznávání, službu a automatické spuštění obrazovky. Po dokončení zařízení restartujte. Nic automaticky nevolá ani neposílá do Telegramu. API klíče vyplníte až ve správě.

Na počítači správce otevřete SSH spojení (nahraďte účet a adresu vlastními):

```bash
ssh -N -T -o ExitOnForwardFailure=yes -L 127.0.0.1:4320:127.0.0.1:4317 uzivatel@adresa-raspberry
```

Otevřete **[http://127.0.0.1:4320/sprava](http://127.0.0.1:4320/sprava)** a projděte „První nastavení“. Vzdálená správa je součástí stejné instalace, nepotřebuje další server. Pro spojení z jiné sítě pokračujte [návodem k Tailscale](docs/REMOTE.md).

## Návody

| Potřebuji | Návod |
| --- | --- |
| Vybrat hardware, zapojit obrazovku a zvuk | [Hardware](docs/HARDWARE.md) |
| Nainstalovat systém a vyplnit první nastavení | [Instalace](docs/INSTALL.md) |
| Připojit OpenAI, OpenRouter, Telegram a Odorik | [Externí služby](docs/SERVICES.md) |
| Spravovat zařízení z jiné sítě | [Tailscale a SSH](docs/REMOTE.md) |
| Zálohovat, aktualizovat nebo řešit závadu | [Provoz](docs/OPERATIONS.md) |
| Zjistit, co se kam odesílá | [Soukromí](docs/PRIVACY.md) |
| Přispět do vývoje a spustit testy | [Vývoj](CONTRIBUTING.md) |
| Porozumět ovládání a nástrojům AI | [Aktuální návod předávaný modelu](lib/assistant-guide.md) |

## Jak funguje hlas

Raspberry místně rozpoznává oslovení a omezenou sadu instantních povelů pomocí Vosk. Běžný rozhovor probíhá přes OpenAI Realtime. Textový agent může použít OpenAI nebo OpenRouter. Samotný OpenRouter klíč proto hlasový rozhovor nenahradí.

Při řeči asistenta je jeho vstupní mikrofon umlčen, aby neodpovídal sám sobě. Při poslechu pořadu používejte dotykové zastavení; spolehlivé přerušování hlasem přes zvuk reproduktoru tato beta neslibuje. Telefonní hovor má samostatnou zvukovou cestu.

## Licence

Vlastní zdrojový kód projektu je pod [MIT](LICENSE). Externí knihovny, modely, služby a přehrávaná díla mají vlastní podmínky: [THIRD_PARTY.md](THIRD_PARTY.md). Provoz cloudových modelů a telefonování může být placený; účty a přístupové údaje si zajišťuje každá domácnost sama.
