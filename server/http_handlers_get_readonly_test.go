package server

import (
	"bomb-srpg/engine"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"testing"
)

func TestGETOperationsDoNotChangeState(t *testing.T) {
	doc := loadOpenAPISpec(t)
	roomID, tokens, _, h := createTestRoomWithMatch(t)
	statePath := "/api/match-rooms/" + roomID + "/match/state"
	before := doRequest(t, h, "GET", statePath, "", tokens).Body.String()

	queryValues := map[string]string{
		"unitId":      strconv.Itoa(int(engine.NewUnitID(1, 1))),
		"turnCmdType": "move",
	}
	var called []string
	for _, path := range doc.Paths.InMatchingOrder() {
		get := doc.Paths.Value(path).Get
		if get == nil {
			continue
		}
		query := url.Values{}
		for _, ref := range get.Parameters {
			param := ref.Value
			if param.In == "path" {
				if param.Name != "roomID" {
					t.Fatalf("GET %s: no sample for path parameter %q, add one to this test", path, param.Name)
				}
				continue
			}
			value, ok := queryValues[param.Name]
			if !ok {
				t.Fatalf("GET %s: no sample for %s parameter %q, add one to this test", path, param.In, param.Name)
			}
			query.Set(param.Name, value)
		}
		target := strings.Replace(path, "{roomID}", roomID, 1)
		if len(query) > 0 {
			target += "?" + query.Encode()
		}
		if rr := doRequest(t, h, "GET", target, "", tokens); rr.Code != http.StatusOK {
			t.Errorf("GET %s: status = %d, want %d, body %q", path, rr.Code, http.StatusOK, rr.Body.String())
		}
		called = append(called, path)
	}

	if !slices.Contains(called, "/api/match-rooms/{roomID}/match/state") {
		t.Errorf("GET operations called = %v, want them to include the match state", called)
	}
	if after := doRequest(t, h, "GET", statePath, "", tokens).Body.String(); after != before {
		t.Error("GET match state changed after the GET operations ran")
	}
}
