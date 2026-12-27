# Opens VRX, waits until its window is there and still is a little later, and takes a picture
# of the screen: scripts/open-window.ps1 target/release/vrx.exe target/window.png
param(
  [Parameter(Mandatory)] [string] $Program,
  [Parameter(Mandatory)] [string] $Picture
)
$ErrorActionPreference = 'Stop'

$vrx = Start-Process $Program -PassThru
foreach ($second in 1..60) {
  Start-Sleep -Seconds 1
  $vrx.Refresh()
  if ($vrx.HasExited) { throw "VRX stopped with code $($vrx.ExitCode)" }
  if ($vrx.MainWindowHandle -ne 0) { break }
}
if ($vrx.MainWindowHandle -eq 0) { throw 'VRX runs, but shows no window' }
Write-Output "The window was there after $second seconds"
Start-Sleep -Seconds 5

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bitmap = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
$canvas = [System.Drawing.Graphics]::FromImage($bitmap)
$canvas.CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)
$bitmap.Save([System.IO.Path]::GetFullPath($Picture, $PWD.Path))

$vrx.Refresh()
if ($vrx.HasExited) { throw "VRX stopped with code $($vrx.ExitCode)" }
Stop-Process $vrx
