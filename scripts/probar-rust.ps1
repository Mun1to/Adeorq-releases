# Runs the Rust tests without getting in the way: one job at a time, idle priority, with the
# PC untouched for a while, no other build running and enough COMMIT memory left. Physical
# memory is not the one that runs out: on 2026-12-25 the graphics process of the app died with
# several gigabytes of it still free.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\probar-rust.ps1 "tareas movil escudo"
#
# It waits for its turn (90 minutes at most) and leaves with cargo's code, or 3 if there was
# never room. Do not edit any .rs of that tree meanwhile: it would read it half written.
param([string]$Filtro = '', [string]$Raiz = "$PSScriptRoot\..\src-tauri", [int]$Quieto = 3, [double]$Comprometida = 8, [int]$EsperaMin = 90)
Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class Q{[StructLayout(LayoutKind.Sequential)]public struct L{public uint s;public uint t;}[DllImport("user32.dll")]public static extern bool GetLastInputInfo(ref L l);public static double Min(){L l=new L();l.s=8;GetLastInputInfo(ref l);return ((uint)Environment.TickCount-l.t)/60000.0;}}'
$sale = Join-Path $env:TEMP "probar-rust-$PID.log"
# Inherited by cargo, rustc and the linker.
(Get-Process -Id $PID).PriorityClass = 'Idle'
$fin = (Get-Date).AddMinutes($EsperaMin)
while ($true) {
  $libre = (Get-CimInstance Win32_OperatingSystem).FreeVirtualMemory / 1MB # KB: the commit limit minus what is committed
  $disco = (Get-PSDrive C).Free / 1GB
  $otra = @(Get-Process cargo, rustc -ErrorAction SilentlyContinue).Count
  if ([Q]::Min() -ge $Quieto -and $libre -gt $Comprometida -and $disco -ge 15 -and $otra -eq 0) { break }
  if ((Get-Date) -gt $fin) { "{0:HH:mm} sin hueco: quieto {1:N1} min, {2:N1} GB comprometibles, {3:N0} GB de disco, {4} compilando" -f (Get-Date), [Q]::Min(), $libre, $disco, $otra; exit 3 }
  Start-Sleep 20
}
"{0:HH:mm:ss} empieza: {1:N1} GB comprometibles, {2:N0} GB de disco" -f (Get-Date), $libre, $disco
Set-Location $Raiz
cmd /c "cargo test --lib -j 1 -- --test-threads=1 $Filtro > `"$sale`" 2>&1"
$codigo = $LASTEXITCODE
"{0:HH:mm:ss} acaba con {1} ({2})" -f (Get-Date), $codigo, $sale
Get-Content $sale | Select-String -Pattern 'error(\[|:)|^test result|FAILED|panicked' | Select-Object -First 40 | ForEach-Object { $_.Line }
exit $codigo
