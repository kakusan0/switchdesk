using System;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using System.Drawing;
using System.Diagnostics;
using System.Reflection;
using System.IO.Compression;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

class Entry {
 public static string home=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"SwitchDesk");
 public static string root=Path.Combine(home,"Desktop",Assembly.GetExecutingAssembly().ManifestModule.ModuleVersionId.ToString("N"));
 public static bool test;
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)]static extern bool SetDllDirectory(string dir);
 [DllImport("user32.dll")]static extern bool SetProcessDPIAware();
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")]static extern bool ShowWindow(IntPtr h,int cmd);
 public static void Fail(string msg){if(test)File.WriteAllText(Path.Combine(home,"selftest.log"),msg);else MessageBox.Show(msg,"SwitchDesk",MessageBoxButtons.OK,MessageBoxIcon.Warning);}
 [STAThread]static void Main(string[] args){
  if(args.Length==3&&args[0]=="--verify"){File.WriteAllText(Path.Combine(home,"verify.log"),AppUpdate.Verify(args[1],args[2]));return;}
  test=args.Length>0&&args[0]=="--selftest";
  if(!test&&AppUpdate.Forward())return;
  SetProcessDPIAware();Application.EnableVisualStyles();
  bool first;
  using(var guard=new Mutex(true,@"Local\SwitchDeskDesktopSingle",out first)){
   if(!first){foreach(var p in Process.GetProcessesByName(Process.GetCurrentProcess().ProcessName))if(p.MainWindowHandle!=IntPtr.Zero){ShowWindow(p.MainWindowHandle,9);SetForegroundWindow(p.MainWindowHandle);}return;}
   try{
    Directory.CreateDirectory(home);
    if(!File.Exists(Path.Combine(root,"ready"))){
     var temp=root+"-"+Guid.NewGuid().ToString("N");Directory.CreateDirectory(temp);
     using(var data=Assembly.GetExecutingAssembly().GetManifestResourceStream("bundle"))
     using(var z=new ZipArchive(data,ZipArchiveMode.Read)){z.ExtractToDirectory(temp);}
     File.WriteAllText(Path.Combine(temp,"ready"),"1");Directory.Move(temp,root);
    }
    AppDomain.CurrentDomain.AssemblyResolve+=(sender,ev)=>{
     var n=new AssemblyName(ev.Name).Name;
     return n=="Microsoft.Web.WebView2.Core"||n=="Microsoft.Web.WebView2.WinForms"?Assembly.LoadFrom(Path.Combine(root,n+".dll")):null;};
    SetDllDirectory(root);
    Run();
   }catch(Exception ex){Fail(ex.ToString());}
  }
 }
 [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
 static void Run(){Application.Run(new Desk());}
}
class Desk:Form{
 WebView2 web=new WebView2();Process worker;bool quitting,finished,forceExit;
 NotifyIcon tray;
 Label label=new Label{Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter,Text="SwitchDesk を起動しています…",Font=new Font("Yu Gothic UI",13)};
 public Desk(){
  Text="SwitchDesk  |  Catalyst 3750G";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  StartPosition=FormStartPosition.CenterScreen;MinimumSize=new Size(780,560);
  Size=new Size(Math.Min(1280,Screen.PrimaryScreen.WorkingArea.Width),Math.Min(920,Screen.PrimaryScreen.WorkingArea.Height));
  web.Dock=DockStyle.Fill;Controls.Add(web);Controls.Add(label);label.BringToFront();
  if(!Entry.test){
   var menu=new ContextMenuStrip();
   menu.Items.Add("ウィンドウを開く",null,(s,e)=>RestoreWindow());
   menu.Items.Add("終了（COM解放）",null,(s,e)=>{forceExit=true;Close();});
   tray=new NotifyIcon{Icon=this.Icon,Text="SwitchDesk | Catalyst 3750G",ContextMenuStrip=menu,Visible=true};
   tray.DoubleClick+=(s,e)=>RestoreWindow();
   Resize+=(s,e)=>{if(WindowState==FormWindowState.Minimized){Hide();tray.ShowBalloonTip(3000,"SwitchDesk","タスクトレイに常駐しています。リンク切断や異常を監視中です。",ToolTipIcon.Info);}};
  }
  Shown+=Init;FormClosing+=ClosingDesk;
 }
 void RestoreWindow(){Show();WindowState=FormWindowState.Normal;Activate();}
 static string JsonField(string json,string key){
  var m=Regex.Match(json,"\""+key+"\"\\s*:\\s*\"([^\"]*)\"");
  return m.Success?Regex.Unescape(m.Groups[1].Value):"";
 }
 void HandleNotify(string json){
  if(tray==null)return;
  string title=JsonField(json,"title"),body=JsonField(json,"body"),level=JsonField(json,"level");
  if(string.IsNullOrEmpty(title))title="SwitchDesk 通知";
  tray.ShowBalloonTip(6000,title,body,level=="warn"?ToolTipIcon.Warning:ToolTipIcon.Info);
 }
 async void Init(object sender,EventArgs ev){
  try{
   var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Entry.home,"WebView2"));
   if(quitting)return;
   await web.EnsureCoreWebView2Async(env);
   if(quitting)return;
   var c=web.CoreWebView2;c.Settings.AreDevToolsEnabled=false;c.Settings.AreDefaultContextMenusEnabled=false;
   c.Settings.AreBrowserAcceleratorKeysEnabled=false;c.Settings.IsStatusBarEnabled=false;
   c.NewWindowRequested+=(s,e)=>e.Handled=true;
   bool initial=true; c.NavigationStarting+=(s,e)=>{if(!initial)e.Cancel=true;initial=false;};
   c.WebMessageReceived+=(s,e)=>{
    if(quitting||worker==null||worker.HasExited)return;
    string line=e.TryGetWebMessageAsString();
    if(line=="close"){forceExit=true;Close();return;}
    if(line=="folder"){
     var path=Entry.home;Directory.CreateDirectory(path);
     Process.Start(new ProcessStartInfo(path){UseShellExecute=true});return;
    }
    if(line.StartsWith("notify:")){HandleNotify(line.Substring(7));return;}
    if(line.Length<=4096&&!line.Contains("\n")&&!line.Contains("\r"))worker.StandardInput.WriteLine(line);
   };
   var info=new ProcessStartInfo(Path.Combine(Entry.root,"node.exe"),"desktop.cjs"){
    UseShellExecute=false,WorkingDirectory=Entry.root,CreateNoWindow=true,RedirectStandardInput=true,
    RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
   info.EnvironmentVariables.Remove("NODE_OPTIONS");info.EnvironmentVariables.Remove("NODE_PATH");
   worker=new Process{StartInfo=info,EnableRaisingEvents=true};
   worker.OutputDataReceived+=(s,e)=>{if(!quitting&&e.Data!=null)BeginInvoke((Action)(()=>{if(!quitting)c.PostWebMessageAsJson(e.Data);}));};
   worker.ErrorDataReceived+=(s,e)=>{if(Entry.test&&e.Data!=null)File.AppendAllText(Path.Combine(Entry.home,"selftest.log"),e.Data+"\n");};
   worker.Exited+=(s,e)=>BeginInvoke((Action)(()=>{finished=true;if(!quitting)Entry.Fail("通信処理が終了しました。アプリを再起動してください。");forceExit=true;Close();}));
   worker.Start();worker.BeginOutputReadLine();worker.BeginErrorReadLine();
   c.NavigationCompleted+=(s,e)=>{if(!quitting)label.Hide();};
   web.NavigateToString(File.ReadAllText(Path.Combine(Entry.root,"panel.html"),Encoding.UTF8));
   if(!Entry.test){CheckVersion();} if(Entry.test){
    string result="";
    for(int i=0;i<40;i++){await Task.Delay(1000);if(quitting)return;
     result=await web.ExecuteScriptAsync("[document.title,document.querySelectorAll('.port').length,document.querySelectorAll('nav button').length,document.getElementById('live')?.textContent,document.getElementById('alert')?.textContent,document.querySelectorAll('#files button').length]");
     if(result.Contains(",24,7,"))break;}
    await web.ExecuteScriptAsync("document.getElementById('health').click()");
    for(int j=0;j<45;j++){
     await Task.Delay(1000);var report=await web.ExecuteScriptAsync("document.getElementById('usage').innerText");
     if(report.Length>60||j==44){result+="\n"+report;break;}
    }
    File.WriteAllText(Path.Combine(Entry.home,"selftest.log"),result);forceExit=true;Close();
   }
  }catch(Exception ex){Entry.Fail(ex.ToString());if(worker==null||!Running())finished=true;forceExit=true;Close();}
 }
 async void CheckVersion(){string prefix="SwitchDesk   v"+AppUpdate.current.ToString(3)+"   |   Catalyst 3750G   ·   ";Text=prefix+"更新を確認中";var status=await Task.Run(()=>AppUpdate.Check());if(!quitting)Text=prefix+status;}
 bool Running(){try{return !worker.HasExited;}catch{return false;}}
 void ClosingDesk(object s,FormClosingEventArgs e){
  if(tray!=null&&(finished||!Running()||forceExit)){tray.Visible=false;tray.Dispose();tray=null;}
  if(finished||!Running()){quitting=true;return;}
  e.Cancel=true;if(quitting)return;
  quitting=true;label.Text="処理を完了して COM ポートを解放しています…";label.Show();label.BringToFront();
  try{worker.StandardInput.WriteLine("stop");worker.StandardInput.Close();}catch(IOException){}
 }
}
