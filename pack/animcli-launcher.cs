using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

static class Program
{
    [StructLayout(LayoutKind.Sequential)]
    struct StartupInfo
    {
        public int size;
        public IntPtr reserved, desktop, title;
        public int x, y, width, height, columns, rows, fill, flags;
        public short show, reservedLength;
        public IntPtr reservedData, input, output, error;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo
    {
        public IntPtr process, thread;
        public int pid, tid;
    }

    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CreateProcess(string file, System.Text.StringBuilder command,
        IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles, uint flags,
        IntPtr environment, string directory, ref StartupInfo startup, out ProcessInfo child);

    [DllImport("kernel32.dll")]
    static extern uint WaitForSingleObject(IntPtr handle, uint timeout);
    [DllImport("kernel32.dll")]
    static extern bool GetExitCodeProcess(IntPtr handle, out int code);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    // A detached server must not inherit the calling terminal's output pipe.
    // Otherwise a batch that captures server start cannot observe EOF until stop.
    static int StartIsolated(ProcessStartInfo psi)
    {
        var reply = Path.Combine(Path.GetTempPath(), "animcli-start-" + Guid.NewGuid().ToString("N") + ".json");
        Environment.SetEnvironmentVariable("ANIMCLI_START_REPLY", reply);
        Environment.SetEnvironmentVariable("ANIMCLI_APP_ROOT", psi.EnvironmentVariables["ANIMCLI_APP_ROOT"]);
        var command = new System.Text.StringBuilder(PackageRuntime.QuoteArgument(psi.FileName) + " " + psi.Arguments);
        var startup = new StartupInfo { size = Marshal.SizeOf(typeof(StartupInfo)) };
        ProcessInfo child;
        const uint CreateNoWindow = 0x08000000;
        if (!CreateProcess(psi.FileName, command, IntPtr.Zero, IntPtr.Zero, false, CreateNoWindow,
            IntPtr.Zero, psi.WorkingDirectory, ref startup, out child))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            int code;
            if (WaitForSingleObject(child.process, 90000) != 0 || !GetExitCodeProcess(child.process, out code))
                throw new IOException("Timed out waiting for the local animation server");
            var bytes = File.ReadAllBytes(reply);
            Console.OpenStandardOutput().Write(bytes, 0, bytes.Length);
            return code;
        }
        finally
        {
            CloseHandle(child.thread);
            CloseHandle(child.process);
            if (File.Exists(reply)) File.Delete(reply);
        }
    }

    static int Main(string[] args)
    {
        try
        {
            var app = PackageRuntime.Prepare("CLI", Path.Combine("cli", "animcli.mjs"));
            var mcp = args.Length > 0 && args[0] == "mcp";
            var script = mcp ? Path.Combine(app, "mcp", "ossa-mcp.mjs") : Path.Combine(app, "cli", "animcli.mjs");
            var forwarded = new[] { script }.Concat(mcp ? args.Skip(1) : args);
            var psi = new ProcessStartInfo(Path.Combine(app, "node.exe"),
                String.Join(" ", forwarded.Select(PackageRuntime.QuoteArgument)))
            {
                WorkingDirectory = Environment.CurrentDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardInput = mcp,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
            };
            if (String.IsNullOrEmpty(psi.EnvironmentVariables["ANIMCLI_APP_ROOT"])) psi.EnvironmentVariables["ANIMCLI_APP_ROOT"] = app;
            if (mcp && String.IsNullOrEmpty(psi.EnvironmentVariables["OSSA_ROOT"])) psi.EnvironmentVariables["OSSA_ROOT"] = app;
            if (args.Length >= 2 && args[0] == "server" && args[1] == "start")
                return StartIsolated(psi);
            using (var process = Process.Start(psi))
            {
                if (mcp) ForwardInput(process.StandardInput.BaseStream);
                var output = ForwardBytes(process.StandardOutput.BaseStream, Console.OpenStandardOutput());
                var errors = ForwardBytes(process.StandardError.BaseStream, Console.OpenStandardError());
                process.WaitForExit();
                Task.WaitAll(output, errors);
                return process.ExitCode;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("animcli: " + error.Message);
            return 1;
        }
    }

    // The input pump can outlive the MCP process if its client still has the stream open.
    static async void ForwardInput(Stream destination)
    {
        try { await ForwardBytes(Console.OpenStandardInput(), destination); }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
        finally
        {
            try { destination.Dispose(); }
            catch (IOException) { }
        }
    }

    static async Task ForwardBytes(Stream source, Stream destination)
    {
        var buffer = new byte[8192];
        for (;;)
        {
            var count = await source.ReadAsync(buffer, 0, buffer.Length);
            if (count == 0) return;
            await destination.WriteAsync(buffer, 0, count);
            await destination.FlushAsync();
        }
    }
}
