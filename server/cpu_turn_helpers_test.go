package server

import (
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"math/rand/v2"
	"slices"
	"testing"
)

type recordingDecider struct {
	plan          func(gs *engine.GameState, call int) []engine.TurnCommand
	err           error
	calls         int
	observedBombs int
	called        chan struct{}
}

func (d *recordingDecider) decide(gs *engine.GameState, _ *rand.Rand) ([]engine.TurnCommand, error) {
	call := d.calls
	if call == 0 {
		d.observedBombs = len(gs.Bombs)
	}
	d.calls++

	select {
	case d.called <- struct{}{}:
	default:
	}

	if d.plan == nil {
		return nil, d.err
	}
	return d.plan(gs, call), d.err
}

func vsCPUGameCfg() engine.GameCfg {
	gameCfg := validGameCfg()
	gameCfg.VsCPU = true
	return gameCfg
}

func hasUnitMoved(gameEvents []engine.GameEvent, unitID engine.UnitID) bool {
	return slices.ContainsFunc(gameEvents, func(evt engine.GameEvent) bool {
		moved, ok := evt.(engine.UnitMoved)
		return ok && moved.UnitID == unitID
	})
}

type heldCPUTurn struct {
	t    *testing.T
	fns  []func()
	next int
}

func holdCPUTurn(t *testing.T) *heldCPUTurn {
	t.Helper()
	return &heldCPUTurn{t: t}
}

func (h *heldCPUTurn) spawn(f func()) { h.fns = append(h.fns, f) }

func (h *heldCPUTurn) runOutsideRoomLock() {
	h.t.Helper()
	if h.next >= len(h.fns) {
		h.t.Fatal("no held CPU turn to run")
	}
	f := h.fns[h.next]
	h.next++
	f()
}

func moveThenBombPlan(t *testing.T, unitID engine.UnitID, dest engine.Coordinate) func(*engine.GameState, int) []engine.TurnCommand {
	t.Helper()
	return func(gs *engine.GameState, _ int) []engine.TurnCommand {
		t.Helper()
		return []engine.TurnCommand{
			engine.NewMoveCommand(unitID, dest),
			engine.NewPlaceBombCommand(unitID, freeNeighbour(t, gs, dest)),
		}
	}
}

func newCPUTurnHandlerRoom(t *testing.T, opts ...Option) (string, room.HeldTokens, *ServerStateManager, *Handler) {
	t.Helper()
	roomID, tokens, s := newCPUTurnRoom(t, opts...)
	return roomID, tokens, s, NewHandler(s)
}

func consumeCPUTurnPhase(t *testing.T, s *ServerStateManager, roomID string, token room.HeldTokens) (room.CPUTurnPhase, []engine.GameEvent) {
	t.Helper()
	status, err := mustRoom(t, s, roomID).ConsumeCPUTurn(token)
	if err != nil {
		t.Fatalf("ConsumeCPUTurn() error = %v", err)
	}
	return status.Phase, status.Plan
}

func newCPUTurnRoom(t *testing.T, opts ...Option) (string, room.HeldTokens, *ServerStateManager) {
	t.Helper()
	roomID, tokens, s := createTestRoomWithCfg(t, vsCPUGameCfg(), append([]Option{arrangedMatch(cpuTurnPending)}, opts...)...)
	return roomID, tokens, s
}
