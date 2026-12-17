using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

sealed class DesktopPreferences
{
    const string Channel = "yingwu:preferences";
    const int SizeLimit = 256 * 1024;
    static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Yingwu.Desktop.Assistant.Preferences");
    static readonly Dictionary<string, string[]> Fields = new Dictionary<string, string[]>
    {
        { "ui", new[] { "language", "timelineUnit", "theme", "boneDisplay", "boneSkins", "deskLayouts", "fxLibrary" } },
        { "settings", new[] { "baseURL", "model", "proxy", "apiKey", "rememberKey" } },
        { "config", new[] { "user", "persona", "memory", "rules" } },
        { "learning", new[] { "enabled", "append", "reflections" } },
    };

    readonly string file;
    readonly string mutexName;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = SizeLimit, RecursionLimit = 20 };

    DesktopPreferences(string root)
    {
        file = Path.GetFullPath(Path.Combine(root, "assistant-preferences.dpapi"));
        using (var sha = SHA256.Create())
            mutexName = @"Local\Yingwu.Preferences." + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(file.ToUpperInvariant())));
    }

    public static string ReadLanguage(string root)
    {
        try
        {
            var ui = Get(new DesktopPreferences(root).Read(), "ui") as Dictionary<string, object>;
            var language = Get(ui, "language") as string;
            return IsLanguage(language) ? language : null;
        }
        catch (IOException) { return null; }
        catch (UnauthorizedAccessException) { return null; }
        catch (CryptographicException) { return null; }
        catch (ArgumentException) { return null; }
        catch (InvalidOperationException) { return null; }
    }

    public static void Attach(CoreWebView2 view, int port, string root, Action<string> onLanguageChanged)
    {
        var store = new DesktopPreferences(root);
        view.WebMessageReceived += delegate(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            Uri origin;
            if (!Uri.TryCreate(args.Source, UriKind.Absolute, out origin) ||
                origin.Scheme != "http" || origin.Host != "127.0.0.1" || origin.Port != port ||
                (origin.AbsolutePath != "/" && origin.AbsolutePath != "/index.html")) return;
            store.Receive(view, args.WebMessageAsJson, onLanguageChanged);
        };
    }

    // A private, per-profile particle collection. One immutable file per revision.
    // Messages can only address a UUID in this directory and never a user path.
    const int ArtLimit = 36 * 1024 * 1024;
    const string ArtChannel = "yingwu:particle-art";
    void ArtRequest(CoreWebView2 view, string message)
    {
        if (message.Length > ArtLimit) return;
        var codec = new JavaScriptSerializer { MaxJsonLength = ArtLimit, RecursionLimit = 12 };
        int id = 0;
        try
        {
            var args = codec.Deserialize<Dictionary<string, object>>(message);
            if (!Equals(Get(args, "channel"), ArtChannel) || !(Get(args, "id") is int)) return;
            id = (int)args["id"];
            var method = Get(args, "method") as string;
            var dir = Path.Combine(Path.GetDirectoryName(file), "ParticleArt");
            Directory.CreateDirectory(dir);
            object result = WithLock<object>(delegate
            {
                if (method == "list")
                {
                    var list = new List<string>();
                    foreach (string entry in Directory.EnumerateFiles(dir, "*.fxart"))
                    {
                        using (var reader = File.OpenText(entry))
                        {
                            string first = reader.ReadLine();
                            if (!String.IsNullOrEmpty(first)) list.Add(first);
                        }
                    }
                    return list;
                }
                Guid guid;
                if (!Guid.TryParseExact(Get(args,"key") as string, "D", out guid)) throw new InvalidDataException();
                var path = Path.Combine(dir, guid.ToString("D") + ".fxart");
                if (method == "get")
                {
                    if (!File.Exists(path)) return null;
                    using (var reader = File.OpenText(path))
                    {
                        reader.ReadLine();
                        return reader.ReadToEnd();
                    }
                }
                if (method == "remove") { File.Delete(path); return null; }
                if (method != "add") throw new InvalidOperationException();
                var header = Get(args,"header") as string;
                var payload = Get(args,"payload") as string;
                if (String.IsNullOrEmpty(header) || header.Length > 65536 ||
                    header.IndexOfAny(new char[]{'\n','\r'}) >= 0 || String.IsNullOrEmpty(payload))
                    throw new InvalidDataException();
                var item = codec.Deserialize<Dictionary<string, object>>(header);
                if (!Equals(Get(item, "id"), guid.ToString("D")) || Directory.GetFiles(dir, "*.fxart").Length >= 256)
                    throw new InvalidDataException();
                string temp = path + "." + Guid.NewGuid().ToString("N") + ".tmp";
                try
                {
                    File.WriteAllText(temp, header + "\n" + payload, new UTF8Encoding(false));
                    File.Move(temp, path);
                }
                finally { if (File.Exists(temp)) File.Delete(temp); }
                return null;
            });
            view.PostWebMessageAsJson(codec.Serialize(new { channel=ArtChannel,id,ok=true,value=result }));
        }
        catch (Exception)
        {
            view.PostWebMessageAsJson(codec.Serialize(new {channel=ArtChannel,id,ok=false}));
        }
    }

    void Receive(CoreWebView2 view, string message, Action<string> onLanguageChanged)
    {
        if (message.IndexOf(ArtChannel,0,Math.Min(128,message.Length),StringComparison.Ordinal)>=0)
        {
            ArtRequest(view,message);
            return;
        }
        if (message.Length > SizeLimit) return;
        int? id = null;
        string updatedLanguage = null;
        try
        {
            var value = json.Deserialize<Dictionary<string, object>>(message);
            if (value == null || !Equals(Get(value, "channel"), Channel) || !(Get(value, "id") is int)) return;
            id = (int)value["id"];
            var method = Get(value, "method") as string;
            if (method == "read") Reply(view, id.Value, true, Read());
            else if (method == "readUI") Reply(view, id.Value, true, Get(Read(), "ui"));
            else if (method == "write")
            {
                var patch = Get(value, "patch") as Dictionary<string, object>;
                if (patch == null) Reply(view, id.Value, false, null);
                else
                {
                    Write(patch);
                    var ui = Get(patch, "ui") as Dictionary<string, object>;
                    updatedLanguage = Get(ui, "language") as string;
                    Reply(view, id.Value, true, null);
                }
            }
        }
        catch (Exception)
        {
            // Failure details may include request data.
            if (id.HasValue)
            {
                try { Reply(view, id.Value, false, null); }
                catch (InvalidOperationException) { }
            }
        }
        if (IsLanguage(updatedLanguage)) onLanguageChanged(updatedLanguage);
    }

    void Reply(CoreWebView2 view, int id, bool ok, object value)
    {
        view.PostWebMessageAsJson(json.Serialize(new { channel = Channel, id, ok, value }));
    }

    static object Get(Dictionary<string, object> source, string name)
    {
        object value;
        return source != null && source.TryGetValue(name, out value) ? value : null;
    }

    // Each desktop window is its own process. Hold the lock across the entire
    // read/merge/replace so independent patches cannot lose one another.
    T WithLock<T>(Func<T> action)
    {
        using (var mutex = new Mutex(false, mutexName))
        {
            try
            {
                if (!mutex.WaitOne(1500)) throw new IOException("Preferences are busy.");
            }
            catch (AbandonedMutexException) { /* Replace is atomic. We now own the lock. */ }
            try { return action(); }
            finally { mutex.ReleaseMutex(); }
        }
    }

    Dictionary<string, object> Read()
    {
        return WithLock(ReadFile);
    }

    Dictionary<string, object> ReadFile()
    {
        if (!File.Exists(file)) return new Dictionary<string, object>();
        if (new FileInfo(file).Length > SizeLimit * 2) throw new IOException("Preferences file is too large.");
        var encrypted = File.ReadAllBytes(file);
        var plain = ProtectedData.Unprotect(encrypted, Entropy, DataProtectionScope.CurrentUser);
        return json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(plain));
    }

    static bool IsLanguage(string language)
    {
        return language == "zh-CN" || language == "en" || language == "ja" || language == "ru" || language == "de";
    }

    void Write(Dictionary<string, object> patch)
    {
        WithLock(delegate { MergeAndSave(patch); return true; });
    }

    void MergeAndSave(Dictionary<string, object> patch)
    {
        var current = ReadFile();
        foreach (var section in Fields)
        {
            var changes = Get(patch, section.Key) as Dictionary<string, object>;
            if (changes == null) continue;
            var values = Get(current, section.Key) as Dictionary<string, object> ?? new Dictionary<string, object>();
            foreach (string field in section.Value)
            {
                if (!changes.ContainsKey(field)) continue;
                object candidate = changes[field];
                if (section.Key == "ui" && field == "language" && !IsLanguage(candidate as string)) continue;
                if (section.Key == "ui" && field == "timelineUnit" && !Equals(candidate, "time") && !Equals(candidate, "frames")) continue;
                if (field == "theme" && !Equals(candidate, "classic") && !Equals(candidate, "atelier") && !Equals(candidate, "aurora"))
                    throw new ArgumentException("Invalid theme.");
                if (field == "fxLibrary" && (!(candidate is string) || ((string)candidate).Length > 49152))
                    throw new ArgumentException("Invalid particle library.");
                if (field == "deskLayouts" && (!(candidate is string) || ((string)candidate).Length > 8192))
                    throw new ArgumentException("Invalid workspace preference.");
                if (field == "boneDisplay" || field == "boneSkins")
                {
                    var text = candidate as string;
                    if (text == null || text.Length > (field == "boneDisplay" ? 2048 : 32768))
                        throw new ArgumentException("Invalid bone appearance preference.");
                }
                values[field] = candidate;
            }
            if (section.Key == "settings" && !Equals(Get(values, "rememberKey"), true)) values.Remove("apiKey");
            current[section.Key] = values;
        }

        var plain = Encoding.UTF8.GetBytes(json.Serialize(current));
        if (plain.Length > SizeLimit) throw new IOException("Preferences are too large.");
        var encrypted = ProtectedData.Protect(plain, Entropy, DataProtectionScope.CurrentUser);
        var temporary = file + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            File.WriteAllBytes(temporary, encrypted);
            if (File.Exists(file)) File.Replace(temporary, file, null);
            else File.Move(temporary, file);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }
}
