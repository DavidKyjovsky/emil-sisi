# Hardware a zapojení

## Doporučená sestava

| Součást | Výběr pro tento projekt |
| --- | --- |
| Počítač | Raspberry Pi 5; doporučení 8 GB RAM dává rezervu pro Chromium, rozpoznávání a aplikaci |
| Úložiště | Kvalitní microSD 64 GB nebo větší; 32 GB pro malou galerii, poslech zabírá další prostor |
| Systém | Raspberry Pi OS Desktop 64bit, Trixie / Debian 13, labwc a PipeWire |
| Zdroj Pi | Oficiální Raspberry Pi 27W USB-C (profil 5,1 V / 5 A) |
| Chlazení | Aktivní chladič a větraná krabička; neuzavřít vstup ani výstup vzduchu |
| Obrazovka | Přibližně 7″, HDMI obraz + USB dotyk; ověřené rozhraní zahrnuje MPI7006 / 7 inch LCD (H) |
| Mikrofon | USB, např. ReSpeaker XVF3800 s USB firmwarem; zvolený jako skutečný vstup |
| Reproduktor | USB reproduktor; výkonnější lištu napájet samostatně podle jejího návodu |
| Kabely | Micro-HDMI → HDMI podle monitoru, skutečný datový USB kabel k mikrofonu a dotyku |
| Pro přípravu | Počítač se čtečkou microSD, dočasně klávesnice/myš, internet |

Podmínky napájení a dostupné varianty ověřte u výrobce: [Raspberry Pi 5](https://www.raspberrypi.com/products/raspberry-pi-5/), [27W zdroj](https://www.raspberrypi.com/products/27w-power-supply/). Velké číslo wattů na běžném nabíjecím adaptéru nezaručuje potřebný výkon při napětí, které používá Pi.

## Co přijde z obchodu

Prodává se samostatná deska i různé sady. Před nákupem porovnejte obsah konkrétního balení s tabulkou. U sady může být karta s předinstalovaným systémem; zkontrolujte ale 64bitovou variantu Desktop a verzi Trixie.

Karta musí obsahovat OS ještě před prvním běžným spuštěním. Postup nahrání přes Imager je v [oficiálním návodu](https://www.raspberrypi.com/documentation/computers/getting-started.html). V Imageru nastavte vlastní jméno zařízení, uživatele, síť a SSH; neexistuje zde společné projektové heslo. Tuto část návodu záměrně neduplikujeme.

## Zapojení

1. Vložte připravenou microSD do vypnutého Pi; připevněte chlazení podle výrobce.
2. Obraz připojte z micro-HDMI Pi do HDMI monitoru. USB označené „Touch“ propojte datovým kabelem s Pi.
3. Monitor napájejte podle jeho dokumentace. Nepřipojujte naslepo jeho svorky +/− do GPIO Raspberry. Pozor na zpětné napájení přes USB u kombinací nezávislých zdrojů.
4. Připojte mikrofon datovým USB kabelem. Svítící LED samy nepotvrzují přenos dat.
5. Připojte reproduktor a vlastní napájení, pokud je vyžaduje. Základní konfigurace počítá s USB zvukem; jack ReSpeakeru je další konfigurace, ne automaticky ověřená varianta.
6. Připojte oficiální zdroj do napájecího USB-C Pi. Potom ověřte obraz, dotyk a internet.

Před instalací ověřte systémovým nastavením zvuku skutečný mikrofon a výstup. Vstup nesmí být „Monitor“ zvukového výstupu: to by asistent poslouchal reproduktor místo člověka. Mikrofon umístěte dál od reproduktoru, ventilátoru a odrazivé stěny.

Pokud obraz černá, USB zařízení mizí nebo systém hlásí nízké napětí, nejprve řešte zdroj a kabely. V domácím prototypu byly tyto příznaky spojené s napájením periferií; není to důkaz příčiny každého výpadku. [Diagnostika](OPERATIONS.md).

## Krabička

Toto vydání obsahuje software a popis zapojení. Finální mechanické podklady pro konkrétní krabičku zde zatím nejsou. Při vlastním návrhu zachovejte chlazení, přístup ke kartě a konektorům a neuzavírejte mikrofony. Neprezentujeme univerzální STL, které by bez ověření pasovalo na všechny displeje.
