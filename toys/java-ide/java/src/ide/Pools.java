package ide;

import java.lang.invoke.MethodHandles;
import java.lang.invoke.VarHandle;
import java.lang.reflect.Field;

import sun.misc.Unsafe;

/**
 * スレッドプール（ThreadPoolExecutor・ForkJoinPool）を shutdown するとページごと固まる、CheerpJ の不具合をよける。
 *
 * プールは閉じるときに SharedThreadContainer.closed（boolean）を VarHandle の compareAndSet で書き換える。JDK はこれを
 * 「まわりの 4 バイトを読んで、書けるまで繰り返す」で行うが、CheerpJ ではフィールドの置き方が違って永久に書けない。
 * int の compareAndSet は正しく動き、boolean も同じ形で入っているので、int 用の VarHandle に差し替える。
 */
final class Pools {
    private Pools() { }

    private static final class Holder { @SuppressWarnings("unused") volatile int value; }

    @SuppressWarnings("deprecation")
    static void install() throws ReflectiveOperationException {
        Field f = Unsafe.class.getDeclaredField("theUnsafe");
        f.setAccessible(true);
        Unsafe unsafe = (Unsafe) f.get(null);
        Class<?> shared = Class.forName("jdk.internal.vm.SharedThreadContainer");
        VarHandle handle = MethodHandles.lookup().findVarHandle(Holder.class, "value", int.class);
        unsafe.putLong(handle, offset(unsafe, handle, "fieldOffset"), unsafe.objectFieldOffset(shared.getDeclaredField("closed")));
        unsafe.putObject(handle, offset(unsafe, handle, "receiverType"), shared);
        Field closed = shared.getDeclaredField("CLOSED");
        unsafe.putObject(unsafe.staticFieldBase(closed), unsafe.staticFieldOffset(closed), handle);
    }

    @SuppressWarnings("deprecation")
    private static long offset(Unsafe unsafe, Object o, String name) throws NoSuchFieldException {
        for (Class<?> c = o.getClass(); c != null; c = c.getSuperclass()) {
            for (Field f : c.getDeclaredFields()) if (f.getName().equals(name)) return unsafe.objectFieldOffset(f);
        }
        throw new NoSuchFieldException(name);
    }
}
