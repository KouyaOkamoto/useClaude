import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/**
 * 例外をレスポンスに変えるメソッドの印（Spring の @ExceptionHandler にあたる）。
 * value の例外（とその子）が起きたときに呼ばれる。メソッドはその例外を1つ受け取り、HttpResponse を返す
 */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface ExceptionHandler {
    Class<? extends Exception> value();
}
