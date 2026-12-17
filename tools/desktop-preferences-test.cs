// Exercise the real desktop message handler and DPAPI store without a WebView.
using System;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;
using Map = System.Collections.Generic.Dictionary<string, object>;

namespace Microsoft.Web.WebView2.Core
{
    class CoreWebView2WebMessageReceivedEventArgs : EventArgs
    {
        public string Source;
        public string WebMessageAsJson;
    }

    class CoreWebView2
    {
        public event EventHandler<CoreWebView2WebMessageReceivedEventArgs> WebMessageReceived;
        readonly JavaScriptSerializer json = new JavaScriptSerializer();
        string reply;
        public void PostWebMessageAsJson(string text)
        {
            if (reply != null) throw new Exception("Duplicate desktop reply");
            reply = text;
        }
        public string Request(int port, string message)
        {
            reply = null;
            WebMessageReceived(this, new CoreWebView2WebMessageReceivedEventArgs {
                Source = "http://127.0.0.1:" + port + "/",
                WebMessageAsJson = message
            });
            if (reply == null) throw new Exception("Missing desktop reply");
            return reply;
        }
        public Map Send(string method, object patch = null, bool ok = true)
        {
            var message = json.Serialize(new { channel = "yingwu:preferences", id = 1, method, patch });
            var result = json.Deserialize<Map>(Request(5050, message));
            if (!Equals(result["ok"], ok)) throw new Exception("Unexpected reply to " + method);
            return result["value"] as Map;
        }
    }
}

class DesktopPreferencesTest
{
    static void Require(bool passed, string label)
    {
        if (!passed) throw new Exception(label);
    }

    static void Main(string[] args)
    {
        var root = args[0];
        var view = new CoreWebView2();
        int port = args[1] == "art" ? int.Parse(args[2]) : 5050;
        DesktopPreferences.Attach(view, port, root, delegate { });
        if (args[1] == "art")
        {
            // A new desktop instance for each message from the real JS store.
            Console.InputEncoding = Console.OutputEncoding = new System.Text.UTF8Encoding(false);
            Console.Write(view.Request(port, Console.In.ReadToEnd()));
            return;
        }
        var appearance = new string('A', 2046) + "🌤";
        var skins = new string('雾', 32766) + "🌤";
        switch (args[1])
        {
            case "seed":
                Require(view.Send("readUI") == null, "empty store");
                view.Send("write", new { ui = new { language = "ja", timelineUnit = "frames", boneDisplay = "{\"tone\":\"mint\"}" },
                    config = new { persona = "keep" } });
                view.Send("write", new { ui = new { theme = "classic" } });
                Require(Equals(view.Send("readUI")["boneDisplay"], "{\"tone\":\"mint\"}"), "legacy display");
                view.Send("write", new { ui = new { boneSkins = skins, boneDisplay = appearance } });
                view.Send("write", new { ui = new { theme = "atelier", ignored = true } });
                view.Send("write", new { ui = new { theme = "night" } }, false);
                view.Send("write", new { ui = new { boneSkins = skins + "x", theme = "classic" } }, false);
                view.Send("write", new { ui = new { boneDisplay = appearance + "x" } }, false);
                view.Send("write", new { ui = new { boneSkins = new object[0] } }, false);
                var ui = view.Send("readUI");
                Require(ui.Count == 5 && Equals(ui["theme"], "atelier"), "reject invalid patch");
                Require(Equals(ui["boneDisplay"], appearance) && Equals(ui["boneSkins"], skins), "UTF-16 bounds");
                break;
            case "window1":
                for (int i = 0; i < 15; ++i)
                    view.Send("write", new { ui = new { theme = "aurora", boneDisplay = "display" + i } });
                break;
            case "window2":
                for (int i = 0; i < 15; ++i)
                    view.Send("write", new { ui = new { boneSkins = "library" + i } });
                break;
            case "verify":
                var data = view.Send("readUI");
                Require(Equals(data["boneDisplay"], "display14") && Equals(data["boneSkins"], "library14"), "concurrent merge");
                Require(Equals(data["theme"], "aurora") && Equals(data["timelineUnit"], "frames"), "preserved timeline");
                Require(DesktopPreferences.ReadLanguage(root) == "ja", "preserved language");
                Require(Equals(((Map)view.Send("read")["config"])["persona"], "keep"), "preserved assistant config");
                break;
            default: throw new ArgumentException();
        }
    }
}
