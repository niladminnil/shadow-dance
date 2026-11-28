using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;

static class PackageRuntime
{
    static readonly Assembly AppAssembly = Assembly.GetExecutingAssembly();
    static readonly Regex InvalidSegment = new Regex(@"[<>:""/\\|?*\x00-\x1f]|^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)", RegexOptions.IgnoreCase);

    static Stream Resource(string name)
    {
        var stream = AppAssembly.GetManifestResourceStream(name);
        if (stream == null) throw new IOException("Missing package resource: " + name);
        return stream;
    }

    public static string Prepare(string product, string requiredScript)
    {
        string payload;
        using (var stream = Resource("payload-id"))
        using (var reader = new StreamReader(stream))
            payload = reader.ReadToEnd().Trim();
        if (!Regex.IsMatch(payload, @"\A[a-f0-9]{64}\z")) throw new IOException("Invalid package identity");

        var configured = Environment.GetEnvironmentVariable("OSSA_RUNTIME_DIR");
        var local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        if (String.IsNullOrEmpty(configured) && String.IsNullOrEmpty(local))
            throw new IOException("Local application data directory is unavailable");
        if (!String.IsNullOrEmpty(configured) && !Path.IsPathRooted(configured))
            throw new IOException("OSSA_RUNTIME_DIR must be absolute");
        var cache = String.IsNullOrEmpty(configured) ? Path.Combine(local, "OSSA") : configured;
        var baseDir = Path.GetFullPath(Path.Combine(cache, product));
        Directory.CreateDirectory(baseDir);
        var runtime = Path.Combine(baseDir, "runtime-" + payload);
        if (IsReady(runtime, payload, requiredScript)) return runtime;

        var staging = Path.Combine(baseDir, "prepare-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try
        {
            Extract("app.zip", staging);
            Extract("node.zip", staging);
            File.WriteAllText(Path.Combine(staging, ".ready"), payload);
            if (!IsReady(staging, payload, requiredScript)) throw new IOException("Package runtime is incomplete");
            try { Directory.Move(staging, runtime); }
            catch (IOException)
            {
                // Another invocation may have published the same complete runtime.
                if (!IsReady(runtime, payload, requiredScript)) throw;
            }
            return runtime;
        }
        finally
        {
            if (Directory.Exists(staging) &&
                String.Equals(Path.GetDirectoryName(Path.GetFullPath(staging)), baseDir, StringComparison.OrdinalIgnoreCase))
                Directory.Delete(staging, true);
        }
    }

    static bool IsReady(string dir, string payload, string requiredScript)
    {
        if (!Directory.Exists(dir) || (File.GetAttributes(dir) & FileAttributes.ReparsePoint) != 0) return false;
        var stamp = Path.Combine(dir, ".ready");
        return IsRegularFile(stamp) && File.ReadAllText(stamp) == payload &&
            IsRegularFile(Path.Combine(dir, "node.exe")) && IsRegularFile(Path.Combine(dir, requiredScript));
    }

    static bool IsRegularFile(string file)
    {
        return File.Exists(file) && (File.GetAttributes(file) & FileAttributes.ReparsePoint) == 0;
    }

    static void Extract(string archiveName, string root)
    {
        var prefix = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        using (var stream = Resource(archiveName))
        using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
        {
            foreach (var entry in archive.Entries)
            {
                var name = entry.FullName.Replace('\\', '/');
                var directory = name.EndsWith("/", StringComparison.Ordinal);
                var segments = (directory ? name.Substring(0, name.Length - 1) : name).Split('/');
                foreach (var segment in segments)
                {
                    if (segment.Length == 0 || segment.EndsWith(".", StringComparison.Ordinal) ||
                        segment.EndsWith(" ", StringComparison.Ordinal) || InvalidSegment.IsMatch(segment))
                        throw new IOException("Invalid package archive entry: " + entry.FullName);
                }
                var destination = Path.GetFullPath(Path.Combine(root, String.Join(Path.DirectorySeparatorChar.ToString(), segments)));
                if (!destination.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("Package entry is outside the runtime: " + entry.FullName);
                if (directory)
                {
                    Directory.CreateDirectory(destination);
                    continue;
                }
                Directory.CreateDirectory(Path.GetDirectoryName(destination));
                using (var input = entry.Open())
                using (var output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    input.CopyTo(output);
            }
        }
    }

    public static string QuoteArgument(string argument)
    {
        var result = new StringBuilder("\"");
        int backslashes = 0;
        foreach (var character in argument)
        {
            if (character == '\\')
            {
                backslashes++;
                continue;
            }
            result.Append('\\', character == '"' ? backslashes * 2 + 1 : backslashes);
            result.Append(character);
            backslashes = 0;
        }
        result.Append('\\', backslashes * 2);
        return result.Append('"').ToString();
    }
}
