package server

import (
	"bomb-srpg/server/api"
	"log/slog"
	"net/http"
	"time"
)

func SecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; "+
			"frame-ancestors 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		next.ServeHTTP(w, r)
	})
}

type statusRecorder struct {
	http.ResponseWriter
	status int
}

func (s *statusRecorder) WriteHeader(code int) {
	if s.status == 0 && code >= http.StatusOK {
		s.status = code
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *statusRecorder) Write(b []byte) (int, error) {
	if s.status == 0 {
		s.status = http.StatusOK
	}
	return s.ResponseWriter.Write(b)
}

func (s *statusRecorder) Unwrap() http.ResponseWriter {
	return s.ResponseWriter
}

const maxLoggedClientBytes = 128

func AccessLog(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		rec := &statusRecorder{ResponseWriter: w}
		next.ServeHTTP(rec, r)
		if rec.status == 0 {
			rec.status = http.StatusOK
		}
		level := slog.LevelInfo
		switch {
		case rec.status >= http.StatusInternalServerError:
			level = slog.LevelError
		case r.Pattern == "GET /api/health" && rec.status == http.StatusOK:
			level = slog.LevelDebug
		}
		logger.LogAttrs(r.Context(), level, "request",
			slog.String("method", r.Method[:min(len(r.Method), maxLoggedClientBytes)]),
			slog.String("pattern", r.Pattern),
			slog.String("path", r.URL.Path[:min(len(r.URL.Path), maxLoggedClientBytes)]),
			slog.Int("status", rec.status),
			slog.Duration("duration", time.Since(start)),
		)
	})
}

func RecoverPanic(logger *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if rec := recover(); rec != nil {
				logger.Error("panic recovered", "panic", rec, "method", r.Method, "path", r.URL.Path)
				writeError(w, http.StatusInternalServerError, api.Internal, "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

type secureStripper struct {
	http.ResponseWriter
	wroteHeader bool
}

func (s *secureStripper) WriteHeader(code int) {
	if !s.wroteHeader && code >= http.StatusOK {
		s.wroteHeader = true
		header := s.Header()
		values := header.Values("Set-Cookie")
		header.Del("Set-Cookie")
		for _, value := range values {
			if cookie, err := http.ParseSetCookie(value); err == nil {
				cookie.Secure = false
				value = cookie.String()
			}
			header.Add("Set-Cookie", value)
		}
	}
	s.ResponseWriter.WriteHeader(code)
}

func (s *secureStripper) Write(b []byte) (int, error) {
	if !s.wroteHeader {
		s.WriteHeader(http.StatusOK)
	}
	return s.ResponseWriter.Write(b)
}

func (s *secureStripper) Unwrap() http.ResponseWriter {
	return s.ResponseWriter
}

func WithoutSecureCookies(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		next.ServeHTTP(&secureStripper{ResponseWriter: w}, r)
	})
}
