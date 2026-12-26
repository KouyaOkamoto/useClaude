package app;

import java.util.Map;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestControllerAdvice;

/** 例外を、画面で使える JSON にする */
@RestControllerAdvice
public class ErrorHandler {

	/** 頼み方の間違い */
	@ExceptionHandler
	@ResponseStatus(HttpStatus.BAD_REQUEST)
	public Map<String, String> invalid(IllegalArgumentException e) {
		return Map.of("message", e.getMessage());
	}

	/** いまの状態ではできない（コイン不足など） */
	@ExceptionHandler
	@ResponseStatus(HttpStatus.CONFLICT)
	public Map<String, String> conflict(IllegalStateException e) {
		return Map.of("message", e.getMessage());
	}

}
