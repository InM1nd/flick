# One command as JSON on stdin, one JSON answer on stdout. Used for programs (open, close) and by setup.mjs.
# Every value is data. Nothing here is built into a command text, and names are compared, never expanded as patterns.
# ASCII only: Windows PowerShell reads a file without BOM in the local code page.
$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'
$utf=New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding=$utf
$m=(New-Object IO.StreamReader([Console]::OpenStandardInput(),$utf)).ReadLine() | ConvertFrom-Json
$folder='\Flick\'; $approved='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
$here=(Get-Process -Id $PID).SessionId

# Only programs of the signed-in user. A killed process can linger with zero handles; it is dead, so do not count it.
function Alive { @(Get-Process | Where-Object { $_.HandleCount -gt 0 -and $_.SessionId -eq $here -and @($m.procs) -contains $_.ProcessName }) }
function Wait-For([int]$seconds,[bool]$there) { for($i=0; $i -lt $seconds*2 -and ((Alive).Count -gt 0) -ne $there; $i++){ Start-Sleep -Milliseconds 500 } }
function Start-App([string]$exe,[string]$line) {
  $s=New-Object Diagnostics.ProcessStartInfo; $s.FileName=$exe; $s.UseShellExecute=$true
  if($line){ $s.Arguments=$line }; if($exe -notlike 'shell:*'){ $s.WorkingDirectory=[IO.Path]::GetDirectoryName($exe) }
  [void][Diagnostics.Process]::Start($s)
}
# The server of exactly this folder, whatever else runs on Node.
function Servers { @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf([string]$m.server,[StringComparison]::OrdinalIgnoreCase) -ge 0 }) }
function My-Task([string]$name) { Get-ScheduledTask -TaskPath $folder -TaskName $name -ErrorAction SilentlyContinue }

function Do-It {
  switch($m.cmd){
    'open' { if(-not (Alive)){ Start-App $m.exe $m.line; Wait-For 12 $true; if(-not (Alive)){ throw 'app did not start' } }; return @{} }
    'close' {
      # Programs with their own quit command are never forced; the rest get a polite close first.
      if($m.quit){ if(Alive){ Start-App $m.exe $m.quit; Wait-For 18 $false } }
      else { Alive | ForEach-Object { [void]$_.CloseMainWindow() }; Wait-For 3 $false; Alive | Stop-Process -Force -ErrorAction SilentlyContinue; Wait-For 15 $false }
      if(Alive){ throw 'app did not close' }; return @{}
    }
    # What setup can find out by itself. Every part may be missing.
    'facts' {
      $r=@{ steam=$null; drives=@(); downloads=$null; net=$null; distros=@() }
      try { $p=[string](Get-ItemProperty 'HKCU:\Software\Valve\Steam').SteamPath; if($p){ $r.steam=$p.Replace('/','\') } } catch {}
      try { $r.drives=@([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } | ForEach-Object { $_.Name.Substring(0,1) }) } catch {}
      try { $r.downloads=[string](Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders').'{374DE290-123F-4565-9164-39C4925E467B}' } catch {}
      try {
        # The real network card that leads to the internet: not a virtual one, not Tailscale.
        $hw=@(Get-NetAdapter -Physical | Where-Object Status -eq 'Up')
        $c=Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $hw.ifIndex -contains $_.InterfaceIndex } | Select-Object -First 1
        if($c){
          $a=@($c.IPv4Address)[0]; $ip=[Net.IPAddress]::Parse($a.IPAddress).GetAddressBytes(); $n=[int]$a.PrefixLength
          $b=for($i=0;$i -lt 4;$i++){ $bits=[Math]::Min(8,[Math]::Max(0,$n-8*$i)); $ip[$i] -bor (255 -shr $bits) }
          $w=$hw | Where-Object ifIndex -eq $c.InterfaceIndex
          $r.net=@{ mac=[string]$w.MacAddress; broadcast=($b -join '.'); wifi=($w.PhysicalMediaType -like '*802.11*') }
        }
      } catch {}
      return $r
    }
    # What the Start menu offers, for "Add a program". Windows' own tools, uninstallers and documents are left out.
    'programs' {
      $out=New-Object Collections.ArrayList; $seen=@{}
      $rk=Get-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -ErrorAction SilentlyContinue; $run=@{}; if($rk){ foreach($n in $rk.GetValueNames()){ $run[$n]=[string]$rk.GetValue($n) } }
      function Run-Name([string]$exe,[string]$proc) { foreach($n in $run.Keys){ if($run[$n].IndexOf($exe,[StringComparison]::OrdinalIgnoreCase) -ge 0 -or $run[$n].IndexOf($proc+'.exe',[StringComparison]::OrdinalIgnoreCase) -ge 0){ return $n } } }
      $sh=New-Object -ComObject Shell.Application
      foreach($root in [Environment]::GetFolderPath('Programs'),[Environment]::GetFolderPath('CommonPrograms')){
        foreach($f in Get-ChildItem -LiteralPath $root -Recurse -Filter *.lnk -ErrorAction SilentlyContinue){
          try {
            $l=$sh.NameSpace($f.DirectoryName).ParseName($f.Name).GetLink; $exe=[string]$l.Path; $arg=[string]$l.Arguments
            if($exe -notlike '*.exe' -or $exe.StartsWith($env:SystemRoot,[StringComparison]::OrdinalIgnoreCase) -or "$($f.BaseName) $exe" -match '(?i)uninst|unins\d|readme|crash|report|^(\u0443\u0434\u0430\u043b\u0438\u0442\u044c|\u0432\u0438\u0434\u0430\u043b\u0438\u0442\u0438) ' -or -not (Test-Path -LiteralPath $exe)){ continue }
            $proc=[IO.Path]::GetFileNameWithoutExtension($exe); if($arg -match '--processStart[= ]"?([^" ]+)\.exe'){ $proc=$Matches[1] }
            $k="$exe|$arg".ToLowerInvariant(); if($seen[$k]){ continue }; $seen[$k]=$true
            [void]$out.Add(@{ name=$f.BaseName; exe=$exe; line=$arg; proc=$proc; run="$(Run-Name $exe $proc)" })
          } catch {}
        }
      }
      try {
        $pk=@{}; Get-AppxPackage | Where-Object { [string]$_.SignatureKind -ne 'System' } | ForEach-Object { $pk[$_.PackageFamilyName]=$_.InstallLocation }
        foreach($a in Get-StartApps | Where-Object { $_.AppID -match '^[^!]+_[a-z0-9]{13}![^!]+$' }){
          $fam,$id=$a.AppID -split '!'; $dir=$pk[$fam]; if(-not $dir){ continue }
          $x=New-Object Xml.XmlDocument; $x.Load((Join-Path $dir 'AppxManifest.xml')); $e=[string]($x.Package.Applications.Application | Where-Object { $_.Id -eq $id } | Select-Object -First 1).Executable
          if($e -like '*.exe' -and (Test-Path -LiteralPath (Join-Path $dir $e))){ [void]$out.Add(@{ name=$a.Name; exe="shell:AppsFolder\$($a.AppID)"; line=''; proc=[IO.Path]::GetFileNameWithoutExtension($e); run='' }) }
        }
      } catch {}
      return @{ programs=@($out) }
    }
    # A picture of the program, taken from its own file on this PC.
    'icon' {
      Add-Type -AssemblyName System.Drawing
      Add-Type -Namespace F -Name Ico -MemberDefinition '[DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern uint PrivateExtractIconsW(string f,int i,int w,int h,IntPtr[] p,uint[] id,uint n,uint flags); [DllImport("user32.dll")] public static extern bool DestroyIcon(IntPtr h);'
      $p=New-Object IntPtr[] 1; $id=New-Object uint32[] 1
      if([F.Ico]::PrivateExtractIconsW([string]$m.exe,0,96,96,$p,$id,1,0) -lt 1 -or $p[0] -eq [IntPtr]::Zero){ throw 'no icon' }
      $s=New-Object IO.MemoryStream
      try { [Drawing.Icon]::FromHandle($p[0]).ToBitmap().Save($s,[Drawing.Imaging.ImageFormat]::Png) } finally { [void][F.Ico]::DestroyIcon($p[0]) }
      return @{ png=[Convert]::ToBase64String($s.ToArray()) }
    }
    # Flick starts at sign-in, without a window and without admin rights. The second trigger brings it back within a minute if it stopped.
    'install' {
      $me=[Security.Principal.WindowsIdentity]::GetCurrent().Name
      $a=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\conhost.exe" -Argument ('--headless "{0}" "{1}"' -f $m.node,$m.server) -WorkingDirectory ([IO.Path]::GetDirectoryName($m.server))
      $t1=New-ScheduledTaskTrigger -AtLogOn -User $me
      $t2=New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1)
      $s=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Priority 5 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
      $p=New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
      [void](Register-ScheduledTask -TaskPath $folder -TaskName 'Flick server' -Description 'Flick, a control panel for this PC' -Action $a -Trigger $t1,$t2 -Settings $s -Principal $p -Force)
      Start-ScheduledTask -TaskPath $folder -TaskName 'Flick server'; return @{}
    }
    'status' { $t=My-Task 'Flick server'; return @{ task=$(if($t){ [string]$t.State } else { $null }); mine=[bool]($t -and $t.Actions[0].Arguments -like ('*"' + [Management.Automation.WildcardPattern]::Escape([string]$m.server) + '"')); pids=@(Servers | ForEach-Object { $_.ProcessId }) } }
    'restart' { Servers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; if(My-Task 'Flick server'){ Start-Sleep 1; Start-ScheduledTask -TaskPath $folder -TaskName 'Flick server' }; return @{} }
    'remove' {
      foreach($n in 'Flick server','Flick wake'){ if(My-Task $n){ Stop-ScheduledTask -TaskPath $folder -TaskName $n -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskPath $folder -TaskName $n -Confirm:$false } }
      Servers | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
      try { $sv=New-Object -ComObject Schedule.Service; $sv.Connect(); $sv.GetFolder('\').DeleteFolder('Flick',0) } catch {}
      return @{ left=[bool](My-Task 'Flick server'); running=@(Servers).Count }
    }
    default { throw 'unknown command' }
  }
}
try { $r=Do-It; $r.ok=$true } catch { $r=@{ ok=$false; error=$_.Exception.Message } }
[Console]::Out.WriteLine(($r | ConvertTo-Json -Compress -Depth 5))
