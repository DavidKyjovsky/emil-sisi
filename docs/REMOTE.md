# Vzdálená správa přes Tailscale a SSH

Tailscale spojí počítač správce a Raspberry soukromou sítí, i když jsou na různých místech. SSH přenese lokální administraci do prohlížeče správce. Aplikaci nevystavujte veřejně, nepoužívejte pro ni Tailscale Funnel ani přesměrování portu na routeru.

## Jednorázové nastavení

1. Na Raspberry povolte standardní SSH server (při nahrání OS v Imageru nebo v Raspberry Pi Configuration). Používejte vlastní účet a SSH klíč nebo silné heslo.
2. Nainstalujte Tailscale podle [oficiálního návodu pro Linux](https://tailscale.com/docs/install/linux). Postup doporučený výrobcem nyní nabízí instalační skript i ruční přidání balíkového repozitáře; použijte jednu z těchto cest.
3. Spusťte `sudo tailscale up` a autorizujte zařízení přes zobrazený odkaz. Volitelně mu v Tailscale dejte srozumitelný název, například `emil-sisi`.
4. Na Macu, Windows nebo Linuxu správce nainstalujte [Tailscale](https://tailscale.com/download), povolte požadované síťové rozšíření/VPN a přihlaste se do stejné soukromé sítě.
5. V seznamu zařízení ověřte, že jsou **oba** počítače připojené. Použijte Tailscale IP nebo skutečné jméno Raspberry z tohoto seznamu, ne původní adresu domácí Wi-Fi.
6. Je-li zařízení trvale spravované, můžete v konzoli Tailscale u tohoto konkrétního Raspberry vypnout vypršení přihlášení. Je to vaše volba: zařízení pak zůstane autorizované, dokud přístup neodvoláte. Ztracený nebo předaný přístroj ze sítě odeberte.

Tento projekt používá běžné OpenSSH přes Tailscale; nepotřebuje zapínat samostatnou funkci Tailscale SSH. Pravidla přístupu soukromé sítě nastavte jen pro své správce a port SSH. Tailscale účet bez funkčního SSH účtu na Pi nestačí.

## Každé otevření administrace

Na počítači správce:

```bash
ssh -N -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:4320:127.0.0.1:4317 uzivatel@adresa-raspberry
```

Nahraďte účet a adresu vlastními. Otevřete [http://127.0.0.1:4320/sprava](http://127.0.0.1:4320/sprava). Připojení bez textového výstupu je při volbě `-N` v pořádku. Terminál zůstává otevřený; Ctrl+C spojení ukončí.

V repozitáři jsou i pomocné spouštěče:

```bash
# Mac nebo Linux
bash scripts/manage.sh uzivatel@adresa-raspberry
```

```powershell
# Windows PowerShell, s nainstalovaným klientem OpenSSH
.\scripts\manage.ps1 -Destination uzivatel@adresa-raspberry
```

Pokud Windows blokuje spouštění skriptů, použijte přímo příkaz `ssh` výše; není potřeba plošně vypínat ochranu skriptů. Spouštěče neukládají hesla ani nevytvářejí automatické přihlašování do OS.

## Nová domácí Wi-Fi a restart

Na dotykové obrazovce je tlačítko Wi-Fi se stavem signálu. Vyberte síť a napište heslo na klávesnici na obrazovce. Po připojení se může Tailscale znovu spojit; nepřenáší za uživatele Wi-Fi heslo.

Služba asistenta i Tailscale se po restartu Pi spouštějí systémově. Na počítači správce musí být spuštěný Tailscale a SSH tunel. Tento veřejný balíček automaticky neinstaluje trvalý tunel do přihlašovacích položek Macu nebo Windows.

## Když spojení nejde

- Raspberry je v Tailscale připojené, ale počítač správce ne: nejprve připojte Tailscale na počítači.
- SSH timeout: ověřte správnou Tailscale adresu, SSH server a pravidla sítě.
- Permission denied: špatný SSH účet, heslo či klíč. Nejde o OpenAI klíč ani SIP heslo.
- Port 4320 je obsazen: zavřete starý tunel. Nespouštějte několik současně.
- SSH funguje, stránka ne: na Pi zkontrolujte `systemctl status sisi.service` a [provozní návod](OPERATIONS.md).

Správa spoléhá na toto soukromé spojení a loopback. Nenastavujte veřejný reverse proxy bez samostatného bezpečnostního návrhu.
