using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

sealed class DesktopPreferences
{
    const string Channel = "yingwu:preferences";
    const int SizeLimit = 256 * 1024;
    static readonly byte[] Entropy = Encoding.UTF8.GetBytes("Yingwu.Desktop.Assistant.Preferences");
    static readonly Dictionary<string, string[]> Fields = new Dictionary<string, string[]>
    {
        { "ui", new[] { "language", "timelineUnit", "boneDisplay" } },
        { "settings", new[] { "baseURL", "model", "proxy", "apiKey", "rememberKey" } },
        { "config", new[] { "user", "persona", "memory", "rules" } },
        { "learning", new[] { "enabled", "append", "reflections" } },
    };

    readonly string file;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = SizeLimit, RecursionLimit = 20 };

    DesktopPreferences(string root)
    {
        file = Path.Combine(root, "assistant-preferences.dpapi");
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

    void Receive(CoreWebView2 view, string message, Action<string> onLanguageChanged)
    {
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

    Dictionary<string, object> Read()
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
        var current = Read();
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
                if (field == "boneDisplay" && (!(candidate is string) || ((string)candidate).Length > 256)) continue;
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
