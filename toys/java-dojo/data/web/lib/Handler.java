/** リクエストを受けてレスポンスを返すもの。アプリ全体も、ルーターも、1つの URL の処理も、すべて Handler */
@FunctionalInterface
public interface Handler {
    HttpResponse handle(HttpRequest request) throws Exception;
}
