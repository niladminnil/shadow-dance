using System;
using System.Diagnostics;

class Runner2
{
    static int Main(string[] args)
    {
        int mode = int.Parse(args[0]);
        var psi = new ProcessStartInfo();
        psi.FileName = args[1];
        psi.Arguments = string.Join(" ", args, 2, args.Length - 2);
        if (mode == 0)
        {
            psi.UseShellExecute = true;
            psi.CreateNoWindow = false;
        }
        else
        {
            psi.UseShellExecute = false;
            psi.CreateNoWindow = false;
            // 不重定向 stdio
        }
        try
        {
            var p = Process.Start(psi);
            p.WaitForExit(120000);
            Console.WriteLine("mode=" + mode + " exit=" + p.ExitCode);
            return p.ExitCode;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("ERR " + ex.Message);
            return 99;
        }
    }
}
