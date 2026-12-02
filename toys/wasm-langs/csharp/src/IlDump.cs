// 小さな IL 逆アセンブラ（ildasm の簡易版）。System.Reflection.Metadata で dll を読み、
// 各メソッドの IL バイト列を OpCodes の表で命令名に戻す。
using System.Collections.Immutable;
using System.Diagnostics.CodeAnalysis;
using System.Reflection;
using System.Reflection.Emit;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Text;

namespace CsLab;

public static class IlDump
{
    static Dictionary<short, OpCode>? opcodes;

    [DynamicDependency(DynamicallyAccessedMemberTypes.PublicFields, typeof(OpCodes))]
    static Dictionary<short, OpCode> OpCodeTable()
    {
        if (opcodes != null) return opcodes;
        opcodes = new();
        foreach (var f in typeof(OpCodes).GetFields(BindingFlags.Public | BindingFlags.Static))
            if (f.GetValue(null) is OpCode op) opcodes[op.Value] = op;
        return opcodes;
    }

    public static string Dump(byte[] image)
    {
        using var pe = new PEReader(ImmutableArray.Create(image));
        var md = pe.GetMetadataReader();
        var sig = new SigProvider(md);
        var sb = new StringBuilder();
        var entryToken = pe.PEHeaders.CorHeader!.EntryPointTokenOrRelativeVirtualAddress;

        foreach (var th in md.TypeDefinitions)
        {
            var type = md.GetTypeDefinition(th);
            var typeName = TypeDefName(md, th);
            if (typeName == "<Module>") continue;
            var typeHead = (type.Attributes & TypeAttributes.Interface) != 0 ? ".class interface " : ".class ";
            sb.Append(typeHead).Append(typeName);
            if (!type.BaseType.IsNil) sb.Append(" extends ").Append(sig.TokenName(type.BaseType));
            sb.Append("\n{\n");

            foreach (var fh in type.GetFields())
            {
                var f = md.GetFieldDefinition(fh);
                var st = (f.Attributes & FieldAttributes.Static) != 0 ? "static " : "";
                sb.Append("  .field ").Append(st).Append(f.DecodeSignature(sig, null)).Append(' ')
                  .Append(md.GetString(f.Name)).Append('\n');
            }

            foreach (var mh in type.GetMethods())
            {
                var m = md.GetMethodDefinition(mh);
                var ms = m.DecodeSignature(sig, null);
                var st = (m.Attributes & MethodAttributes.Static) != 0 ? "static " : "";
                sb.Append("\n  .method ").Append(st).Append(ms.ReturnType).Append(' ')
                  .Append(md.GetString(m.Name)).Append('(').Append(string.Join(", ", ms.ParameterTypes)).Append(")\n  {\n");
                if (MetadataTokens.GetToken(mh) == entryToken) sb.Append("    .entrypoint\n");
                if (m.RelativeVirtualAddress == 0) { sb.Append("  }\n"); continue; }

                var body = pe.GetMethodBody(m.RelativeVirtualAddress);
                sb.Append("    .maxstack ").Append(body.MaxStack).Append('\n');
                if (!body.LocalSignature.IsNil)
                {
                    var locals = md.GetStandaloneSignature(body.LocalSignature).DecodeLocalSignature(sig, null);
                    sb.Append("    .locals (").Append(string.Join(", ", locals.Select((t, i) => $"{t} V_{i}"))).Append(")\n");
                }
                DumpIl(body.GetILBytes()!, sig, md, sb);
                sb.Append("  }\n");
            }
            sb.Append("}\n\n");
        }
        return sb.ToString();
    }

    static void DumpIl(byte[] il, SigProvider sig, MetadataReader md, StringBuilder sb)
    {
        var table = OpCodeTable();
        int i = 0;
        while (i < il.Length)
        {
            int start = i;
            short code = il[i++];
            if (code == 0xFE) code = unchecked((short)(0xFE00 | il[i++]));
            if (!table.TryGetValue(code, out var op)) { sb.Append($"    IL_{start:x4}: ??? 0x{code:x}\n"); continue; }
            sb.Append($"    IL_{start:x4}: {op.Name,-12}");
            switch (op.OperandType)
            {
                case OperandType.InlineNone: break;
                case OperandType.ShortInlineBrTarget: { var d = (sbyte)il[i++]; sb.Append($" IL_{i + d:x4}"); break; }
                case OperandType.InlineBrTarget: { var d = BitConverter.ToInt32(il, i); i += 4; sb.Append($" IL_{i + d:x4}"); break; }
                case OperandType.ShortInlineI: sb.Append(' ').Append(op == OpCodes.Ldc_I4_S ? (sbyte)il[i] : il[i]); i++; break;
                case OperandType.ShortInlineVar: sb.Append(' ').Append(il[i++]); break;
                case OperandType.InlineVar: sb.Append(' ').Append(BitConverter.ToUInt16(il, i)); i += 2; break;
                case OperandType.InlineI: sb.Append(' ').Append(BitConverter.ToInt32(il, i)); i += 4; break;
                case OperandType.InlineI8: sb.Append(' ').Append(BitConverter.ToInt64(il, i)); i += 8; break;
                case OperandType.ShortInlineR: sb.Append(' ').Append(BitConverter.ToSingle(il, i)); i += 4; break;
                case OperandType.InlineR: sb.Append(' ').Append(BitConverter.ToDouble(il, i)); i += 8; break;
                case OperandType.InlineString:
                {
                    var tok = BitConverter.ToInt32(il, i); i += 4;
                    var s = md.GetUserString(MetadataTokens.UserStringHandle(tok & 0xFFFFFF));
                    sb.Append(" \"").Append(s.Replace("\\", "\\\\").Replace("\n", "\\n").Replace("\"", "\\\"")).Append('"');
                    break;
                }
                case OperandType.InlineSwitch:
                {
                    var n = BitConverter.ToInt32(il, i); i += 4;
                    var baseOff = i + n * 4;
                    var targets = new List<string>();
                    for (int k = 0; k < n; k++) { targets.Add($"IL_{baseOff + BitConverter.ToInt32(il, i):x4}"); i += 4; }
                    sb.Append(" (").Append(string.Join(", ", targets)).Append(')');
                    break;
                }
                default: // InlineMethod / InlineField / InlineType / InlineTok / InlineSig
                {
                    var tok = BitConverter.ToInt32(il, i); i += 4;
                    sb.Append(' ').Append(sig.Token(tok));
                    break;
                }
            }
            sb.Append('\n');
        }
    }

    static string TypeDefName(MetadataReader md, TypeDefinitionHandle h)
    {
        var t = md.GetTypeDefinition(h);
        var name = md.GetString(t.Name);
        var decl = t.GetDeclaringType();
        if (!decl.IsNil) return TypeDefName(md, decl) + "/" + name;
        var ns = md.GetString(t.Namespace);
        return ns.Length == 0 ? name : ns + "." + name;
    }

    // シグネチャ（型の並び）を C# 風の文字列にする
    sealed class SigProvider(MetadataReader md) : ISignatureTypeProvider<string, object?>
    {
        public string GetPrimitiveType(PrimitiveTypeCode c) => c switch
        {
            PrimitiveTypeCode.Void => "void", PrimitiveTypeCode.Boolean => "bool", PrimitiveTypeCode.Char => "char",
            PrimitiveTypeCode.SByte => "sbyte", PrimitiveTypeCode.Byte => "byte", PrimitiveTypeCode.Int16 => "short",
            PrimitiveTypeCode.UInt16 => "ushort", PrimitiveTypeCode.Int32 => "int", PrimitiveTypeCode.UInt32 => "uint",
            PrimitiveTypeCode.Int64 => "long", PrimitiveTypeCode.UInt64 => "ulong", PrimitiveTypeCode.Single => "float",
            PrimitiveTypeCode.Double => "double", PrimitiveTypeCode.String => "string", PrimitiveTypeCode.Object => "object",
            PrimitiveTypeCode.IntPtr => "nint", PrimitiveTypeCode.UIntPtr => "nuint",
            PrimitiveTypeCode.TypedReference => "typedref", _ => c.ToString(),
        };
        public string GetTypeFromDefinition(MetadataReader r, TypeDefinitionHandle h, byte k) => TypeDefName(r, h);
        public string GetTypeFromReference(MetadataReader r, TypeReferenceHandle h, byte k)
        {
            var t = r.GetTypeReference(h);
            var name = r.GetString(t.Name);
            if (t.ResolutionScope.Kind == HandleKind.TypeReference)
                return GetTypeFromReference(r, (TypeReferenceHandle)t.ResolutionScope, k) + "/" + name;
            var ns = r.GetString(t.Namespace);
            var full = ns.Length == 0 ? name : ns + "." + name;
            if (t.ResolutionScope.Kind == HandleKind.AssemblyReference)
                full = "[" + r.GetString(r.GetAssemblyReference((AssemblyReferenceHandle)t.ResolutionScope).Name) + "]" + full;
            return full;
        }
        public string GetTypeFromSpecification(MetadataReader r, object? g, TypeSpecificationHandle h, byte k) =>
            r.GetTypeSpecification(h).DecodeSignature(this, g);
        public string GetSZArrayType(string e) => e + "[]";
        public string GetArrayType(string e, ArrayShape s) => e + "[" + new string(',', s.Rank - 1) + "]";
        public string GetByReferenceType(string e) => e + "&";
        public string GetPointerType(string e) => e + "*";
        public string GetPinnedType(string e) => e + " pinned";
        public string GetGenericInstantiation(string g, ImmutableArray<string> a) => g + "<" + string.Join(", ", a) + ">";
        public string GetGenericTypeParameter(object? g, int i) => "!" + i;
        public string GetGenericMethodParameter(object? g, int i) => "!!" + i;
        public string GetFunctionPointerType(MethodSignature<string> s) => "method " + s.ReturnType + "*(" + string.Join(", ", s.ParameterTypes) + ")";
        public string GetModifiedType(string m, string u, bool req) => u;

        public string TokenName(EntityHandle h) => h.Kind switch
        {
            HandleKind.TypeDefinition => TypeDefName(md, (TypeDefinitionHandle)h),
            HandleKind.TypeReference => GetTypeFromReference(md, (TypeReferenceHandle)h, 0),
            HandleKind.TypeSpecification => GetTypeFromSpecification(md, null, (TypeSpecificationHandle)h, 0),
            _ => h.Kind.ToString(),
        };

        public string Token(int token)
        {
            try
            {
                var h = MetadataTokens.EntityHandle(token);
                switch (h.Kind)
                {
                    case HandleKind.MethodDefinition:
                    {
                        var m = md.GetMethodDefinition((MethodDefinitionHandle)h);
                        var s = m.DecodeSignature(this, null);
                        return $"{s.ReturnType} {TypeDefName(md, m.GetDeclaringType())}::{md.GetString(m.Name)}({string.Join(", ", s.ParameterTypes)})";
                    }
                    case HandleKind.MemberReference:
                    {
                        var r = md.GetMemberReference((MemberReferenceHandle)h);
                        var parent = r.Parent.Kind switch
                        {
                            HandleKind.TypeReference or HandleKind.TypeDefinition or HandleKind.TypeSpecification => TokenName(r.Parent),
                            _ => r.Parent.Kind.ToString(),
                        };
                        var name = md.GetString(r.Name);
                        if (r.GetKind() == MemberReferenceKind.Field)
                            return $"{r.DecodeFieldSignature(this, null)} {parent}::{name}";
                        var s = r.DecodeMethodSignature(this, null);
                        return $"{s.ReturnType} {parent}::{name}({string.Join(", ", s.ParameterTypes)})";
                    }
                    case HandleKind.MethodSpecification:
                    {
                        var spec = md.GetMethodSpecification((MethodSpecificationHandle)h);
                        var args = spec.DecodeSignature(this, null);
                        return Token(MetadataTokens.GetToken(spec.Method)) + " <" + string.Join(", ", args) + ">";
                    }
                    case HandleKind.FieldDefinition:
                    {
                        var f = md.GetFieldDefinition((FieldDefinitionHandle)h);
                        return $"{f.DecodeSignature(this, null)} {TypeDefName(md, f.GetDeclaringType())}::{md.GetString(f.Name)}";
                    }
                    case HandleKind.TypeDefinition or HandleKind.TypeReference or HandleKind.TypeSpecification:
                        return TokenName(h);
                    default:
                        return $"0x{token:x8}";
                }
            }
            catch { return $"0x{token:x8}"; }
        }
    }
}
