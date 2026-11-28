using System;
using System.Diagnostics;

class Runner
{
    static int Main(string[] args)
    {
        var psi = new ProcessStartInfo();
        psi.FileName = args[0];
        psi.Arguments = string.Join(" ", args, 1, args.Length - 1);
        psi.UseShellExecute = false;
        psi.CreateNoWindow = true;
        psi.RedirectStandardOutput = true;
        psi.RedirectStandardError = true;
        try
        {
            var p = Process.Start(psi);
            string o = p.StandardOutput.ReadToEnd();
            string e = p.StandardError.ReadToEnd();
            p.WaitForExit(120000);
            Console.WriteLine("exit=" + p.ExitCode + " out=" + o.Trim() + " err=" + e.Trim());
            return p.ExitCode;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("runner ERR " + ex.Message);
            return 99;
        }
    }
}
