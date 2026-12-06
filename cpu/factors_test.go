package cpu

import (
	"bomb-srpg/engine"
	"fmt"
	"math"
	"testing"
)

func TestAdvanceOpponentKingReachability(t *testing.T) {
	tests := []struct {
		name                string
		setup               func(gs *engine.GameState) (actor, king *engine.Unit)
		destroyedSoftBlocks int
		turn                int
		distToKingBefore    int
		distToKingAfter     int
		want                int
	}{
		{
			name: "No SoftBlock destroyed",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 0,
			distToKingBefore:    5,
			distToKingAfter:     1,
			want:                0,
		},
		{
			name: "Actor dead",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				actor := addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})
				actor.HP = 0
				return actor, addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			distToKingBefore:    5,
			distToKingAfter:     1,
			want:                0,
		},
		{
			name: "King dead",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
				king.HP = 0
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}), king
			},
			destroyedSoftBlocks: 1,
			distToKingBefore:    5,
			distToKingAfter:     1,
			want:                0,
		},
		{
			name: "No change",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			turn:                0,
			distToKingBefore:    5,
			distToKingAfter:     5,
			want:                0,
		},
		{
			name: "Breakthrough: was unreachable, now reachable",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			turn:                0,
			distToKingBefore:    -1,
			distToKingAfter:     5,
			want:                5,
		},
		{
			name: "Normal improvement: both reachable, got closer",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			turn:                0,
			distToKingBefore:    5,
			distToKingAfter:     1,
			want:                5,
		},
		{
			name: "Regression: both reachable, got farther",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			turn:                0,
			distToKingBefore:    1,
			distToKingAfter:     5,
			want:                -5,
		},
		{
			name: "Newly unreachable: was reachable, now unreachable",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			turn:                0,
			distToKingBefore:    5,
			distToKingAfter:     -1,
			want:                -5,
		},
		{
			name: "Turn decay: same improvement, later turn scores less",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
			},
			destroyedSoftBlocks: 1,
			turn:                4,
			distToKingBefore:    5,
			distToKingAfter:     1,
			want:                1,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(5, 5)
			actor, king := tt.setup(gs)
			sc := scoreContext{actorID: actor.ID, opponentKingID: king.ID}
			tr := turnResult{
				turnsAhead:          tt.turn,
				destroyedSoftBlocks: tt.destroyedSoftBlocks,
				distToKingBefore:    tt.distToKingBefore,
				distToKingAfter:     tt.distToKingAfter,
			}

			if got := advanceOpponentKingReachability(gs, sc, tr); got != tt.want {
				t.Errorf("advanceOpponentKingReachability() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestAdvanceOpponentKingDistance(t *testing.T) {
	boxIn := func(gs *engine.GameState, center engine.Coordinate) {
		setTerrainBlock(gs, engine.Coordinate{X: center.X - 1, Y: center.Y})
		setTerrainBlock(gs, engine.Coordinate{X: center.X + 1, Y: center.Y})
		setTerrainBlock(gs, engine.Coordinate{X: center.X, Y: center.Y - 1})
		setTerrainBlock(gs, engine.Coordinate{X: center.X, Y: center.Y + 1})
	}

	tests := []struct {
		name   string
		setup  func(gs *engine.GameState) (actor, king *engine.Unit)
		origin engine.Coordinate
		turn   int
		want   int
	}{
		{
			name: "Actor didn't move",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})
			},
			origin: engine.Coordinate{X: 0, Y: 0},
			want:   0,
		},
		{
			name: "Actor dead",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				actor := addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 1, Y: 0})
				actor.HP = 0
				return actor, addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})
			},
			origin: engine.Coordinate{X: 0, Y: 0},
			want:   0,
		},
		{
			name: "King dead",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})
				king.HP = 0
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 1, Y: 0}), king
			},
			origin: engine.Coordinate{X: 0, Y: 0},
			want:   0,
		},
		{
			name: "Later forecast turn ignored",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 1, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})
			},
			origin: engine.Coordinate{X: 0, Y: 0},
			turn:   1,
			want:   0,
		},
		{
			name: "No distance change",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 2}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
			},
			origin: engine.Coordinate{X: 2, Y: 0},
			want:   0,
		},
		{
			name: "Normal improvement: got closer",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 4}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 8})
			},
			origin: engine.Coordinate{X: 0, Y: 0},
			want:   5,
		},
		{
			name: "Regression: got farther",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 8})
			},
			origin: engine.Coordinate{X: 0, Y: 4},
			want:   -5,
		},
		{
			name: "Breakthrough: origin was boxed in, now reachable",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				boxIn(gs, engine.Coordinate{X: 4, Y: 4})
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})
			},
			origin: engine.Coordinate{X: 4, Y: 4},
			want:   5,
		},
		{
			name: "Newly unreachable: was reachable, now boxed in",
			setup: func(gs *engine.GameState) (*engine.Unit, *engine.Unit) {
				boxIn(gs, engine.Coordinate{X: 4, Y: 4})
				return addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 4, Y: 4}),
					addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})
			},
			origin: engine.Coordinate{X: 0, Y: 0},
			want:   -5,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			actor, king := tt.setup(gs)
			sc := scoreContext{actorID: actor.ID, opponentKingID: king.ID, actorOrigin: tt.origin}
			tr := turnResult{turnsAhead: tt.turn}

			if got := advanceOpponentKingDistance(gs, sc, tr); got != tt.want {
				t.Errorf("advanceOpponentKingDistance() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestKillOpponentKing(t *testing.T) {
	opponentKingID := engine.NewUnitID(2, 1)
	tests := []struct {
		name     string
		turn     int
		diedID   engine.UnitID
		unitDied bool
		want     int
	}{
		{name: "King died at T+0", turn: 0, diedID: opponentKingID, unitDied: true, want: killKingScore},
		{name: "King died at T+1: too late, opponent already had a turn", turn: 1, diedID: opponentKingID, unitDied: true, want: 0},
		{name: "Different unit died", turn: 0, diedID: engine.NewUnitID(1, 1), unitDied: true, want: 0},
		{name: "Nobody died", turn: 0, unitDied: false, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := scoreContext{opponentKingID: opponentKingID}
			diedUnits := make(map[engine.UnitID]struct{})
			if tt.unitDied {
				diedUnits[tt.diedID] = struct{}{}
			}
			tr := turnResult{turnsAhead: tt.turn, diedUnits: diedUnits}

			if got := killOpponentKing(nil, sc, tr); got != tt.want {
				t.Errorf("killOpponentKing() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestKillOpponents(t *testing.T) {
	tests := []struct {
		name   string
		turn   int
		before int
		after  int
		want   int
	}{
		{name: "Some killed at T+0", turn: 0, before: 2, after: 1, want: killUnitScore / 2},
		{name: "Last one killed at T+0", turn: 0, before: 1, after: 0, want: killUnitScore},
		{name: "None killed", turn: 0, before: 3, after: 3, want: 0},
		{name: "No non-King opponents to begin with", turn: 0, before: 0, after: 0, want: 0},
		{name: "Killed at T+1: too late, opponent already had a turn", turn: 1, before: 2, after: 1, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tr := turnResult{turnsAhead: tt.turn, aliveOpponentsBefore: tt.before, aliveOpponentsAfter: tt.after}

			if got := killOpponents(nil, scoreContext{}, tr); got != tt.want {
				t.Errorf("killOpponents() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestKillAllies(t *testing.T) {
	tests := []struct {
		name   string
		turn   int
		before int
		after  int
		want   int
	}{
		{name: "Some killed at T+0", turn: 0, before: 2, after: 1, want: killUnitScore / 2},
		{name: "Killed at T+1: still certain, ally couldn't act", turn: 1, before: 2, after: 1, want: killUnitScore / 2},
		{name: "Killed at T+2: too late, ally already had a turn", turn: 2, before: 2, after: 1, want: 0},
		{name: "None killed", turn: 0, before: 3, after: 3, want: 0},
		{name: "No non-King allies to begin with", turn: 0, before: 0, after: 0, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			tr := turnResult{turnsAhead: tt.turn, aliveAlliesBefore: tt.before, aliveAlliesAfter: tt.after}

			if got := killAllies(nil, scoreContext{}, tr); got != tt.want {
				t.Errorf("killAllies() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestKillAllyKing(t *testing.T) {
	allyKingID := engine.NewUnitID(1, 1)
	tests := []struct {
		name     string
		turn     int
		diedID   engine.UnitID
		unitDied bool
		want     int
	}{
		{name: "King died at T+0", turn: 0, diedID: allyKingID, unitDied: true, want: killKingScore},
		{name: "King died at T+1: still certain, ally couldn't act", turn: 1, diedID: allyKingID, unitDied: true, want: killKingScore},
		{name: "King died at T+2: too late, ally already had a turn", turn: 2, diedID: allyKingID, unitDied: true, want: 0},
		{name: "Different unit died", turn: 0, diedID: engine.NewUnitID(2, 1), unitDied: true, want: 0},
		{name: "Nobody died", turn: 0, unitDied: false, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := scoreContext{allyKingID: allyKingID}
			diedUnits := make(map[engine.UnitID]struct{})
			if tt.unitDied {
				diedUnits[tt.diedID] = struct{}{}
			}
			tr := turnResult{turnsAhead: tt.turn, diedUnits: diedUnits}

			if got := killAllyKing(nil, sc, tr); got != tt.want {
				t.Errorf("killAllyKing() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestSuicideAllyKing(t *testing.T) {
	allyKingID := engine.NewUnitID(1, 1)
	tests := []struct {
		name    string
		turn    int
		diedID  engine.UnitID
		suicide bool
		want    int
	}{
		{name: "King died to own bomb at T+0: already covered by killAllyKing", turn: 0, diedID: allyKingID, suicide: true, want: 0},
		{name: "King died to own bomb at T+1: already covered by killAllyKing", turn: 1, diedID: allyKingID, suicide: true, want: 0},
		{name: "King died to own bomb at T+4: outside killAllyKing's window", turn: 4, diedID: allyKingID, suicide: true, want: killKingScore},
		{name: "Different unit died to own bomb", turn: 4, diedID: engine.NewUnitID(2, 1), suicide: true, want: 0},
		{name: "Nobody died", turn: 4, suicide: false, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := scoreContext{allyKingID: allyKingID}
			alliesKilledByAllyBomb := make(map[engine.UnitID]struct{})
			if tt.suicide {
				alliesKilledByAllyBomb[tt.diedID] = struct{}{}
			}
			tr := turnResult{turnsAhead: tt.turn, alliesKilledByAllyBomb: alliesKilledByAllyBomb}

			if got := suicideAllyKing(nil, sc, tr); got != tt.want {
				t.Errorf("suicideAllyKing() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestSuicideAllies(t *testing.T) {
	allyKingID := engine.NewUnitID(1, 1)
	fighter1, fighter2 := engine.NewUnitID(2, 1), engine.NewUnitID(2, 2)
	allyIDs := []engine.UnitID{allyKingID, fighter1, fighter2}

	tests := []struct {
		name    string
		turn    int
		suicide []engine.UnitID
		want    int
	}{
		{name: "One killed to own bomb at T+0: already covered by killAllies", turn: 0, suicide: []engine.UnitID{fighter1}, want: 0},
		{name: "One of two killed to own bomb at T+4: outside killAllies' window", turn: 4, suicide: []engine.UnitID{fighter1}, want: killUnitScore / 2},
		{name: "Both killed to own bomb at T+4", turn: 4, suicide: []engine.UnitID{fighter1, fighter2}, want: killUnitScore},
		{name: "None killed", turn: 4, suicide: nil, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sc := scoreContext{allyIDs: allyIDs, allyKingID: allyKingID}
			alliesKilledByAllyBomb := make(map[engine.UnitID]struct{})
			for _, id := range tt.suicide {
				alliesKilledByAllyBomb[id] = struct{}{}
			}
			tr := turnResult{turnsAhead: tt.turn, alliesKilledByAllyBomb: alliesKilledByAllyBomb}

			if got := suicideAllies(nil, sc, tr); got != tt.want {
				t.Errorf("suicideAllies() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestPlateauThenCliff(t *testing.T) {
	tests := []struct {
		name      string
		x         int
		t         int
		steepness float64
		want      float64
	}{
		{name: "x=0: full weight", x: 0, t: 5, steepness: 0.6, want: 1.0},
		{name: "x=t: fully decayed", x: 5, t: 5, steepness: 0.6, want: 0.0},
		{name: "x>t: past the boundary", x: 6, t: 5, steepness: 0.6, want: 0.0},
		{name: "interior, turn axis scale", x: 2, t: 5, steepness: 0.6, want: 0.8784358579},
		{name: "interior, dist axis scale", x: 3, t: riskFreeDist, steepness: kDistThreat, want: 0.8807970780},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := plateauThenCliff(tt.x, tt.t, tt.steepness); math.Abs(got-tt.want) > 1e-9 {
				t.Errorf("plateauThenCliff(%d,%d,%v) = %v, want %v", tt.x, tt.t, tt.steepness, got, tt.want)
			}
		})
	}
}

func onAffectedTile(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
	king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
	return king, map[engine.Coordinate]struct{}{
		{X: 2, Y: 2}: {}, {X: 2, Y: 1}: {}, {X: 2, Y: 3}: {}, {X: 1, Y: 2}: {}, {X: 3, Y: 2}: {},
	}
}

func hasAnOut(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
	king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
	return king, map[engine.Coordinate]struct{}{{X: 2, Y: 2}: {}}
}

func nearNotOnIt(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
	king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
	return king, map[engine.Coordinate]struct{}{{X: 2, Y: 5}: {}}
}

func TestEscapable(t *testing.T) {
	tests := []struct {
		name  string
		setup func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{})
		want  bool
	}{
		{name: "Has an out", setup: hasAnOut, want: true},
		{name: "Cornered", setup: onAffectedTile, want: false},
		{
			name: "Unit not registered in gs.Units: treated as escapable",
			setup: func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
				return &engine.Unit{ID: engine.NewUnitID(9, 9)}, map[engine.Coordinate]struct{}{}
			},
			want: true,
		},
		{
			name: "Unit dead: treated as escapable",
			setup: func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
				king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
				king.HP = 0
				return king, map[engine.Coordinate]struct{}{{X: 2, Y: 2}: {}}
			},
			want: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			unit, affectedTiles := tt.setup(gs)
			if got := escapable(gs, unit, affectedTiles); got != tt.want {
				t.Errorf("escapable() = %v, want %v", got, tt.want)
			}
		})
	}
}

var threatKingExposureCases = []struct {
	name  string
	setup func(gs *engine.GameState) (king *engine.Unit, affectedTiles map[engine.Coordinate]struct{})
	k     int
	want  int
}{
	{
		name: "No affected tile this tick",
		setup: func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
			return addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2}), nil
		},
		k: 1, want: 0,
	},
	{
		name: "King already dead: still scores frozen-position exposure",
		setup: func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
			king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
			king.HP = 0
			return king, map[engine.Coordinate]struct{}{{X: 0, Y: 0}: {}}
		},
		k: 1, want: 1633,
	},
	{
		name: "Affected tile unreachable: King boxed in by TerrainBlocks",
		setup: func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
			king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
			setTerrainBlock(gs, engine.Coordinate{X: 2, Y: 1})
			setTerrainBlock(gs, engine.Coordinate{X: 2, Y: 3})
			setTerrainBlock(gs, engine.Coordinate{X: 1, Y: 2})
			setTerrainBlock(gs, engine.Coordinate{X: 3, Y: 2})
			return king, map[engine.Coordinate]struct{}{{X: 0, Y: 0}: {}}
		},
		k: 1, want: 0,
	},
	{
		name: "Beyond risk-free horizon",
		setup: func(gs *engine.GameState) (*engine.Unit, map[engine.Coordinate]struct{}) {
			king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
			return king, map[engine.Coordinate]struct{}{{X: 0, Y: riskFreeDist}: {}}
		},
		k: 1, want: 0,
	},
	{name: "On an affected tile, cornered: k=1", setup: onAffectedTile, k: 1, want: 4355},
	{name: "On an affected tile, cornered: k=3", setup: onAffectedTile, k: 3, want: 2607},
	{name: "On an affected tile, has an out: k=1", setup: hasAnOut, k: 1, want: 2177},
	{name: "On an affected tile, has an out: k=3", setup: hasAnOut, k: 3, want: 1303},
	{name: "Near an affected tile, not on it: k=1", setup: nearNotOnIt, k: 1, want: 1918},
	{name: "Near an affected tile, not on it: k=3", setup: nearNotOnIt, k: 3, want: 1148},
}

var riskKingExposureCases = []struct {
	name  string
	setup func(gs *engine.GameState) (king *engine.Unit, affectedTiles map[engine.Coordinate]struct{})
	k     int
	want  int
}{
	{
		name:  "No affected tile this tick",
		setup: threatKingExposureCases[0].setup,
		k:     1, want: 0,
	},
	{
		name:  "King already dead: still scores frozen-position exposure",
		setup: threatKingExposureCases[1].setup,
		k:     1, want: 585,
	},
	{
		name:  "Affected tile unreachable: King boxed in by TerrainBlocks",
		setup: threatKingExposureCases[2].setup,
		k:     1, want: 0,
	},
	{
		name:  "Beyond risk-free horizon",
		setup: threatKingExposureCases[3].setup,
		k:     1, want: 0,
	},
	{name: "On an affected tile, cornered: k=1", setup: onAffectedTile, k: 1, want: 2613},
	{name: "On an affected tile, cornered: k=3", setup: onAffectedTile, k: 3, want: 1564},
	{name: "On an affected tile, has an out: k=1", setup: hasAnOut, k: 1, want: 1306},
	{name: "On an affected tile, has an out: k=3", setup: hasAnOut, k: 3, want: 782},
	{name: "Near an affected tile, not on it: k=1", setup: nearNotOnIt, k: 1, want: 813},
	{name: "Near an affected tile, not on it: k=3", setup: nearNotOnIt, k: 3, want: 486},
}

func TestThreatOpponentKing(t *testing.T) {
	t.Run("At T+0: scores as urgent, not excluded", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
		sc := scoreContext{opponentKingID: king.ID}
		tr := turnResult{turnsAhead: 0, affectedTiles: map[engine.Coordinate]struct{}{{X: 2, Y: 2}: {}}}
		if got, want := threatOpponentKing(gs, sc, tr), 2500; got != want {
			t.Errorf("threatOpponentKing() = %d, want %d", got, want)
		}
	})
	for _, tt := range threatKingExposureCases {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			king, affectedTiles := tt.setup(gs)
			sc := scoreContext{opponentKingID: king.ID}
			tr := turnResult{turnsAhead: tt.k, affectedTiles: affectedTiles}

			if got := threatOpponentKing(gs, sc, tr); got != tt.want {
				t.Errorf("threatOpponentKing() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestThreatOpponentKing_CountsBombRegardlessOfOwner(t *testing.T) {
	gs := newTestGameState(9, 9)
	king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 2})
	sc := scoreContext{opponentKingID: king.ID}
	tiles := map[engine.Coordinate]struct{}{{X: 2, Y: 2}: {}}

	tr := turnResult{turnsAhead: 0, affectedTiles: tiles, allyAffectedTiles: tiles}
	if got, want := threatOpponentKing(gs, sc, tr), 2500; got != want {
		t.Errorf("threatOpponentKing() with an ally-owned bomb = %d, want %d", got, want)
	}

	tr = turnResult{turnsAhead: 0, affectedTiles: tiles, opponentAffectedTiles: tiles}
	if got, want := threatOpponentKing(gs, sc, tr), 2500; got != want {
		t.Errorf("threatOpponentKing() with an opponent-owned bomb = %d, want %d", got, want)
	}
}

func TestRiskAllyKing_OwnBombExcluded(t *testing.T) {
	gs := newTestGameState(9, 9)
	king := addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 2, Y: 2})
	sc := scoreContext{allyKingID: king.ID}
	tiles := map[engine.Coordinate]struct{}{{X: 2, Y: 2}: {}}

	tr := turnResult{turnsAhead: 0, allyAffectedTiles: tiles}
	if got, want := riskAllyKing(gs, sc, tr), 0; got != want {
		t.Errorf("riskAllyKing() with an ally-owned bomb = %d, want %d", got, want)
	}

	tr = turnResult{turnsAhead: 0, opponentAffectedTiles: tiles}
	if got, want := riskAllyKing(gs, sc, tr), 1500; got != want {
		t.Errorf("riskAllyKing() with an opponent-owned bomb = %d, want %d", got, want)
	}
}

func TestRiskAllyKing(t *testing.T) {
	for _, turn := range []int{0, 1} {
		t.Run(fmt.Sprintf("At T+%d: scores as urgent, not excluded", turn), func(t *testing.T) {
			gs := newTestGameState(9, 9)
			king := addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 2, Y: 2})
			sc := scoreContext{allyKingID: king.ID}
			tr := turnResult{turnsAhead: turn, opponentAffectedTiles: map[engine.Coordinate]struct{}{{X: 2, Y: 2}: {}}}
			if got, want := riskAllyKing(gs, sc, tr), 1500; got != want {
				t.Errorf("riskAllyKing() = %d, want %d", got, want)
			}
		})
	}
	for _, tt := range riskKingExposureCases {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			king, affectedTiles := tt.setup(gs)
			sc := scoreContext{allyKingID: king.ID}
			tr := turnResult{turnsAhead: tt.k + 1, opponentAffectedTiles: affectedTiles}

			if got := riskAllyKing(gs, sc, tr); got != tt.want {
				t.Errorf("riskAllyKing() = %d, want %d", got, tt.want)
			}
		})
	}
}

func twoUnitsAveraged(gs *engine.GameState, teamID engine.Team) (unitIDs []engine.UnitID, kingID engine.UnitID, affectedTiles map[engine.Coordinate]struct{}) {
	unitA := addFighter(gs, engine.NewUnitID(teamID, 1), engine.Coordinate{X: 0, Y: 0})
	unitB := addFighter(gs, engine.NewUnitID(teamID, 2), engine.Coordinate{X: 0, Y: riskFreeDist})
	king := addFighter(gs, engine.NewUnitID(teamID, 3), engine.Coordinate{X: 1, Y: 0})
	affectedTiles = map[engine.Coordinate]struct{}{{X: 0, Y: 0}: {}, {X: 1, Y: 0}: {}}
	return []engine.UnitID{unitA.ID, unitB.ID, king.ID}, king.ID, affectedTiles
}

func TestThreatOpponents(t *testing.T) {
	t.Run("At T+0: scores as urgent, not excluded", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		unitIDs, kingID, affectedTiles := twoUnitsAveraged(gs, 1)
		sc := scoreContext{opponentIDs: unitIDs, opponentKingID: kingID}
		tr := turnResult{turnsAhead: 0, affectedTiles: affectedTiles, aliveOpponentsAfter: 2}
		if got, want := threatOpponents(gs, sc, tr), 250; got != want {
			t.Errorf("threatOpponents() = %d, want %d", got, want)
		}
	})
	t.Run("No affected tile this tick", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		unitIDs, kingID, _ := twoUnitsAveraged(gs, 1)
		sc := scoreContext{opponentIDs: unitIDs, opponentKingID: kingID}
		tr := turnResult{turnsAhead: 1, aliveOpponentsAfter: 2}
		if got := threatOpponents(gs, sc, tr); got != 0 {
			t.Errorf("threatOpponents() = %d, want 0", got)
		}
	})
	t.Run("Empty opponent roster (King only)", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		_, kingID, affectedTiles := twoUnitsAveraged(gs, 1)
		sc := scoreContext{opponentIDs: []engine.UnitID{kingID}, opponentKingID: kingID}
		tr := turnResult{turnsAhead: 1, affectedTiles: affectedTiles, aliveOpponentsAfter: 0}
		if got := threatOpponents(gs, sc, tr); got != 0 {
			t.Errorf("threatOpponents() = %d, want 0", got)
		}
	})
	t.Run("All opponents dead: still scores their frozen-position exposure", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		unitIDs, kingID, affectedTiles := twoUnitsAveraged(gs, 1)
		for _, id := range unitIDs {
			if id != kingID {
				gs.Units[id].HP = 0
			}
		}
		sc := scoreContext{opponentIDs: unitIDs, opponentKingID: kingID}
		tr := turnResult{turnsAhead: 1, affectedTiles: affectedTiles, aliveOpponentsAfter: 0}
		if got, want := threatOpponents(gs, sc, tr), 217; got != want {
			t.Errorf("threatOpponents() = %d, want %d", got, want)
		}
	})

	tests := []struct {
		name string
		k    int
		want int
	}{
		{name: "Averages across alive opponents, King excluded: k=1", k: 1, want: 217},
		{name: "Averages across alive opponents, King excluded: k=3", k: 3, want: 130},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			unitIDs, kingID, affectedTiles := twoUnitsAveraged(gs, 1)
			sc := scoreContext{opponentIDs: unitIDs, opponentKingID: kingID}
			tr := turnResult{turnsAhead: tt.k, affectedTiles: affectedTiles, aliveOpponentsAfter: 2}
			if got := threatOpponents(gs, sc, tr); got != tt.want {
				t.Errorf("threatOpponents() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestRiskAllies_OwnBombExcluded(t *testing.T) {
	gs := newTestGameState(9, 9)
	unitIDs, kingID, allyTiles := twoUnitsAveraged(gs, 2)
	sc := scoreContext{allyIDs: unitIDs, allyKingID: kingID}
	farTile := engine.Coordinate{X: 8, Y: 8}
	affectedTiles := map[engine.Coordinate]struct{}{farTile: {}}
	for c := range allyTiles {
		affectedTiles[c] = struct{}{}
	}

	tr := turnResult{
		turnsAhead:            1,
		aliveAlliesAfter:      2,
		allyAffectedTiles:     allyTiles,
		opponentAffectedTiles: map[engine.Coordinate]struct{}{farTile: {}},
		affectedTiles:         affectedTiles,
	}
	if got, want := riskAllies(gs, sc, tr), 0; got != want {
		t.Errorf("riskAllies() with an ally-owned bomb = %d, want %d", got, want)
	}
}

func TestRiskAllies(t *testing.T) {
	for _, turn := range []int{0, 1} {
		t.Run(fmt.Sprintf("At T+%d: scores as urgent, not excluded", turn), func(t *testing.T) {
			gs := newTestGameState(9, 9)
			unitIDs, kingID, affectedTiles := twoUnitsAveraged(gs, 2)
			sc := scoreContext{allyIDs: unitIDs, allyKingID: kingID}
			tr := turnResult{turnsAhead: turn, opponentAffectedTiles: affectedTiles, aliveAlliesAfter: 2}
			if got, want := riskAllies(gs, sc, tr), 150; got != want {
				t.Errorf("riskAllies() = %d, want %d", got, want)
			}
		})
	}
	t.Run("No affected tile this tick", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		unitIDs, kingID, _ := twoUnitsAveraged(gs, 2)
		sc := scoreContext{allyIDs: unitIDs, allyKingID: kingID}
		tr := turnResult{turnsAhead: 2, aliveAlliesAfter: 2}
		if got := riskAllies(gs, sc, tr); got != 0 {
			t.Errorf("riskAllies() = %d, want 0", got)
		}
	})
	t.Run("Empty ally roster (King only)", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		_, kingID, affectedTiles := twoUnitsAveraged(gs, 2)
		sc := scoreContext{allyIDs: []engine.UnitID{kingID}, allyKingID: kingID}
		tr := turnResult{turnsAhead: 2, opponentAffectedTiles: affectedTiles, aliveAlliesAfter: 0}
		if got := riskAllies(gs, sc, tr); got != 0 {
			t.Errorf("riskAllies() = %d, want 0", got)
		}
	})
	t.Run("All allies dead: still scores their frozen-position exposure", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		unitIDs, kingID, affectedTiles := twoUnitsAveraged(gs, 2)
		for _, id := range unitIDs {
			if id != kingID {
				gs.Units[id].HP = 0
			}
		}
		sc := scoreContext{allyIDs: unitIDs, allyKingID: kingID}
		tr := turnResult{turnsAhead: 2, opponentAffectedTiles: affectedTiles, aliveAlliesAfter: 0}
		if got, want := riskAllies(gs, sc, tr), 130; got != want {
			t.Errorf("riskAllies() = %d, want %d", got, want)
		}
	})

	tests := []struct {
		name string
		k    int
		want int
	}{
		{name: "Averages across alive allies, King excluded: k=1", k: 1, want: 130},
		{name: "Averages across alive allies, King excluded: k=3", k: 3, want: 78},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			unitIDs, kingID, affectedTiles := twoUnitsAveraged(gs, 2)
			sc := scoreContext{allyIDs: unitIDs, allyKingID: kingID}
			tr := turnResult{turnsAhead: tt.k + 1, opponentAffectedTiles: affectedTiles, aliveAlliesAfter: 2}
			if got := riskAllies(gs, sc, tr); got != tt.want {
				t.Errorf("riskAllies() = %d, want %d", got, tt.want)
			}
		})
	}
}

func TestAllyDeathCountedByExactlyOneFactor(t *testing.T) {
	allyKingID := engine.NewUnitID(2, 0)
	allyID := engine.NewUnitID(2, 1)
	sc := scoreContext{allyKingID: allyKingID, allyIDs: []engine.UnitID{allyKingID, allyID}}

	for turn := range maxForecastTurn {
		tr := turnResult{
			turnsAhead:             turn,
			diedUnits:              map[engine.UnitID]struct{}{allyKingID: {}},
			alliesKilledByAllyBomb: map[engine.UnitID]struct{}{allyKingID: {}, allyID: {}},
			aliveAlliesBefore:      1,
			aliveAlliesAfter:       0,
		}
		kingFactors := []int{killAllyKing(nil, sc, tr), suicideAllyKing(nil, sc, tr)}
		allyFactors := []int{killAllies(nil, sc, tr), suicideAllies(nil, sc, tr)}
		for name, got := range map[string][]int{"king": kingFactors, "allies": allyFactors} {
			nonZero := 0
			for _, score := range got {
				if score != 0 {
					nonZero++
				}
			}
			if nonZero != 1 {
				t.Errorf("turn %d, %s factors scored %v, want exactly one non-zero", turn, name, got)
			}
		}
	}
}
