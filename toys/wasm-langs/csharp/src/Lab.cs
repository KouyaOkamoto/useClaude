// ブラウザ内 C# の中身。Roslyn でコンパイル → 生成した .dll を読み込んで実行 → IL を逆アセンブル。
// JS とのやりとり（JSExport）は Program.cs。ここはローカルの .NET でもテストできるように JS に依存しない。
using System.Reflection;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace CsLab;

public static class Lab
{
    static List<MetadataReference>? references;
    static byte[]? lastImage;

    // dotnet new console と同じ「暗黙の using」
    const string ImplicitUsings =
        "global using System;\n" +
        "global using System.Collections.Generic;\n" +
        "global using System.IO;\n" +
        "global using System.Linq;\n" +
        "global using System.Text;\n" +
        "global using System.Threading;\n" +
        "global using System.Threading.Tasks;\n";

    // 参照アセンブリ（API の「型と名前だけ」の dll）は、この dll に埋め込んである（CsLab.csproj）
    static List<MetadataReference> References()
    {
        if (references != null) return references;
        var asm = typeof(Lab).Assembly;
        references = new();
        foreach (var name in asm.GetManifestResourceNames())
        {
            if (!name.StartsWith("ref/")) continue;
            using var s = asm.GetManifestResourceStream(name)!;
            using var ms = new MemoryStream();
            s.CopyTo(ms);
            references.Add(MetadataReference.CreateFromImage(ms.ToArray(), filePath: name[4..]));
        }
        return references;
    }

    public static string Version() =>
        $"Roslyn {typeof(CSharpCompilation).Assembly.GetName().Version} / .NET {Environment.Version} / C# {LanguageVersion.Latest.MapSpecifiedToEffectiveVersion().ToDisplayString()}";

    // 戻り値: 1行目が "OK" か "FAIL"、2行目以降がエラーと警告
    public static string Compile(string source, bool optimize)
    {
        lastImage = null;
        var parse = new CSharpParseOptions(LanguageVersion.Latest);
        var trees = new[]
        {
            CSharpSyntaxTree.ParseText(source, parse, path: "Program.cs", encoding: Encoding.UTF8),
            CSharpSyntaxTree.ParseText(ImplicitUsings, parse, path: "GlobalUsings.cs", encoding: Encoding.UTF8),
        };
        var options = new CSharpCompilationOptions(OutputKind.ConsoleApplication)
            .WithOptimizationLevel(optimize ? OptimizationLevel.Release : OptimizationLevel.Debug)
            .WithNullableContextOptions(NullableContextOptions.Enable)
            .WithAllowUnsafe(true)
            .WithConcurrentBuild(false); // ブラウザはスレッドなし
        var compilation = CSharpCompilation.Create("Program", trees, References(), options);

        using var pe = new MemoryStream();
        var result = compilation.Emit(pe);
        var sb = new StringBuilder(result.Success ? "OK\n" : "FAIL\n");
        foreach (var d in result.Diagnostics.Where(d => d.Severity >= DiagnosticSeverity.Warning)
                                            .OrderBy(d => d.Location.SourceSpan.Start))
        {
            var pos = d.Location.GetLineSpan();
            var where = d.Location.IsInSource ? $"{pos.Path}({pos.StartLinePosition.Line + 1},{pos.StartLinePosition.Character + 1}): " : "";
            sb.Append(where).Append(d.Severity == DiagnosticSeverity.Error ? "error " : "warning ")
              .Append(d.Id).Append(": ").Append(d.GetMessage()).Append('\n');
        }
        if (result.Success) lastImage = pe.ToArray();
        return sb.ToString();
    }

    public static int ImageSize => lastImage?.Length ?? 0;

    public static string Disassemble() => lastImage == null ? "" : IlDump.Dump(lastImage);

    // 実行。出力は write に少しずつ渡す（ブラウザでは JS へ送る）
    // 戻り値は終了コード（Main が int を返せばその値、未処理の例外なら 1）
    public static int Run(string stdin, Action<string> write)
    {
        if (lastImage == null) { write("先にコンパイルしてください\n"); return 1; }
        var outWriter = new CallbackWriter(write);
        // Console.In の読み出しはブラウザ版 .NET では使えない（PlatformNotSupported）。SetIn だけ使う
        var oldOut = Console.Out; var oldErr = Console.Error;
        Console.SetOut(outWriter); Console.SetError(outWriter); Console.SetIn(new StringReader(stdin));
        try
        {
            // 毎回新しいアセンブリとして読み込む（前回の static 変数は持ち越さない）
            var asm = Assembly.Load(lastImage);
            var entry = asm.EntryPoint!;
            var args = entry.GetParameters().Length == 0 ? null : new object[] { Array.Empty<string>() };
            var ret = entry.Invoke(null, args);
            outWriter.Flush();
            return ret is int code ? code : 0;
        }
        catch (TargetInvocationException e) when (e.InnerException != null)
        {
            outWriter.Flush();
            write("ハンドルされていない例外: " + TrimTrace(e.InnerException.ToString()) + "\n");
            return 1;
        }
        catch (Exception e)
        {
            outWriter.Flush();
            write("実行できませんでした: " + e + "\n");
            return 1;
        }
        finally
        {
            Console.SetOut(oldOut); Console.SetError(oldErr); Console.SetIn(TextReader.Null);
        }
    }

    // スタックトレースから、呼び出しの仕組み（リフレクション）の行を除く
    static string TrimTrace(string text)
    {
        var lines = text.Split('\n');
        string[] hidden = ["at System.Reflection.", "at System.RuntimeMethodHandle.", "at CsLab."];
        var kept = lines.TakeWhile(l => !hidden.Any(h => l.TrimStart().StartsWith(h)));
        return string.Join('\n', kept).TrimEnd();
    }

    // 改行ごと（または一定量ごと）に write を呼ぶ TextWriter
    sealed class CallbackWriter(Action<string> write) : TextWriter
    {
        readonly StringBuilder buf = new();
        public override Encoding Encoding => Encoding.UTF8;
        public override void Write(char value)
        {
            buf.Append(value);
            if (value == '\n' || buf.Length >= 4096) Flush();
        }
        public override void Write(string? value)
        {
            if (value == null) return;
            buf.Append(value);
            if (value.Contains('\n') || buf.Length >= 4096) Flush();
        }
        public override void Flush()
        {
            if (buf.Length == 0) return;
            var s = buf.ToString();
            buf.Clear();
            write(s);
        }
    }
}
