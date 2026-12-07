# Las sesiones de audio de todos los altavoces activos, como las ve el
# mezclador de volumen de Windows: el proceso dueño, la cadena de ejecutables
# por encima de él, y el nombre y el icono que declara la sesión. Sale en JSON.
# Lo usa `logo-en-el-mezclador.mjs`; solo lee, no cambia nada.
$codigo = @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class LabEnumerador {}
[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILabEnumerador { [PreserveSig] int EnumAudioEndpoints(int flujo, int estado, out ILabColeccion c); }
[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILabColeccion { [PreserveSig] int GetCount(out int n); [PreserveSig] int Item(int i, out ILabAltavoz d); }
[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILabAltavoz { [PreserveSig] int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); }
[Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILabGestor { int NoUsado1(); int NoUsado2(); [PreserveSig] int GetSessionEnumerator(out ILabSesiones e); }
[Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILabSesiones { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i, out ILabSesion s); }
[Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ILabSesion {
  [PreserveSig] int GetState(out int s);
  [PreserveSig] int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string n);
  int SetDisplayName();
  [PreserveSig] int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string p);
  int SetIconPath(); int GetGroupingParam(); int SetGroupingParam(); int Reg(); int Unreg();
  [PreserveSig] int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
  [PreserveSig] int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string id);
  [PreserveSig] int GetProcessId(out uint pid);
}
public static class LabMezclador {
  public static string[] Sesiones() {
    var lista = new List<string>();
    var en = (ILabEnumerador)new LabEnumerador();
    ILabColeccion c; if (en.EnumAudioEndpoints(0, 1, out c) != 0) return lista.ToArray();
    int nd; c.GetCount(out nd);
    for (int d = 0; d < nd; d++) {
      ILabAltavoz dev; if (c.Item(d, out dev) != 0) continue;
      var iid = typeof(ILabGestor).GUID; object o;
      if (dev.Activate(ref iid, 23, IntPtr.Zero, out o) != 0) continue;
      ILabSesiones e; if (((ILabGestor)o).GetSessionEnumerator(out e) != 0) continue;
      int n; e.GetCount(out n);
      for (int i = 0; i < n; i++) {
        ILabSesion s; if (e.GetSession(i, out s) != 0) continue;
        string nombre, icono; uint pid;
        s.GetDisplayName(out nombre); s.GetIconPath(out icono); s.GetProcessId(out pid);
        lista.Add(pid + "|" + nombre + "|" + icono);
      }
    }
    return lista.ToArray();
  }
}
"@
Add-Type -TypeDefinition $codigo
$procesos = @{}
foreach ($p in Get-CimInstance Win32_Process) { $procesos[[int]$p.ProcessId] = $p }
$salida = foreach ($l in [LabMezclador]::Sesiones()) {
  $c = $l.Split('|')
  $cadena = @()
  $a = [int]$c[0]
  for ($k = 0; $k -lt 8 -and $procesos.ContainsKey($a); $k++) {
    $cadena += [string]$procesos[$a].ExecutablePath
    $siguiente = [int]$procesos[$a].ParentProcessId
    if ($siguiente -eq $a) { break }
    $a = $siguiente
  }
  [pscustomobject]@{ pid = [int]$c[0]; nombre = $c[1]; icono = $c[2]; cadena = $cadena }
}
ConvertTo-Json -InputObject @($salida) -Depth 3 -Compress
