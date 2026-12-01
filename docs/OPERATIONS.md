# Provoz, aktualizace a záloha

## Kde jsou soubory

| Umístění | Obsah |
| --- | --- |
| `/opt/sisi` | Program, veřejná obrazovka, administrace, pomocné skripty |
| `/var/lib/sisi` | Soukromá SQLite databáze, historie, klíče, galerie, nahrávky a lokálně stažený obsah |
| `/etc/sisi` | Systémové nastavení a cesty k místnímu hlasovému modelu |
| `~/.local/share/sisi-hlas` | Český model Vosk a jeho Python prostředí |
| `~/.config/labwc/autostart` | Spuštění obrazovky po přihlášení |
| `/etc/systemd/system/sisi.service` | Automatické spuštění a obnova služby |

Název služby `sisi` je společný oběma hlasům. Jeho změna není potřeba, když používáte Emila.

## Běžná kontrola

Na Pi nebo přes SSH:

```bash
systemctl is-active sisi.service
curl --fail http://127.0.0.1:4317/api/health
journalctl -u sisi.service -n 40 --no-pager
wpctl status
vcgencmd get_throttled
```

Služba má být aktivní, health má vrátit `service: sisi`. Pro `wpctl` se přihlaste jako uživatel plochy. U zvuku se musí objevit skutečný vstup mikrofonu, nikoli monitor reproduktoru. `get_throttled` ukazuje i historické stavy od posledního startu; nenulový výsledek je důvod zkontrolovat význam bitů v dokumentaci Raspberry Pi, ne automatická diagnóza vadného zdroje.

Logy a výpis zvuku mohou obsahovat soukromé údaje o zařízení nebo komunikaci. Před sdílením je zkontrolujte. Nikdy nezveřejňujte databázi ani obsah `/etc/sisi/settings.env`.

Po změně hardware zkontrolujte systémový výchozí vstup a výstup. Při výpadku USB mikrofonu nenechávejte systém používat zvukový monitor jako náhradu. Při nízkém napětí nejprve opravte napájení. [Hardware](HARDWARE.md).

## Soukromá záloha

Zálohujte před aktualizací a po důležité změně nastavení. Na Pi, ve staženém repozitáři:

```bash
bash scripts/backup-pi.sh "$HOME/emil-sisi-backup-$(date +%Y%m%d-%H%M%S).tar.gz"
```

Skript krátce zastaví službu, aby byla databáze i přidružené soubory konzistentní, a obnoví ji, pokud předtím běžela. Záloha obsahuje **přístupové údaje a rodinný obsah**. Není šifrovaná; má soukromá souborová oprávnění. Přeneste ji šifrovaným SSH/SCP do svého chráněného úložiště, nikoli do veřejného repozitáře. U větší galerie nebo knih může být archiv velký.

Příklad přenosu z počítače správce (upravte cestu a jméno):

```bash
scp uzivatel@adresa-raspberry:emil-sisi-backup-DATUM.tar.gz .
```

Záloha neobsahuje přihlašovací účet OS, SSH klíče správce ani identitu Tailscale. Při nové kartě je připravte zvlášť. Neukládejte jedinou kopii zálohy na stejnou microSD jako zařízení.

## Obnova

Nejprve nainstalujte stejnou verzi programu na připravený OS. Použijte pouze vlastní důvěryhodnou zálohu. Archiv nejprve prohlédněte příkazem `tar -tzf cesta-k-zaloze.tar.gz`; očekávané kořeny jsou `var/lib/sisi` a `etc/sisi`.

Při obnově na vyhrazeném Pi:

1. Zálohujte případná současná data. Ukončete rozhovor nebo poslech.
2. Zastavte službu: `sudo systemctl stop sisi.service`.
3. Přejmenujte současnou složku `/var/lib/sisi` na nové záložní jméno, které ještě neexistuje. Nemíchejte staré soubory s obnovenými.
4. Z vlastního archivu rozbalte jen `var/lib/sisi`: `sudo tar -xzf cesta-k-zaloze.tar.gz -C / var/lib/sisi`.
5. Nastavte vlastníka `/var/lib/sisi` rekurzivně na uživatele plochy, pod kterým běží služba. Jeho jméno zjistíte `systemctl show -p User --value sisi.service`. Adresář musí zůstat soukromý (režim 700).
6. `/etc/sisi` neobnovujte naslepo: může obsahovat cesty ke starému uživateli nebo původnímu audio nastavení. Výchozí nový instalátor už vytvořil správné cesty. Vlastní servisní volby přeneste jednotlivě.
7. Spusťte `sudo systemctl start sisi.service`. Ověřte správu, nastavení, uložené fotky a lokální poslouchání. Telefon ani zprávu netestujte bez domluvy s příjemcem.

Při potížích službu zastavte a vraťte dříve přejmenovanou složku. Na obnovovaném zařízení ponechte jedinou aktivní kopii konfigurace SIP/Telegramu; dvě zapnuté kopie se stejnými účty se mohou přetahovat o komunikaci.

## Aktualizace

Aktualizace jsou záměrně ruční. V [Releases](https://github.com/DavidKyjovsky/emil-sisi/releases) si přečtěte změny a vyberte konkrétní značku. V čistém pracovním adresáři repozitáře:

```bash
git fetch --tags
git checkout v0.3.0-beta.1
bash scripts/install-pi.sh
```

Značku nahraďte verzí, na kterou skutečně přecházíte. Instalátor před přepsáním programu zálohuje existující data. Při chybě během instalace nepovažujte stav za hotový; přečtěte výpis, případně znovu nainstalujte předchozí značku a obnovte odpovídající zálohu. Automatický návrat programu ani databázových migrací tato beta neprovádí.

Po změně ověřte službu a restart v době, kdy uživatel zařízení nepotřebuje. Klíče, historie a vlastní vodítka mají zůstat zachované. Nezaměňujte aktualizaci programu s povýšením celé distribuce.

## Účty a náklady

Občas kontrolujte kredit telefonování, spotřebu API, přístup Tailscale a volné místo na kartě (`df -h`). Nový model, změnu hlasu nebo nová oprávnění nejprve vyzkoušejte mimo běžný provoz. Při odcizení zařízení odvolejte Tailscale přístup, API klíče, Telegram token a SIP heslo; souborová oprávnění nenahrazují šifrování vyjmuté karty.
