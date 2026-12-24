package ide;

import java.io.Serializable;
import java.time.*;
import java.util.Calendar;
import java.util.Date;
import java.util.GregorianCalendar;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import java.util.TreeSet;

/**
 * テスト用の日付（scenario の --today）。利用者のコードの LocalDate.now() などを、ここの同じ形のメソッドに置き換えておき（Build.Dates）、
 * 幅の分だけずらす。時計は止めない。ずらすのはサーバーの中だけで、ふだんの幅は 0。Tomcat 自身の時計は変えない（セッションの期限が切れるため）。
 */
public final class Today {
    private Today() { }

    private static volatile long shift;
    /** 日付を使っているのに、置き換えられなかったファイル */
    private static final Set<String> missed = new TreeSet<>();

    static void set(long ms) { shift = ms; }

    static synchronized void done(String path, boolean ok) {
        if (ok) missed.remove(path); else missed.add(path);
    }

    static synchronized String missed() { return String.join("\n", missed); }

    /** 並列ストリームなどのスレッドは、どのグループにも入らない。ほかに動いているプログラム（▶ の実行）だけを除く */
    private static long shift() {
        if (shift == 0) return 0;
        RunGroup g = RunGroup.current();
        return g == null || g.server ? shift : 0;
    }

    private static final class Moving extends Clock implements Serializable {
        private static final long serialVersionUID = 1L;
        private final Clock base;
        Moving(Clock base) { this.base = base; }
        @Override public ZoneId getZone() { return base.getZone(); }
        @Override public Clock withZone(ZoneId z) { return new Moving(base.withZone(z)); }
        @Override public long millis() { return base.millis() + shift(); }
        @Override public Instant instant() { return base.instant().plusMillis(shift()); }
        @Override public boolean equals(Object o) { return o instanceof Moving m && m.base.equals(base); }
        @Override public int hashCode() { return base.hashCode(); }
        @Override public String toString() { return base.toString(); }
    }

    public static Clock systemDefaultZone() { return new Moving(Clock.systemDefaultZone()); }
    public static Clock systemUTC() { return new Moving(Clock.systemUTC()); }
    public static Clock system(ZoneId z) { return new Moving(Clock.system(z)); }
    public static Clock tickMillis(ZoneId z) { return Clock.tick(system(z), Duration.ofMillis(1)); }
    public static Clock tickSeconds(ZoneId z) { return Clock.tick(system(z), Duration.ofSeconds(1)); }
    public static Clock tickMinutes(ZoneId z) { return Clock.tick(system(z), Duration.ofMinutes(1)); }

    public static long currentTimeMillis() { return System.currentTimeMillis() + shift(); }

    // now(Clock) は、渡された時計に従う
    public static Instant nowInstant() { return Instant.now(systemUTC()); }
    public static Instant nowInstant(Clock c) { return Instant.now(c); }
    public static LocalDate nowLocalDate() { return LocalDate.now(systemDefaultZone()); }
    public static LocalDate nowLocalDate(ZoneId z) { return LocalDate.now(system(z)); }
    public static LocalDate nowLocalDate(Clock c) { return LocalDate.now(c); }
    public static LocalTime nowLocalTime() { return LocalTime.now(systemDefaultZone()); }
    public static LocalTime nowLocalTime(ZoneId z) { return LocalTime.now(system(z)); }
    public static LocalTime nowLocalTime(Clock c) { return LocalTime.now(c); }
    public static LocalDateTime nowLocalDateTime() { return LocalDateTime.now(systemDefaultZone()); }
    public static LocalDateTime nowLocalDateTime(ZoneId z) { return LocalDateTime.now(system(z)); }
    public static LocalDateTime nowLocalDateTime(Clock c) { return LocalDateTime.now(c); }
    public static ZonedDateTime nowZonedDateTime() { return ZonedDateTime.now(systemDefaultZone()); }
    public static ZonedDateTime nowZonedDateTime(ZoneId z) { return ZonedDateTime.now(system(z)); }
    public static ZonedDateTime nowZonedDateTime(Clock c) { return ZonedDateTime.now(c); }
    public static OffsetDateTime nowOffsetDateTime() { return OffsetDateTime.now(systemDefaultZone()); }
    public static OffsetDateTime nowOffsetDateTime(ZoneId z) { return OffsetDateTime.now(system(z)); }
    public static OffsetDateTime nowOffsetDateTime(Clock c) { return OffsetDateTime.now(c); }
    public static OffsetTime nowOffsetTime() { return OffsetTime.now(systemDefaultZone()); }
    public static OffsetTime nowOffsetTime(ZoneId z) { return OffsetTime.now(system(z)); }
    public static OffsetTime nowOffsetTime(Clock c) { return OffsetTime.now(c); }
    public static Year nowYear() { return Year.now(systemDefaultZone()); }
    public static Year nowYear(ZoneId z) { return Year.now(system(z)); }
    public static Year nowYear(Clock c) { return Year.now(c); }
    public static YearMonth nowYearMonth() { return YearMonth.now(systemDefaultZone()); }
    public static YearMonth nowYearMonth(ZoneId z) { return YearMonth.now(system(z)); }
    public static YearMonth nowYearMonth(Clock c) { return YearMonth.now(c); }
    public static MonthDay nowMonthDay() { return MonthDay.now(systemDefaultZone()); }
    public static MonthDay nowMonthDay(ZoneId z) { return MonthDay.now(system(z)); }
    public static MonthDay nowMonthDay(Clock c) { return MonthDay.now(c); }

    private static <C extends Calendar> C move(C c) {
        long s = shift();
        if (s != 0) c.setTimeInMillis(c.getTimeInMillis() + s);
        return c;
    }
    public static Calendar getInstance() { return move(Calendar.getInstance()); }
    public static Calendar getInstance(TimeZone z) { return move(Calendar.getInstance(z)); }
    public static Calendar getInstance(Locale l) { return move(Calendar.getInstance(l)); }
    public static Calendar getInstance(TimeZone z, Locale l) { return move(Calendar.getInstance(z, l)); }
    public static GregorianCalendar newGregorianCalendar() { return move(new GregorianCalendar()); }
    public static GregorianCalendar newGregorianCalendar(TimeZone z) { return move(new GregorianCalendar(z)); }
    public static GregorianCalendar newGregorianCalendar(Locale l) { return move(new GregorianCalendar(l)); }
    public static GregorianCalendar newGregorianCalendar(TimeZone z, Locale l) { return move(new GregorianCalendar(z, l)); }
    public static Date newDate() { return new Date(currentTimeMillis()); }
    /** Date::new が、数を受け取る形で使われたとき */
    public static Date newDate(long ms) { return new Date(ms); }
}
