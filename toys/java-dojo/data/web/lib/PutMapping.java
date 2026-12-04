import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

/** PUT リクエストを受けるメソッドの印（Spring の @PutMapping にあたる）。value はパス（"/users/{id}" など） */
@Retention(RetentionPolicy.RUNTIME)
@Target(ElementType.METHOD)
public @interface PutMapping {
    String value();
}
