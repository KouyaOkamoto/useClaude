package org.apache.coyote;

/** setHook はこのパッケージの中からしか呼べないので、そのための窓口 */
public final class MemoryHook {
    private MemoryHook() { }

    public static void set(Request req, Response res, ActionHook hook) {
        req.setHook(hook);
        res.setHook(hook);
    }
}
