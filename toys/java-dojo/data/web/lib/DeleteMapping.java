import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** DELETE リクエストを受けるメソッドの印（Spring の @DeleteMapping にあたる）。value はパス（"/users/{id}" など） */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface DeleteMapping {
    String value();
}
