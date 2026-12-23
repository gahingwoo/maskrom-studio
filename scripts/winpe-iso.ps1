# CI on Windows: a folder as an ISO with UDF 1.02, by Windows' own IMAPI (the
# runner has no oscdimg).
#   winpe-iso.ps1 <folder> <out.iso>
param([string]$Folder, [string]$Out)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public static class IsoStream {
  public static long Save(object stream, string path) {
    var s = (IStream)stream;
    var b = new byte[1 << 20];
    IntPtr n = Marshal.AllocHGlobal(4);
    long all = 0;
    using (var f = File.Create(path)) {
      for (;;) {
        s.Read(b, b.Length, n);
        int got = Marshal.ReadInt32(n);
        if (got == 0) break;
        f.Write(b, 0, got);
        all += got;
      }
    }
    Marshal.FreeHGlobal(n);
    return all;
  }
}
'@
$fs = New-Object -ComObject IMAPI2FS.MsftFileSystemImage
$fs.FileSystemsToCreate = 4
$fs.UDFRevision = 0x102
$fs.FreeMediaBlocks = 0
$fs.VolumeName = 'CI'
$fs.Root.AddTree((Resolve-Path $Folder).Path, $false)
$n = [IsoStream]::Save($fs.CreateResultImage().ImageStream, $Out)
Write-Host "$Out $n bytes"
