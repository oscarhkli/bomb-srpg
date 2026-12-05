package engine

import (
	"fmt"
	"math/rand/v2"
	"slices"
)

const noUnit string = "NO_UNIT"

const maxTurnsLimit = 100

const (
	minTeamSizeWithBoss = 1
	minTeamSizeWithKing = 2
	maxTeamSize         = 5
)

func terrainToken() map[rune]TerrainType {
	return map[rune]TerrainType{
		'.': TerrainPlain,
		'B': TerrainBlock,
		'T': TerrainTower,
		'W': TerrainWater,
		'L': TerrainLava,
	}
}

// InitGame returns a Match with turn 1 already begun.
func InitGame(gameCfg GameCfg, hazards rand.PCG) (*Match, error) {
	gameState, err := initGameState(gameCfg)
	if err != nil {
		return nil, err
	}

	m := &Match{
		trueState:    gameState,
		WorkingState: gameState.DeepCopy(),
		GameCfg:      gameCfg,
		hazards:      hazards,
	}
	m.beginTurn()

	return m, nil
}

func teamSize(team []TeamSlot) int {
	count := 0
	for _, v := range team {
		if v.Archetype != noUnit {
			count++
		}
	}
	return count
}

func initGameState(gameCfg GameCfg) (*GameState, error) {
	stagePreset, exists := getStagePreset(gameCfg.StagePreset)
	if !exists {
		return nil, fmt.Errorf("%w: stage preset '%s' not found", ErrInvalidStagePreset, gameCfg.StagePreset)
	}

	if gameCfg.MaxTurns < 0 || gameCfg.MaxTurns > maxTurnsLimit {
		return nil, fmt.Errorf("%w: %d not in 0..%d", errInvalidMaxTurns, gameCfg.MaxTurns, maxTurnsLimit)
	}

	if err := validateTeamComposition(gameCfg.P1Slots, "Player 1"); err != nil {
		return nil, err
	}
	if err := validateTeamComposition(gameCfg.P2Slots, "Player 2"); err != nil {
		return nil, err
	}

	grid, err := compileGrid(stagePreset)
	if err != nil {
		return nil, err
	}

	units := map[UnitID]*Unit{}

	err = createUnits(units, grid, gameCfg.P1Slots, stagePreset.P1StartingPositions, Team1, gameCfg)
	if err != nil {
		return nil, err
	}
	err = createUnits(units, grid, gameCfg.P2Slots, stagePreset.P2StartingPositions, Team2, gameCfg)
	if err != nil {
		return nil, err
	}

	softBlocks := make(map[int]*SoftBlock)
	for i, pos := range stagePreset.SoftBlocks {
		softBlocks[i] = &SoftBlock{
			ID:       i,
			Position: pos,
		}

		grid[pos.Y][pos.X].OccupantType = OccupantSoftBlock
		grid[pos.Y][pos.X].OccupantID = int64(i)
	}

	return &GameState{
		Turn:       1,
		ActiveTeam: Team1,
		Grid:       grid,
		Units:      units,
		Bombs:      make(map[BombID]*Bomb),
		SoftBlocks: softBlocks,
	}, nil
}

func compileGrid(preset StagePreset) ([][]Tile, error) {
	if len(preset.LayoutRows) != preset.Height {
		return nil, fmt.Errorf("%w: stage preset layout grid row count %d does not match specified height %d", ErrInvalidStageLayout, len(preset.LayoutRows), preset.Height)
	}
	for y, row := range preset.LayoutRows {
		if len(row) != preset.Width {
			return nil, fmt.Errorf("%w: stage preset layout grid row %d column count %d does not match specified width %d", ErrInvalidStageLayout, y, len(row), preset.Width)
		}
	}

	grid := make([][]Tile, preset.Height)
	for y, row := range preset.LayoutRows {
		grid[y] = make([]Tile, preset.Width)
		for x, char := range row {
			terrain, exists := terrainToken()[char]
			if !exists {
				return nil, fmt.Errorf("%w: invalid terrain character '%c' at (%d, %d)", ErrInvalidTerrain, char, x, y)
			}
			grid[y][x] = Tile{
				Type: terrain,
			}
		}
	}
	return grid, nil
}

func validateTeamComposition(slots []TeamSlot, playerLabel string) error {
	hasBoss := hasRole(slots, RoleBoss)
	if hasBoss && hasRole(slots, RoleKing) {
		return fmt.Errorf("%w: %s must have either Boss or King, got %v", errInvalidTeamFormation, playerLabel, slots)
	}

	minTeamSize := minTeamSizeWithKing
	if hasBoss {
		minTeamSize = minTeamSizeWithBoss
	}
	if t := teamSize(slots); t < minTeamSize || t > maxTeamSize {
		return fmt.Errorf("%w: %s must have between %d and %d units, got %d", ErrInvalidTeamSize, playerLabel, minTeamSize, maxTeamSize, t)
	}
	if !hasBoss && !hasExactlyOneAndFirstIsKing(slots) {
		return fmt.Errorf("%w: %s must have exactly one King as the first unit", ErrMissingKing, playerLabel)
	}
	return nil
}

func hasRole(team []TeamSlot, role UnitRole) bool {
	for _, t := range team {
		if t.Archetype != noUnit && t.Role == role {
			return true
		}
	}
	return false
}

func hasExactlyOneAndFirstIsKing(team []TeamSlot) bool {
	if len(team) == 0 || team[0].Archetype == noUnit || team[0].Role != RoleKing {
		return false
	}

	for i := 1; i < len(team); i++ {
		if team[i].Archetype != noUnit && team[i].Role == RoleKing {
			return false
		}
	}
	return true
}

func createUnits(
	units map[UnitID]*Unit,
	grid [][]Tile,
	teams []TeamSlot,
	startingPositions [5]Coordinate,
	teamID Team,
	gameCfg GameCfg,
) error {
	for i, ts := range teams {
		if ts.Archetype == noUnit {
			continue
		}
		archetype, exists := GetArchetype(ts.Archetype)
		if !exists {
			return fmt.Errorf("%w: archetype '%s' for Player %d not found", ErrUnknownArchetype, ts.Archetype, teamID)
		}
		id := NewUnitID(teamID, i)
		units[id] = &Unit{
			ID:            id,
			Type:          archetype,
			Position:      startingPositions[i],
			Speed:         applyGlobalOverride(archetype.BaseSpeed, gameCfg.GlobalSpeedOverride),
			BombMaxRange:  applyGlobalOverride(archetype.BombMaxRange, gameCfg.GlobalBombMaxRangeOverride),
			BombMinRange:  archetype.BombMinRange,
			BombPower:     archetype.BombPower,
			MaxBombCount:  archetype.MaxBombCount,
			BombUsed:      0,
			Team:          teamID,
			HP:            archetype.BaseHP,
			ActiveSkills:  slices.Clone(archetype.ActiveSkills),
			PassiveSkills: slices.Clone(archetype.PassiveSkills),
			Role:          ts.Role,
		}

		grid[startingPositions[i].Y][startingPositions[i].X].OccupantType = OccupantUnit
		grid[startingPositions[i].Y][startingPositions[i].X].OccupantID = int64(id)
	}
	return nil
}

func applyGlobalOverride(orig, newVal int) int {
	if newVal > 0 {
		return newVal
	}
	return orig
}

// DeepCopy returns a copy of gs that shares no memory with it.
func (gs *GameState) DeepCopy() *GameState {
	if gs == nil {
		return nil
	}

	clone := *gs
	clone.Grid = gs.cloneGridSnapshot()
	clone.Units = cloneEntities(gs.Units)
	for _, u := range clone.Units {
		u.ActiveSkills = slices.Clone(u.ActiveSkills)
		u.PassiveSkills = slices.Clone(u.PassiveSkills)
		u.Type.ActiveSkills = slices.Clone(u.Type.ActiveSkills)
		u.Type.PassiveSkills = slices.Clone(u.Type.PassiveSkills)
	}
	clone.Bombs = cloneEntities(gs.Bombs)
	clone.SoftBlocks = cloneEntities(gs.SoftBlocks)
	if gs.TurnCommands != nil {
		clone.TurnCommands = slices.Clone(gs.TurnCommands)
	}
	clone.TurnStartEvents = cloneGameEvents(gs.TurnStartEvents)
	return &clone
}

func cloneGameEvents(src []GameEvent) []GameEvent {
	if src == nil {
		return nil
	}

	dst := make([]GameEvent, len(src))
	for i, evt := range src {
		dst[i] = cloneGameEvent(evt)
	}

	return dst
}

func cloneGameEvent(evt GameEvent) GameEvent {
	if exploded, ok := evt.(BombExploded); ok {
		exploded.AffectedPositions = slices.Clone(exploded.AffectedPositions)
		return exploded
	}
	return evt
}

func cloneEntities[K comparable, V any](src map[K]*V) map[K]*V {
	dst := make(map[K]*V, len(src))
	for id, entity := range src {
		if entity == nil {
			continue
		}
		c := *entity
		dst[id] = &c
	}
	return dst
}
