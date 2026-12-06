package server

import (
	"encoding/json/v2"
	"net/http"
	"slices"
	"strings"
	"testing"

	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
)

var (
	prayClericID = engine.NewUnitID(1, 1)
	prayBombPos  = engine.Coordinate{X: 3, Y: 6}
)

const prayBody = `{"type":"pray","unitId":17,"target":{"x":3,"y":6}}`

func bombFromAnEarlierTurn(match *engine.Match) error {
	if _, err := match.WorkingState.PlaceBomb(engine.SystemUnitID, prayBombPos); err != nil {
		return err
	}
	match.ResolveTurn()
	match.ResolveTurn()
	return nil
}

func createPrayRoom(t *testing.T, allowReset bool, arrangements ...matchArrangement) (string, room.HeldTokens, *ServerStateManager, *Handler) {
	t.Helper()
	cfg := validGameCfg()
	cfg.P1Slots[1].Archetype = "Cleric"
	cfg.AllowResetTurn = allowReset
	roomID, s, h := newTestRoom(t, arrangedMatch(append([]matchArrangement{bombFromAnEarlierTurn}, arrangements...)...))
	return roomID, mustCreateMatch(t, s, roomID, cfg), s, h
}

func TestPrayRoundTrip(t *testing.T) {
	roomID, tokens, s, h := createPrayRoom(t, false)

	rr := doRequest(t, h, "POST", "/api/match-rooms/"+roomID+turnCommandsPath, prayBody, tokens)

	if rr.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200, body %q", rr.Code, rr.Body.String())
	}
	var gameEvents []api.GameEvent
	if err := json.UnmarshalRead(rr.Body, &gameEvents); err != nil {
		t.Fatalf("decode events: %v", err)
	}
	var kinds []string
	for _, evt := range gameEvents {
		kind, err := evt.Discriminator()
		if err != nil {
			t.Fatalf("Discriminator() error = %v", err)
		}
		kinds = append(kinds, kind)
	}
	if want := []string{"unitPrayed", "bombCountdownUpdated"}; !slices.Equal(kinds, want) {
		t.Errorf("event kinds = %v, want %v", kinds, want)
	}

	state := mustMatchState(t, s, roomID)
	if got := state.Bombs[state.Grid[prayBombPos.Y][prayBombPos.X].BombID()].Countdown; got != 4 {
		t.Errorf("Countdown = %d, want 4", got)
	}
	got := doRequest(t, h, "GET", "/api/match-rooms/"+roomID+"/match/state", "", room.HeldTokens{}).Body.String()
	for _, want := range []string{`"countdown":4`, `"hasUsedSkill":true`} {
		if !strings.Contains(got, want) {
			t.Errorf("state = %s, want it to contain %s", got, want)
		}
	}
}

func TestPrayAllowedTiles(t *testing.T) {
	roomID, _, _, h := createPrayRoom(t, false)

	rr := doRequest(t, h, "GET", "/api/match-rooms/"+roomID+"/match/allowed-tiles?unitId=17&turnCmdType=pray", "", room.HeldTokens{})

	if got, want := rr.Body.String(), "[{\"x\":3,\"y\":6}]\n"; rr.Code != http.StatusOK || got != want {
		t.Errorf("status = %d, body = %q, want 200, %q", rr.Code, got, want)
	}
}

func TestPrayRefusals(t *testing.T) {
	const usedText = "unit already used skill this turn"
	const targetText = "invalid pray target"
	tests := []struct {
		name    string
		unitID  engine.UnitID
		team    int
		target  engine.Coordinate
		arrange []matchArrangement
		want    string
	}{
		{name: "unknown unit", unitID: engine.NewUnitID(1, 4), target: prayBombPos, want: "unit not found"},
		{name: "dead unit", unitID: prayClericID, target: prayBombPos, arrange: []matchArrangement{unitWithHP(prayClericID, 0)}, want: "unit is dead"},
		{name: "wrong team", unitID: engine.NewUnitID(2, 1), team: 1, target: prayBombPos, want: "not active team"},
		{name: "no Pray", unitID: engine.NewUnitID(1, 0), target: prayBombPos, want: "unit does not have the skill"},
		{name: "bomb already placed", unitID: prayClericID, target: prayBombPos, arrange: []matchArrangement{bombPlacedBy(prayClericID)}, want: usedText},
		{name: "off the cardinal lines", unitID: prayClericID, target: engine.Coordinate{X: 5, Y: 6}, arrange: []matchArrangement{bombBesideSoftBlock(engine.Coordinate{X: 5, Y: 6})}, want: targetText},
		{name: "out of range", unitID: prayClericID, target: prayBombPos, arrange: []matchArrangement{unitWithSkills(prayClericID, []engine.ActiveSkill{{Name: engine.SkillPray, Range: 1}}, nil)}, want: targetText},
		{name: "out of bounds", unitID: prayClericID, target: engine.Coordinate{X: 3, Y: 9}, want: targetText},
		{name: "not a bomb", unitID: prayClericID, target: engine.Coordinate{X: 3, Y: 7}, want: targetText},
		{name: "bomb that never explodes", unitID: prayClericID, target: prayBombPos, arrange: []matchArrangement{bombNeverExplodes}, want: targetText},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			roomID, tokens, _, h := createPrayRoom(t, false, tt.arrange...)
			body, err := json.Marshal(api.PrayCommand{Type: api.PrayCommandTypePray, UnitID: int(tt.unitID), Target: wireCoordinate(tt.target)})
			if err != nil {
				t.Fatal(err)
			}

			rr := doRequest(t, h, "POST", "/api/match-rooms/"+roomID+turnCommandsPath, string(body), onlyTeam(tokens, tt.team+1))

			if rr.Code != http.StatusConflict || !strings.Contains(rr.Body.String(), tt.want) {
				t.Errorf("status = %d, body = %q, want 409 with %q", rr.Code, rr.Body.String(), tt.want)
			}
		})
	}
}

func bombNeverExplodes(match *engine.Match) error {
	for _, bomb := range match.WorkingState.Bombs {
		bomb.Countdown = -1
	}
	return nil
}

func TestPrayTwice(t *testing.T) {
	roomID, tokens, _, h := createPrayRoom(t, true)
	path := "/api/match-rooms/" + roomID + turnCommandsPath
	if rr := doRequest(t, h, "POST", path, prayBody, tokens); rr.Code != http.StatusOK {
		t.Fatalf("first pray status = %d, body %q", rr.Code, rr.Body.String())
	}

	rr := doRequest(t, h, "POST", path, prayBody, tokens)

	if rr.Code != http.StatusConflict || !strings.Contains(rr.Body.String(), "unit already used skill this turn") {
		t.Errorf("second pray status = %d, body = %q, want 409 with the used-skill error", rr.Code, rr.Body.String())
	}
	rr = doRequest(t, h, "POST", path, `{"type":"placeBomb","unitId":17,"target":{"x":3,"y":7}}`, tokens)
	if rr.Code != http.StatusConflict || !strings.Contains(rr.Body.String(), "unit already used skill this turn") {
		t.Errorf("bomb after pray status = %d, body = %q, want 409 with the used-skill error", rr.Code, rr.Body.String())
	}
	if rr := doRequest(t, h, "POST", "/api/match-rooms/"+roomID+"/match/reset", "", tokens); rr.Code != http.StatusNoContent {
		t.Fatalf("reset status = %d, body %q", rr.Code, rr.Body.String())
	}
	if rr := doRequest(t, h, "POST", path, prayBody, tokens); rr.Code != http.StatusOK {
		t.Errorf("pray after reset status = %d, want 200, body %q", rr.Code, rr.Body.String())
	}
}
