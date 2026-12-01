# Soukromí a datové cesty

Uživatel má vědět, že mluví s AI, co se ukládá a kdo vidí správu. Projekt je určen pro vlastní domácnost a soukromě spravované zařízení, ne pro veřejnou internetovou službu s více zákazníky.

| Funkce | Kam jde obsah |
| --- | --- |
| Pohotovostní oslovení a instantní povely | Místní Vosk na Raspberry; běžný pohotovostní zvuk se neukládá jako nahrávka ani neposílá modelu |
| Aktivní hlasový rozhovor | OpenAI Realtime; instrukce, potřebný kontext a zvuk po probuzení |
| Textový agent | Zvolený poskytovatel OpenAI nebo OpenRouter; pokyny, kontext a dotazy |
| Vyhledávání | Veřejný dotaz přes službu vyhledávání v OpenAI; soukromé údaje do něj nemají patřit |
| Popisy galerie | Fotografie do OpenAI pro odhad obsahu; samostatný požadavek bez rodinného profilu a historie, s `store:false` |
| Telegram | Text a fotografie přes vlastní spárovaný bot; příchozí zpráva se pro přirozené přečtení předá OpenAI |
| Telefonování | SIP a hlasová cesta přes Odorik; kontaktní čísla zůstávají v soukromé konfiguraci zařízení |
| Vzdálená správa | Soukromá síť Tailscale a šifrovaný SSH tunel; poskytovatel Tailscale má vlastní provozní metadata |
| Počasí a média | Zvolená obec a požadavky na obsah příslušným poskytovatelům |

`store:false` není univerzální slib nulové retence u poskytovatele. Aktuální pravidla zpracování a uchování dat kontrolujte v podmínkách příslušné služby.

Databáze uchovává osobní profil, historii, kontakty, kalendář, poznámky, sdělení o užití léků a klíče. Přístupová oprávnění jsou omezená na uživatele služby, ale databáze **není šifrovaná na disku**. Záloha je stejně citlivá. Získání karty či přístupu k účtu OS může zpřístupnit její obsah.

V administraci lze vypnout paměť a automatické popisy fotek, upravit fakta a zapomenout historii. Kalendář, léky a zápisník jsou oddělené: vypnutí nebo smazání historie je nesmaže. Odstranění údajů z Pi automaticky neodvolává obsah již odeslaný Telegramu, telefonnímu operátorovi nebo AI poskytovateli.

Správa je oddělená od kiosku a dostupná přes loopback a SSH. Hostitel a token jsou součástí tohoto místního modelu přístupu; nejsou náhradou přihlašovacího systému pro veřejný server. Nevystavujte port aplikace internetu.

## Hlášení problému

Do veřejného issue vložte verzi programu, typ zařízení, kroky k reprodukci a očištěnou chybu. Nepřikládejte databázi, klíče, rodinné fotografie, telefonní čísla, plné přepisy rozhovorů ani kompletní zálohu. Pokud omylem unikl klíč, nejprve jej odvolejte u poskytovatele.
