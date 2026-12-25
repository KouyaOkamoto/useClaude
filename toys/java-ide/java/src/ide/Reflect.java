package ide;

import java.io.IOException;
import java.io.InputStream;
import java.lang.annotation.Annotation;
import java.lang.annotation.ElementType;
import java.lang.annotation.Target;
import java.lang.reflect.AnnotatedType;
import java.lang.reflect.Constructor;
import java.lang.reflect.Executable;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Parameter;
import java.lang.reflect.RecordComponent;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import jdk.internal.access.SharedSecrets;
import jdk.internal.org.objectweb.asm.ClassReader;
import jdk.internal.org.objectweb.asm.ClassVisitor;
import jdk.internal.org.objectweb.asm.ClassWriter;
import jdk.internal.org.objectweb.asm.Handle;
import jdk.internal.org.objectweb.asm.MethodVisitor;
import jdk.internal.org.objectweb.asm.Opcodes;
import jdk.internal.org.objectweb.asm.RecordComponentVisitor;
import jdk.internal.org.objectweb.asm.Type;

import sun.misc.Unsafe;
import sun.reflect.annotation.TypeAnnotation;
import sun.reflect.annotation.TypeAnnotationParser;

/**
 * CheerpJ のリフレクションに欠けているものを補う。Class.isRecord はいつも false、getRecordComponents は null、Parameter の名前は arg0 になり、Field.getAnnotatedType は失敗するので、
 * JSON の変換（Jackson）が record を空にし、Spring が引数の名前を見つけられない。JDK のクラスは替えられないので、
 * 利用者のクラスと jar のクラスを読むときに、これらの呼び出しを同じ形の static メソッドに置き換える（adapt）。正しい答えは .class から読む。
 */
public final class Reflect {
    private Reflect() { }

    private static final int API = Opcodes.ASM8;
    private static final String ME = "ide/Reflect", CLASS = "java/lang/Class", PARAMETER = "java/lang/reflect/Parameter", METHOD = "java/lang/reflect/Method", FIELD = "java/lang/reflect/Field";
    /** Spring 7 のテストは JUnit 6 の computeIfAbsent を呼ぶ。IDE の JUnit 5 では、同じものが getOrComputeIfAbsent という名前になっている */
    private static final String STORE = "org/junit/jupiter/api/extension/ExtensionContext$Store";
    private static final byte[][] WORDS = { bytes("isRecord"), bytes("getRecordComponents"), bytes(PARAMETER), bytes("getAnnotatedType"), bytes("org/junit/jupiter/api/extension/ExtensionContext$Store") };

    private static byte[] bytes(String s) { return s.getBytes(StandardCharsets.ISO_8859_1); }

    // ------------------------------------------------------------------ 置き換え

    /** 置き換えるものがなければ、渡されたものをそのまま返す */
    static byte[] adapt(byte[] code) {
        if (!uses(code)) return code;
        try {
            ClassReader in = new ClassReader(code);
            String name = in.getClassName();
            if (name.startsWith("ide/")) return code;
            ClassWriter out = new ClassWriter(in, 0);
            Rewriter r = new Rewriter(out, names(in, "getRecordComponents"));
            in.accept(r, 0);
            return r.changed ? out.toByteArray() : code;
        } catch (RuntimeException e) { // 新しすぎる .class など
            return code;
        }
    }

    private static boolean uses(byte[] code) {
        for (int i = 0, n = code.length - 8; i < n; i++) {
            byte b = code[i];
            // R（ecord）か P（arameter）か Annotated か Extension を探す。ほとんどのクラスはここで終わる
            if (b == 'R' && code[i + 1] == 'e' && code[i + 2] == 'c' && code[i + 3] == 'o' || b == 'P' && code[i + 1] == 'a' && code[i + 2] == 'r' && code[i + 3] == 'a'
                    || b == 'A' && code[i + 1] == 'n' && code[i + 8] == 'd' && code[i + 7] == 'e'
                    || b == 'E' && code[i + 1] == 'x' && code[i + 2] == 't' && code[i + 3] == 'e' && code[i + 8] == 'n') {
                for (byte[] w : WORDS) if (contains(code, w)) return true;
                return false;
            }
        }
        return false;
    }

    private static boolean contains(byte[] code, byte[] word) {
        for (int i = 0, n = code.length - word.length; i <= n; i++) {
            if (code[i] == word[0] && code[i + 1] == word[1] && Arrays.equals(code, i, i + word.length, word, 0, word.length)) return true;
        }
        return false;
    }

    /** その文字列を "…" として持っているか */
    private static boolean names(ClassReader in, String text) {
        char[] buffer = new char[in.getMaxStringLength()];
        for (int i = 1; i < in.getItemCount(); i++) {
            int at = in.getItem(i);
            if (at > 0 && in.readByte(at - 1) == 8 && text.equals(in.readUTF8(at, buffer))) return true;
        }
        return false;
    }

    private static final class Rewriter extends ClassVisitor {
        /** "getRecordComponents" をリフレクションで呼ぶクラス（Jackson）では、Method.invoke も置き換える。呼び出し元が変わって権限の検査が変わるので、ほかのクラスではしない */
        private final boolean reflective;
        boolean changed;

        Rewriter(ClassVisitor out, boolean reflective) {
            super(API, out);
            this.reflective = reflective;
        }

        private String replaced(String owner, String name, String descriptor) {
            String to = switch (owner) {
                case CLASS -> name.equals("isRecord") || name.equals("getRecordComponents") ? "(Ljava/lang/Class;" : null;
                case PARAMETER -> name.equals("isNamePresent") || name.equals("getName") ? "(Ljava/lang/reflect/Parameter;" : null;
                case FIELD -> name.equals("getAnnotatedType") ? "(Ljava/lang/reflect/Field;" : null;
                case METHOD -> reflective && name.equals("invoke") ? "(Ljava/lang/reflect/Method;" : null;
                default -> null;
            };
            if (to == null) return null;
            changed = true;
            return to + descriptor.substring(1);
        }

        private Object handle(Object o) {
            if (!(o instanceof Handle h) || h.getTag() != Opcodes.H_INVOKEVIRTUAL) return o;
            String d = replaced(h.getOwner(), h.getName(), h.getDesc());
            return d == null ? o : new Handle(Opcodes.H_INVOKESTATIC, ME, h.getName(), d, false);
        }

        @Override public MethodVisitor visitMethod(int access, String name, String descriptor, String signature, String[] exceptions) {
            return new MethodVisitor(API, super.visitMethod(access, name, descriptor, signature, exceptions)) {
                @Override public void visitMethodInsn(int opcode, String owner, String name, String descriptor, boolean isInterface) {
                    if (opcode == Opcodes.INVOKEINTERFACE && owner.equals(STORE) && name.equals("computeIfAbsent")) {
                        changed = true;
                        name = "getOrComputeIfAbsent";
                    }
                    String d = opcode == Opcodes.INVOKEVIRTUAL ? replaced(owner, name, descriptor) : null;
                    if (d == null) super.visitMethodInsn(opcode, owner, name, descriptor, isInterface);
                    else super.visitMethodInsn(Opcodes.INVOKESTATIC, ME, name, d, false);
                }
                @Override public void visitInvokeDynamicInsn(String name, String descriptor, Handle bootstrap, Object... arguments) {
                    Object[] a = arguments.clone();
                    for (int i = 0; i < a.length; i++) a[i] = handle(a[i]);
                    super.visitInvokeDynamicInsn(name, descriptor, bootstrap, a);
                }
            };
        }
    }

    // ------------------------------------------------------------------ 置き換えた先

    public static boolean isRecord(Class<?> c) { return c.getSuperclass() == Record.class && Modifier.isFinal(c.getModifiers()); }

    public static RecordComponent[] getRecordComponents(Class<?> c) {
        if (!isRecord(c)) return null;
        Shape s = SHAPES.get(c);
        List<String[]> list = s.components;
        if (list.isEmpty()) { // .class を読めないとき。並びはフィールドの宣言順
            list = new ArrayList<>();
            for (Field f : c.getDeclaredFields()) if (!Modifier.isStatic(f.getModifiers())) list.add(new String[] { f.getName(), null });
        }
        try {
            RecordComponent[] out = new RecordComponent[list.size()];
            for (int i = 0; i < out.length; i++) {
                Field f = c.getDeclaredField(list.get(i)[0]);
                Method accessor = c.getDeclaredMethod(f.getName());
                RecordComponent r = (RecordComponent) UNSAFE.allocateInstance(RecordComponent.class);
                set(r, "clazz", c);
                set(r, "name", f.getName());
                set(r, "type", f.getType());
                set(r, "accessor", accessor);
                set(r, "signature", list.get(i)[1]);
                set(r, "declaredAnnotations", annotations(f, accessor));
                out[i] = r;
            }
            return out;
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("record を調べられません: " + c.getName(), e);
        }
    }

    /** 項目に付けた注釈は、フィールドとメソッドにも写されている */
    private static Map<Class<? extends Annotation>, Annotation> annotations(Field f, Method accessor) {
        Map<Class<? extends Annotation>, Annotation> m = new LinkedHashMap<>();
        for (Annotation[] list : new Annotation[][] { f.getDeclaredAnnotations(), accessor.getDeclaredAnnotations() }) {
            for (Annotation a : list) {
                Target t = a.annotationType().getAnnotation(Target.class);
                if (t == null || Arrays.asList(t.value()).contains(ElementType.RECORD_COMPONENT)) m.putIfAbsent(a.annotationType(), a);
            }
        }
        return m;
    }

    /** 型に付けた注釈（List<@NotBlank String> など）。Bean Validation が使う。CheerpJ には、フィールドの分を読むネイティブだけがない */
    public static AnnotatedType getAnnotatedType(Field f) {
        Class<?> c = f.getDeclaringClass();
        byte[] raw = null;
        try {
            byte[] code = code(c);
            if (code != null) raw = typeAnnotations(new ClassReader(code), f.getName(), Type.getDescriptor(f.getType()));
        } catch (RuntimeException e) {
            // 読めなければ、注釈なしとして扱う
        }
        return TypeAnnotationParser.buildAnnotatedType(raw, SharedSecrets.getJavaLangAccess().getConstantPool(c), f, c, f.getGenericType(), TypeAnnotation.TypeAnnotationTarget.FIELD);
    }

    /** フィールドの RuntimeVisibleTypeAnnotations の中身。定数の番号は、adapt のあとも変わらない */
    private static byte[] typeAnnotations(ClassReader in, String field, String descriptor) {
        char[] buffer = new char[in.getMaxStringLength()];
        int at = in.header + 6;
        at += 2 + 2 * in.readUnsignedShort(at);
        int fields = in.readUnsignedShort(at);
        at += 2;
        for (int i = 0; i < fields; i++) {
            boolean hit = field.equals(in.readUTF8(at + 2, buffer)) && descriptor.equals(in.readUTF8(at + 4, buffer));
            int attributes = in.readUnsignedShort(at + 6);
            at += 8;
            for (int j = 0; j < attributes; j++) {
                int size = in.readInt(at + 2);
                if (hit && "RuntimeVisibleTypeAnnotations".equals(in.readUTF8(at, buffer))) {
                    byte[] b = new byte[size];
                    for (int k = 0; k < size; k++) b[k] = (byte) in.readByte(at + 6 + k);
                    return b;
                }
                at += 6 + size;
            }
            if (hit) return null;
        }
        return null;
    }

    public static boolean isNamePresent(Parameter p) { return p.isNamePresent() || name(p) != null; }

    public static String getName(Parameter p) {
        String n = p.isNamePresent() ? null : name(p);
        return n == null ? p.getName() : n;
    }

    private static String name(Parameter p) {
        Executable e = p.getDeclaringExecutable();
        List<String> names = SHAPES.get(e.getDeclaringClass()).parameters.get(key(e));
        if (names == null || names.size() != e.getParameterCount()) return null;
        Parameter[] all = e.getParameters();
        for (int i = 0; i < all.length; i++) if (all[i].equals(p)) return names.get(i);
        return null;
    }

    private static String key(Executable e) {
        return e instanceof Method m ? m.getName() + Type.getMethodDescriptor(m) : "<init>" + Type.getConstructorDescriptor((Constructor<?>) e);
    }

    public static Object invoke(Method m, Object target, Object[] arguments) throws IllegalAccessException, InvocationTargetException {
        if (m.getDeclaringClass() == Class.class && target instanceof Class<?> c) {
            if (m.getName().equals("isRecord")) return isRecord(c);
            if (m.getName().equals("getRecordComponents")) return getRecordComponents(c);
        }
        return m.invoke(target, arguments);
    }

    // ------------------------------------------------------------------ .class から読む

    private static final class Shape {
        /** [名前, 総称型の書き方か null] */
        final List<String[]> components = new ArrayList<>();
        /** メソッド名 + 記述子 → 引数の名前（javac の -parameters で入る） */
        final Map<String, List<String>> parameters = new HashMap<>();
    }

    private static final ClassValue<Shape> SHAPES = new ClassValue<>() {
        @Override protected Shape computeValue(Class<?> c) {
            Shape s = new Shape();
            byte[] code = code(c);
            if (code == null) return s;
            try {
                new ClassReader(code).accept(new ClassVisitor(API) {
                    @Override public RecordComponentVisitor visitRecordComponent(String name, String descriptor, String signature) {
                        s.components.add(new String[] { name, signature });
                        return null;
                    }
                    @Override public MethodVisitor visitMethod(int access, String name, String descriptor, String signature, String[] exceptions) {
                        List<String> names = new ArrayList<>();
                        return new MethodVisitor(API) {
                            @Override public void visitParameter(String parameter, int flags) {
                                names.add(parameter);
                                s.parameters.put(name + descriptor, names);
                            }
                        };
                    }
                }, ClassReader.SKIP_CODE);
            } catch (RuntimeException e) {
                // 読めなければ、もとの動きのまま
            }
            return s;
        }
    };

    private static byte[] code(Class<?> c) {
        ClassLoader l = c.getClassLoader();
        if (l == null) return null;
        if (l instanceof Main.Loader m && m.code(c.getName()) != null) return m.code(c.getName());
        try (InputStream in = l.getResourceAsStream(c.getName().replace('.', '/') + ".class")) {
            return in == null ? null : in.readAllBytes();
        } catch (IOException e) {
            return null;
        }
    }

    // ------------------------------------------------------------------ RecordComponent を作る

    private static final Unsafe UNSAFE;
    static {
        try {
            Field f = Unsafe.class.getDeclaredField("theUnsafe");
            f.setAccessible(true);
            UNSAFE = (Unsafe) f.get(null);
        } catch (ReflectiveOperationException e) {
            throw new ExceptionInInitializerError(e);
        }
    }

    @SuppressWarnings("deprecation")
    private static void set(RecordComponent r, String field, Object value) throws NoSuchFieldException {
        UNSAFE.putObject(r, UNSAFE.objectFieldOffset(RecordComponent.class.getDeclaredField(field)), value);
    }
}
