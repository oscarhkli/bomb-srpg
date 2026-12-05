package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"testing"
	"time"
)

func TestServerStateManager_ConsumeCPUTurn_DefaultSpawn(t *testing.T) {
	cpuUnitID := engine.NewUnitID(2, 0)
	decider := &recordingDecider{
		plan: func(*engine.GameState, int) []engine.TurnCommand {
			return []engine.TurnCommand{engine.NewMoveCommand(cpuUnitID, engine.Coordinate{X: 4, Y: 1})}
		},
		called: make(chan struct{}, 1),
	}
	roomID, tokens, s := newCPUTurnRoom(t, WithDecider(decider.decide))

	if phase, _ := consumeCPUTurnPhase(t, s, roomID, tokens[0]); phase != room.TurnPhasePlanning {
		t.Fatalf("phase = %v, want %v", phase, room.TurnPhasePlanning)
	}
	select {
	case <-decider.called:
	case <-time.After(5 * time.Second):
		t.Fatal("Timed out waiting for the CPU goroutine to invoke decide")
	}

	if got, want := mustMatchState(t, s, roomID).ActiveTeam, engine.Team1; got != want {
		t.Errorf("active team after the turn = %d, want %d", got, want)
	}

	phase, planGameEvents := consumeCPUTurnPhase(t, s, roomID, tokens[0])
	if phase != room.TurnPhaseReady {
		t.Errorf("phase after the turn = %v, want %v", phase, room.TurnPhaseReady)
	}
	if !hasUnitMoved(planGameEvents, cpuUnitID) {
		t.Errorf("Expected unit %#x to have moved, got %#v", cpuUnitID, planGameEvents)
	}
}

func TestServerStateManager_ConsumeCPUTurn_DefaultDecidePlansForTeam2(t *testing.T) {
	held := holdCPUTurn(t)
	roomID, tokens, s := newCPUTurnRoom(t, WithSpawner(held.spawn))
	consumeCPUTurnPhase(t, s, roomID, tokens[0])
	held.runOutsideRoomLock()

	phase, plan := consumeCPUTurnPhase(t, s, roomID, tokens[0])

	if phase != room.TurnPhaseReady || len(plan) == 0 {
		t.Fatalf("phase = %v, plan = %#v, want %v with events", phase, plan, room.TurnPhaseReady)
	}
	for _, evt := range plan {
		var actor engine.UnitID
		if moved, ok := evt.(engine.UnitMoved); ok {
			actor = moved.UnitID
		} else if placed, ok := evt.(engine.BombPlaced); ok {
			actor = placed.UnitID
		} else {
			continue
		}
		if team, _ := actor.Decode(); team != engine.Team2 {
			t.Errorf("event %#v, want a team 2 actor", evt)
		}
	}
}
