using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Web.Script.Serialization;
using ShadowDance.RigRuntime;

// Pure Motion timing. Rendering, loading the JSON file and Unity are outside this measurement.
static class RigBench {
    static void Main(string[] args) {
        var json = new JavaScriptSerializer { MaxJsonLength=Int32.MaxValue };
        var rig = json.Deserialize<Rig>(File.ReadAllText(args[0]));
        var motion = new Motion(rig);
        motion.SelectSkin("costume");
        motion.Play("walk",false);
        var nanos = new double[30000];
        for (int i=0;i<2000;i++) motion.Seek((i%997)/997.0*motion.Current.duration);
        GC.Collect();
        using (var process=Process.GetCurrentProcess()) {
            double cpu=process.TotalProcessorTime.TotalMilliseconds;
            int g0=GC.CollectionCount(0);
            for (int i=0;i<nanos.Length;i++) {
                long t=Stopwatch.GetTimestamp();
                motion.Seek((i%997)/997.0*motion.Current.duration);
                nanos[i]=(Stopwatch.GetTimestamp()-t)*(1e9/Stopwatch.Frequency);
            }
            cpu=process.TotalProcessorTime.TotalMilliseconds-cpu;
            Array.Sort(nanos);
            Console.WriteLine(String.Format(CultureInfo.InvariantCulture,
                "Seek n={0} p50={1:F0}ns p95={2:F0}ns CPU={3:F2}ms gen0={4} peakWorkingSet={5}",
                nanos.Length,nanos[nanos.Length/2],nanos[nanos.Length*95/100],cpu,GC.CollectionCount(0)-g0,process.PeakWorkingSet64));
        }
    }
}
