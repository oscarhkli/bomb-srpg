package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
	"encoding/json/v2"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"
)

func assertTokenCookies(t *testing.T, rr *httptest.ResponseRecorder, roomID string, secure bool) room.HeldTokens {
	t.Helper()
	tokens := tokensFromCookies(rr.Result().Cookies())
	if tokens[0] == "" || tokens[1] == "" || tokens[0] == tokens[1] {
		t.Fatalf("Expected 2 unique non-empty token cookies, got %v", tokens)
	}
	secureAttr := ""
	if secure {
		secureAttr = "; Secure"
	}
	want := []string{
		fmt.Sprintf("team1-token=%s; Path=/api/match-rooms/%s; HttpOnly%s; SameSite=Strict", tokens[0], roomID, secureAttr),
		fmt.Sprintf("team2-token=%s; Path=/api/match-rooms/%s; HttpOnly%s; SameSite=Strict", tokens[1], roomID, secureAttr),
	}
	if got := rr.Result().Header.Values("Set-Cookie"); !slices.Equal(got, want) {
		t.Errorf("Set-Cookie = %q, want %q", got, want)
	}
	return tokens
}

func assertBodyHoldsNoToken(t *testing.T, rr *httptest.ResponseRecorder) {
	t.Helper()
	var body map[string]any
	if err := json.Unmarshal(rr.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode body %q: %v", rr.Body.String(), err)
	}
	if len(body) != 1 || body["success"] != true {
		t.Errorf("body = %v, want only success=true", body)
	}
}

func TestTokenCookies_InsecureOptionDropsSecure(t *testing.T) {
	s := NewServerStateManager()
	h := NewHandler(s, WithInsecureCookies())
	roomID, err := s.createMatchRoom()
	if err != nil {
		t.Fatalf("createMatchRoom() error = %v", err)
	}
	createBody, err := json.Marshal(api.CreateMatchRequest{GameCfg: validWireGameCfg()})
	if err != nil {
		t.Fatal(err)
	}

	created := doRequest(t, h, "POST", "/api/match-rooms/"+roomID+"/match", string(createBody), room.HeldTokens{})
	tokens := assertTokenCookies(t, created, roomID, false)
	assertBodyHoldsNoToken(t, created)

	rematched := doRequest(t, h, "POST", "/api/match-rooms/"+roomID+"/rematch", "", tokens)
	if got := assertTokenCookies(t, rematched, roomID, false); got != tokens {
		t.Errorf("Rematch tokens = %v, want %v", got, tokens)
	}
}

func TestMutationsNeedTheTeamsCookie(t *testing.T) {
	const roomPath = "/api/match-rooms/"
	moveBody, err := json.Marshal(wireMoveCmd(engine.NewUnitID(1, 1), 2, 8))
	if err != nil {
		t.Fatal(err)
	}
	move := string(moveBody)
	teamOps := []struct {
		name   string
		path   string
		body   string
		want   int
		method string
	}{
		{"turn-commands", "/match/turn-commands", move, http.StatusOK, "POST"},
		{"reset", "/match/reset", "", http.StatusNoContent, "POST"},
		{"resolve", "/match/resolve", "", http.StatusOK, "POST"},
		{"surrender", "/match/surrender", `{"teamId":1}`, http.StatusOK, "POST"},
	}
	for _, op := range teamOps {
		t.Run(op.name, func(t *testing.T) {
			tests := []struct {
				name   string
				tokens func(room.HeldTokens) room.HeldTokens
				want   int
			}{
				{"the team's cookie", func(tokens room.HeldTokens) room.HeldTokens { return onlyTeam(tokens, 1) }, op.want},
				{"both cookies", func(tokens room.HeldTokens) room.HeldTokens { return tokens }, op.want},
				{"only the other team's cookie", func(tokens room.HeldTokens) room.HeldTokens { return onlyTeam(tokens, 2) }, http.StatusUnauthorized},
				{"the other team's value in the team's cookie", func(tokens room.HeldTokens) room.HeldTokens {
					return room.HeldTokens{tokens[1], ""}
				}, http.StatusUnauthorized},
			}
			for _, tt := range tests {
				t.Run(tt.name, func(t *testing.T) {
					id, tokens, _, h := createTestRoomWithMatch(t)
					rr := doRequest(t, h, op.method, roomPath+id+op.path, op.body, tt.tokens(tokens))
					if rr.Code != tt.want {
						t.Errorf("status = %d, want %d, body %q", rr.Code, tt.want, rr.Body.String())
					}
				})
			}
			t.Run("only a bearer header", func(t *testing.T) {
				id, tokens, _, h := createTestRoomWithMatch(t)
				header := http.Header{"Authorization": {"Bearer " + tokens[0]}}
				rr := serveRequest(t, h, op.method, roomPath+id+op.path, op.body, header)
				if rr.Code != http.StatusUnauthorized {
					t.Errorf("status = %d, want %d", rr.Code, http.StatusUnauthorized)
				}
			})
		})
	}

	eitherTeamOps := []struct {
		name   string
		method string
		path   string
		want   int
		fresh  bool
	}{
		{"rematch", "POST", "/rematch", http.StatusCreated, true},
		{"consume", "POST", "/match/cpu-turn/consume", http.StatusOK, false},
		{"delete", "DELETE", "/match", http.StatusConflict, true},
	}
	for _, op := range eitherTeamOps {
		t.Run(op.name, func(t *testing.T) {
			for team := 1; team <= 2; team++ {
				t.Run(fmt.Sprintf("team %d's cookie", team), func(t *testing.T) {
					id, tokens, _, h := createTestRoomWithMatch(t)
					rr := doRequest(t, h, op.method, roomPath+id+op.path, "", onlyTeam(tokens, team))
					if rr.Code != op.want {
						t.Errorf("status = %d, want %d, body %q", rr.Code, op.want, rr.Body.String())
					}
				})
			}
			t.Run("a bearer header only", func(t *testing.T) {
				id, tokens, _, h := createTestRoomWithMatch(t)
				header := http.Header{"Authorization": {"Bearer " + tokens[0]}}
				rr := serveRequest(t, h, op.method, roomPath+id+op.path, "", header)
				if rr.Code != http.StatusUnauthorized {
					t.Errorf("status = %d, want %d", rr.Code, http.StatusUnauthorized)
				}
			})
			t.Run("no cookie is 401 before the room lookup", func(t *testing.T) {
				h := NewHandler(NewServerStateManager())
				rr := doRequest(t, h, op.method, roomPath+"NONEXISTENT"+op.path, "", room.HeldTokens{})
				if rr.Code != http.StatusUnauthorized {
					t.Errorf("status = %d, want %d", rr.Code, http.StatusUnauthorized)
				}
			})
			if !op.fresh {
				return
			}
			t.Run("on a fresh room a lone team 2 cookie", func(t *testing.T) {
				id, _, h := newTestRoom(t)
				rr := doRequest(t, h, op.method, roomPath+id+op.path, "", room.HeldTokens{"", "abc"})
				if rr.Code != http.StatusUnauthorized {
					t.Errorf("status = %d, want %d", rr.Code, http.StatusUnauthorized)
				}
			})
			t.Run("on a fresh room an empty cookie", func(t *testing.T) {
				id, _, h := newTestRoom(t)
				header := http.Header{"Cookie": {"team1-token=; team2-token="}}
				rr := serveRequest(t, h, op.method, roomPath+id+op.path, "", header)
				if rr.Code != http.StatusUnauthorized {
					t.Errorf("status = %d, want %d", rr.Code, http.StatusUnauthorized)
				}
			})
		})
	}
}

func TestDeleteMatch_ExpiresBothCookies(t *testing.T) {
	roomID, tokens, s, h := createTestRoomWithMatch(t)
	mustEndAndDeleteMatch(t, s, roomID, tokens)

	rr := doRequest(t, h, "DELETE", "/api/match-rooms/"+roomID+"/match", "", tokens)

	if rr.Code != http.StatusNoContent {
		t.Fatalf("status = %d, want %d", rr.Code, http.StatusNoContent)
	}
	want := []string{
		fmt.Sprintf("team1-token=; Path=/api/match-rooms/%s; Max-Age=0; HttpOnly; Secure; SameSite=Strict", roomID),
		fmt.Sprintf("team2-token=; Path=/api/match-rooms/%s; Max-Age=0; HttpOnly; Secure; SameSite=Strict", roomID),
	}
	if got := rr.Result().Header.Values("Set-Cookie"); !slices.Equal(got, want) {
		t.Errorf("Set-Cookie = %q, want %q", got, want)
	}
}

func TestCookieJarClientLifecycle(t *testing.T) {
	s := NewServerStateManager()
	srv := httptest.NewServer(routedMux(NewHandler(s, WithInsecureCookies())))
	t.Cleanup(srv.Close)
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Jar: jar}
	do := func(method, path, body string) (int, []byte) {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), method, srv.URL+path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer func() { _ = resp.Body.Close() }()
		raw, err := io.ReadAll(resp.Body)
		if err != nil {
			t.Fatal(err)
		}
		return resp.StatusCode, raw
	}
	status := func(method, path, body string) int {
		t.Helper()
		code, _ := do(method, path, body)
		return code
	}

	var created struct {
		ID string `json:"id"`
	}
	_, raw := do("POST", "/api/match-rooms", "")
	if err := json.Unmarshal(raw, &created); err != nil {
		t.Fatal(err)
	}
	roomPath := "/api/match-rooms/" + created.ID
	cfg, err := json.Marshal(map[string]any{"gameCfg": validWireGameCfg()})
	if err != nil {
		t.Fatal(err)
	}
	if got := status("POST", roomPath+"/match", string(cfg)); got != http.StatusCreated {
		t.Fatalf("create match status = %d", got)
	}
	u, err := url.Parse(srv.URL + roomPath + "/match")
	if err != nil {
		t.Fatal(err)
	}
	names := func() []string {
		var names []string
		for _, c := range jar.Cookies(u) {
			names = append(names, c.Name)
		}
		slices.Sort(names)
		return names
	}
	if got, want := names(), []string{"team1-token", "team2-token"}; !slices.Equal(got, want) {
		t.Fatalf("jar cookies after create = %v, want %v", got, want)
	}

	if got := status("POST", roomPath+"/match/surrender", `{"teamId":1}`); got != http.StatusOK {
		t.Fatalf("surrender status = %d", got)
	}
	if got := status("DELETE", roomPath+"/match", ""); got != http.StatusNoContent {
		t.Fatalf("delete status = %d", got)
	}
	if got := names(); len(got) != 0 {
		t.Errorf("jar cookies after delete = %v, want none", got)
	}
	if got := status("DELETE", roomPath+"/match", ""); got != http.StatusUnauthorized {
		t.Errorf("repeated delete status = %d, want %d", got, http.StatusUnauthorized)
	}
}
