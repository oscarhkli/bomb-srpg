package cpu

import (
	"bomb-srpg/engine"
	"fmt"
	"slices"
	"strings"
)

func plansFor(unit *engine.Unit, gs *engine.GameState) [][]engine.TurnCommand {
	movePlans := movePlansFor(unit, gs)
	slotPlans := slotPlansFor(unit, gs)

	plans := [][]engine.TurnCommand{{}}
	plans = append(plans, movePlans...)
	plans = append(plans, slotPlans...)
	plans = append(plans, combinePlans(unit, gs, movePlans, slotPlansFor)...)
	plans = append(plans, combinePlans(unit, gs, slotPlans, movePlansFor)...)

	return plans
}

func combinePlans(
	unit *engine.Unit,
	gs *engine.GameState,
	firstPlans [][]engine.TurnCommand,
	secondAction func(*engine.Unit, *engine.GameState) [][]engine.TurnCommand,
) [][]engine.TurnCommand {
	var plans [][]engine.TurnCommand
	for _, first := range firstPlans {
		scratch := gs.DeepCopy()
		if err := applyCandidate(scratch, candidate{turnCommands: first}); err != nil {
			continue
		}
		for _, next := range secondAction(unit, scratch) {
			plans = append(plans, slices.Concat(first, next))
		}
	}
	return plans
}

func movePlansFor(unit *engine.Unit, gs *engine.GameState) [][]engine.TurnCommand {
	if unit.HasMoved {
		return nil
	}
	return singleCommandPlans(unit, gs, engine.TurnCmdMove, func(id engine.UnitID, pos engine.Coordinate) engine.TurnCommand {
		return engine.NewMoveCommand(id, pos)
	})
}

func placeBombPlansFor(unit *engine.Unit, gs *engine.GameState) [][]engine.TurnCommand {
	if unit.HasUsedSkill || unit.BombUsed >= unit.MaxBombCount {
		return nil
	}
	return singleCommandPlans(unit, gs, engine.TurnCmdPlaceBomb, func(id engine.UnitID, pos engine.Coordinate) engine.TurnCommand {
		return engine.NewPlaceBombCommand(id, pos)
	})
}

func prayPlansFor(unit *engine.Unit, gs *engine.GameState) [][]engine.TurnCommand {
	if unit.HasUsedSkill {
		return nil
	}
	return singleCommandPlans(unit, gs, engine.TurnCmdPray, func(id engine.UnitID, pos engine.Coordinate) engine.TurnCommand {
		return engine.NewPrayCommand(id, pos)
	})
}

func slotPlansFor(unit *engine.Unit, gs *engine.GameState) [][]engine.TurnCommand {
	return append(placeBombPlansFor(unit, gs), prayPlansFor(unit, gs)...)
}

func singleCommandPlans(unit *engine.Unit, gs *engine.GameState, turnCmdType engine.TurnCmdType, newCmd func(engine.UnitID, engine.Coordinate) engine.TurnCommand) [][]engine.TurnCommand {
	var plans [][]engine.TurnCommand

	allowedTiles, err := gs.FindAllowedTilesForCommand(unit.ID, turnCmdType)
	if err != nil {
		return plans
	}

	for y, row := range gs.Grid {
		for x := range row {
			pos := engine.Coordinate{X: x, Y: y}
			if _, ok := allowedTiles[pos]; ok {
				plans = append(plans, []engine.TurnCommand{newCmd(unit.ID, pos)})
			}
		}
	}

	return plans
}

func planTag(plan []engine.TurnCommand) string {
	if len(plan) == 0 {
		return "Idle"
	}

	parts := make([]string, len(plan))
	for i, cmd := range plan {
		switch cmd := cmd.(type) {
		case engine.MoveCommand:
			parts[i] = fmt.Sprintf("%s(%d,%d)", engine.TurnCmdMove, cmd.Target.X, cmd.Target.Y)
		case engine.PlaceBombCommand:
			parts[i] = fmt.Sprintf("%s(%d,%d)", engine.TurnCmdPlaceBomb, cmd.Target.X, cmd.Target.Y)
		case engine.PrayCommand:
			parts[i] = fmt.Sprintf("%s(%d,%d)", engine.TurnCmdPray, cmd.Target.X, cmd.Target.Y)
		}
	}
	return strings.Join(parts, "+")
}
