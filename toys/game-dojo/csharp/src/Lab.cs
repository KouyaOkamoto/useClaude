// ブラウザ内 C# の中身。Roslyn でコンパイル → 生成した .dll を読み込み → Game を継承したクラスを動かす。
// JS とのやりとり（JSExport）は Program.cs。ここはローカルの .NET でもテストできるように JS に依存しない。
using System.Reflection;
using System.Reflection.Metadata;
using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;

namespace GameDojo;

public static class Lab
{
    static List<MetadataReference>? references;
    static byte[]? image;
    static Game? game;
    static readonly StringWriter output = new();
    static string lastError = "";

    // dotnet new console と同じ「暗黙の using」に、ゲームの API を足したもの
    const string ImplicitUsings =
        "global using System;\n" +
        "global using System.Collections.Generic;\n" +
        "global using System.Linq;\n" +
        "global using System.Text;\n" +
        "global using GameDojo;\n";

    // 参照アセンブリ（API の「型と名前だけ」の dll）は GameLab.dll に埋め込んである（Refs.props）。
    // ゲームの API は GameLab.dll 自身なので、読み込まれているものからメタデータを取り出して渡す
    static unsafe List<MetadataReference> References()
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
        if (!asm.TryGetRawMetadata(out byte* blob, out int length))
            throw new InvalidOperationException("ゲームの API を読み込めませんでした");
        var module = ModuleMetadata.CreateFromMetadata((IntPtr)blob, length);
        references.Add(AssemblyMetadata.Create(module).GetReference(filePath: "GameLab.dll"));
        return references;
    }

    public static string Version() =>
        $"Roslyn {typeof(CSharpCompilation).Assembly.GetName().Version} / .NET {Environment.Version} / C# {LanguageVersion.Latest.MapSpecifiedToEffectiveVersion().ToDisplayString()}";

    // 戻り値: 1行目が "OK" か "FAIL"、2行目以降がエラーと警告
    public static string Compile(string source)
    {
        image = null;
        game = null;
        var parse = new CSharpParseOptions(LanguageVersion.Latest);
        var trees = new[]
        {
            CSharpSyntaxTree.ParseText(source, parse, path: "Game.cs", encoding: Encoding.UTF8),
            CSharpSyntaxTree.ParseText(ImplicitUsings, parse, path: "GlobalUsings.cs", encoding: Encoding.UTF8),
        };
        var options = new CSharpCompilationOptions(OutputKind.DynamicallyLinkedLibrary)
            .WithOptimizationLevel(OptimizationLevel.Release)
            .WithNullableContextOptions(NullableContextOptions.Enable)
            .WithAllowUnsafe(true)
            .WithConcurrentBuild(false); // ブラウザはスレッドなし
        var compilation = CSharpCompilation.Create("UserGame", trees, References(), options);

        // PDB（行番号の情報）は出さない。ブラウザ版 .NET では PDB を書く処理がスレッド待ちで止まるため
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
        if (result.Success) image = pe.ToArray();
        return sb.ToString();
    }

    // コンパイルしたゲームを読み込んで Setup を呼ぶ。戻り値: 空文字なら成功、それ以外はエラーの説明
    public static string Start(int seed)
    {
        game = null;
        Frame.Reset();
        Frame.Elapsed = 0;
        Frame.Frames = 0;
        Frame.KeysDown = Frame.KeysPressed = 0;
        Frame.MouseFlags = 0;
        Frame.Rng = new Random(seed);
        Console.SetOut(output);
        Console.SetError(output);
        if (image == null) return "先にコンパイルしてください";
        var asm = Assembly.Load(image);
        var types = asm.GetTypes().Where(t => typeof(Game).IsAssignableFrom(t) && !t.IsAbstract).ToList();
        if (types.Count == 0) return "Game を継承したクラスが見つかりません（class MyGame : Game { ... } のように書きます）";
        if (types.Count > 1) return $"Game を継承したクラスが {types.Count} 個あります（{string.Join(", ", types.Select(t => t.Name))}）。1 つにしてください";
        var ctor = types[0].GetConstructor(Type.EmptyTypes);
        if (ctor == null) return $"{types[0].Name} に引数なしのコンストラクタがありません";
        return Guard(() =>
        {
            game = (Game)ctor.Invoke(null);
            game.Setup();
        }) ? "" : lastError;
    }

    // 1 フレーム進める。戻り値: 命令（数値）の個数。ゲームの中で例外が出たら -1（説明は Error()）
    public static int Step(double dt, int down, int pressed, double mx, double my, int mflags)
    {
        if (game == null) { lastError = "ゲームが始まっていません"; return -1; }
        Frame.KeysDown = (uint)down;
        Frame.KeysPressed = (uint)pressed;
        Frame.MouseX = (float)mx;
        Frame.MouseY = (float)my;
        Frame.MouseFlags = mflags;
        var g = game;
        if (!Guard(() => { g.Update((float)dt); g.Draw(); })) { game = null; return -1; }
        Frame.Elapsed += (float)dt;
        Frame.Frames++;
        return Frame.Count;
    }

    public static ArraySegment<double> Commands() => new(Frame.Cmds, 0, Frame.Count);
    public static string Texts() => Frame.Texts.ToString();
    public static int Overflow() => Frame.Overflow;
    public static void Reset() => Frame.Reset();
    public static string Error() => lastError;

    // Console.WriteLine などで出した文字を取り出す（取り出したら空にする）
    public static string TakeOutput()
    {
        var sb = output.GetStringBuilder();
        if (sb.Length == 0) return "";
        var s = sb.ToString();
        sb.Clear();
        return s;
    }

    static bool Guard(Action action)
    {
        try
        {
            action();
            return true;
        }
        catch (Exception e)
        {
            if (e is TargetInvocationException { InnerException: { } inner }) e = inner;
            lastError = Describe(e);
            return false;
        }
    }

    // 例外の説明。スタックトレースは GameLab（このファイルや Api.cs）の中を除いて、あなたのコードの部分だけ残す
    static string Describe(Exception e)
    {
        var sb = new StringBuilder($"{e.GetType().Name}: {e.Message}");
        foreach (var line in (e.StackTrace ?? "").Split('\n'))
        {
            var t = line.Trim();
            if (t.Length == 0 || t.Contains("GameDojo.") || t.Contains("System.")) continue;
            sb.Append("\n  ").Append(t);
        }
        return sb.ToString();
    }
}
