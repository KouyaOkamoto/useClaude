/**
 * ハンドラーの前後に処理をはさむもの（Servlet の Filter / Spring の HandlerInterceptor にあたる）。
 * next.handle(request) を呼ぶと次のフィルター（最後はハンドラー本体）へ進む。呼ばなければそこで打ち切り。
 */
@FunctionalInterface
public interface Filter {
    HttpResponse filter(HttpRequest request, Handler next) throws Exception;
}
