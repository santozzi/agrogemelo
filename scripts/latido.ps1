<#
  Latido del Gemelo digital de Agronomía.

  Avisa al gemelo que esta PC está prendida (y con qué IP y usuario). Sirve
  donde el ping del servidor no llega (otras VLAN, firewall). Si la PC no está
  cargada en el gemelo, aparece sola en "Equipos", sin ubicar.

  Probar una vez:
    powershell -ExecutionPolicy Bypass -File latido.ps1 -Servidor http://192.168.0.10:8097 -Clave LA_CLAVE_PC

  Instalar (como administrador): copia el script a C:\ProgramData\GemeloAgronomia
  y crea una tarea programada que lo corre al iniciar y cada 5 minutos.
    powershell -ExecutionPolicy Bypass -File latido.ps1 -Servidor http://192.168.0.10:8097 -Clave LA_CLAVE_PC -Instalar

  Desinstalar:
    powershell -ExecutionPolicy Bypass -File latido.ps1 -Desinstalar
#>
param(
  [string]$Servidor,
  [string]$Clave,
  [switch]$Instalar,
  [switch]$Desinstalar,
  [int]$Minutos = 5
)

$ErrorActionPreference = 'Stop'
$carpeta = Join-Path $env:ProgramData 'GemeloAgronomia'
$config = Join-Path $carpeta 'config.json'
$tarea = 'Gemelo Agronomia - latido'

if ($Desinstalar) {
  Unregister-ScheduledTask -TaskName $tarea -Confirm:$false -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $carpeta 'latido.ps1') -ErrorAction SilentlyContinue
  Write-Host 'Latido desinstalado.'
  exit 0
}

# Sin parámetros, usa lo que quedó guardado al instalar.
if ((-not $Servidor) -and (Test-Path $config)) {
  $guardado = Get-Content $config -Raw | ConvertFrom-Json
  $Servidor = $guardado.servidor
  if (-not $Clave) { $Clave = $guardado.clave }
}
if (-not $Servidor) { throw 'Falta -Servidor (por ejemplo http://192.168.0.10:8097).' }
$Servidor = $Servidor.TrimEnd('/')

if ($Instalar) {
  New-Item -ItemType Directory -Force -Path $carpeta | Out-Null
  Copy-Item -LiteralPath $PSCommandPath -Destination (Join-Path $carpeta 'latido.ps1') -Force
  @{ servidor = $Servidor; clave = $Clave } | ConvertTo-Json | Set-Content -Path $config -Encoding UTF8
  $accion = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f (Join-Path $carpeta 'latido.ps1'))
  $alIniciar = New-ScheduledTaskTrigger -AtStartup
  $periodico = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Minutos)
  $ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $tarea -Action $accion -Trigger @($alIniciar, $periodico) -Settings $ajustes -Principal $principal -Force | Out-Null
  Write-Host "Instalado: la tarea '$tarea' avisa cada $Minutos minutos a $Servidor."
}

# La IPv4 de la placa que tiene puerta de enlace (la que usa para salir).
$ip = $null
try {
  $ip = (Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } | Select-Object -First 1).IPv4Address.IPAddress
} catch { }
if (-not $ip) {
  $ip = (Get-CimInstance Win32_NetworkAdapterConfiguration -Filter 'IPEnabled = True' | ForEach-Object { $_.IPAddress } | Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notlike '169.254.*' } | Select-Object -First 1)
}

$usuario = $null
try { $usuario = (Get-CimInstance Win32_ComputerSystem).UserName } catch { }
$so = $null
try { $so = (Get-CimInstance Win32_OperatingSystem).Caption } catch { }

$cuerpo = @{ ip = $ip; usuario = $usuario; so = $so } | ConvertTo-Json -Compress
$cabeceras = @{}
if ($Clave) { $cabeceras['x-clave'] = $Clave }
$url = '{0}/api/v1/equipos/{1}/latido' -f $Servidor, [uri]::EscapeDataString($env:COMPUTERNAME)

try {
  $r = Invoke-RestMethod -Method Post -Uri $url -Headers $cabeceras -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($cuerpo)) -TimeoutSec 10 -UseBasicParsing
  if ($r.registrado) { Write-Host "$env:COMPUTERNAME quedó registrada en el gemelo (falta ubicarla en una oficina)." }
  elseif ($r.equipo.ubicacion) { Write-Host "Latido enviado: $env:COMPUTERNAME · $($r.equipo.ubicacion)" }
  else { Write-Host "Latido enviado: $env:COMPUTERNAME (sin oficina asignada)" }
} catch {
  Write-Warning "No pude avisar al gemelo en $Servidor : $($_.Exception.Message)"
  exit 1
}
