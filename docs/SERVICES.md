# Externí služby

Každá domácnost používá vlastní účty a klíče. Vkládají se do soukromé správy, nikdy do GitHubu, veřejného hlášení chyby ani fotografie obrazovky. Při předání zařízení jinému člověku vytvořte nové účty/klíče a odstraňte stará data.

## OpenAI: rozhovor, hlas, popisy fotek a vyhledávání

1. Přihlaste se do [OpenAI Platform](https://platform.openai.com/).
2. V příslušném API projektu nastavte fakturaci/kredit a sledujte spotřebu. Dostupnost prostředků ověřujte v API účtu; samotné přihlášení do ChatGPT neověřuje, že API požadavky této aplikace poběží.
3. Vytvořte klíč na [API keys](https://platform.openai.com/api-keys). Pokud omezujete oprávnění, aplikace používá Responses API a Realtime; omezení musí odpovídat používaným funkcím.
4. Ve správě asistenta vložte klíč do pole **OpenAI API klíč**, zvolte textového poskytovatele OpenAI a uložte. Vložená hodnota po uložení zmizí z formuláře, zůstane informace, že je klíč uložený.
5. Ponechte výchozí textový model `gpt-6.1-sol` a hlasový `gpt-realtime-2.1`, nebo zvolte dostupné kompatibilní modely. Názvy se mohou v čase měnit; skutečná dostupnost a limity závisí na API účtu.
6. U Raspberry zahajte rozhovor. Při neúspěchu rozlište nedostupný model, chybějící kredit, připojení a zvukové zařízení.

**Textový a hlasový model jsou dvě různé cesty.** Změna textového modelu nezmění model živého rozhovoru. OpenAI klíč využívají také popisy galerie, vyhledávání a hlasové předčítání. Paměť a návod se předávají oběma cestám. Pro běžný hlas zůstávají Emil/Ash a Sisi/Sage.

Přirozená krátká oznámení připravte v průvodci až po zadání kontaktů. Jsou uložená v zařízení, takže běžné zvonění nepotřebuje znovu syntetizovat tutéž větu. Delší rozhovory, čtení nových zpráv a další AI úlohy používají síť a mohou být účtované.

Dokumentace: [Realtime](https://developers.openai.com/api/docs/guides/realtime), [modely](https://developers.openai.com/api/docs/models), [aktuální ceny](https://openai.com/api/pricing/). Neuvádíme pevnou měsíční cenu; nejvíce ji ovlivní délka hlasových rozhovorů a zvolený model. Cenové limity a upozornění kontrolujte přímo u poskytovatele.

## OpenRouter: volitelný textový agent

Vytvořte účet a klíč podle [dokumentace OpenRouter](https://openrouter.ai/docs/api_reference/authentication). Klíč vložte do správy, poskytovatele nastavte na OpenRouter a zadejte přesné ID modelu z jeho nabídky. Model musí podporovat volání nástrojů.

OpenRouter je alternativou pro textovou část; **nenahrazuje OpenAI Realtime**. Pro dosavadní živý hlas, popisy fotografií a některé další funkce ponechte OpenAI klíč. Přepnutí poskytovatele samo o sobě nemění již probíhající rozhovor. Nové nastavení zkoušejte v nové seanci.

## Telegram: rodinné vzkazy a fotografie

1. V Telegramu otevřete oficiálního [@BotFather](https://t.me/BotFather), použijte `/newbot` a zvolte vlastní název a uživatelské jméno bota.
2. Získaný token vložte ve správě do **Rodinný Telegram → Připojit bota**.
3. Klikněte **Spárovat můj Telegram**, otevřete nabídnutý odkaz a v soukromém chatu stiskněte Start. Spárování potvrďte podle stavu ve správě.
4. Pošlete krátký zkušební text. Asistent rodinné zprávy předává v určené denní době; `/rano Text zprávy` je pro nejbližší následující osmou hodinu.
5. Fotografii posílejte jako **fotku**, nikoli obecný soubor. Popisek je volitelný. Fotka se lokálně uloží a může spustit promítání, až to aktuální činnost dovolí.

Bot obsluhuje jeden spárovaný soukromý chat; cizí zprávy nepřijímá. Aplikace se na Telegram dotazuje odchozím spojením, nepotřebuje veřejný webhook ani otevřený port routeru. Diktovaný vzkaz se zobrazí jako koncept; jeho odeslání vyžaduje další souhlas. Stav „odesláno“ není potvrzení přečtení.

Odpojení a zapomenutí tokenu je ve správě. Únik tokenu řešte jeho odvoláním u BotFather. [Oficiální úvod k botům](https://core.telegram.org/bots/tutorial), [Bot API](https://core.telegram.org/bots/api).

## Odorik: skutečné telefonování

1. Založte účet u [Odoriku](https://www.odorik.cz/), doplňte kredit a připravte SIP linku.
2. Pro toto zapojení pořiďte a na linku nasměrujte **vlastní veřejné telefonní číslo**. Na ně bude rodina volat. V původním ověřování domácnosti vyřešilo přidělení veřejného čísla odmítání odchozích hovorů na český mobil kódem 403. Aktuální podmínky čísla a volání ověřte u operátora.
3. V nastavení konkrétní linky povolte SIP. Zapište si **šestimístné číslo SIP linky a její SIP heslo**. Nejde o přihlašovací heslo webového účtu ani o veřejné číslo.
4. Ve správě asistenta otevřete **Telefonování přes Odorik**. Vyplňte linku, SIP heslo a alespoň první kontakt. Další dva telefony jsou volitelné. Čísla uvádějte v mezinárodním tvaru.
5. Každému kontaktu dejte jméno a hlasový tvar, např. `Petr` / `Petrovi`, `Dcera` / `dceři`. Během rozhovoru pak řekněte „Zavolej Petrovi“. Obecný tvar „zavolej prvnímu kontaktu“ funguje bez vlastních jmen.
6. Nastavte krátkou zprávu pro volání o pomoc, například „Váš blízký volá o pomoc. Prosím, ozvěte se.“ Ve **Prvním nastavení** připravte přirozené hlasy.
7. Ověřte běžný odchozí hovor, řeč oběma směry a zavěšení. Potom zavolejte z uloženého mobilu na veřejné číslo a u Pi řekněte po oznámení „ano“. Samotná registrace SIP neprokazuje obousměrný zvuk.

Aplikace používá Baresip a server Odoriku. Routerové přesměrování portů běžně nenastavujte. Při 403 zkontrolujte kredit, veřejné číslo, správnou linku a případná omezení u operátora. Podpoře můžete poslat čas pokusu a chybový kód, nikdy SIP heslo. Při jednostranném zvuku nejprve ověřte mikrofon/výstup a potom síťové nastavení.

**Zavolat pomoc** volá postupně na všechna vyplněná různá čísla, po pětisekundovém odpočtu. Do hovoru přehrává nastavenou nahrávku, nikoli pokojový mikrofon. Neúspěšný pokus jednou opakuje. Může odpovědět i hlasová schránka; přehrání zprávy nedokazuje, že ji člověk slyšel. Žádné tísňové číslo není předvyplněné ani automaticky přidávané.

Odkazy: [vlastní geografická a nomadická čísla](https://www.odorik.cz/w/geograficka_a_nomadicka_telefonni_cisla), [časté dotazy a SIP](https://www.odorik.cz/w/casto-pokladane-dotazy), [TLS/SRTP](https://www.odorik.cz/w/srtp).

## Počasí, rozhlas a knihy

Místo pro počasí vyberte vyhledáním obce ve správě; výchozí Praha je pouze výchozí nastavení. Kalendář pracuje v Europe/Prague. Poslech používá dostupné zdroje rozhlasu a katalog knih; některý obsah se může změnit, vypršet nebo být územně omezený. Pamatuje se pozice přehrávání. Repozitář neobsahuje přibalené audioknihy ani rozhlasové nahrávky.

## ElevenLabs

Ve správě je experimentální porovnání několika hlasů ElevenLabs. Je to přehrání ukázky, nikoli hotová náhrada živého hlasového rozhovoru. Dostupnost hlasů závisí na knihovně a účtu poskytovatele. Pro běžnou instalaci není ElevenLabs potřeba.
