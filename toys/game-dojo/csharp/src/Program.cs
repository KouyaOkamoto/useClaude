// JS（workers/csharp-worker.js）から呼ぶ入口。中身は Lab.cs、エンジンは Engine.cs、スクリプトから使う型は Api.cs。
using System.Globalization;
using System.Runtime.InteropServices.JavaScript;

namespace GameDojo;

static partial class Interop
{
    [JSExport] internal static string Version() => Lab.Version();
    [JSExport] internal static string Compile(string[] names, string[] sources) => Lab.Compile(names, sources);
    [JSExport] internal static string Scripts() => Lab.Scripts();
    [JSExport] internal static string Load(string scene, int seed) => Lab.Load(scene, seed);
    [JSExport] internal static int Step(double dt, int down, int pressed, double mx, double my, int mflags, double lx, double ly) =>
        Lab.Step(dt, down, pressed, mx, my, mflags, lx, ly);
    [JSExport]
    [return: JSMarshalAs<JSType.MemoryView>]
    internal static ArraySegment<double> Commands() => Lab.Commands();
    [JSExport] internal static string Texts() => Lab.Texts();
    [JSExport] internal static int Overflow() => Lab.Overflow();
    [JSExport] internal static string Error() => Lab.Error();
    [JSExport] internal static string Snapshot(int selected) => Lab.Snapshot(selected);
    [JSExport] internal static void Set(int id, string path, string value) => Lab.Set(id, path, value);
    [JSExport] internal static string TakeOutput() => Lab.TakeOutput();
    [JSExport] internal static string TakeSave() => Lab.TakeSave();
    [JSExport] internal static void SetSave(string op, string key, string value) => Lab.SetSave(op, key, value);

    public static void Main()
    {
        // コンパイラのエラーメッセージを日本語にする（Roslyn の ja リソースを同梱）
        CultureInfo.CurrentUICulture = new CultureInfo("ja");
    }
}
