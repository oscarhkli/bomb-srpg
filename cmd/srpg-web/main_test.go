package main

import (
	"bytes"
	"context"
	"encoding/json/v2"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestLogLevelFromEnv(t *testing.T) {
	tests := []struct {
		name string
		env  string
		want slog.Level
	}{
		{name: "empty defaults to info", env: "", want: slog.LevelInfo},
		{name: "debug", env: "debug", want: slog.LevelDebug},
		{name: "case-insensitive", env: "DEBUG", want: slog.LevelDebug},
		{name: "warn", env: "warn", want: slog.LevelWarn},
		{name: "error", env: "error", want: slog.LevelError},
		{name: "unrecognized defaults to info", env: "bogus", want: slog.LevelInfo},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := logLevelFromEnv(tt.env); got != tt.want {
				t.Errorf("logLevelFromEnv(%q) = %v, want %v", tt.env, got, tt.want)
			}
		})
	}
}

func TestCheckHealth(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want bool
	}{
		{name: "no args", args: nil, want: false},
		{name: "healthcheck arg", args: []string{"healthcheck"}, want: true},
		{name: "other arg", args: []string{"serve"}, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := checkHealth(tt.args); got != tt.want {
				t.Errorf("checkHealth(%v) = %v, want %v", tt.args, got, tt.want)
			}
		})
	}
}

func TestRunHealthCheck(t *testing.T) {
	tests := []struct {
		name        string
		statusCode  int
		unreachable bool
		want        int
	}{
		{name: "200 response", statusCode: http.StatusOK, want: 0},
		{name: "non-200 response", statusCode: http.StatusInternalServerError, want: 1},
		{name: "unreachable", unreachable: true, want: 1},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tt.statusCode)
			}))
			url := srv.URL
			if tt.unreachable {
				srv.Close()
			} else {
				defer srv.Close()
			}

			if got := runHealthCheck(context.Background(), url); got != tt.want {
				t.Errorf("runHealthCheck() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestRunHealthCheck_DeadlineExceeded(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-release
	}))
	defer srv.Close()
	defer close(release)

	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()

	if got := runHealthCheck(ctx, srv.URL); got != 1 {
		t.Errorf("runHealthCheck() = %d, want 1", got)
	}
}

func TestListenAddr(t *testing.T) {
	tests := []struct {
		name    string
		port    string
		want    string
		wantErr bool
	}{
		{name: "unset defaults to 8080", port: "", want: ":8080"},
		{name: "valid port", port: "54321", want: ":54321"},
		{name: "lowest port", port: "1", want: ":1"},
		{name: "highest port", port: "65535", want: ":65535"},
		{name: "leading zeros are canonicalized", port: "080", want: ":80"},
		{name: "explicit plus sign", port: "+80", want: ":80"},
		{name: "zero", port: "0", wantErr: true},
		{name: "above range", port: "65536", wantErr: true},
		{name: "negative", port: "-1", wantErr: true},
		{name: "service name", port: "http", wantErr: true},
		{name: "host and port", port: "127.0.0.1:80", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := listenAddr(func(string) string { return tt.port })
			if (err != nil) != tt.wantErr {
				t.Fatalf("listenAddr(%q) error = %v, wantErr %v", tt.port, err, tt.wantErr)
			}
			if got != tt.want {
				t.Errorf("listenAddr(%q) = %q, want %q", tt.port, got, tt.want)
			}
		})
	}
}

func TestNewHandlerRejectsDuplicateKeys(t *testing.T) {
	const slots = `"p1Slots":[{"archetype":"King","role":"King"},{"archetype":"Fighter","role":"Normal"}],` +
		`"p2Slots":[{"archetype":"King","role":"King"},{"archetype":"Witch","role":"Normal"}]`
	tests := []struct {
		name string
		body string
		want int
	}{
		{"exact keys", `{"gameCfg":{"stagePreset":"Plain","maxTurns":10,` + slots + `}}`, http.StatusCreated},
		{"duplicate key", `{"gameCfg":{"stagePreset":"Plain","stagePreset":"Plain","maxTurns":10,` + slots + `}}`, http.StatusBadRequest},
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	h := newHandler(ctx, slog.New(slog.DiscardHandler), t.TempDir(), false)

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, "/api/match-rooms", nil))
			location := rr.Header().Get("Location")

			rr = httptest.NewRecorder()
			h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, location+"/match", strings.NewReader(tt.body)))
			if rr.Code != tt.want {
				t.Errorf("status = %d, want %d, body %q", rr.Code, tt.want, rr.Body.String())
			}
		})
	}
}

type panicOn struct {
	slog.Handler
	message string
}

func (p panicOn) Handle(ctx context.Context, r slog.Record) error {
	if r.Message == p.message {
		panic("forced by test")
	}
	return p.Handler.Handle(ctx, r)
}

type requestLine struct {
	Msg     string `json:"msg"`
	Level   string `json:"level"`
	Pattern string `json:"pattern"`
	Status  int    `json:"status"`
}

func serveLogged(t *testing.T, webDir, panicMessage string, req *http.Request) requestLine {
	t.Helper()
	var buf bytes.Buffer
	jsonHandler := slog.NewJSONHandler(&buf, &slog.HandlerOptions{Level: slog.LevelDebug})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	h := newHandler(ctx, slog.New(panicOn{jsonHandler, panicMessage}), webDir, false)

	h.ServeHTTP(httptest.NewRecorder(), req)

	var lines []requestLine
	for raw := range bytes.Lines(buf.Bytes()) {
		var line requestLine
		if err := json.Unmarshal(raw, &line); err != nil {
			t.Fatalf("decode log line: %v", err)
		}
		if line.Msg == "request" {
			lines = append(lines, line)
		}
	}
	if len(lines) != 1 {
		t.Fatalf("request lines = %d, want 1", len(lines))
	}
	return lines[0]
}

func TestNewHandlerAccessLog(t *testing.T) {
	webDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(webDir, "index.html"), []byte("<html></html>"), 0o600); err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name            string
		method          string
		path            string
		ifModifiedSince string
		want            requestLine
	}{
		{name: "health", method: http.MethodGet, path: "/api/health", want: requestLine{"request", "DEBUG", "GET /api/health", 200}},
		{name: "static file", method: http.MethodGet, path: "/", want: requestLine{"request", "INFO", "GET /", 200}},
		{name: "not modified", method: http.MethodGet, path: "/", ifModifiedSince: "Fri, 01 Jan 2100 00:00:00 GMT", want: requestLine{"request", "INFO", "GET /", 304}},
		{name: "unrouted method", method: http.MethodPost, path: "/nope", want: requestLine{"request", "INFO", "", 405}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, nil)
			if tt.ifModifiedSince != "" {
				req.Header.Set("If-Modified-Since", tt.ifModifiedSince)
			}

			if got := serveLogged(t, webDir, "", req); got != tt.want {
				t.Errorf("line = %+v, want %+v", got, tt.want)
			}
		})
	}
}

func TestNewHandlerAccessLogsPanic(t *testing.T) {
	req := httptest.NewRequest(http.MethodPost, "/api/match-rooms", nil)

	got := serveLogged(t, t.TempDir(), "match room created", req)

	if want := (requestLine{"request", "ERROR", "POST /api/match-rooms", 500}); got != want {
		t.Errorf("line = %+v, want %+v", got, want)
	}
}

func TestInsecureCookies(t *testing.T) {
	tests := []struct {
		name    string
		value   string
		want    bool
		wantErr bool
	}{
		{name: "unset is false", value: "", want: false},
		{name: "1", value: "1", want: true},
		{name: "true", value: "true", want: true},
		{name: "0", value: "0", want: false},
		{name: "false", value: "false", want: false},
		{name: "unrecognized", value: "maybe", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := insecureCookies(func(key string) string {
				if key != "INSECURE_COOKIES" {
					t.Errorf("getenv(%q), want INSECURE_COOKIES", key)
				}
				return tt.value
			})
			if (err != nil) != tt.wantErr {
				t.Fatalf("insecureCookies(%q) error = %v, wantErr %v", tt.value, err, tt.wantErr)
			}
			if got != tt.want {
				t.Errorf("insecureCookies(%q) = %v, want %v", tt.value, got, tt.want)
			}
		})
	}
}

func TestNewHandlerTokenCookieSecure(t *testing.T) {
	tests := []struct {
		name           string
		insecureCookie bool
		want           bool
	}{
		{name: "default", want: true},
		{name: "INSECURE_COOKIES", insecureCookie: true, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			t.Cleanup(cancel)
			h := newHandler(ctx, slog.New(slog.DiscardHandler), t.TempDir(), tt.insecureCookie)
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, "/api/match-rooms", nil))
			roomPath := rr.Header().Get("Location")
			body := `{"gameCfg":{"stagePreset":"Plain","maxTurns":10,"p1Slots":[{"archetype":"King","role":"King"},{"archetype":"Fighter","role":"Normal"}],` +
				`"p2Slots":[{"archetype":"King","role":"King"},{"archetype":"Witch","role":"Normal"}]}}`
			rr = httptest.NewRecorder()

			h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, roomPath+"/match", strings.NewReader(body)))

			cookies := rr.Result().Cookies()
			if len(cookies) != 2 {
				t.Fatalf("got %d cookies, want 2 (status %d, body %q)", len(cookies), rr.Code, rr.Body.String())
			}
			for _, c := range cookies {
				if c.Secure != tt.want {
					t.Errorf("cookie %s Secure = %v, want %v", c.Name, c.Secure, tt.want)
				}
			}
		})
	}
}

func TestNewHandlerCrossOriginProtection(t *testing.T) {
	const slots = `"p1Slots":[{"archetype":"King","role":"King"},{"archetype":"Fighter","role":"Normal"}],` +
		`"p2Slots":[{"archetype":"King","role":"King"},{"archetype":"Witch","role":"Normal"}]`
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	h := newHandler(ctx, slog.New(slog.DiscardHandler), t.TempDir(), true)

	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, "/api/match-rooms", nil))
	room := rr.Header().Get("Location")
	rr = httptest.NewRecorder()
	h.ServeHTTP(rr, httptest.NewRequest(http.MethodPost, room+"/match", strings.NewReader(`{"gameCfg":{"stagePreset":"Plain","maxTurns":10,`+slots+`}}`)))
	if rr.Code != http.StatusCreated {
		t.Fatalf("create match status = %d, body %q", rr.Code, rr.Body.String())
	}
	cookies := rr.Result().Cookies()

	tests := []struct {
		name    string
		method  string
		path    string
		headers map[string]string
		cookies bool
		want    int
	}{
		{name: "no Sec-Fetch-Site and no cookie", method: http.MethodPost, path: room + "/match/reset", want: http.StatusUnauthorized},
		{name: "same-origin without a cookie", method: http.MethodPost, path: room + "/match/reset", headers: map[string]string{"Sec-Fetch-Site": "same-origin"}, want: http.StatusUnauthorized},
		{name: "same-origin with cookies", method: http.MethodPost, path: room + "/match/reset", headers: map[string]string{"Sec-Fetch-Site": "same-origin"}, cookies: true, want: http.StatusNoContent},
		{name: "same-site with cookies", method: http.MethodPost, path: room + "/match/reset", headers: map[string]string{"Sec-Fetch-Site": "same-site"}, cookies: true, want: http.StatusForbidden},
		{name: "cross-site with cookies", method: http.MethodPost, path: room + "/match/reset", headers: map[string]string{"Sec-Fetch-Site": "cross-site"}, cookies: true, want: http.StatusForbidden},
		{name: "foreign Origin with cookies", method: http.MethodPost, path: room + "/match/reset", headers: map[string]string{"Origin": "http://evil.example"}, cookies: true, want: http.StatusForbidden},
		{name: "cross-site GET", method: http.MethodGet, path: room + "/match/state", headers: map[string]string{"Sec-Fetch-Site": "cross-site"}, want: http.StatusOK},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			req := httptest.NewRequest(tt.method, tt.path, nil)
			for k, v := range tt.headers {
				req.Header.Set(k, v)
			}
			if tt.cookies {
				for _, c := range cookies {
					req.AddCookie(c)
				}
			}
			rr := httptest.NewRecorder()
			h.ServeHTTP(rr, req)
			if rr.Code != tt.want {
				t.Errorf("status = %d, want %d, body %q", rr.Code, tt.want, rr.Body.String())
			}
		})
	}
}
