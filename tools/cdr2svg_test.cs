using System;
using System.Reflection;

class CdrToSvg
{
    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length < 2) { Console.Error.WriteLine("usage: in.cdr out.svg"); return 2; }
        try
        {
            Type t = Type.GetTypeFromProgID("CorelDRAW.Application");
            if (t == null) { Console.Error.WriteLine("CorelDRAW not registered"); return 3; }
            object app = Activator.CreateInstance(t);
            t.InvokeMember("Visible", BindingFlags.SetProperty, null, app, new object[] { false });
            object doc = t.InvokeMember("OpenDocument", BindingFlags.InvokeMethod, null, app, new object[] { args[0] });
            Type docT = doc.GetType();
            object filter = docT.InvokeMember("ExportEx", BindingFlags.InvokeMethod, null, doc,
                new object[] { args[1], 1345, 1, Type.Missing, Type.Missing });
            if (filter != null)
                filter.GetType().InvokeMember("Finish", BindingFlags.InvokeMethod, null, filter, null);
            docT.InvokeMember("Close", BindingFlags.InvokeMethod, null, doc, null);
            t.InvokeMember("Quit", BindingFlags.InvokeMethod, null, app, null);
            Console.WriteLine("ok");
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("ERR " + e.Message);
            return 4;
        }
    }
}

