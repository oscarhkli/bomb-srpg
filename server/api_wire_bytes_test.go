package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
)

func writtenBytes(t *testing.T, visit func(w http.ResponseWriter) error) string {
	t.Helper()
	rr := httptest.NewRecorder()
	if err := visit(rr); err != nil {
		t.Fatalf("writing the response: %v", err)
	}
	return rr.Body.String()
}

func TestWireEventBytes(t *testing.T) {
	pos := engine.Coordinate{X: 1, Y: 2}
	tests := []struct {
		name string
		evt  engine.GameEvent
		want string
	}{
		{
			"unit moved",
			engine.UnitMoved{UnitID: 17, From: pos, To: engine.Coordinate{X: 3, Y: 4}},
			`{"from":{"x":1,"y":2},"to":{"x":3,"y":4},"type":"unitMoved","unitId":17}`,
		},
		{
			"unit prayed",
			engine.UnitPrayed{UnitID: 17, Target: pos},
			`{"target":{"x":1,"y":2},"type":"unitPrayed","unitId":17}`,
		},
		{
			"unit damaged",
			engine.UnitDamaged{UnitID: 17, Position: pos, NewHP: 4},
			`{"newHp":4,"position":{"x":1,"y":2},"type":"unitDamaged","unitId":17}`,
		},
		{
			"unit died",
			engine.UnitDied{UnitID: 17, Position: pos},
			`{"position":{"x":1,"y":2},"type":"unitDied","unitId":17}`,
		},
		{
			"bomb placed",
			engine.BombPlaced{UnitID: 17, BombID: 70000, Position: pos, Range: 2, Countdown: 3},
			`{"bombId":70000,"countdown":3,"position":{"x":1,"y":2},"range":2,"type":"bombPlaced","unitId":17}`,
		},
		{
			"bomb countdown updated",
			engine.BombCountdownUpdated{BombID: 70000, Position: pos, Countdown: 2},
			`{"bombId":70000,"countdown":2,"position":{"x":1,"y":2},"type":"bombCountdownUpdated"}`,
		},
		{
			"bomb exploded",
			engine.BombExploded{BombID: 70000, Position: pos, AffectedPositions: []engine.Coordinate{{X: 1, Y: 2}, {X: 1, Y: 3}}},
			`{"affectedPositions":[{"x":1,"y":2},{"x":1,"y":3}],"bombId":70000,"position":{"x":1,"y":2},"type":"bombExploded"}`,
		},
		{
			"soft block destroyed",
			engine.SoftBlockDestroyed{SoftBlockID: 5, Position: pos},
			`{"position":{"x":1,"y":2},"softBlockId":5,"type":"softBlockDestroyed"}`,
		},
		{
			"match ended",
			engine.MatchEnded{WinnerTeamID: 2},
			`{"type":"matchEnded","winnerTeamId":2}`,
		},
		{
			"match drawn",
			engine.MatchEnded{WinnerTeamID: -1},
			`{"type":"matchEnded","winnerTeamId":-1}`,
		},
		{
			"bomb exploded with no affected positions sends an empty array",
			engine.BombExploded{BombID: 70000, Position: pos},
			`{"affectedPositions":[],"bombId":70000,"position":{"x":1,"y":2},"type":"bombExploded"}`,
		},
		{
			"soft block 0 keeps its id",
			engine.SoftBlockDestroyed{SoftBlockID: 0, Position: pos},
			`{"position":{"x":1,"y":2},"softBlockId":0,"type":"softBlockDestroyed"}`,
		},
		{
			"system unit owner of a bomb is sent",
			engine.BombPlaced{UnitID: engine.SystemUnitID, BombID: 70000, Position: pos, Range: 2, Countdown: 3},
			`{"bombId":70000,"countdown":3,"position":{"x":1,"y":2},"range":2,"type":"bombPlaced","unitId":0}`,
		},
		{
			"zero bomb id and range are sent",
			engine.BombPlaced{UnitID: 17, Position: pos},
			`{"bombId":0,"countdown":0,"position":{"x":1,"y":2},"range":0,"type":"bombPlaced","unitId":17}`,
		},
		{
			"position at the origin is still sent",
			engine.UnitDamaged{UnitID: 1},
			`{"newHp":0,"position":{"x":0,"y":0},"type":"unitDamaged","unitId":1}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := writtenBytes(t, api.SubmitTurnCommand200JSONResponse(mapSlice([]engine.GameEvent{tt.evt}, wireGameEvent)).VisitSubmitTurnCommandResponse)

			if want := "[" + tt.want + "]\n"; got != want {
				t.Errorf("bytes =\n%s\nwant\n%s", got, want)
			}
		})
	}

	t.Run("no events is an empty array", func(t *testing.T) {
		got := writtenBytes(t, api.SubmitTurnCommand200JSONResponse(mapSlice([]engine.GameEvent(nil), wireGameEvent)).VisitSubmitTurnCommandResponse)

		if want := "[]\n"; got != want {
			t.Errorf("bytes = %q, want %q", got, want)
		}
	})
}

func TestWireStateBytes(t *testing.T) {
	pos := engine.Coordinate{X: 1, Y: 2}
	grid := [][]engine.Tile{{{Type: engine.TerrainWater, OccupantType: engine.OccupantBomb, OccupantID: 9}}}
	const gridJSON = `[[{"occupantId":9,"occupantType":"OccupantBomb","type":"TerrainWater"}]]`

	stats := func(u engine.Unit) engine.Unit {
		u.Speed, u.BombMaxRange, u.BombPower, u.MaxBombCount, u.BombUsed, u.HP = 3, 4, 5, 6, 2, 7
		return u
	}
	skilled := stats(engine.Unit{ID: 18, Type: engine.Archetype{Name: "Witch"}, Position: pos, Team: 2, HasUsedSkill: true})
	skilled.ActiveSkills = []engine.ActiveSkill{{Name: engine.SkillPray, Range: 2}}
	skilled.PassiveSkills = []engine.PassiveSkill{{Name: engine.SkillJump}}

	full := &engine.GameState{
		Turn: 2, InSuddenDeath: true, ActiveTeam: 2, Grid: grid,
		Units: map[engine.UnitID]*engine.Unit{
			20: new(stats(engine.Unit{ID: 20, Type: engine.Archetype{Name: "Fighter"}, Position: pos, Team: 2})),
			17: new(stats(engine.Unit{ID: 17, Type: engine.Archetype{Name: "King"}, Position: pos, Team: 1, HasMoved: true})),
			19: new(stats(engine.Unit{ID: 19, Type: engine.Archetype{Name: "Bandit"}, Position: pos, Team: 2})),
			18: &skilled,
		},
		Bombs: map[engine.BombID]*engine.Bomb{
			70001: {ID: 70001, OwnerID: 17, Position: pos, Range: 2, Countdown: 3},
			70000: {ID: 70000, OwnerID: 17, Position: pos, Range: 2, Countdown: 3},
		},
		SoftBlocks: map[int]*engine.SoftBlock{
			5: {ID: 5, Position: pos},
			4: {ID: 4, Position: pos},
		},
		TurnCommands: []engine.TurnCommand{
			engine.NewMoveCommand(17, pos),
			engine.NewPlaceBombCommand(17, engine.Coordinate{X: 1, Y: 3}),
		},
		TurnStartEvents: []engine.GameEvent{engine.BombPlaced{UnitID: 17, BombID: 70000, Position: pos, Range: 2, Countdown: 3}},
	}
	const unitHead = `{"bombMaxRange":4,"bombPower":5,"bombUsed":2,"hasMoved":`
	const unitMid = `,"hp":7,"id":`
	const unitTail = `,"maxBombCount":6,"position":{"x":1,"y":2},"skills":`
	wantFull := `{"activeTeam":2,` +
		`"bombs":[` +
		`{"countdown":3,"id":70000,"ownerId":17,"position":{"x":1,"y":2},"range":2},` +
		`{"countdown":3,"id":70001,"ownerId":17,"position":{"x":1,"y":2},"range":2}],` +
		`"grid":` + gridJSON + `,"inSuddenDeath":true,` +
		`"softBlocks":[{"id":4,"position":{"x":1,"y":2}},{"id":5,"position":{"x":1,"y":2}}],` +
		`"turn":2,` +
		`"turnCommands":[` +
		`{"target":{"x":1,"y":2},"type":"move","unitId":17},` +
		`{"target":{"x":1,"y":3},"type":"placeBomb","unitId":17}],` +
		`"turnStartEvents":[{"bombId":70000,"countdown":3,"position":{"x":1,"y":2},"range":2,"type":"bombPlaced","unitId":17}],` +
		`"units":[` +
		unitHead + `true,"hasUsedSkill":false` + unitMid + `17` + unitTail + `[],"speed":3,"team":1,"type":"King"},` +
		unitHead + `false,"hasUsedSkill":true` + unitMid + `18` + unitTail + `[{"kind":"active","name":"Pray","range":2},{"kind":"passive","name":"Jump"}],"speed":3,"team":2,"type":"Witch"},` +
		unitHead + `false,"hasUsedSkill":false` + unitMid + `19` + unitTail + `[],"speed":3,"team":2,"type":"Bandit"},` +
		unitHead + `false,"hasUsedSkill":false` + unitMid + `20` + unitTail + `[],"speed":3,"team":2,"type":"Fighter"}]}`

	tests := []struct {
		name  string
		state *engine.GameState
		want  string
	}{
		{
			"without collections",
			&engine.GameState{Turn: 1, ActiveTeam: 1, Grid: grid},
			`{"activeTeam":1,"bombs":[],"grid":` + gridJSON + `,"inSuddenDeath":false,"softBlocks":[],"turn":1,"turnCommands":[],"turnStartEvents":[],"units":[]}`,
		},
		{
			"a move, a placeBomb and a pray in turnCommands",
			&engine.GameState{Turn: 1, ActiveTeam: 1, Grid: grid, TurnCommands: []engine.TurnCommand{
				engine.NewMoveCommand(17, pos),
				engine.NewPlaceBombCommand(17, engine.Coordinate{X: 1, Y: 3}),
				engine.NewPrayCommand(17, engine.Coordinate{X: 1, Y: 4}),
			}},
			`{"activeTeam":1,"bombs":[],"grid":` + gridJSON + `,"inSuddenDeath":false,"softBlocks":[],"turn":1,` +
				`"turnCommands":[{"target":{"x":1,"y":2},"type":"move","unitId":17},{"target":{"x":1,"y":3},"type":"placeBomb","unitId":17},` +
				`{"target":{"x":1,"y":4},"type":"pray","unitId":17}],` +
				`"turnStartEvents":[],"units":[]}`,
		},
		{"units, bombs and soft blocks in ID order", full, wantFull},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := writtenBytes(t, api.GetMatchState200JSONResponse(wireGameState(tt.state)).VisitGetMatchStateResponse)

			if want := tt.want + "\n"; got != want {
				t.Errorf("bytes =\n%s\nwant\n%s", got, want)
			}
		})
	}
}

func TestWireConfigBytes(t *testing.T) {
	tests := []struct {
		name string
		cfg  engine.GameCfg
		want string
	}{
		{
			"slots and no test overrides",
			engine.GameCfg{
				VsCPU: true, StagePreset: "Plain", MaxTurns: 7, AllowResetTurn: true,
				P1Slots:             []engine.TeamSlot{{Archetype: "King", Role: engine.RoleKing}, {Archetype: "Fighter", Role: engine.RoleNormal}},
				P2Slots:             []engine.TeamSlot{{Archetype: "Boss", Role: engine.RoleBoss}},
				GlobalSpeedOverride: 9,
			},
			`{"allowResetTurn":true,"maxTurns":7,` +
				`"p1Slots":[{"archetype":"King","role":"King"},{"archetype":"Fighter","role":"Normal"}],` +
				`"p2Slots":[{"archetype":"Boss","role":"Boss"}],"stagePreset":"Plain","vsCpu":true}`,
		},
		{
			"nil slots are empty arrays",
			engine.GameCfg{StagePreset: "Plain"},
			`{"allowResetTurn":false,"maxTurns":0,"p1Slots":[],"p2Slots":[],"stagePreset":"Plain","vsCpu":false}`,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := writtenBytes(t, api.GetMatchConfig200JSONResponse(wireGameCfg(tt.cfg)).VisitGetMatchConfigResponse)

			if want := tt.want + "\n"; got != want {
				t.Errorf("bytes =\n%s\nwant\n%s", got, want)
			}
		})
	}
}

func TestWireCatalogBytes(t *testing.T) {
	witch := engine.Archetype{
		Name: "Witch", BaseSpeed: 3, BombMaxRange: 4,
		ActiveSkills:  []engine.ActiveSkill{{Name: engine.SkillPray, Range: 2}},
		PassiveSkills: []engine.PassiveSkill{{Name: engine.SkillJump}},
	}
	tests := []struct {
		name       string
		archetypes []engine.Archetype
		want       string
	}{
		{
			"an archetype with skills",
			[]engine.Archetype{witch},
			`{"archetypes":[{"bombMaxRange":4,"name":"Witch","skills":[{"kind":"active","name":"Pray","range":2},{"kind":"passive","name":"Jump"}],"speed":3}],` +
				`"stagePresets":[{"description":"d","height":1,"maxTurns":5,"name":"Plain","width":2}]}`,
		},
		{
			"an archetype without skills",
			[]engine.Archetype{{Name: "King", BaseSpeed: 3, BombMaxRange: 4}},
			`{"archetypes":[{"bombMaxRange":4,"name":"King","skills":[],"speed":3}],` +
				`"stagePresets":[{"description":"d","height":1,"maxTurns":5,"name":"Plain","width":2}]}`,
		},
		{
			"HTML characters in a name are escaped",
			[]engine.Archetype{{Name: "A<B>&C"}},
			`{"archetypes":[{"bombMaxRange":0,"name":"A\u003cB\u003e\u0026C","skills":[],"speed":0}],` +
				`"stagePresets":[{"description":"d","height":1,"maxTurns":5,"name":"Plain","width":2}]}`,
		},
	}
	presets := []engine.StagePreset{{Name: "Plain", Description: "d", Width: 2, Height: 1, MaxTurns: 5, LayoutRows: []string{"ab"}}}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := writtenBytes(t, api.GetCatalog200JSONResponse(wireCatalog(tt.archetypes, presets)).VisitGetCatalogResponse)

			if want := tt.want + "\n"; got != want {
				t.Errorf("bytes =\n%s\nwant\n%s", got, want)
			}
		})
	}
}

func TestWireCoordinatesBytes(t *testing.T) {
	tests := []struct {
		name string
		in   []engine.Coordinate
		want string
	}{
		{"none", nil, "[]\n"},
		{"x and y keep their places", []engine.Coordinate{{X: 4, Y: 7}}, `[{"x":4,"y":7}]` + "\n"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := writtenBytes(t, api.GetAllowedTiles200JSONResponse(wireCoordinates(tt.in)).VisitGetAllowedTilesResponse)

			if got != tt.want {
				t.Errorf("bytes = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestResponseErrorHandler(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{"an unknown error is a 500 without detail", errors.New("disk on fire"), http.StatusInternalServerError, `{"code":"internal","message":"internal error"}` + "\n"},
		{"a known error keeps its mapped status and text", room.ErrMatchNotFound, http.StatusNotFound, `{"code":"match_not_found","message":"match not found"}` + "\n"},
		{"a fixed-text error keeps its status, code and text", badRequest(api.InvalidConfigFormat, "Invalid configuration format"), http.StatusBadRequest, `{"code":"invalid_config_format","message":"Invalid configuration format"}` + "\n"},
	}

	h := NewHandler(NewServerStateManager(), WithHandlerLogger(discardLogger()))
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			rr := httptest.NewRecorder()

			h.responseError(rr, httptest.NewRequest(http.MethodGet, "/", nil), tt.err)

			if rr.Code != tt.wantStatus {
				t.Errorf("status = %d, want %d", rr.Code, tt.wantStatus)
			}
			if got := rr.Body.String(); got != tt.wantBody {
				t.Errorf("body = %q, want %q", got, tt.wantBody)
			}
			if got := rr.Header().Get("Content-Type"); got != "application/json" {
				t.Errorf("Content-Type = %q, want application/json", got)
			}
		})
	}
}

func TestWriteError_FallsBackWhenTheMessageIsNotUTF8(t *testing.T) {
	rr := httptest.NewRecorder()

	writeError(rr, http.StatusConflict, api.Desynced, "bad \xff text")

	want := `{"code":"internal","message":"internal error"}` + "\n"
	if rr.Code != http.StatusConflict || rr.Body.String() != want {
		t.Errorf("answer = %d %q, want 409 %q", rr.Code, rr.Body.String(), want)
	}
}

func TestWireMappersRejectNil(t *testing.T) {
	tests := []struct {
		name string
		call func()
	}{
		{"nil event", func() { wireGameEvent(nil) }},
		{"nil command", func() { wireTurnCommand(nil) }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			defer func() {
				if recover() == nil {
					t.Error("want a panic, got none")
				}
			}()
			tt.call()
		})
	}
}
