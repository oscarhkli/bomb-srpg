package cpu

import "bomb-srpg/engine"

const stepOntoTarget = 1

// reachDistToUnit returns the walking distance from fromPos to target's tile, or -1 if unreachable.
func reachDistToUnit(gs *engine.GameState, unit *engine.Unit, fromPos engine.Coordinate, target *engine.Unit) int {
	rule := unit.NewMovementRule()
	rule.MaxSteps = engine.UnlimitedSteps
	rule.CanTurn = true
	rule.PassPermissions |= engine.PassBombs

	reachable := gs.FindReachableTiles(fromPos, rule)
	dirs := []engine.Coordinate{{X: 0, Y: -1}, {X: 0, Y: 1}, {X: -1, Y: 0}, {X: 1, Y: 0}}
	best := -1
	for _, dir := range dirs {
		adj := engine.Coordinate{X: target.Position.X + dir.X, Y: target.Position.Y + dir.Y}
		if d, ok := reachable[adj]; ok && (best == -1 || d < best) {
			best = d
		}
	}
	if best == -1 {
		return -1
	}
	return best + stepOntoTarget
}

func nearestAffectedDist(gs *engine.GameState, unit *engine.Unit, affectedTiles map[engine.Coordinate]struct{}) int {
	if len(affectedTiles) == 0 {
		return -1
	}

	rule := unit.NewMovementRule()
	rule.MaxSteps = engine.UnlimitedSteps
	rule.CanTurn = true
	rule.PassPermissions |= engine.PassUnits

	reachableTiles := gs.FindReachableTiles(unit.Position, rule)
	nearest := -1
	for tile := range affectedTiles {
		d, ok := reachableTiles[tile]
		if !ok {
			continue
		}
		if nearest == -1 || d < nearest {
			nearest = d
		}
	}
	return nearest
}
