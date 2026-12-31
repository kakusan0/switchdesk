using System;
using System.IO;
using System.Text;
using System.Net;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

[assembly:AssemblyVersion("1.2.0.0")]
[assembly:AssemblyFileVersion("1.2.0.0")]
[assembly:AssemblyProduct("SwitchDesk")]
[assembly:AssemblyTitle("SwitchDesk")]

static class AppUpdate {
 internal const string origin = "https://switchdesk-web.qr-orderinfoapporg.workers.dev";
 internal static readonly Version current = Assembly.GetExecutingAssembly().GetName().Version;
 static readonly string dir = Path.Combine(Entry.home, "Updates");

 class Release {
  public Version ver; public string hash; public int size;
  public string file { get { return Path.Combine(dir, "SwitchDesk-" + hash + ".exe"); } }
  public Release(string message) {
   string[] m = message.Trim().Split('|');
   if (m.Length != 4 || message.Length > 2048 || !Regex.IsMatch(m[2], "^[A-F0-9]{64}$")) throw new InvalidDataException();
   string key;
   using (var s = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("key"))) key = s.ReadToEnd().Trim();
   using (var rsa = new RSACryptoServiceProvider(new CspParameters(24))) {
    rsa.PersistKeyInCsp = false;
    rsa.FromXmlString(key);
    if (!rsa.VerifyData(Encoding.ASCII.GetBytes(String.Join("|", m, 0, 3)), CryptoConfig.MapNameToOID("SHA256"), Convert.FromBase64String(m[3])))
     throw new CryptographicException();
   }
   ver = new Version(m[0]); hash = m[2]; size = int.Parse(m[1]);
   if (size < 1 || size > 200000000) throw new InvalidDataException();
  }
  public bool Valid(string path) {
   if (!File.Exists(path) || new FileInfo(path).Length != size) return false;
   using (var s = File.OpenRead(path)) using (var h = SHA256.Create())
    return BitConverter.ToString(h.ComputeHash(s)).Replace("-", "") == hash;
  }
 }

 static string marker { get { return Path.Combine(dir, "latest.signed"); } }

 public static bool Forward() {
  try {
   if (!File.Exists(marker)) return false;
   var v = new Release(File.ReadAllText(marker));
   if (v.ver > current && v.Valid(v.file) && FileVersionInfo.GetVersionInfo(v.file).FileVersion == v.ver.ToString()) {
    Process.Start(new ProcessStartInfo(v.file) { UseShellExecute = false, WorkingDirectory = dir });
    return true;
   }
  } catch {}
  return false;
 }

 public static string Verify(string path, string exe) {
  string m = File.ReadAllText(path);
  var v = new Release(m);
  if (!v.Valid(exe)) return "bad file";
  try { new Release("9" + m); return "tamper failure"; }
  catch (CryptographicException) { return "signature + hash + tamper test OK"; }
 }

 public static async Task<string> Check() {
  try {
   ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
   using (var wc = new WebClient()) {
    wc.Proxy = WebRequest.DefaultWebProxy;
    string m = Encoding.ASCII.GetString(await wc.DownloadDataTaskAsync(origin + "/latest.signed"));
    var v = new Release(m);
    if (v.ver <= current) return "最新版";
    Directory.CreateDirectory(dir);
    if (!v.Valid(v.file)) {
     var temp = v.file + ".part";
     await wc.DownloadFileTaskAsync(new Uri(origin + "/SwitchDesk.exe"), temp);
     if (!v.Valid(temp)) { try { File.Delete(temp); } catch {} throw new InvalidDataException(); }
     if (File.Exists(v.file)) File.Delete(v.file);
     File.Move(temp, v.file);
    }
    File.WriteAllText(marker + ".new", m, Encoding.ASCII);
    if (File.Exists(marker)) File.Replace(marker + ".new", marker, null); else File.Move(marker + ".new", marker);
    return "次回起動時に v" + v.ver.ToString(3) + " を適用";
   }
  } catch (WebException) { return "更新を確認できません"; }
  catch { return "更新を保留しました（検証・保存エラー）"; }
 }
}
