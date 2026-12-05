package engine

import (
	"fmt"
	"maps"
	"slices"
)

func (gs *GameState) FindReachableTiles(start Coordinate, rule MovementRule) map[Coordinate]int {
	return gs.findReachableTiles(start, rule, gs.Grid)
}

// findReachableTilesOnSnapshot searches a frozen grid, which lets overlapping explosions evaluate line-of-sight blocks correctly.
func (gs *GameState) findReachableTilesOnSnapshot(start Coordinate, snapshot [][]Tile, rule MovementRule) map[Coordinate]int {
	return gs.findReachableTiles(start, rule, snapshot)
}

type pathNode struct {
	Pos  Coordinate
	Step int
	Dir  Coordinate
}

func (gs *GameState) stepTarget(node pathNode, dir Coordinate, rule MovementRule) (Coordinate, bool) {
	if !rule.CanTurn && node.Step > 0 && dir != node.Dir {
		return Coordinate{}, false
	}
	next := Coordinate{node.Pos.X + dir.X, node.Pos.Y + dir.Y}
	return next, gs.isWithinBounds(next)
}

func (gs *GameState) findReachableTiles(startPos Coordinate, rule MovementRule, grid [][]Tile) map[Coordinate]int {
	if len(grid) == 0 || len(grid[0]) == 0 {
		return make(map[Coordinate]int)
	}

	steps := map[Coordinate]int{startPos: 0}
	queue := []pathNode{{Pos: startPos}}

	for len(queue) > 0 {
		current := queue[0]
		queue = queue[1:]

		if rule.MaxSteps != -1 && current.Step >= rule.MaxSteps {
			continue
		}
		queue = gs.expandNode(queue, current, rule, grid, steps)
	}

	return steps
}

// The queue visits tiles by ascending step, so the first count recorded for a tile is its shortest.
func (gs *GameState) expandNode(queue []pathNode, node pathNode, rule MovementRule, grid [][]Tile, steps map[Coordinate]int) []pathNode {
	dirs := [4]Coordinate{{0, -1}, {0, 1}, {-1, 0}, {1, 0}}
	nextStep := node.Step + 1

	for _, dir := range dirs {
		nextPos, ok := gs.stepTarget(node, dir, rule)
		if !ok {
			continue
		}

		access := rule.checkPassability(grid[nextPos.Y][nextPos.X])
		if access == accessBlocked {
			continue
		}

		oldSteps, seen := steps[nextPos]
		if seen && (access == accessStop || oldSteps <= nextStep) {
			continue
		}

		steps[nextPos] = nextStep
		if access == accessThrough {
			queue = append(queue, pathNode{Pos: nextPos, Step: nextStep, Dir: dir})
		}
	}

	return queue
}

type tileAccess int

const (
	accessBlocked tileAccess = iota
	accessStop
	accessThrough
)

func (mr MovementRule) checkPassability(tile Tile) tileAccess {
	if tile.Type == TerrainBlock && (mr.PassPermissions&PassHardBlocks == 0) {
		return accessBlocked
	}

	if tile.OccupantType == OccupantUnit && (mr.PassPermissions&PassUnits == 0) {
		return accessBlocked
	}

	var permissionFlag PassFlag
	switch tile.OccupantType {
	case OccupantNone, OccupantUnit:
		return accessThrough
	case OccupantBomb:
		permissionFlag = PassBombs
	case OccupantSoftBlock:
		permissionFlag = PassSoftBlocks
	case OccupantItem:
		permissionFlag = PassItems
	}

	if mr.PassPermissions&permissionFlag != 0 {
		return accessThrough
	}

	if mr.StopOnNonUnitOccupant {
		return accessStop
	}

	return accessBlocked
}

func (u Unit) NewMovementRule() MovementRule {
	return MovementRule{
		MaxSteps:        u.Speed,
		Pattern:         patternCardinal,
		PassPermissions: PassItems,
	}
}

func (u Unit) newBombPlacementRule() MovementRule {
	return MovementRule{
		MaxSteps:        u.BombMaxRange,
		Pattern:         patternCardinal,
		PassPermissions: PassUnits | PassSoftBlocks | PassHardBlocks | PassItems | PassBombs,
	}
}

func (gs *GameState) findAllowedTiles(start Coordinate, rule MovementRule, occupantType OccupantType) map[Coordinate]int {
	reachable := gs.FindReachableTiles(start, rule)
	allowed := make(map[Coordinate]int)
	for pos, steps := range reachable {
		if gs.IsLandingLegal(pos, occupantType) != nil {
			continue
		}
		allowed[pos] = steps
	}
	return allowed
}

func (gs *GameState) findReachableBombTiles(from Coordinate, rule MovementRule) map[Coordinate]int {
	reachable := gs.FindReachableTiles(from, rule)
	maps.DeleteFunc(reachable, func(pos Coordinate, _ int) bool {
		return gs.Grid[pos.Y][pos.X].OccupantType != OccupantBomb
	})
	return reachable
}

func (gs *GameState) findPrayTargets(from Coordinate, maxRange int) map[Coordinate]int {
	targets := gs.findReachableBombTiles(from, MovementRule{
		MaxSteps:        maxRange,
		Pattern:         patternCardinal,
		PassPermissions: PassUnits | PassSoftBlocks | PassHardBlocks | PassItems | PassBombs,
	})
	maps.DeleteFunc(targets, func(pos Coordinate, _ int) bool {
		return !gs.Bombs[gs.Grid[pos.Y][pos.X].BombID()].HasCountdown()
	})
	return targets
}

func (u Unit) prayRange() (int, bool) {
	i := slices.IndexFunc(u.ActiveSkills, func(s ActiveSkill) bool { return s.Name == SkillPray })
	if i < 0 {
		return 0, false
	}
	return u.ActiveSkills[i].Range, true
}

func (gs *GameState) FindAllowedTilesForCommand(unitID UnitID, turnCmdType TurnCmdType) (map[Coordinate]int, error) {
	unit, err := gs.findUnit(unitID, true)
	if err != nil {
		return nil, err
	}

	switch turnCmdType {
	case TurnCmdMove:
		return gs.findAllowedTiles(unit.Position, unit.NewMovementRule(), OccupantUnit), nil
	case TurnCmdPlaceBomb:
		return gs.findAllowedTiles(unit.Position, unit.newBombPlacementRule(), OccupantBomb), nil
	case TurnCmdPray:
		maxRange, ok := unit.prayRange()
		if !ok {
			return map[Coordinate]int{}, nil
		}
		return gs.findPrayTargets(unit.Position, maxRange), nil
	default:
		return nil, fmt.Errorf("%w: %s", ErrUnsupportedCommand, turnCmdType)
	}
}

func (gs *GameState) findUnit(unitID UnitID, isAlive bool) (*Unit, error) {
	unit, ok := gs.Units[unitID]
	if !ok {
		return nil, fmt.Errorf("%w: unit %#x", ErrUnitNotFound, unitID)
	}
	if isAlive && !unit.IsAlive() {
		return nil, fmt.Errorf("%w: unit %#x", ErrUnitDead, unitID)
	}
	return unit, nil
}
