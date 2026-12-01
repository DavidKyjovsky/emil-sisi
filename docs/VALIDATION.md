# Ověření veřejné bety

Stav k 1. prosinci 2026, verze 0.3.0-beta.1.

## Provedené kontroly

- **147 automatických testů prošlo** v oddělené pracovní kopii na Raspberry Pi 5, Raspberry Pi OS / Debian 13 Trixie arm64, Node 22.22.0.
- Pokrývají hlasová potvrzení a odmítnutí, diktované zprávy, smazání poznámek, připomínky, kalendář, galerii, místní data po restartu úložiště, oddělení administrace, telefonní stavový automat a nezopakování odeslání po nejistém výsledku.
- Nové testy ověřují prázdnou domácnost, vlastní jména kontaktů, průvodce, oprávnění k placené syntéze, cache nahrávek a kompletní opakování vlastní zprávy pomoci třikrát. Časovač telefonu se řídí délkou vytvořeného zvuku.
- Samostatný headless Chromium na Pi otevřel novou administraci, uložil tři smyšlené kontakty a zprávu pomoci, obnovil stránku a ověřil zachování hodnot i prázdné pole hesla. Potom zkontroloval osm dlaždic na obrazovce 1024 × 600. Bez JavaScriptových výjimek.
- Reálné místní eSpeak NG a FFmpeg připravily WAV pozdrav a nahrávku pomoci v odděleném datovém adresáři. Zvuk nebyl přehráván uživateli a žádný telefonát se neuskutečnil.
- Čtyři dodatečné Python testy pomocníka Wi-Fi prošly na Pi, včetně offline validace profilu přes NetworkManager; živé přepnutí sítě se neprovádělo.
- `install-pi.sh --check` prošel na uvedeném systému. Syntax shellových a Python skriptů byla ověřena.
- Instalace npm závislostí z lockfile proběhla; npm audit nehlásil známé zranitelnosti. Veřejné soubory prošly základním automatickým skenem klíčů/citlivých cest a samostatnou kontrolou textů a médií.

Průběžné výsledky celého balíčku na Node 24 najdete v [GitHub Actions](https://github.com/DavidKyjovsky/emil-sisi/actions).

## Co tyto kontroly nenahrazují

**Úplná instalace veřejného balíčku od prázdné microSD nebyla dosud fyzicky provedena.** Běžící domácí zařízení při přípravě veřejné verze nebylo přeinstalováno ani přepnuto na tuto větev. Kontrola `--check` ověřuje předpoklady existujícího systému, nikoliv celý instalační proces nebo restart čisté karty.

Původní domácí varianta byla prakticky zkoušena včetně obousměrného volání a Telegramu. Nové účty, vlastní nahrávky a kontakty musí každá instalace zkoušet znovu. Automatické testy zachycují komunikaci; neprokazují aktuální dostupnost API modelu, kredit účtu ani chování každého routeru či USB zařízení.

## Otevřené praktické ověření

1. Nová karta, doporučený OS, instalace podle README bez dalších ručních zásahů.
2. Restart a obnovení obrazovky, mikrofonu, správy, uložených klíčů a médií.
3. Rozpoznávání oslovení a „ano/ne“ z místa, kde uživatel obvykle sedí. Vlastní jména kontaktů během rozhovoru; místní pevné povely mimo něj.
4. OpenAI účet, oba hlasy, správné a srozumitelné předčítání vlastních jmen.
5. Odchozí i příchozí Odorik, obousměrný zvuk, zrušení, vlastní zpráva pomoci. Výhradně s předem domluvenými kontakty.
6. Připojení nové Wi-Fi, Tailscale z jiné sítě a obnova ze soukromé zálohy na náhradní kartě.

Do splnění těchto bodů je vydání označené jako beta. Nepředpokládejte, že fungování jedné sestavy dokazuje fungování libovolného mikrofonu nebo napájecího zdroje.
