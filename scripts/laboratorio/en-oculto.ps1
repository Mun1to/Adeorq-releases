# Corre un laboratorio entero en un escritorio de Windows que nunca se enseña.
#
# Una Adeorq de pruebas nace al fondo, pero nace: con alguien durmiendo al lado y las
# pantallas en negro, una ventana que asoma un segundo ya molesta. Aquí la app, su
# navegador y sus consolas heredan el escritorio aparte y no se pinta nada en el de
# verdad. Lo que se lanza y todo lo que cuelga de ello va en un «job»: al acabar, o a
# los -Segundos, muere entero, y solo eso.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/laboratorio/en-oculto.ps1 `
#     -Salida C:\ruta\salida.txt -Comando "node scripts/laboratorio/entregar-de-verdad.mjs"
#
# Sale con el código del comando, o 124 si se le acabó el tiempo.
param([Parameter(Mandatory)][string]$Comando, [Parameter(Mandatory)][string]$Salida, [int]$Segundos = 420)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class Oculto {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct SI { public int cb; public string r1; public string desktop; public string title; public int x, y, cx, cy, ccx, ccy, fill, flags; public short show, cb2; public IntPtr r2, hin, hout, herr; }
  [StructLayout(LayoutKind.Sequential)] struct PI { public IntPtr proc, hilo; public int pid, tid; }
  [StructLayout(LayoutKind.Sequential)] struct LIM { public long a, b; public uint flags; public UIntPtr c, d; public uint e; public UIntPtr f; public uint g, h; public ulong i, j, k, l, m, n; public UIntPtr o, p, q, r; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateDesktopW(string n, IntPtr d, IntPtr m, int f, uint a, IntPtr s);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr d);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool CreateProcessW(string app, System.Text.StringBuilder cmd, IntPtr a, IntPtr b, bool h, uint f, IntPtr e, string dir, ref SI si, out PI pi);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObjectW(IntPtr a, string n);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr j, int c, ref LIM l, int n);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr j, uint c);
  [DllImport("kernel32.dll")] static extern uint ResumeThread(IntPtr h);
  [DllImport("kernel32.dll")] static extern uint TerminateProcess(IntPtr p, uint c);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint c);
  public static uint Correr(string linea, string dir, uint ms) {
    string nombre = "adeorq-lab-" + System.Diagnostics.Process.GetCurrentProcess().Id;
    IntPtr d = CreateDesktopW(nombre, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (d == IntPtr.Zero) throw new Win32Exception();
    IntPtr job = CreateJobObjectW(IntPtr.Zero, null);
    LIM l = new LIM(); l.flags = 0x2000; // KILL_ON_JOB_CLOSE
    if (!SetInformationJobObject(job, 9, ref l, Marshal.SizeOf(typeof(LIM)))) throw new Win32Exception();
    SI si = new SI(); si.cb = Marshal.SizeOf(typeof(SI)); si.desktop = "winsta0\\" + nombre;
    PI pi;
    // Suspendido hasta estar en el job, y sin consola: ni un parpadeo.
    if (!CreateProcessW(null, new System.Text.StringBuilder(linea), IntPtr.Zero, IntPtr.Zero, false, 0x08000004, IntPtr.Zero, dir, ref si, out pi)) throw new Win32Exception();
    if (!AssignProcessToJobObject(job, pi.proc)) { TerminateProcess(pi.proc, 1); throw new Win32Exception(); }
    ResumeThread(pi.hilo);
    uint c = 124;
    if (WaitForSingleObject(pi.proc, ms) == 0) GetExitCodeProcess(pi.proc, out c);
    TerminateJobObject(job, 1);
    CloseDesktop(d);
    return c;
  }
}
'@
$linea = "cmd.exe /d /s /c `"$Comando > `"$Salida`" 2>&1`""
exit [int][Oculto]::Correr($linea, (Get-Location).Path, [uint32]($Segundos * 1000))
