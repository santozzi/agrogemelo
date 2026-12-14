<#
  "Reportar un problema" del Gemelo digital de Agronomía.

  Abre una ventanita para que quien usa la PC cuente qué le pasa. La incidencia
  llega al gemelo con el nombre de esta PC, así que aparece marcada en su
  oficina. Si la PC ya tenía una incidencia abierta, se suma a esa.

  Instalar (como administrador): copia el script a C:\ProgramData\GemeloAgronomia
  y deja un acceso directo "Reportar un problema" en el escritorio de todos.
    powershell -ExecutionPolicy Bypass -File reportar.ps1 -Servidor http://192.168.0.10:8097 -Clave LA_CLAVE_PC -Instalar

  Sin ventana (para probar o desde otro script):
    powershell -ExecutionPolicy Bypass -File reportar.ps1 -Titulo "No imprime" -Categoria impresora
#>
param(
  [string]$Servidor,
  [string]$Clave,
  [switch]$Instalar,
  [switch]$Desinstalar,
  [string]$Titulo,
  [string]$Detalle = '',
  [ValidateSet('hardware', 'red', 'software', 'impresora', 'otro')]
  [string]$Categoria = 'otro'
)

$ErrorActionPreference = 'Stop'
$carpeta = Join-Path $env:ProgramData 'GemeloAgronomia'
$config = Join-Path $carpeta 'config.json'
$acceso = Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'Reportar un problema.lnk'

if ($Desinstalar) {
  Remove-Item $acceso -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $carpeta 'reportar.ps1') -ErrorAction SilentlyContinue
  Write-Host 'Acceso directo quitado.'
  exit 0
}

if ((-not $Servidor) -and (Test-Path $config)) {
  $guardado = Get-Content $config -Raw | ConvertFrom-Json
  $Servidor = $guardado.servidor
  if (-not $Clave) { $Clave = $guardado.clave }
}
if (-not $Servidor) { throw 'Falta -Servidor (por ejemplo http://192.168.0.10:8097).' }
$Servidor = $Servidor.TrimEnd('/')

if ($Instalar) {
  New-Item -ItemType Directory -Force -Path $carpeta | Out-Null
  $destino = Join-Path $carpeta 'reportar.ps1'
  Copy-Item -LiteralPath $PSCommandPath -Destination $destino -Force
  @{ servidor = $Servidor; clave = $Clave } | ConvertTo-Json | Set-Content -Path $config -Encoding UTF8
  $shell = New-Object -ComObject WScript.Shell
  $lnk = $shell.CreateShortcut($acceso)
  $lnk.TargetPath = 'powershell.exe'
  $lnk.Arguments = ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}"' -f $destino)
  $lnk.IconLocation = 'imageres.dll,99'
  $lnk.Description = 'Avisar a soporte que esta PC tiene un problema'
  $lnk.Save()
  Write-Host "Listo: acceso directo 'Reportar un problema' en el escritorio. Avisa a $Servidor."
  exit 0
}

function Enviar([string]$titulo, [string]$detalle, [string]$categoria, [string]$quien) {
  $cuerpo = @{
    equipo       = $env:COMPUTERNAME
    titulo       = $titulo
    detalle      = $detalle
    categoria    = $categoria
    reportadoPor = $quien
  } | ConvertTo-Json -Compress
  $cabeceras = @{}
  if ($Clave) { $cabeceras['x-clave'] = $Clave }
  Invoke-RestMethod -Method Post -Uri "$Servidor/api/v1/incidencias" -Headers $cabeceras -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($cuerpo)) -TimeoutSec 15 -UseBasicParsing
}

function Explicar($r) {
  $donde = $r.incidencia.ubicacionActual
  if (-not $donde) { $donde = 'esta PC todavía no tiene oficina asignada en el gemelo' }
  if ($r.nueva) { return "Listo, avisamos a soporte (incidencia #$($r.incidencia.id)).`n$donde" }
  return "Esta PC ya tenía la incidencia #$($r.incidencia.id) abierta: le sumamos tu aviso.`n$donde"
}

# Sin ventana.
if ($Titulo) {
  try {
    $r = Enviar $Titulo $Detalle $Categoria $env:USERNAME
    Write-Host (Explicar $r)
    exit 0
  } catch {
    Write-Warning "No pude avisar al gemelo en $Servidor : $($_.Exception.Message)"
    exit 1
  }
}

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$f = New-Object System.Windows.Forms.Form
$f.Text = "Reportar un problema · $env:COMPUTERNAME"
$f.StartPosition = 'CenterScreen'
$f.FormBorderStyle = 'FixedDialog'
$f.MaximizeBox = $false
$f.MinimizeBox = $false
$f.ClientSize = New-Object System.Drawing.Size(420, 330)
$f.Font = New-Object System.Drawing.Font('Segoe UI', 10)
$f.TopMost = $true

function Etiqueta($texto, $y, $x = 16) {
  $l = New-Object System.Windows.Forms.Label
  $l.Text = $texto
  $l.AutoSize = $true
  $l.Location = New-Object System.Drawing.Point($x, $y)
  $f.Controls.Add($l)
}

Etiqueta '¿Qué le pasa a esta PC?' 14
$tTitulo = New-Object System.Windows.Forms.TextBox
$tTitulo.Location = New-Object System.Drawing.Point(16, 38)
$tTitulo.Size = New-Object System.Drawing.Size(388, 26)
$tTitulo.MaxLength = 140
$f.Controls.Add($tTitulo)

Etiqueta 'Más detalle (opcional)' 74
$tDetalle = New-Object System.Windows.Forms.TextBox
$tDetalle.Location = New-Object System.Drawing.Point(16, 98)
$tDetalle.Size = New-Object System.Drawing.Size(388, 80)
$tDetalle.Multiline = $true
$tDetalle.ScrollBars = 'Vertical'
$tDetalle.MaxLength = 2000
$f.Controls.Add($tDetalle)

Etiqueta 'Tipo de problema' 190
$cCategoria = New-Object System.Windows.Forms.ComboBox
$cCategoria.DropDownStyle = 'DropDownList'
$cCategoria.Location = New-Object System.Drawing.Point(16, 214)
$cCategoria.Size = New-Object System.Drawing.Size(180, 26)
$categorias = [ordered]@{ 'No sé / otro' = 'otro'; 'La PC (no prende, se tilda)' = 'hardware'; 'Internet o red' = 'red'; 'Un programa' = 'software'; 'La impresora' = 'impresora' }
foreach ($k in $categorias.Keys) { [void]$cCategoria.Items.Add($k) }
$cCategoria.SelectedIndex = 0
$f.Controls.Add($cCategoria)

Etiqueta 'Tu nombre' 190 212
$tNombre = New-Object System.Windows.Forms.TextBox
$tNombre.Location = New-Object System.Drawing.Point(212, 214)
$tNombre.Size = New-Object System.Drawing.Size(192, 26)
$tNombre.Text = $env:USERNAME
$f.Controls.Add($tNombre)

$bEnviar = New-Object System.Windows.Forms.Button
$bEnviar.Text = 'Avisar a soporte'
$bEnviar.Location = New-Object System.Drawing.Point(254, 278)
$bEnviar.Size = New-Object System.Drawing.Size(150, 34)
$f.Controls.Add($bEnviar)
$f.AcceptButton = $bEnviar

$bCancelar = New-Object System.Windows.Forms.Button
$bCancelar.Text = 'Cancelar'
$bCancelar.Location = New-Object System.Drawing.Point(150, 278)
$bCancelar.Size = New-Object System.Drawing.Size(96, 34)
$bCancelar.DialogResult = 'Cancel'
$f.Controls.Add($bCancelar)
$f.CancelButton = $bCancelar

$bEnviar.Add_Click({
  if (-not $tTitulo.Text.Trim()) {
    [System.Windows.Forms.MessageBox]::Show('Contá en pocas palabras qué pasa.', 'Falta el problema', 'OK', 'Information') | Out-Null
    $tTitulo.Focus()
    return
  }
  $bEnviar.Enabled = $false
  try {
    $r = Enviar $tTitulo.Text.Trim() $tDetalle.Text.Trim() $categorias[$cCategoria.SelectedItem] $tNombre.Text.Trim()
    [System.Windows.Forms.MessageBox]::Show((Explicar $r), 'Aviso enviado', 'OK', 'Information') | Out-Null
    $f.Close()
  } catch {
    [System.Windows.Forms.MessageBox]::Show("No se pudo enviar el aviso: $($_.Exception.Message)`n`nAvisá a soporte por teléfono.", 'Error', 'OK', 'Error') | Out-Null
    $bEnviar.Enabled = $true
  }
})

$f.Add_Shown({ $tTitulo.Focus() })
[void]$f.ShowDialog()
