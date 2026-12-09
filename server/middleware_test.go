package server

import (
	"bytes"
	"encoding/json/v2"
	"log/slog"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

func discardLogger() *slog.Logger {
	return slog.New(slog.DiscardHandler)
}

func TestRecoverPanic_RecoversTo500(t *testing.T) {
	panicking := http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("Unexpected error")
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)

	RecoverPanic(discardLogger(), panicking).ServeHTTP(rec, req)

	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if want := `{"code":"internal","message":"internal error"}` + "\n"; rec.Body.String() != want {
		t.Errorf("body = %q, want %q", rec.Body.String(), want)
	}
}

func TestRecoverPanic_PassesThrough(t *testing.T) {
	ok := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusTeapot)
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)

	RecoverPanic(discardLogger(), ok).ServeHTTP(rec, req)

	if rec.Code != http.StatusTeapot {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusTeapot)
	}
}

func TestSecurityHeaders(t *testing.T) {
	nextCalled := false
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		nextCalled = true
		w.WriteHeader(http.StatusOK)
	})

	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	SecurityHeaders(next).ServeHTTP(rec, req)

	if !nextCalled {
		t.Fatal("next handler was not called")
	}
	if rec.Code != http.StatusOK {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusOK)
	}

	want := map[string]string{
		"X-Content-Type-Options":    "nosniff",
		"X-Frame-Options":           "DENY",
		"Strict-Transport-Security": "max-age=63072000; includeSubDomains",
		"Referrer-Policy":           "strict-origin-when-cross-origin",
		"Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; " +
			"frame-ancestors 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
	}
	for name, val := range want {
		if got := rec.Header().Get(name); got != val {
			t.Errorf("header %s = %q, want %q", name, got, val)
		}
	}
}

func accessLines(t *testing.T, h func(*slog.Logger) http.Handler, req *http.Request) []map[string]any {
	t.Helper()
	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug}))
	h(logger).ServeHTTP(httptest.NewRecorder(), req)

	var lines []map[string]any
	for raw := range bytes.Lines(buf.Bytes()) {
		var line map[string]any
		if err := json.Unmarshal(raw, &line); err != nil {
			t.Fatalf("decode log line: %v", err)
		}
		if line["msg"] == "request" {
			lines = append(lines, line)
		}
	}
	if len(lines) != 1 {
		t.Fatalf("request lines = %d, want 1", len(lines))
	}
	return lines
}

func TestAccessLog_Fields(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/rooms/AB12?token=sekret-query", nil)
	req.Header.Set("Cookie", "team1-token=sekret-header")

	line := accessLines(t, func(logger *slog.Logger) http.Handler {
		mux := http.NewServeMux()
		mux.HandleFunc("GET /rooms/{id}", func(http.ResponseWriter, *http.Request) {})
		return AccessLog(logger, mux)
	}, req)[0]

	wantKeys := []string{"duration", "level", "method", "msg", "path", "pattern", "status", "time"}
	if got := slices.Sorted(maps.Keys(line)); !slices.Equal(got, wantKeys) {
		t.Errorf("keys = %v, want %v", got, wantKeys)
	}
	want := map[string]any{"method": "GET", "pattern": "GET /rooms/{id}", "path": "/rooms/AB12"}
	for key, val := range want {
		if line[key] != val {
			t.Errorf("%s = %v, want %v", key, line[key], val)
		}
	}
	if _, ok := line["duration"].(float64); !ok {
		t.Errorf("duration = %#v, want a JSON number", line["duration"])
	}
	for key, val := range line {
		if s, ok := val.(string); ok && strings.Contains(s, "sekret") {
			t.Errorf("%s = %q leaks a query value or header", key, s)
		}
	}
}

type codeSpy struct {
	http.ResponseWriter
	codes []int
}

func (s *codeSpy) WriteHeader(code int) {
	s.codes = append(s.codes, code)
	s.ResponseWriter.WriteHeader(code)
}

func TestAccessLog_Status(t *testing.T) {
	tests := []struct {
		name   string
		handle http.HandlerFunc
		want   float64
		codes  []int
	}{
		{"nothing written", func(http.ResponseWriter, *http.Request) {}, 200, nil},
		{"write only", func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte("ok")) }, 200, nil},
		{"informational then final", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusEarlyHints)
			w.WriteHeader(http.StatusNotFound)
		}, 404, []int{103, 404}},
		{"write then header", func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write([]byte("ok"))
			w.WriteHeader(http.StatusInternalServerError)
		}, 200, []int{500}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			spy := &codeSpy{}
			line := accessLines(t, func(logger *slog.Logger) http.Handler {
				h := AccessLog(logger, tt.handle)
				return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					spy.ResponseWriter = w
					h.ServeHTTP(spy, r)
				})
			}, httptest.NewRequest(http.MethodGet, "/", nil))[0]

			if line["status"] != tt.want {
				t.Errorf("status = %v, want %v", line["status"], tt.want)
			}
			if !slices.Equal(spy.codes, tt.codes) {
				t.Errorf("forwarded codes = %v, want %v", spy.codes, tt.codes)
			}
		})
	}
}

func TestAccessLog_Level(t *testing.T) {
	tests := []struct {
		name    string
		pattern string
		status  int
		want    string
	}{
		{"health 200", "GET /api/health", 200, "DEBUG"},
		{"health 307", "GET /api/health", 307, "INFO"},
		{"health 503", "GET /api/health", 503, "ERROR"},
		{"other 200", "GET /", 200, "INFO"},
		{"other 404", "GET /", 404, "INFO"},
		{"other 500", "GET /", 500, "ERROR"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/", nil)
			req.Pattern = tt.pattern

			line := accessLines(t, func(logger *slog.Logger) http.Handler {
				return AccessLog(logger, http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					w.WriteHeader(tt.status)
				}))
			}, req)[0]

			if line["level"] != tt.want {
				t.Errorf("level = %v, want %v", line["level"], tt.want)
			}
		})
	}
}

func TestAccessLog_TruncatesClientText(t *testing.T) {
	req := httptest.NewRequest(strings.Repeat("M", 200), "/"+strings.Repeat("p", 200), nil)

	line := accessLines(t, func(logger *slog.Logger) http.Handler {
		return AccessLog(logger, http.NotFoundHandler())
	}, req)[0]

	if want := strings.Repeat("M", 128); line["method"] != want {
		t.Errorf("method = %v, want %v", line["method"], want)
	}
	if want := "/" + strings.Repeat("p", 127); line["path"] != want {
		t.Errorf("path = %v, want %v", line["path"], want)
	}
}

func TestAccessLog_Panic(t *testing.T) {
	tests := []struct {
		name       string
		write      bool
		wantStatus float64
		wantLevel  string
	}{
		{"before any write", false, 500, "ERROR"},
		{"after a write", true, 200, "INFO"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			line := accessLines(t, func(logger *slog.Logger) http.Handler {
				return AccessLog(logger, RecoverPanic(discardLogger(), http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
					if tt.write {
						_, _ = w.Write([]byte("partial"))
					}
					panic("Unexpected error")
				})))
			}, httptest.NewRequest(http.MethodGet, "/", nil))[0]

			if line["status"] != tt.wantStatus || line["level"] != tt.wantLevel {
				t.Errorf("status, level = %v, %v, want %v, %v", line["status"], line["level"], tt.wantStatus, tt.wantLevel)
			}
		})
	}
}

func TestAccessLog_KeepsResponseController(t *testing.T) {
	var err error
	h := AccessLog(discardLogger(), http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		err = http.NewResponseController(w).Flush()
	}))

	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))

	if err != nil {
		t.Errorf("Flush() = %v, want nil", err)
	}
}

func TestWithoutSecureCookies(t *testing.T) {
	tests := []struct {
		name  string
		serve http.HandlerFunc
	}{
		{"implicit header on write", func(w http.ResponseWriter, _ *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1", Path: "/x", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
			_, _ = w.Write([]byte("body"))
		}},
		{"explicit header", func(w http.ResponseWriter, _ *http.Request) {
			http.SetCookie(w, &http.Cookie{Name: "a", Value: "1", Path: "/x", HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
			w.WriteHeader(http.StatusNoContent)
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rec := httptest.NewRecorder()

			WithoutSecureCookies(tt.serve).ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))

			want := []string{"a=1; Path=/x; HttpOnly; SameSite=Strict"}
			if got := rec.Result().Header.Values("Set-Cookie"); !slices.Equal(got, want) {
				t.Errorf("Set-Cookie = %q, want %q", got, want)
			}
		})
	}
}

func TestWithoutSecureCookies_KeepsExpiryAndOtherHeaders(t *testing.T) {
	h := WithoutSecureCookies(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "a", Path: "/x", MaxAge: -1, HttpOnly: true, Secure: true, SameSite: http.SameSiteStrictMode})
		w.Header().Set("X-Other", "kept")
		w.WriteHeader(http.StatusAccepted)
	}))
	rec := httptest.NewRecorder()

	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))

	want := []string{"a=; Path=/x; Max-Age=0; HttpOnly; SameSite=Strict"}
	if got := rec.Result().Header.Values("Set-Cookie"); !slices.Equal(got, want) {
		t.Errorf("Set-Cookie = %q, want %q", got, want)
	}
	if rec.Code != http.StatusAccepted || rec.Header().Get("X-Other") != "kept" {
		t.Errorf("status = %d, X-Other = %q, want 202 and kept", rec.Code, rec.Header().Get("X-Other"))
	}
}

func TestWithoutSecureCookies_KeepsResponseController(t *testing.T) {
	var err error
	h := WithoutSecureCookies(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		err = http.NewResponseController(w).Flush()
	}))

	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))

	if err != nil {
		t.Errorf("Flush() = %v, want nil", err)
	}
}
