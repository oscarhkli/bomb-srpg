package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"testing"
)

func validGameCfg() engine.GameCfg {
	return engine.GameCfg{
		StagePreset: "Plain",
		P1Slots:     []engine.TeamSlot{{Archetype: "King", Role: engine.RoleKing}, {Archetype: "Fighter", Role: engine.RoleNormal}},
		P2Slots:     []engine.TeamSlot{{Archetype: "King", Role: engine.RoleKing}, {Archetype: "Witch", Role: engine.RoleNormal}},
		MaxTurns:    10,
	}
}

func validWireGameCfg() api.GameCfg {
	return api.GameCfg{
		StagePreset: "Plain",
		P1Slots:     []api.TeamSlot{{Archetype: "King", Role: api.King}, {Archetype: "Fighter", Role: api.Normal}},
		P2Slots:     []api.TeamSlot{{Archetype: "King", Role: api.King}, {Archetype: "Witch", Role: api.Normal}},
		MaxTurns:    10,
	}
}

func assertTokensAuthorize(t *testing.T, s *ServerStateManager, roomID string, tokens room.HeldTokens) {
	t.Helper()
	if err := mustRoom(t, s, roomID).Reset(onlyTeam(tokens, 1)); err != nil {
		t.Errorf("Reset() with the team 1 token error = %v", err)
	}
	if _, err := mustRoom(t, s, roomID).Surrender(2, onlyTeam(tokens, 2)); err != nil {
		t.Errorf("Surrender() with the team 2 token error = %v", err)
	}
}

func createTestRoomWithCfg(t *testing.T, gameCfg engine.GameCfg, opts ...Option) (string, room.HeldTokens, *ServerStateManager) {
	t.Helper()
	roomID, s, _ := newTestRoom(t, opts...)
	tokens := mustCreateMatch(t, s, roomID, gameCfg)
	return roomID, tokens, s
}

func createTestRoom(t *testing.T) (string, room.HeldTokens, *ServerStateManager) {
	t.Helper()
	return createTestRoomWithCfg(t, validGameCfg())
}

func mustRoom(t *testing.T, s *ServerStateManager, roomID string) *room.Room {
	t.Helper()
	rm, err := s.Room(roomID)
	if err != nil {
		t.Fatalf("Room(%q) error = %v", roomID, err)
	}
	return rm
}

func mustCreateMatch(t *testing.T, s *ServerStateManager, roomID string, gameCfg engine.GameCfg) room.HeldTokens {
	t.Helper()
	tokens, err := mustRoom(t, s, roomID).Start(gameCfg)
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	return tokens
}

func freeNeighbour(t *testing.T, gs *engine.GameState, pos engine.Coordinate) engine.Coordinate {
	t.Helper()
	target, ok := findFreeNeighbour(gs, pos)
	if !ok {
		t.Fatalf("no free neighbour next to %v", pos)
	}
	return target
}

var mapErrorCases = []struct {
	name       string
	err        error
	wantStatus int
	wantCode   api.ErrorCode
	wantMsg    string
}{
	{"room not found", errRoomNotFound, 404, api.RoomNotFound, "room not found"},
	{"match not found", room.ErrMatchNotFound, 404, api.MatchNotFound, "match not found"},
	{"match exists", room.ErrMatchExists, 409, api.MatchExists, "match already exists"},
	{"match in progress", room.ErrMatchInProgress, 409, api.MatchInProgress, "match still in progress"},
	{"cpu turn in progress", room.ErrCPUTurnInProgress, 409, api.CPUTurnInProgress, "cpu turn in progress"},
	{"invalid config", room.ErrInvalidConfig, 400, api.InvalidConfig, "invalid game config"},
	{"invalid turn command", fmt.Errorf("%w: unit 0x1 cannot pray", room.ErrInvalidTurnCmd), 409, api.InvalidTurnCommand, "invalid turn command: unit 0x1 cannot pray"},
	{"invalid player token", room.ErrInvalidToken, 401, api.InvalidToken, "invalid player token"},

	{"invalid stage preset", engine.ErrInvalidStagePreset, 400, api.InvalidStagePreset, "invalid stage preset"},
	{"invalid team size", engine.ErrInvalidTeamSize, 400, api.InvalidTeamSize, "invalid team size"},
	{"missing king", engine.ErrMissingKing, 400, api.MissingKing, "missing king"},
	{"invalid stage layout", engine.ErrInvalidStageLayout, 400, api.InvalidStageLayout, "invalid stage layout"},
	{"invalid terrain", engine.ErrInvalidTerrain, 400, api.InvalidTerrain, "invalid terrain"},
	{"unknown archetype", engine.ErrUnknownArchetype, 400, api.UnknownArchetype, "unknown archetype"},

	{"unit not found", engine.ErrUnitNotFound, 409, api.UnitNotFound, "unit not found"},
	{"unit dead", engine.ErrUnitDead, 409, api.UnitDead, "unit is dead"},
	{"not active team", engine.ErrNotActiveTeam, 409, api.NotActiveTeam, "not active team"},
	{"already moved", engine.ErrAlreadyMoved, 409, api.AlreadyMoved, "unit already moved this turn"},
	{"already used skill", engine.ErrAlreadyUsedSkill, 409, api.AlreadyUsedSkill, "unit already used skill this turn"},
	{"out of move range", engine.ErrOutOfMoveRange, 409, api.OutOfMoveRange, "target out of move range"},
	{"out of bomb range", engine.ErrOutOfBombRange, 409, api.OutOfBombRange, "target out of bomb range"},
	{"cell occupied", engine.ErrCellOccupied, 409, api.CellOccupied, "cell occupied"},
	{"out of bombs", engine.ErrOutOfBombs, 409, api.OutOfBombs, "out of bombs"},
	{"unsupported command", engine.ErrUnsupportedCommand, 409, api.UnsupportedCommand, "unsupported command type"},
	{"invalid landing", engine.ErrInvalidLanding, 409, api.InvalidLanding, "invalid landing position"},

	{"desynced", fmt.Errorf("%w: unit %#x desynced at %v", engine.ErrDesynced, 1, engine.Coordinate{}), 409, api.Desynced, "desynced: unit 0x1 desynced at {0 0}"},
	{"out of bounds", fmt.Errorf("%w: unit %#x out of bounds", engine.ErrOutOfBounds, 1), 409, api.OutOfBounds, "out of bounds: unit 0x1 out of bounds"},

	{"engine sentinel wrapped by a room sentinel", fmt.Errorf("%w: %w", room.ErrInvalidTurnCmd, fmt.Errorf("%w: unit 0x1 desynced", engine.ErrDesynced)), 409, api.Desynced, "invalid turn command: desynced: unit 0x1 desynced"},
	{"invalid config wrapping an engine sentinel", fmt.Errorf("%w: %w", room.ErrInvalidConfig, engine.ErrMissingKing), 400, api.MissingKing, "invalid game config: missing king"},
	{"invalid config with its own text", fmt.Errorf("%w: team must be 1 or 2", room.ErrInvalidConfig), 400, api.InvalidConfig, "invalid game config: team must be 1 or 2"},

	{"unknown", fmt.Errorf("something else"), 500, api.Internal, "internal error"},
}

func TestMapError(t *testing.T) {
	for _, tt := range mapErrorCases {
		t.Run(tt.name, func(t *testing.T) {
			status, code, msg := mapError(tt.err)
			if status != tt.wantStatus || code != tt.wantCode || msg != tt.wantMsg {
				t.Errorf("got (%d, %q, %q) want (%d, %q, %q)", status, code, msg, tt.wantStatus, tt.wantCode, tt.wantMsg)
			}
		})
	}
}

func producedErrorCodes() []string {
	produced := map[string]bool{
		string(api.InvalidConfigFormat):      true,
		string(api.InvalidTurnCommandFormat): true,
		string(api.InvalidSurrenderFormat):   true,
		string(api.MissingQueryParameters):   true,
		string(api.InvalidUnitID):            true,
		string(api.BadRequest):               true,
	}
	for _, tt := range mapErrorCases {
		produced[string(tt.wantCode)] = true
	}
	return slices.Collect(maps.Keys(produced))
}

func TestMapError_EngineRejections(t *testing.T) {
	tests := []struct {
		name       string
		run        func(t *testing.T) error
		wantStatus int
		wantCode   api.ErrorCode
		wantMsg    string
	}{
		{
			name: "config rejected by the engine",
			run: func(t *testing.T) error {
				t.Helper()
				gameCfg := validGameCfg()
				gameCfg.StagePreset = "NoSuchStage"
				roomID, s, _ := newTestRoom(t)
				_, err := mustRoom(t, s, roomID).Start(gameCfg)
				return err
			},
			wantStatus: http.StatusBadRequest,
			wantCode:   api.InvalidStagePreset,
			wantMsg:    "invalid game config: invalid stage preset: stage preset 'NoSuchStage' not found",
		},
		{
			name: "config rejected by an engine error mapError cannot name",
			run: func(t *testing.T) error {
				t.Helper()
				gameCfg := validGameCfg()
				gameCfg.P1Slots = []engine.TeamSlot{{Archetype: "King", Role: engine.RoleKing}, {Archetype: "Prologue", Role: engine.RoleBoss}}
				roomID, s, _ := newTestRoom(t)
				_, err := mustRoom(t, s, roomID).Start(gameCfg)
				return err
			},
			wantStatus: http.StatusBadRequest,
			wantCode:   api.InvalidConfig,
			wantMsg:    "invalid game config: invalid team formation: Player 1 must have either Boss or King, got [{King King} {Prologue Boss}]",
		},
		{
			name: "turn command rejected by the engine",
			run: func(t *testing.T) error {
				t.Helper()
				roomID, tokens, s := createTestRoom(t)
				cmd := engine.NewMoveCommand(engine.NewUnitID(1, 0), engine.Coordinate{X: 4, Y: 7777})
				_, err := mustRoom(t, s, roomID).Submit(cmd, tokens)
				return err
			},
			wantStatus: http.StatusConflict,
			wantCode:   api.OutOfMoveRange,
			wantMsg:    "invalid turn command: target out of move range",
		},
		{
			name: "turn command from a dead unit",
			run: func(t *testing.T) error {
				t.Helper()
				roomID, tokens, s, _ := createPrayRoom(t, false, unitWithHP(prayClericID, 0))
				_, err := mustRoom(t, s, roomID).Submit(engine.NewPrayCommand(prayClericID, prayBombPos), tokens)
				return err
			},
			wantStatus: http.StatusConflict,
			wantCode:   api.UnitDead,
			wantMsg:    "invalid turn command: unit is dead: unit 0x11 is dead",
		},
		{
			name: "pray refused for its target",
			run: func(t *testing.T) error {
				t.Helper()
				roomID, tokens, s, _ := createPrayRoom(t, false)
				_, err := mustRoom(t, s, roomID).Submit(engine.NewPrayCommand(prayClericID, engine.Coordinate{X: 3, Y: 9}), tokens)
				return err
			},
			wantStatus: http.StatusConflict,
			wantCode:   api.InvalidTurnCommand,
			wantMsg:    "invalid turn command: invalid pray target: unit 0x11 at {3 9}",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			status, code, msg := mapError(tt.run(t))
			if status != tt.wantStatus || code != tt.wantCode || msg != tt.wantMsg {
				t.Errorf("got (%d, %q, %q) want (%d, %q, %q)", status, code, msg, tt.wantStatus, tt.wantCode, tt.wantMsg)
			}
		})
	}
}

func TestRoomRegistry_RangeSkipsForeignValues(t *testing.T) {
	var reg roomRegistry
	want := room.New("ok", room.Deps{Logger: discardLogger()})
	reg.Store("ok", want)
	reg.byID.Store("bad", "not a room")

	var got []*room.Room
	reg.Range(func(_ string, rm *room.Room) bool {
		got = append(got, rm)
		return true
	})

	if len(got) != 1 || got[0] != want {
		t.Errorf("Range() yielded %v, want only %v", got, want)
	}
}
