package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
	"encoding/json/jsontext"
	"encoding/json/v2"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

type brokenResponseWriter struct {
	header http.Header
	Code   int
}

func (b *brokenResponseWriter) Header() http.Header {
	if b.header == nil {
		b.header = make(http.Header)
	}
	return b.header
}

func (b *brokenResponseWriter) Write(bytes []byte) (int, error) {
	return 0, fmt.Errorf("network connection systematically aborted by peer")
}

func (b *brokenResponseWriter) WriteHeader(statusCode int) {
	if b.Code != 0 {
		return
	}
	b.Code = statusCode
}

func testEncodeFailure(t *testing.T, handler http.Handler, setup func() *http.Request, expectedStatus int) {
	t.Helper()
	req := setup()
	brokenWriter := &brokenResponseWriter{}
	handler.ServeHTTP(brokenWriter, req)
	if brokenWriter.Code != expectedStatus {
		t.Errorf("Expected initial header setup to attempt status %d, got %d", expectedStatus, brokenWriter.Code)
	}
}

func createTestRoomWithMatch(t *testing.T, opts ...Option) (string, room.HeldTokens, *ServerStateManager, *Handler) {
	t.Helper()

	roomID, s, h := newTestRoom(t, opts...)

	playerTokens := mustCreateMatch(t, s, roomID, validGameCfg())

	return roomID, playerTokens, s, h
}

func routedMux(h *Handler) *http.ServeMux {
	mux := http.NewServeMux()
	RegisterRoutes(mux, h)
	return mux
}

func serveRequest(t *testing.T, h *Handler, method, path, body string, header http.Header) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	maps.Copy(req.Header, header)
	rr := httptest.NewRecorder()
	routedMux(h).ServeHTTP(rr, req)
	return rr
}

func addTokenCookies(req *http.Request, tokens room.HeldTokens) {
	for i, token := range tokens {
		if token != "" {
			req.Header.Add("Cookie", fmt.Sprintf("team%d-token=%s", i+1, token))
		}
	}
}

func cookieHeader(tokens room.HeldTokens) http.Header {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	addTokenCookies(req, tokens)
	return req.Header
}

var wrongTokens = room.HeldTokens{"x", "x"}

func tokensFromCookies(cookies []*http.Cookie) room.HeldTokens {
	var tokens room.HeldTokens
	for _, cookie := range cookies {
		switch cookie.Name {
		case "team1-token":
			tokens[0] = cookie.Value
		case "team2-token":
			tokens[1] = cookie.Value
		}
	}
	return tokens
}

func onlyTeam(tokens room.HeldTokens, team int) room.HeldTokens {
	var held room.HeldTokens
	held[team-1] = tokens[team-1]
	return held
}

func doRequest(t *testing.T, h *Handler, method, path, body string, tokens room.HeldTokens) *httptest.ResponseRecorder {
	t.Helper()
	return serveRequest(t, h, method, path, body, cookieHeader(tokens))
}

func wireMoveCmd(unitID engine.UnitID, x, y int) api.TurnCommand {
	var cmd api.TurnCommand
	if err := cmd.FromMoveCommand(api.MoveCommand{Type: api.MoveCommandTypeMove, UnitID: int(unitID), Target: api.Coordinate{X: x, Y: y}}); err != nil {
		panic(err)
	}
	return cmd
}

func wirePlaceBombCmd(unitID engine.UnitID, x, y int) api.TurnCommand {
	var cmd api.TurnCommand
	if err := cmd.FromPlaceBombCommand(api.PlaceBombCommand{Type: api.PlaceBombCommandTypePlaceBomb, UnitID: int(unitID), Target: api.Coordinate{X: x, Y: y}}); err != nil {
		panic(err)
	}
	return cmd
}

func wireUnitMoved(evt api.GameEvent) (api.UnitMovedEvent, bool) {
	if got, err := evt.Discriminator(); err != nil || got != "unitMoved" {
		return api.UnitMovedEvent{}, false
	}
	v, err := evt.AsUnitMovedEvent()
	return v, err == nil
}

func wireBombPlaced(evt api.GameEvent) (api.BombPlacedEvent, bool) {
	if got, err := evt.Discriminator(); err != nil || got != "bombPlaced" {
		return api.BombPlacedEvent{}, false
	}
	v, err := evt.AsBombPlacedEvent()
	return v, err == nil
}

func wireMatchEnded(evt api.GameEvent) (api.MatchEndedEvent, bool) {
	if got, err := evt.Discriminator(); err != nil || got != "matchEnded" {
		return api.MatchEndedEvent{}, false
	}
	v, err := evt.AsMatchEndedEvent()
	return v, err == nil
}

func hasWireUnitMoved(gameEvents []api.GameEvent, unitID engine.UnitID) bool {
	return slices.ContainsFunc(gameEvents, func(evt api.GameEvent) bool {
		moved, ok := wireUnitMoved(evt)
		return ok && moved.UnitID == int(unitID)
	})
}

func hasWireBombPlacedBy(gameEvents []api.GameEvent, unitID engine.UnitID) bool {
	return slices.ContainsFunc(gameEvents, func(evt api.GameEvent) bool {
		placed, ok := wireBombPlaced(evt)
		return ok && placed.UnitID == int(unitID)
	})
}

func hasWireWinner(gameEvents []api.GameEvent, teamID int) bool {
	return slices.ContainsFunc(gameEvents, func(evt api.GameEvent) bool {
		ended, ok := wireMatchEnded(evt)
		return ok && ended.WinnerTeamID == teamID
	})
}

func TestWireEventHelpersCheckTheKind(t *testing.T) {
	var matchEnded api.GameEvent
	if err := matchEnded.FromMatchEndedEvent(api.MatchEndedEvent{WinnerTeamID: 2}); err != nil {
		t.Fatalf("building a matchEnded event: %v", err)
	}

	if _, ok := wireBombPlaced(matchEnded); ok {
		t.Error("wireBombPlaced accepted a matchEnded event")
	}
	if _, ok := wireUnitMoved(matchEnded); ok {
		t.Error("wireUnitMoved accepted a matchEnded event")
	}
	if ended, ok := wireMatchEnded(matchEnded); !ok || ended.WinnerTeamID != 2 {
		t.Errorf("wireMatchEnded = %+v, %v, want winner 2", ended, ok)
	}
}

func newTestRoom(t *testing.T, opts ...Option) (string, *ServerStateManager, *Handler) {
	t.Helper()
	s := NewServerStateManager(opts...)
	h := NewHandler(s)
	roomID, err := s.createMatchRoom()
	if err != nil {
		t.Fatalf("Failed to create room: %v", err)
	}
	return roomID, s, h
}

type failureSet uint

const (
	failRoom failureSet = 1 << iota
	failMatch
	failMissingAuth
	failInvalidToken
	failWrongTeam
	failRoomNoToken
	failRoomBadBody
)

type failureRoute struct {
	pattern  string
	query    string
	body     any
	cases    failureSet
	bareRoom bool
}

func testRouteFailures(t *testing.T, route failureRoute) {
	t.Helper()
	method, routePath, _ := strings.Cut(route.pattern, " ")
	body := ""
	if route.body != nil {
		jsonBody, err := json.Marshal(route.body)
		if err != nil {
			t.Fatalf("Failed to marshal request body: %v", err)
		}
		body = string(jsonBody)
	}
	authed := route.cases&(failMissingAuth|failInvalidToken|failWrongTeam) != 0

	callWithBody := func(t *testing.T, h *Handler, roomID string, tokens room.HeldTokens, reqBody string) *httptest.ResponseRecorder {
		t.Helper()
		path := strings.Replace(routePath, "{roomID}", roomID, 1) + route.query
		return doRequest(t, h, method, path, reqBody, tokens)
	}
	call := func(t *testing.T, h *Handler, roomID string, tokens room.HeldTokens) *httptest.ResponseRecorder {
		t.Helper()
		return callWithBody(t, h, roomID, tokens, body)
	}
	assertFailure := func(t *testing.T, rr *httptest.ResponseRecorder, wantStatus int, wantMsg string) {
		t.Helper()
		if status := rr.Code; status != wantStatus {
			t.Errorf("Handler returned wrong status code: got %v want %v", status, wantStatus)
		}
		if !strings.Contains(rr.Body.String(), wantMsg) {
			t.Errorf("Expected error message '%s', got: %s", wantMsg, rr.Body.String())
		}
	}
	assertInvalidToken := func(t *testing.T, token func(tokens room.HeldTokens) room.HeldTokens) {
		t.Helper()
		roomID, tokens, _, h := createTestRoomWithMatch(t)
		assertFailure(t, call(t, h, roomID, token(tokens)), http.StatusUnauthorized, "invalid player token")
	}

	if route.cases&failRoom != 0 {
		t.Run("Failure: room not found", func(t *testing.T) {
			var token room.HeldTokens
			if authed {
				token = room.HeldTokens{"dummy-token", "dummy-token"}
			}
			h := NewHandler(NewServerStateManager())
			assertFailure(t, call(t, h, "NONEXISTENT", token), http.StatusNotFound, "room not found")
		})
	}
	if route.cases&failRoomNoToken != 0 {
		t.Run("Failure: room not found, missing token cookies", func(t *testing.T) {
			h := NewHandler(NewServerStateManager())
			assertFailure(t, call(t, h, "NONEXISTENT", room.HeldTokens{}), http.StatusUnauthorized, "invalid player token")
		})
	}
	if route.cases&failRoomBadBody != 0 {
		t.Run("Failure: room not found, invalid body", func(t *testing.T) {
			var token room.HeldTokens
			if authed {
				token = room.HeldTokens{"dummy-token", "dummy-token"}
			}
			h := NewHandler(NewServerStateManager())
			assertFailure(t, callWithBody(t, h, "NONEXISTENT", token, "{"), http.StatusBadRequest, "Invalid")
		})
	}
	if route.cases&failMatch != 0 {
		t.Run("Failure: match not found", func(t *testing.T) {
			if route.bareRoom {
				roomID, _, h := newTestRoom(t)
				assertFailure(t, call(t, h, roomID, room.HeldTokens{}), http.StatusNotFound, "match not found")
				return
			}
			roomID, tokens, s, h := createTestRoomWithMatch(t)
			mustEndAndDeleteMatch(t, s, roomID, tokens)
			assertFailure(t, call(t, h, roomID, tokens), http.StatusNotFound, "match not found")
		})
	}
	if route.cases&failMissingAuth != 0 {
		t.Run("Failure: missing token cookies", func(t *testing.T) {
			assertInvalidToken(t, func(room.HeldTokens) room.HeldTokens { return room.HeldTokens{} })
		})
	}
	if route.cases&failInvalidToken != 0 {
		t.Run("Failure: invalid token", func(t *testing.T) {
			assertInvalidToken(t, func(room.HeldTokens) room.HeldTokens { return room.HeldTokens{"invalid-token", "invalid-token"} })
		})
	}
	if route.cases&failWrongTeam != 0 {
		t.Run("Failure: wrong team token", func(t *testing.T) {
			assertInvalidToken(t, func(tokens room.HeldTokens) room.HeldTokens { return onlyTeam(tokens, 2) })
		})
	}
}

func TestErrorResponseShape(t *testing.T) {
	tests := []struct {
		name       string
		method     string
		path       func(roomID string) string
		body       string
		withToken  bool
		wantStatus int
	}{
		{"400", "POST", func(r string) string { return "/api/match-rooms/" + r + "/match" }, "{", false, http.StatusBadRequest},
		{"401", "POST", func(r string) string { return "/api/match-rooms/" + r + "/match/reset" }, "", false, http.StatusUnauthorized},
		{"404", "GET", func(string) string { return "/api/match-rooms/NONEXISTENT/match/state" }, "", false, http.StatusNotFound},
		{"409", "DELETE", func(r string) string { return "/api/match-rooms/" + r + "/match" }, "", true, http.StatusConflict},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			roomID, playerTokens, _, h := createTestRoomWithMatch(t)
			var header http.Header
			if tt.withToken {
				header = cookieHeader(playerTokens)
			}

			rr := serveRequest(t, h, tt.method, tt.path(roomID), tt.body, header)

			if rr.Code != tt.wantStatus {
				t.Fatalf("status = %d, want %d, body %q", rr.Code, tt.wantStatus, rr.Body.String())
			}
			if got, want := rr.Header().Get("Content-Type"), "application/json"; got != want {
				t.Errorf("Content-Type = %q, want %q", got, want)
			}
			if body := rr.Body.String(); !strings.HasSuffix(body, "\n") {
				t.Errorf("body = %q, want it to end with a newline", body)
			}
		})
	}
}

func TestErrorAnswersCarryTheirCode(t *testing.T) {
	tests := []struct {
		name     string
		method   string
		path     func(roomID string) string
		body     string
		wantBody string
	}{
		{"malformed config", "POST", func(r string) string { return "/api/match-rooms/" + r + "/match" }, "{", `{"code":"invalid_config_format","message":"Invalid configuration format"}`},
		{"malformed surrender", "POST", func(r string) string { return "/api/match-rooms/" + r + "/match/surrender" }, "{", `{"code":"invalid_surrender_format","message":"Invalid surrenderRequest format"}`},
		{"missing query parameters", "GET", func(r string) string { return "/api/match-rooms/" + r + "/match/allowed-tiles?unitId=17" }, "", `{"code":"missing_query_parameters","message":"missing required query parameters: unitId and turnCmdType are required"}`},
		{"unit id out of range", "GET", func(r string) string {
			return "/api/match-rooms/" + r + "/match/allowed-tiles?unitId=999&turnCmdType=move"
		}, "", `{"code":"invalid_unit_id","message":"Invalid unitId parameter"}`},
		{"no token", "POST", func(r string) string { return "/api/match-rooms/" + r + "/match/reset" }, "", `{"code":"invalid_token","message":"invalid player token"}`},
		{"unknown room", "GET", func(string) string { return "/api/match-rooms/NONEXISTENT/match/state" }, "", `{"code":"room_not_found","message":"room not found: roomID=NONEXISTENT"}`},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			roomID, _, _, h := createTestRoomWithMatch(t)

			rr := serveRequest(t, h, tt.method, tt.path(roomID), tt.body, nil)

			if got, want := rr.Body.String(), tt.wantBody+"\n"; got != want {
				t.Errorf("body = %q, want %q", got, want)
			}
		})
	}
}

func TestRequestAndBindErrorsFallBackToBadRequest(t *testing.T) {
	h := NewHandler(NewServerStateManager(), WithHandlerLogger(discardLogger()))
	for name, sink := range map[string]func(http.ResponseWriter, *http.Request, error){"requestError": h.requestError, "bindError": h.bindError} {
		t.Run(name, func(t *testing.T) {
			rr := httptest.NewRecorder()

			sink(rr, httptest.NewRequest(http.MethodGet, "/", nil), errors.New("boom"))

			if got, want := rr.Body.String(), `{"code":"bad_request","message":"boom"}`+"\n"; rr.Code != http.StatusBadRequest || got != want {
				t.Errorf("answer = %d %q, want 400 %q", rr.Code, got, want)
			}
		})
	}
}

func TestHandleHealthCheck(t *testing.T) {
	h := NewHandler(NewServerStateManager())

	t.Run("Success: returns ok status", func(t *testing.T) {
		rr := doRequest(t, h, "GET", "/api/health", "", room.HeldTokens{})

		if status := rr.Code; status != http.StatusOK {
			t.Errorf("Handler returned wrong status code: got %v want %v", status, http.StatusOK)
		}

		expectedHeader := "application/json"
		if contentType := rr.Header().Get("Content-Type"); contentType != expectedHeader {
			t.Errorf("Handler returned wrong content type: got %v want %v", contentType, expectedHeader)
		}

		var response api.Health
		if err := json.UnmarshalRead(rr.Body, &response); err != nil {
			t.Fatalf("Failed to decode response JSON payload: %v", err)
		}

		if got, want := response.Status, "ok"; got != want {
			t.Errorf("Handler returned unexpected status: got %v want %v", got, want)
		}
	})

	t.Run("Failure: failed to Encode", func(t *testing.T) {
		testEncodeFailure(t, routedMux(h),
			func() *http.Request {
				req, _ := http.NewRequest("GET", "/api/health", nil)
				return req
			}, http.StatusOK)
	})
}

func TestHandleGetCatalog(t *testing.T) {
	h := NewHandler(NewServerStateManager())

	t.Run("Success: called engine.GetAllArchetypes and engine.GetAllStagePresets", func(t *testing.T) {
		rr := doRequest(t, h, "GET", "/api/catalog", "", room.HeldTokens{})

		if status := rr.Code; status != http.StatusOK {
			t.Errorf("Handler returned wrong status code: got %v want %v", status, http.StatusOK)
		}

		expectedHeader := "application/json"
		if contentType := rr.Header().Get("Content-Type"); contentType != expectedHeader {
			t.Errorf("Handler returned wrong content type: got %v want %v", contentType, expectedHeader)
		}

		var response struct {
			Archetypes   []jsontext.Value `json:"archetypes"`
			StagePresets []jsontext.Value `json:"stagePresets"`
		}
		if err := json.UnmarshalRead(rr.Body, &response); err != nil {
			t.Fatalf("Failed to decode response JSON payload: %v", err)
		}

		if got, want := len(response.Archetypes), len(engine.GetAllArchetypes()); got != want {
			t.Errorf("Handler returned unexpected number of archetypes: got %d want %d", got, want)
		}
		if got, want := len(response.StagePresets), len(engine.GetAllStagePresets()); got != want {
			t.Errorf("Handler returned unexpected number of stagePresets: got %d want %d", got, want)
		}
	})

	t.Run("Success: the Cleric is listed with its Pray skill", func(t *testing.T) {
		rr := doRequest(t, h, "GET", "/api/catalog", "", room.HeldTokens{})

		const want = `{"bombMaxRange":1,"name":"Cleric","skills":[{"kind":"active","name":"Pray","range":8}],"speed":1}`
		if got := rr.Body.String(); !strings.Contains(got, want) {
			t.Errorf("body = %s, want it to contain %s", got, want)
		}
	})

	t.Run("Failure: failed to Encode", func(t *testing.T) {
		testEncodeFailure(t, routedMux(h),
			func() *http.Request {
				req, _ := http.NewRequest("GET", "/api/catalog", nil)
				return req
			}, http.StatusOK)
	})
}
