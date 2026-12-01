param([Parameter(Mandatory=$true)][string]$Destination)
$ErrorActionPreference = 'Stop'
if ($Destination.StartsWith('-') -or $Destination -match '\s') { throw 'Použijte uživatel@adresa-raspberry.' }
Write-Host 'Správu otevřete na http://127.0.0.1:4320/sprava. Okno ponechte otevřené; Ctrl+C spojení ukončí.'
ssh -N -T -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:4320:127.0.0.1:4317 $Destination
if ($LASTEXITCODE -ne 0) { throw 'SSH spojení nebylo navázáno nebo bylo přerušeno.' }
