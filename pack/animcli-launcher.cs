using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;

static class Program
{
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
