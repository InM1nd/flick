# Flick's long-lived helper: sound, music, graphics card, autostart, toasts. One JSON command per line on stdin, one JSON answer per line on stdout.
# Kept running because compiling the C# below takes a second or more. Ends when stdin closes. Values from the page are only ever data here, never code.
# ASCII only: Windows PowerShell reads a file without BOM in the local code page.
$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'
$utf=New-Object Text.UTF8Encoding $false
[Console]::OutputEncoding=$utf
$in=New-Object IO.StreamReader([Console]::OpenStandardInput(),$utf)
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
[ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class Enumr {}
[ComImport,Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IEnum { int x(int f,int m,out IntPtr c); int GetDefaultAudioEndpoint(int f,int r,out IDev d); }
[ComImport,Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IDev { int Activate(ref Guid g,int c,IntPtr p,[MarshalAs(UnmanagedType.IUnknown)] out object o); }
[ComImport,Guid("5CDF2C82-841E-4546-9722-0CF74078229A"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IVol { int a(IntPtr p); int b(IntPtr p); int c(out int n); int d(float f,ref Guid g); int SetScalar(float f,ref Guid g); int f(out float f); int GetScalar(out float f); int h(uint c,float f,ref Guid g); int i(uint c,float f,ref Guid g); int j(uint c,out float f); int k(uint c,out float f); int SetMute([MarshalAs(UnmanagedType.Bool)] bool m,ref Guid g); int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
public static class Snd {
 static IVol V(){ IDev d; Marshal.ThrowExceptionForHR(((IEnum)new Enumr()).GetDefaultAudioEndpoint(0,1,out d)); Guid g=typeof(IVol).GUID; object o; Marshal.ThrowExceptionForHR(d.Activate(ref g,23,IntPtr.Zero,out o)); return (IVol)o; }
 public static float Vol(){ float f; Marshal.ThrowExceptionForHR(V().GetScalar(out f)); return f; }
 public static bool Muted(){ bool m; Marshal.ThrowExceptionForHR(V().GetMute(out m)); return m; }
 public static void Set(float f){ Guid g=Guid.Empty; Marshal.ThrowExceptionForHR(V().SetScalar(f,ref g)); }
 public static void Mute(bool m){ Guid g=Guid.Empty; Marshal.ThrowExceptionForHR(V().SetMute(m,ref g)); }
}
// AMD: the driver's own library (ADL)
public static class Amd {
 public delegate IntPtr Al(int n); static Al al=n=>Marshal.AllocHGlobal(n); static IntPtr ctx; static int idx=-1;
 [StructLayout(LayoutKind.Sequential)] public struct Sn{public int sup,val;}
 [StructLayout(LayoutKind.Sequential)] public struct Log{public int size;[MarshalAs(UnmanagedType.ByValArray,SizeConst=256)] public Sn[] s;}
 [DllImport("atiadlxx.dll")] static extern int ADL2_Main_Control_Create(Al a,int c,out IntPtr ctx);
 [DllImport("atiadlxx.dll")] static extern int ADL2_Adapter_NumberOfAdapters_Get(IntPtr c,out int n);
 [DllImport("atiadlxx.dll")] static extern int ADL2_New_QueryPMLogData_Get(IntPtr c,int i,ref Log l);
 // 8 edge temperature, 19 load, 73 board power (ADLSensorType). A sensor this card does not have is null.
 public static int?[] Read(){
  if(ctx==IntPtr.Zero && ADL2_Main_Control_Create(al,1,out ctx)!=0) return null;
  int n; ADL2_Adapter_NumberOfAdapters_Get(ctx,out n);
  for(int i=idx<0?0:idx;i<(idx<0?n:idx+1);i++){ var l=new Log{s=new Sn[256]}; if(ADL2_New_QueryPMLogData_Get(ctx,i,ref l)==0 && l.s[8].sup!=0){ idx=i; return new int?[]{l.s[8].val,V(l.s[19]),V(l.s[73])}; } }
  return null; }
 static int? V(Sn s){ return s.sup!=0?s.val:(int?)null; }
}
// NVIDIA: the driver's own library (NVML), installed with every driver
public static class Nv {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr LoadLibrary(string f);
 [StructLayout(LayoutKind.Sequential)] struct Use{public uint gpu,memory;}
 [DllImport("nvml.dll",CallingConvention=CallingConvention.Cdecl)] static extern int nvmlInit_v2();
 [DllImport("nvml.dll",CallingConvention=CallingConvention.Cdecl)] static extern int nvmlDeviceGetHandleByIndex_v2(uint i,out IntPtr d);
 [DllImport("nvml.dll",CallingConvention=CallingConvention.Cdecl)] static extern int nvmlDeviceGetTemperature(IntPtr d,int sensor,out uint t);
 [DllImport("nvml.dll",CallingConvention=CallingConvention.Cdecl)] static extern int nvmlDeviceGetUtilizationRates(IntPtr d,out Use u);
 [DllImport("nvml.dll",CallingConvention=CallingConvention.Cdecl)] static extern int nvmlDeviceGetPowerUsage(IntPtr d,out uint mw);
 static IntPtr dev;
 delegate int Ask(out uint v);
 static int? One(Ask a){ uint v; try { return a(out v)==0?(int)v:(int?)null; } catch(EntryPointNotFoundException) { return null; } }
 // ponytail: the first card only; add a choice in config.json if somebody has two
 public static int?[] Read(){
  if(dev==IntPtr.Zero){
   LoadLibrary(Environment.GetEnvironmentVariable("ProgramW6432")+@"\NVIDIA Corporation\NVSMI\nvml.dll"); // where old drivers keep it
   if(nvmlInit_v2()!=0 || nvmlDeviceGetHandleByIndex_v2(0,out dev)!=0) return null;
  }
  Use u=new Use(); int? load=One((out uint v)=>{ int r=nvmlDeviceGetUtilizationRates(dev,out u); v=u.gpu; return r; });
  int? temp=One((out uint v)=>nvmlDeviceGetTemperature(dev,0,out v)), mw=One((out uint v)=>nvmlDeviceGetPowerUsage(dev,out v));
  if(temp==null && load==null){ dev=IntPtr.Zero; return null; } // the driver was updated or the card is gone
  return new int?[]{temp,load,mw/1000}; }
}
public static class At {
 [StructLayout(LayoutKind.Sequential)] struct L{public uint size,time;} [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref L l); [DllImport("shell32.dll")] static extern int SHQueryUserNotificationState(out int s);
 public static uint Idle(){ var l=new L{size=8}; GetLastInputInfo(ref l); return unchecked((uint)Environment.TickCount-l.time)/1000; }
 public static int State(){ int s; return SHQueryUserNotificationState(out s)==0?s:0; }
}
public static class Pw { [DllImport("powrprof.dll",SetLastError=true)] public static extern bool SetSuspendState(bool hibernate,bool force,bool noWake); }
'@
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$asTask=([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op,$type) { $t=$asTask.MakeGenericMethod($type).Invoke($null,@($op)); if(-not $t.Wait(4000)){ throw 'no answer from the player' }; $t.Result }
$mgrT=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$propT=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$script:mgr=$null
function Session { if(-not $script:mgr){ $script:mgr=Await ($mgrT::RequestAsync()) $mgrT }; $script:mgr.GetCurrentSession() }
$approved='HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run'
$runKey='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$store='HKCU:\Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\SystemAppData\'

# Any card, Intel included: the counters Task Manager shows. Load only, Windows knows no temperature. The class name is the same in every language of Windows.
$script:eng=$null
function Any-Gpu {
  $now=@{}; $sum=@{}; $old=$script:eng
  foreach($x in Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUEngine -Property Name,UtilizationPercentage,Timestamp_Sys100NS){
    $now[$x.Name]=@([double]$x.UtilizationPercentage,[double]$x.Timestamp_Sys100NS); $o=if($old){ $old[$x.Name] }
    if($o -and $now[$x.Name][1] -gt $o[1]){ $e=$x.Name -replace '^pid_\d+_',''; $sum[$e]+=100*($now[$x.Name][0]-$o[0])/($now[$x.Name][1]-$o[1]) }
  }
  $script:eng=$now; if(-not $now.Count){ return $null }
  $l=if($sum.Count){ [int][Math]::Min(100,[Math]::Max(0,($sum.Values | Measure-Object -Maximum).Maximum)) } else { $null }
  @{ from='windows'; temp=$null; load=$l; watts=$null } # the busiest part of the card, like Task Manager; the first answer has nothing to compare with
}
# NVIDIA first: a processor with its own AMD graphics often sits next to an NVIDIA card. A source that is not there is not asked again until Flick restarts the helper.
$script:gone=@{}
function Read-Card {
  foreach($k in 'nvidia','amd'){
    if($script:gone[$k]){ continue }
    $v=$null; try { $v=if($k -eq 'nvidia'){ [Nv]::Read() } else { [Amd]::Read() } } catch {}
    if($v){ return @{ from=$k; temp=$v[0]; load=$v[1]; watts=$v[2] } }
    $script:gone[$k]=$true
  }
}
function Read-Gpu {
  $c=Read-Card; if($c){ return $c }
  if(-not $script:gone['windows']){ try { $v=Any-Gpu; if($v){ return $v } } catch {}; $script:gone['windows']=$true }
}

function Do-It($m) {
  switch ($m.cmd) {
    'state' {
      $r=@{ game=0; vol=$null; muted=$null; media=$null; gpu=$null }
      try { $r.game=[int](Get-ItemProperty 'HKCU:\Software\Valve\Steam').RunningAppID } catch {}
      try { $r.vol=[int][Math]::Round([Snd]::Vol()*100); $r.muted=[Snd]::Muted() } catch {}
      try { $s=Session; if($s){ $p=$s.GetPlaybackInfo(); $i=Await ($s.TryGetMediaPropertiesAsync()) $propT; $r.media=@{ app=[string]$s.SourceAppUserModelId; title=[string]$i.Title; artist=[string]$i.Artist; playing=([string]$p.PlaybackStatus -eq 'Playing'); next=[bool]$p.Controls.IsNextEnabled; prev=[bool]$p.Controls.IsPreviousEnabled } } } catch { $script:mgr=$null }
      try { $r.gpu=Read-Gpu } catch {}
      return $r
    }
    # Asked once a minute for the chart, so only the driver: the counters of Any-Gpu cost much more and know no temperature.
    'temp' { return @{ gpu=Read-Card } }
    # Linux systems of this user, from the registry: asking wsl.exe could offer to install it. Those of Docker and the like are not for people.
    'distros' {
      $k='HKCU:\Software\Microsoft\Windows\CurrentVersion\Lxss'; $def=[string](Get-ItemProperty $k -ErrorAction SilentlyContinue).DefaultDistribution
      $l=@(Get-ChildItem $k -ErrorAction SilentlyContinue | ForEach-Object { $p=Get-ItemProperty -LiteralPath $_.PSPath; if($p.State -eq 1 -and $p.DistributionName -and $p.DistributionName -notmatch '^(docker-desktop|rancher-desktop|podman-)'){ @{ name=[string]$p.DistributionName; def=($_.PSChildName -eq $def) } } })
      return @{ names=@(@($l | Where-Object { $_.def }) + @($l | Where-Object { -not $_.def }) | ForEach-Object { $_.name }) }
    }
    'volume' { [Snd]::Set([Math]::Min(100,[Math]::Max(0,[int]$m.value))/100); if([int]$m.value -gt 0){ [Snd]::Mute($false) }; return @{} }
    'mute' { [Snd]::Mute([bool]$m.value); return @{} }
    'media' {
      $s=Session; if(-not $s){ throw 'nothing is playing' }
      $op=switch($m.value){ 'toggle' { $s.TryTogglePlayPauseAsync() } 'next' { $s.TrySkipNextAsync() } 'prev' { $s.TrySkipPreviousAsync() } }
      if(-not (Await $op ([bool]))){ throw 'the player refused' }; return @{}
    }
    # The same marks Task Manager writes: an even first byte is on, an odd one is off. The Run entries themselves are never touched.
    'autostart' {
      $run=Get-Item $runKey -ErrorAction SilentlyContinue; $ap=Get-Item $approved -ErrorAction SilentlyContinue; $r=@{} # a fresh Windows has neither
      foreach($a in $m.apps){
        if($a.store){ $k=$store+$a.store; $v=(Get-ItemProperty -LiteralPath $k -ErrorAction SilentlyContinue).State; if($null -ne $v){ $r[$a.id]=($v -eq 2 -or $v -eq 4) } }
        elseif($run -and $run.GetValueNames() -contains $a.run){ $b=if($ap){ $ap.GetValue([string]$a.run) }; $r[$a.id]=(-not $b -or ($b[0] % 2) -eq 0) }
      }
      return @{ apps=$r }
    }
    'setautostart' {
      if($m.store){ Set-ItemProperty -LiteralPath ($store+$m.store) -Name State -Value $(if($m.value){2}else{1}) -Type DWord; return @{} }
      $b=New-Object byte[] 12; if($m.value){ $b[0]=2 } else { $b[0]=3; [BitConverter]::GetBytes([DateTime]::UtcNow.ToFileTimeUtc()).CopyTo($b,4) }
      if($m.task){ $t=Get-ScheduledTask -TaskName $m.task -ErrorAction SilentlyContinue; if($t){ if($m.value){ $t | Enable-ScheduledTask | Out-Null } else { $t | Disable-ScheduledTask | Out-Null } } }
      if(-not (Test-Path $approved)){ [void](New-Item $approved -Force) }
      New-ItemProperty $approved -Name $m.run -Value $b -PropertyType Binary -Force | Out-Null; return @{}
    }
    # 2, 3 and 4: an app, a game or a presentation fills the screen
    'attended' { return @{ idle=[int64][At]::Idle(); full=([At]::State() -in 2,3,4) } }
    'clip' { Set-Clipboard -Value ([string]$m.text); return @{} }
    # The task only has to wake the PC; the server does the rest. No admin rights needed.
    'waketask' {
      if($m.on){
        $a=New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" -Argument '/c exit'
        $s=New-ScheduledTaskSettingsSet -WakeToRun -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
        $t=Register-ScheduledTask -TaskPath '\Flick\' -TaskName 'Flick wake' -Description 'Wakes the PC in the morning. Set in Flick, Schedule.' -Action $a -Trigger (New-ScheduledTaskTrigger -Daily -At ([datetime]::ParseExact([string]$m.time,'HH:mm',[Globalization.CultureInfo]::InvariantCulture))) -Settings $s -Force
        if(-not $t.Settings.WakeToRun){ throw 'the task cannot wake the PC' }
      } else { Unregister-ScheduledTask -TaskPath '\Flick\' -TaskName 'Flick wake' -Confirm:$false -ErrorAction SilentlyContinue }
      return @{}
    }
    'open' { Start-Process -FilePath ([string]$m.url); return @{} }
    'toast' {
      $null=[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]
      $x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
      $t=$x.GetElementsByTagName('text'); [void]$t.Item(0).AppendChild($x.CreateTextNode([string]$m.title)); [void]$t.Item(1).AppendChild($x.CreateTextNode([string]$m.text))
      [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe').Show([Windows.UI.Notifications.ToastNotification]::new($x)); return @{}
    }
    'sleep' { if(-not [Pw]::SetSuspendState([bool]$m.hibernate,$false,$false)){ throw "Windows refused, code $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }; return @{} }
    default { throw 'unknown command' }
  }
}
while($null -ne ($line=$in.ReadLine())){
  if(-not $line){ continue }
  $m=$null
  try { $m=$line | ConvertFrom-Json; $r=Do-It $m; $r.n=$m.n; $r.ok=$true } catch { $r=@{ n=$m.n; ok=$false; error=$_.Exception.Message } }
  [Console]::Out.WriteLine(($r | ConvertTo-Json -Compress -Depth 5)); [Console]::Out.Flush()
}
