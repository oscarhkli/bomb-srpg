package server

import (
	"errors"
	"math/rand/v2"
	"testing"

	"bomb-srpg/engine"
	"bomb-srpg/room"
)

type matchArrangement func(*engine.Match) error

func arrangedMatch(arrangements ...matchArrangement) Option {
	return WithMatchFactory(func(gameCfg engine.GameCfg, hazards rand.PCG) (*engine.Match, error) {
		match, err := engine.InitGame(gameCfg, hazards)
		if err != nil {
			return nil, err
		}
		for _, arrange := range arrangements {
			if err := arrange(match); err != nil {
				return nil, err
			}
		}
		return match, nil
	})
}

func cpuTurnPending(match *engine.Match) error {
	match.ResolveTurn()
	return nil
}

func unitAlreadyMoved(unitID engine.UnitID) matchArrangement {
	return func(match *engine.Match) error {
		unit, ok := match.WorkingState.Units[unitID]
		if !ok {
			return errors.New("unit not found")
		}
		unit.HasMoved = true
		return nil
	}
}

func unitWithHP(unitID engine.UnitID, hp int) matchArrangement {
	return func(match *engine.Match) error {
		unit, ok := match.WorkingState.Units[unitID]
		if !ok {
			return errors.New("unit not found")
		}
		unit.HP = hp
		return nil
	}
}

func unitWithSkills(unitID engine.UnitID, active []engine.ActiveSkill, passive []engine.PassiveSkill) matchArrangement {
	return func(match *engine.Match) error {
		unit, ok := match.WorkingState.Units[unitID]
		if !ok {
			return errors.New("unit not found")
		}
		unit.ActiveSkills, unit.PassiveSkills = active, passive
		return nil
	}
}

func bombPlacedBy(unitID engine.UnitID) matchArrangement {
	return func(match *engine.Match) error {
		unit, ok := match.WorkingState.Units[unitID]
		if !ok {
			return errors.New("unit not found")
		}
		target, ok := findFreeNeighbour(match.WorkingState, unit.Position)
		if !ok {
			return errors.New("no free neighbour")
		}
		_, err := match.CommandPlaceBomb(unitID, target)
		return err
	}
}

func bombAboutToExplode(unitID engine.UnitID) matchArrangement {
	return func(match *engine.Match) error {
		if err := bombPlacedBy(unitID)(match); err != nil {
			return err
		}
		for _, bomb := range match.WorkingState.Bombs {
			if bomb.OwnerID == unitID {
				bomb.Countdown = 1
			}
		}
		return nil
	}
}

func bombBesideSoftBlock(pos engine.Coordinate) matchArrangement {
	return func(match *engine.Match) error {
		placed, err := match.WorkingState.PlaceBomb(engine.SystemUnitID, pos)
		if err != nil {
			return err
		}
		match.WorkingState.Bombs[placed.BombID].Countdown = 1
		return nil
	}
}

func findFreeNeighbour(gs *engine.GameState, pos engine.Coordinate) (engine.Coordinate, bool) {
	for _, step := range []engine.Coordinate{{X: 0, Y: -1}, {X: 0, Y: 1}, {X: -1, Y: 0}, {X: 1, Y: 0}} {
		target := engine.Coordinate{X: pos.X + step.X, Y: pos.Y + step.Y}
		if gs.IsLandingLegal(target, engine.OccupantBomb) == nil {
			return target, true
		}
	}
	return engine.Coordinate{}, false
}

func mustMatchState(t *testing.T, s *ServerStateManager, roomID string) *engine.GameState {
	t.Helper()
	gs, err := mustRoom(t, s, roomID).State()
	if err != nil {
		t.Fatalf("State() error = %v", err)
	}
	return gs
}

func softBlocksAt(positions ...engine.Coordinate) matchArrangement {
	return func(match *engine.Match) error {
		for i, pos := range positions {
			match.WorkingState.UpdateStageOccupant(pos, engine.OccupantSoftBlock, int64(i+1))
		}
		return nil
	}
}

func mustEndAndDeleteMatch(t *testing.T, s *ServerStateManager, roomID string, token room.HeldTokens) {
	t.Helper()
	if _, err := mustRoom(t, s, roomID).Surrender(1, token); err != nil {
		t.Fatalf("Surrender() error = %v", err)
	}
	if err := mustRoom(t, s, roomID).Delete(token); err != nil {
		t.Fatalf("Delete() error = %v", err)
	}
}
