package org.junit.jupiter.params.provider;

import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;

import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.params.support.ParameterDeclarations;
import org.junit.platform.commons.PreconditionViolationException;

/**
 * @ValueSource の値を渡す。JUnit に入っているものの代わりに使う（ide.Main.JUnitLoader）。
 * 本物は基本型の配列を Serializable の配列に入れるが、CheerpJ 5.0 ではそこが ClassCastException になる
 */
class ValueArgumentsProvider extends AnnotationBasedArgumentsProvider<ValueSource> {
    @Override protected Stream<? extends Arguments> provideArguments(ParameterDeclarations parameters, ExtensionContext context, ValueSource s) {
        Object given = null;
        for (Object a : new Object[] {s.shorts(), s.bytes(), s.ints(), s.longs(), s.floats(), s.doubles(), s.chars(), s.booleans(), s.strings(), s.classes()}) {
            if (Array.getLength(a) == 0) continue;
            if (given != null) throw tooMany();
            given = a;
        }
        if (given == null) throw tooMany();
        List<Arguments> list = new ArrayList<>();
        for (int i = 0; i < Array.getLength(given); i++) list.add(Arguments.of(Array.get(given, i)));
        return list.stream();
    }

    private static PreconditionViolationException tooMany() {
        return new PreconditionViolationException("Exactly one type of input must be provided in the @ValueSource annotation");
    }
}
