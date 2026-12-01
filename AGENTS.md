# Vývoj domácího asistenta

Rodina požaduje, aby asistent vždy znal skutečné možnosti svého systému.

- Kanonický provozní návod je `lib/assistant-guide.md`. `lib/prompts.mjs` jej načítá do společných instrukcí pro textové modely i Realtime. Zachovej tuto společnou cestu; nestačí upravit jen README nebo jen jednu variantu hlasu.
- Při každé změně nástrojů, dlaždic, ovládání, komunikačních postupů nebo ukládání dat aktualizuj ve stejné změně příslušnou část návodu. Popisuj jen implementované funkce, skutečné parametry, návratové stavy a omezení. Beze změny chování návod uměle nepřepisuj.
- Každý registrovaný nástroj musí být uveden v řádku `**Nástroje:**` v návodu. Test shody má odhalit nové nebo odstraněné nástroje bez aktualizace dokumentace. Ověř také konkrétní změněný uživatelský postup; shoda názvů sama nezaručuje správnost popisu.
- Hlas je hlavní ovládání. Zápisník ukládá osobní poznámky, compose_family_message připravuje hlasem diktovaný vzkaz a send_family_message jej odesílá rodině přes Telegram. Dlaždice Napsat byla nahrazena Zápisníkem; neodkazuj na ni ani na původní klávesnici pro zprávy. Při diktování neposílej pouhé přání začít diktovat ani nehotový koncept. Testuj zprávy s odděleným úložištěm a zachyceným odesíláním, ne skutečným Telegramem.
- Při nasazení přibal i provozní návod. Zachovej soukromé nastavení, klíče a místní data; porovnej zdroje na Pi, zálohuj měněné soubory a ověř start služby, místní probouzení a Telegram.

- Směr projektu: agent má samostatně skládat postupy z obecných nástrojů a řešit i nové úkoly. Dlaždice nejsou hranice schopností. Rozšiřuj skutečné možnosti ovládání Raspberry, nepřidávej jen fráze slibující plnou kontrolu. Zachovej zákaz mazání dat a neuvážených zásahů do systému.
- Diktovaný vzkaz má vždy viditelný koncept, průběžné opravy a zrušení; odeslání vyžaduje další pokyn po zobrazení nezměněného návrhu. Při změnách této cesty ověř oba modelové vstupy i přetrvání konceptu po restartu.

- Vodítka lze spravovat přes /sprava#pokyny. Výchozí osobnosti a společné pokyny jsou v lib/guidance.mjs, vlastní hodnoty se ukládají v konfiguraci na Pi. Nasazení nesmí přepsat uživatelovy uložené úpravy.
- Naučená fakta v lib/knowledge.mjs se opírají o skutečný aktuální výrok uživatelky, nikoli odpovědi modelu či obsah webu. Oba asistenti sdílejí opravy a stav otevřených témat. Navazování je pouze po oslovení uživatelkou, nejvýše jedno nové téma za 24 hodin, bez opakování vyřešených či odmítnutých témat.

- Nastavení a interní vodítka patří pouze do vzdálené správy. Nevracej odkaz Nastavení na domácí obrazovku. V produkci udržuj oddělené tokeny a přístup pro host správy 127.0.0.1:4320; nezpřístupňuj texty vodítek v zaváděcích datech ani aktualizacích kiosku. Diagnostika /api/status z SSH musí použít hlavičku Host: 127.0.0.1:4320 už pro /api/bootstrap.

- Výjimkou je samostatný dotykový dialog Wi-Fi, který musí fungovat i bez internetu. Hesla neposílej modelu, do historie, logů ani argumentů procesu. Pomocník Wi-Fi je rootem vlastněný soubor mimo zapisovatelný adresář aplikace; zachovej jeho omezené operace a obnovení původního spojení při chybě. Skutečné přepnutí na jinou síť netestuj bez potřeby, zatímco ladíš vzdáleně: chování při chybě testuj s oddělenými profily a zachycenými příkazy.
- Běžné probuzení při otevřeném obsahu nebo dialogu má pro oba hlasy jen „Ano?“. Kontext zjišťuje místní obrazovka; pouhý serverový stav webu nepokrývá zápisník, knihy a ostatní dialogy.
