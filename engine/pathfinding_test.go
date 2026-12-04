package engine

import (
	"errors"
	"maps"
	"testing"
)

func TestGameState_FindReachableTiles_TerrainAndBoundaries(t *testing.T) {
	state := &GameState{
		Grid: [][]Tile{
			{{Type: TerrainPlain}, {Type: TerrainPlain}, {Type: TerrainPlain}, {Type: TerrainPlain}, {Type: TerrainBlock}},
			{{Type: TerrainPlain}, {Type: TerrainPlain}, {Type: TerrainBlock}, {Type: TerrainPlain}, {Type: TerrainPlain}},
			{{Type: TerrainBlock}, {Type: TerrainBlock}, {Type: TerrainPlain}, {Type: TerrainBlock}, {Type: TerrainPlain}},
			{{Type: TerrainPlain}, {Type: TerrainPlain}, {Type: TerrainPlain}, {Type: TerrainBlock}, {Type: TerrainPlain}},
		},
	}
	startPos := Coordinate{1, 1}

	tests := []struct {
		name     string
		rule     MovementRule
		expected map[Coordinate]int
	}{
		{
			name: "1 step, all impassable",
			rule: MovementRule{
				MaxSteps: 1,
				Pattern:  patternCardinal,
			},
			expected: map[Coordinate]int{
				{1, 0}: 1,
				{0, 1}: 1, {1, 1}: 0,
			},
		},
		{
			name: "large steps, all impassable",
			rule: MovementRule{
				MaxSteps: 2,
				Pattern:  patternCardinal,
			},
			expected: map[Coordinate]int{
				{1, 0}: 1,
				{0, 1}: 1, {1, 1}: 0,
			},
		},
		{
			name: "1 step, can pass hard blocks",
			rule: MovementRule{
				MaxSteps:        1,
				Pattern:         patternCardinal,
				PassPermissions: PassHardBlocks,
			},
			expected: map[Coordinate]int{
				{1, 0}: 1,
				{0, 1}: 1, {1, 1}: 0, {2, 1}: 1,
				{1, 2}: 1,
			},
		},
		{
			name: "2 steps, can pass hard blocks",
			rule: MovementRule{
				MaxSteps:        2,
				Pattern:         patternCardinal,
				PassPermissions: PassHardBlocks,
			},
			expected: map[Coordinate]int{
				{1, 0}: 1,
				{0, 1}: 1, {1, 1}: 0, {2, 1}: 1, {3, 1}: 2,
				{1, 2}: 1,
				{1, 3}: 2,
			},
		},
		{
			name: "2 steps, can pass all",
			rule: MovementRule{
				MaxSteps:        2,
				Pattern:         patternCardinal,
				PassPermissions: PassUnits | PassSoftBlocks | PassHardBlocks | PassItems | PassBombs,
			},
			expected: map[Coordinate]int{
				{1, 0}: 1,
				{0, 1}: 1, {1, 1}: 0, {2, 1}: 1, {3, 1}: 2,
				{1, 2}: 1,
				{1, 3}: 2,
			},
		},
		{
			name: "infinite steps, can turn, all impassable",
			rule: MovementRule{
				MaxSteps: -1,
				Pattern:  patternCardinal,
				CanTurn:  true,
			},
			expected: map[Coordinate]int{
				{0, 0}: 2, {1, 0}: 1, {2, 0}: 2, {3, 0}: 3,
				{0, 1}: 1, {1, 1}: 0, {3, 1}: 4, {4, 1}: 5,
				{4, 2}: 6,
				{4, 3}: 7,
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := state.FindReachableTiles(startPos, tt.rule)
			if !maps.Equal(result, tt.expected) {
				extra, missing, mismatched := diffMaps(tt.expected, result)

				t.Errorf("FAIL: %s\n"+
					"  Missing tiles (expected but got none):   %v\n"+
					"  Extra tiles (got but didn't expect):     %v\n"+
					"  Mismatched step counts (coord: exp!=got): %v",
					tt.name, missing, extra, mismatched)
			}
		})
	}
}

func TestGameState_FindReachableTiles_OccupiedTiles(t *testing.T) {
	occupants := [][]OccupantType{
		{OccupantNone, OccupantUnit, OccupantSoftBlock, OccupantUnit, OccupantItem, OccupantBomb, OccupantBomb, OccupantSoftBlock},
		{OccupantUnit, OccupantUnit, OccupantSoftBlock, OccupantUnit, OccupantBomb, OccupantBomb, OccupantItem, OccupantSoftBlock},
		{OccupantUnit, OccupantUnit, OccupantSoftBlock, OccupantUnit, OccupantNone, OccupantNone, OccupantBomb, OccupantBomb},
		{OccupantUnit, OccupantUnit, OccupantUnit, OccupantUnit, OccupantBomb, OccupantSoftBlock, OccupantBomb, OccupantNone},
	}
	grid := make([][]Tile, len(occupants))
	for y, row := range occupants {
		grid[y] = make([]Tile, len(row))
		for x, occupant := range row {
			grid[y][x] = Tile{
				Type:         TerrainPlain,
				OccupantType: occupant,
			}
		}
	}
	state := &GameState{
		Grid: grid,
	}
	startPos := Coordinate{4, 1}

	tests := []struct {
		name     string
		rule     MovementRule
		expected map[Coordinate]int
	}{
		{
			name: "all impassable",
			rule: MovementRule{
				MaxSteps: -1,
				Pattern:  patternCardinal,
			},
			expected: map[Coordinate]int{
				{4, 1}: 0,
				{4, 2}: 1,
			},
		},
		{
			name: "can pass units",
			rule: MovementRule{
				MaxSteps:        -1,
				Pattern:         patternCardinal,
				PassPermissions: PassUnits,
			},
			expected: map[Coordinate]int{
				{3, 1}: 1, {4, 1}: 0,
				{4, 2}: 1,
			},
		},
		{
			name: "can pass units, stops on non-unit occupant",
			rule: MovementRule{
				MaxSteps:              -1,
				Pattern:               patternCardinal,
				PassPermissions:       PassUnits,
				StopOnNonUnitOccupant: true,
			},
			expected: map[Coordinate]int{
				{4, 0}: 1,
				{2, 1}: 2, {3, 1}: 1, {4, 1}: 0, {5, 1}: 1,
				{4, 2}: 1,
				{4, 3}: 2,
			},
		},
		{
			name: "can pass bombs, stops on non-unit occupant",
			rule: MovementRule{
				MaxSteps:              -1,
				Pattern:               patternCardinal,
				PassPermissions:       PassBombs,
				StopOnNonUnitOccupant: true,
			},
			expected: map[Coordinate]int{
				{4, 0}: 1,
				{4, 1}: 0, {5, 1}: 1, {6, 1}: 2,
				{4, 2}: 1,
				{4, 3}: 2,
			},
		},
		{
			name: "can pass bombs, items and units, can turn",
			rule: MovementRule{
				MaxSteps:        -1,
				Pattern:         patternCardinal,
				PassPermissions: PassBombs | PassItems | PassUnits,
				CanTurn:         true,
			},
			expected: map[Coordinate]int{
				{0, 0}: 9, {1, 0}: 8, {3, 0}: 2, {4, 0}: 1, {5, 0}: 2, {6, 0}: 3,
				{0, 1}: 8, {1, 1}: 7, {3, 1}: 1, {4, 1}: 0, {5, 1}: 1, {6, 1}: 2,
				{0, 2}: 7, {1, 2}: 6, {3, 2}: 2, {4, 2}: 1, {5, 2}: 2, {6, 2}: 3, {7, 2}: 4,
				{0, 3}: 6, {1, 3}: 5, {2, 3}: 4, {3, 3}: 3, {4, 3}: 2, {6, 3}: 4, {7, 3}: 5,
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result := state.FindReachableTiles(startPos, tt.rule)
			if !maps.Equal(result, tt.expected) {
				extra, missing, mismatched := diffMaps(tt.expected, result)

				t.Errorf("FAIL: %s\n"+
					"  Missing tiles (expected but got none):   %v\n"+
					"  Extra tiles (got but didn't expect):     %v\n"+
					"  Mismatched step counts (coord: exp!=got): %v",
					tt.name, missing, extra, mismatched)
			}
		})
	}
}

func diffMaps(expected, got map[Coordinate]int) (extra, missing map[Coordinate]int, mismatched map[Coordinate][2]int) {
	extra = make(map[Coordinate]int)
	missing = make(map[Coordinate]int)
	mismatched = make(map[Coordinate][2]int)

	for coord, expStep := range expected {
		gotStep, exists := got[coord]
		if !exists {
			missing[coord] = expStep
			continue
		}
		if expStep != gotStep {
			mismatched[coord] = [2]int{expStep, gotStep}
		}
	}

	for coord, gotStep := range got {
		if _, exists := expected[coord]; !exists {
			extra[coord] = gotStep
		}
	}

	return extra, missing, mismatched
}

func TestGameState_FindReachableTiles_0HeightDimensionGrid(t *testing.T) {
	state := &GameState{
		Grid: [][]Tile{},
	}
	startPos := Coordinate{0, 0}
	rule := MovementRule{
		MaxSteps: 1,
	}
	result := state.FindReachableTiles(startPos, rule)
	if len(result) != 0 {
		t.Errorf("Expected no reachable tiles for 0-height grid, got %v", result)
	}
}

func TestGameState_FindReachableTiles_0WidthDimensionGrid(t *testing.T) {
	state := &GameState{
		Grid: [][]Tile{
			{},
			{},
		},
	}
	startPos := Coordinate{0, 0}
	rule := MovementRule{
		MaxSteps: 1,
	}
	result := state.FindReachableTiles(startPos, rule)
	if len(result) != 0 {
		t.Errorf("Expected no reachable tiles for 0-width grid, got %v", result)
	}
}

func TestGameState_FindReachableTilesOnSnapshot(t *testing.T) {
	state := &GameState{
		Grid: [][]Tile{
			{{Type: TerrainPlain, OccupantType: OccupantUnit}, {Type: TerrainPlain, OccupantType: OccupantNone}},
		},
	}

	snapshot := [][]Tile{
		{{Type: TerrainPlain, OccupantType: OccupantUnit}, {Type: TerrainPlain, OccupantType: OccupantSoftBlock}},
	}

	startPos := Coordinate{0, 0}
	rule := MovementRule{
		MaxSteps: -1,
	}

	result := state.findReachableTilesOnSnapshot(startPos, snapshot, rule)
	resultWithRealtimeData := state.FindReachableTiles(startPos, rule)

	if maps.Equal(result, resultWithRealtimeData) {
		t.Error("Expected to yield different result in FindReachableTilesOnSnapshot vs FindReachableTiles, got same result")
	}
}

func TestUnit_NewMovementRule_BasicWalking(t *testing.T) {
	unit := Unit{Type: Archetype{Name: "King"}}

	mr := unit.NewMovementRule()

	if mr.MaxSteps != unit.Speed {
		t.Errorf("Expected MaxSteps to match unit speed (%d), got %d", unit.Speed, mr.MaxSteps)
	}

	if mr.Pattern != patternCardinal {
		t.Errorf("Expected step pattern to be PatternCardinal, got %v", mr.Pattern)
	}

	if mr.CanTurn {
		t.Error("Expected CanTurn to be false for baseline walking profiles")
	}

	if mr.StopOnNonUnitOccupant {
		t.Error("Expected StopOnNonUnitOccupant to be false for character pedestrian walking")
	}

	if mr.PassPermissions&PassItems == 0 {
		t.Error("Security flaw: Baseline movement rule is missing the PassItems permission gate!")
	}

	forbiddenFlags := PassUnits | PassSoftBlocks | PassHardBlocks | PassBombs
	if mr.PassPermissions&forbiddenFlags != 0 {
		t.Errorf("Boundary leak: Baseline walking rule was granted unauthorized privileges (Bitmask: %b)",
			mr.PassPermissions)
	}
}

func TestUnit_NewBombPlacementRule(t *testing.T) {
	unit := Unit{Type: Archetype{Name: "King"}}

	br := unit.newBombPlacementRule()

	if br.MaxSteps != unit.BombMaxRange {
		t.Errorf("Expected MaxSteps to match unit BombMaxRange (%d), got %d", unit.BombMaxRange, br.MaxSteps)
	}

	if br.Pattern != patternCardinal {
		t.Errorf("Expected step pattern to be PatternCardinal, got %v", br.Pattern)
	}

	requiredFlags := PassUnits | PassSoftBlocks | PassHardBlocks | PassItems | PassBombs

	if br.PassPermissions&requiredFlags != requiredFlags {
		t.Errorf("Security flaw: Bomb placement rule is missing required pass permissions. Expected mask %b, got %b",
			requiredFlags, br.PassPermissions)
	}

	if br.PassPermissions&^requiredFlags != 0 {
		t.Errorf("Boundary leak: Bomb placement rule was granted unauthorized privileges (Bitmask: %b)",
			br.PassPermissions)
	}
}

func TestGameState_FindAllowedTiles(t *testing.T) {
	occupants := [][]OccupantType{
		{OccupantSoftBlock, OccupantNone, OccupantUnit, OccupantUnit, OccupantNone},
		{OccupantNone, OccupantUnit, OccupantNone, OccupantUnit, OccupantBomb},
		{OccupantUnit, OccupantUnit, OccupantNone, OccupantUnit, OccupantNone},
	}
	grid := make([][]Tile, len(occupants))
	for y, row := range occupants {
		grid[y] = make([]Tile, len(row))
		for x, occupant := range row {
			grid[y][x] = Tile{
				Type:         TerrainPlain,
				OccupantType: occupant,
			}
		}
	}
	state := &GameState{
		Grid: grid,
	}
	startPos := Coordinate{2, 0}

	rule := MovementRule{
		MaxSteps:        2,
		Pattern:         patternCardinal,
		PassPermissions: PassUnits | PassSoftBlocks | PassHardBlocks | PassItems | PassBombs,
	}

	result := state.findAllowedTiles(startPos, rule, OccupantBomb)

	expected := map[Coordinate]int{
		{1, 0}: 1, {4, 0}: 2,
		{2, 1}: 1,
		{2, 2}: 2,
	}
	if !maps.Equal(result, expected) {
		extra, missing, mismatched := diffMaps(expected, result)

		t.Errorf("FAIL: FindAllowedTiles\n"+
			"  Missing tiles (expected but got none):   %v\n"+
			"  Extra tiles (got but didn't expect):     %v\n"+
			"  Mismatched step counts (coord: exp!=got): %v",
			missing, extra, mismatched)
	}
}

func TestGameState_FindAllowedTilesForCommand(t *testing.T) {
	occupants := [][]OccupantType{
		{OccupantSoftBlock, OccupantNone, OccupantUnit, OccupantUnit, OccupantNone},
		{OccupantNone, OccupantUnit, OccupantNone, OccupantUnit, OccupantBomb},
		{OccupantUnit, OccupantUnit, OccupantNone, OccupantUnit, OccupantNone},
	}
	grid := make([][]Tile, len(occupants))
	for y, row := range occupants {
		grid[y] = make([]Tile, len(row))
		for x, occupant := range row {
			grid[y][x] = Tile{
				Type:         TerrainPlain,
				OccupantType: occupant,
			}
		}
	}
	state := &GameState{
		Grid:  grid,
		Units: make(map[UnitID]*Unit),
	}
	u1 := NewUnitID(1, 0)
	state.Units[u1] = &Unit{ID: u1, Team: 1, HP: 1, Speed: 1, BombMaxRange: 2, Position: Coordinate{2, 0}}
	state.Grid[0][2] = Tile{Type: TerrainPlain, OccupantType: OccupantUnit, OccupantID: int64(u1)}

	u2 := NewUnitID(1, 2)
	state.Units[u2] = &Unit{ID: u2, Team: 1, HP: 1, Speed: 1, BombMaxRange: 2, Position: Coordinate{3, 0}}
	state.Grid[0][3] = Tile{Type: TerrainPlain, OccupantType: OccupantUnit, OccupantID: int64(u1)}

	u3 := NewUnitID(1, 3)
	state.Units[u3] = &Unit{ID: u3, Team: 1, HP: 0, Speed: 1, BombMaxRange: 2, Position: Coordinate{-1, -1}}

	tests := []struct {
		name        string
		unitID      UnitID
		turnCmdType TurnCmdType
		wantErr     error
		want        map[Coordinate]int
	}{
		{
			name:        "Success: alive unit move",
			unitID:      u1,
			turnCmdType: TurnCmdMove,
			wantErr:     nil,
			want: map[Coordinate]int{
				{1, 0}: 1,
				{2, 1}: 1,
			},
		},
		{
			name:        "Success: alive unit place bomb",
			unitID:      u1,
			turnCmdType: TurnCmdPlaceBomb,
			wantErr:     nil,
			want: map[Coordinate]int{
				{1, 0}: 1, {4, 0}: 2,
				{2, 1}: 1,
				{2, 2}: 2,
			},
		},
		{
			name:        "Failure: dead unit place bomb",
			unitID:      u3,
			turnCmdType: TurnCmdPlaceBomb,
			wantErr:     ErrUnitDead,
			want:        map[Coordinate]int{},
		},
		{
			name:        "Failure: unit not found",
			unitID:      123,
			turnCmdType: TurnCmdPlaceBomb,
			wantErr:     ErrUnitNotFound,
			want:        map[Coordinate]int{},
		},
		{
			name:        "Failure: unsupported command",
			unitID:      u1,
			turnCmdType: "unsupported",
			wantErr:     ErrUnsupportedCommand,
			want:        map[Coordinate]int{},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result, err := state.FindAllowedTilesForCommand(tt.unitID, tt.turnCmdType)

			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("FindAllowedTilesForCommand() error = %v, want %v", err, tt.wantErr)
			}

			if !maps.Equal(result, tt.want) {
				extra, missing, mismatched := diffMaps(tt.want, result)

				t.Errorf("FAIL: %s\n"+
					"  Missing tiles (expected but got none):   %v\n"+
					"  Extra tiles (got but didn't expect):     %v\n"+
					"  Mismatched step counts (coord: exp!=got): %v",
					tt.name, missing, extra, mismatched)
			}
		})
	}
}

func TestMovementRule_CheckPassability(t *testing.T) {
	tests := []struct {
		name string
		rule MovementRule
		tile Tile
		want tileAccess
	}{
		{"Open tile can be passed", MovementRule{}, Tile{}, accessThrough},
		{"Unit blocks without PassUnits", MovementRule{}, Tile{OccupantType: OccupantUnit}, accessBlocked},
		{"Unit can be passed with PassUnits", MovementRule{PassPermissions: PassUnits}, Tile{OccupantType: OccupantUnit}, accessThrough},
		{"Hard block blocks without PassHardBlocks", MovementRule{}, Tile{Type: TerrainBlock}, accessBlocked},
		{"Hard block can be passed with PassHardBlocks", MovementRule{PassPermissions: PassHardBlocks}, Tile{Type: TerrainBlock}, accessThrough},
		{"Bomb blocks without permission", MovementRule{}, Tile{OccupantType: OccupantBomb}, accessBlocked},
		{"Bomb can only be landed on when the rule stops on non-unit occupants", MovementRule{StopOnNonUnitOccupant: true}, Tile{OccupantType: OccupantBomb}, accessStop},
		{"Bomb can be passed with PassBombs", MovementRule{PassPermissions: PassBombs, StopOnNonUnitOccupant: true}, Tile{OccupantType: OccupantBomb}, accessThrough},
		{"Soft block can only be landed on when the rule stops on non-unit occupants", MovementRule{StopOnNonUnitOccupant: true}, Tile{OccupantType: OccupantSoftBlock}, accessStop},
		{"Item can be passed with PassItems", MovementRule{PassPermissions: PassItems}, Tile{OccupantType: OccupantItem}, accessThrough},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := tt.rule.checkPassability(tt.tile); got != tt.want {
				t.Errorf("checkPassability() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestGameState_FindReachableTiles_Rules(t *testing.T) {
	parse := func(rows ...string) [][]Tile {
		grid := make([][]Tile, len(rows))
		for y, row := range rows {
			grid[y] = make([]Tile, len(row))
			for x, ch := range row {
				switch ch {
				case 'B':
					grid[y][x] = Tile{Type: TerrainBlock}
				case 'S':
					grid[y][x] = Tile{Type: TerrainPlain, OccupantType: OccupantSoftBlock}
				default:
					grid[y][x] = Tile{Type: TerrainPlain}
				}
			}
		}
		return grid
	}

	tests := []struct {
		name  string
		grid  [][]Tile
		rule  MovementRule
		start Coordinate
		want  map[Coordinate]int
	}{
		{
			name:  "CanTurn false, straight lines only",
			grid:  parse("...", "...", "..."),
			rule:  MovementRule{MaxSteps: -1},
			start: Coordinate{1, 1},
			want:  map[Coordinate]int{{1, 1}: 0, {1, 0}: 1, {1, 2}: 1, {0, 1}: 1, {2, 1}: 1},
		},
		{
			name:  "MaxSteps -1 reaches every connected tile",
			grid:  parse("....."),
			rule:  MovementRule{MaxSteps: -1},
			start: Coordinate{0, 0},
			want:  map[Coordinate]int{{0, 0}: 0, {1, 0}: 1, {2, 0}: 2, {3, 0}: 3, {4, 0}: 4},
		},
		{
			name:  "MaxSteps 0 returns only the start",
			grid:  parse("..."),
			rule:  MovementRule{MaxSteps: 0},
			start: Coordinate{1, 0},
			want:  map[Coordinate]int{{1, 0}: 0},
		},
		{
			name:  "landing tile reachable by two paths gets the shorter count",
			grid:  parse(".S", ".."),
			rule:  MovementRule{MaxSteps: -1, CanTurn: true, StopOnNonUnitOccupant: true},
			start: Coordinate{0, 0},
			want:  map[Coordinate]int{{0, 0}: 0, {1, 0}: 1, {0, 1}: 1, {1, 1}: 2},
		},
		{
			name:  "pass-through tile reachable by a short and a long path keeps the short count",
			grid:  parse("...", ".B.", "..."),
			rule:  MovementRule{MaxSteps: -1, CanTurn: true},
			start: Coordinate{0, 0},
			want: map[Coordinate]int{
				{0, 0}: 0, {1, 0}: 1, {2, 0}: 2,
				{0, 1}: 1, {2, 1}: 3,
				{0, 2}: 2, {1, 2}: 3, {2, 2}: 4,
			},
		},
		{
			name:  "path does not continue past a landing tile",
			grid:  parse(".S.."),
			rule:  MovementRule{MaxSteps: -1, CanTurn: true, StopOnNonUnitOccupant: true},
			start: Coordinate{0, 0},
			want:  map[Coordinate]int{{0, 0}: 0, {1, 0}: 1},
		},
		{
			name:  "tile outside the grid or impassable is skipped",
			grid:  parse(".B."),
			rule:  MovementRule{MaxSteps: -1, CanTurn: true},
			start: Coordinate{0, 0},
			want:  map[Coordinate]int{{0, 0}: 0},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := &GameState{Grid: tt.grid}
			got := gs.FindReachableTiles(tt.start, tt.rule)
			if !maps.Equal(got, tt.want) {
				t.Errorf("FindReachableTiles() = %v, want %v", got, tt.want)
			}
		})
	}
}

func newPrayMatch(t *testing.T) (*Match, UnitID) {
	t.Helper()
	m := newActiveMatch(7, 7)
	cleric := NewUnitID(1, 0)
	m.addUnit(1, 0, mustArchetype(t, "Cleric"), RoleNormal, Coordinate{3, 3}, 1)
	return m, cleric
}

func TestGameState_FindPrayTargets(t *testing.T) {
	own, enemy := NewUnitID(1, 0), NewUnitID(2, 0)
	tests := []struct {
		name     string
		maxRange int
		arrange  func(t *testing.T, m *Match)
		want     map[Coordinate]int
	}{
		{
			name:     "own, enemy and sudden-death bombs in each direction",
			maxRange: 8,
			arrange: func(_ *testing.T, m *Match) {
				m.addBomb(1, own, Coordinate{3, 1}, 2, 5)
				m.addBomb(2, enemy, Coordinate{3, 4}, 2, 5)
				m.addBomb(3, SystemUnitID, Coordinate{0, 3}, 2, 5)
				m.addBomb(4, own, Coordinate{6, 3}, 2, 5)
			},
			want: map[Coordinate]int{{3, 1}: 2, {3, 4}: 1, {0, 3}: 3, {6, 3}: 3},
		},
		{
			name:     "range limit",
			maxRange: 2,
			arrange: func(_ *testing.T, m *Match) {
				m.addBomb(1, own, Coordinate{5, 3}, 2, 5)
				m.addBomb(2, own, Coordinate{0, 3}, 2, 5)
			},
			want: map[Coordinate]int{{5, 3}: 2},
		},
		{
			name:     "off the cardinal lines",
			maxRange: 8,
			arrange: func(_ *testing.T, m *Match) {
				m.addBomb(1, own, Coordinate{4, 4}, 2, 5)
			},
			want: map[Coordinate]int{},
		},
		{
			name:     "through a hard block, a soft block, a unit and a bomb",
			maxRange: 8,
			arrange: func(t *testing.T, m *Match) {
				t.Helper()
				m.WorkingState.Grid[2][3].Type = TerrainBlock
				m.addBomb(1, own, Coordinate{3, 1}, 2, 5)
				m.addSoftBlock(1, Coordinate{3, 4})
				m.addBomb(2, own, Coordinate{3, 5}, 2, 5)
				m.addUnit(2, 0, mustArchetype(t, "Fighter"), RoleNormal, Coordinate{4, 3}, 1)
				m.addBomb(3, own, Coordinate{5, 3}, 2, 5)
				m.addBomb(4, own, Coordinate{6, 3}, 2, 5)
			},
			want: map[Coordinate]int{{3, 1}: 2, {3, 5}: 2, {5, 3}: 2, {6, 3}: 3},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m, _ := newPrayMatch(t)
			tt.arrange(t, m)

			got := m.WorkingState.findPrayTargets(Coordinate{3, 3}, tt.maxRange)

			if !maps.Equal(got, tt.want) {
				t.Errorf("findPrayTargets() = %v, want %v", got, tt.want)
			}
		})
	}
}

func TestGameState_NeverExplodingBomb(t *testing.T) {
	m, cleric := newPrayMatch(t)
	m.addBomb(1, cleric, Coordinate{3, 1}, 2, -1)
	rule := MovementRule{MaxSteps: 8, Pattern: patternCardinal, PassPermissions: PassBombs}
	want := map[Coordinate]int{{3, 1}: 2}

	t.Run("is in reach", func(t *testing.T) {
		if got := m.WorkingState.findReachableBombTiles(Coordinate{3, 3}, rule); !maps.Equal(got, want) {
			t.Errorf("findReachableBombTiles() = %v, want %v", got, want)
		}
	})
	t.Run("is not a Pray target", func(t *testing.T) {
		if got := m.WorkingState.findPrayTargets(Coordinate{3, 3}, 8); len(got) != 0 {
			t.Errorf("findPrayTargets() = %v, want none", got)
		}
	})
}

func TestGameState_FindAllowedTilesForCommand_Pray(t *testing.T) {
	tests := []struct {
		name   string
		skills []ActiveSkill
		want   map[Coordinate]int
	}{
		{name: "lists the bombs within the unit's own range", skills: []ActiveSkill{{Name: SkillPray, Range: 2}}, want: map[Coordinate]int{{3, 1}: 2}},
		{name: "a unit without Pray gets none", skills: nil, want: map[Coordinate]int{}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m, cleric := newPrayMatch(t)
			m.WorkingState.Units[cleric].ActiveSkills = tt.skills
			m.addBomb(1, cleric, Coordinate{3, 1}, 2, 5)
			m.addBomb(2, cleric, Coordinate{3, 6}, 2, 5)

			got, err := m.WorkingState.FindAllowedTilesForCommand(cleric, TurnCmdPray)

			if err != nil {
				t.Fatalf("FindAllowedTilesForCommand() error = %v", err)
			}
			if !maps.Equal(got, tt.want) {
				t.Errorf("FindAllowedTilesForCommand() = %v, want %v", got, tt.want)
			}
		})
	}
}
