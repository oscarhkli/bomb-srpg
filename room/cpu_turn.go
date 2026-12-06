package room

import (
	"bomb-srpg/engine"
	cryptorand "crypto/rand"
	"encoding/binary"
	"fmt"
	"math/rand/v2"
)

const maxCPUReplanAttempts = 5

type CPUTurnPhase int

const (
	TurnPhaseIdle CPUTurnPhase = iota
	TurnPhasePlanning
	TurnPhaseReady
)

func (c CPUTurnPhase) String() string {
	switch c {
	case TurnPhaseIdle:
		return "TurnPhaseIdle"
	case TurnPhasePlanning:
		return "TurnPhasePlanning"
	case TurnPhaseReady:
		return "TurnPhaseReady"
	default:
		return "TurnPhaseUnknown"
	}
}

type cpuTurn struct {
	phase   CPUTurnPhase
	plan    []engine.GameEvent
	resolve []engine.GameEvent
}

type CPUTurnResult struct {
	Phase   CPUTurnPhase
	Plan    []engine.GameEvent
	Resolve []engine.GameEvent
}

func randomSeed() uint64 {
	var b [8]byte
	_, _ = cryptorand.Read(b[:])
	return binary.LittleEndian.Uint64(b[:])
}

func cpuToMove(match *engine.Match) bool {
	return match.GameCfg.VsCPU && match.WinnerTeamID == engine.NoWinner && match.WorkingState.ActiveTeam == engine.Team2
}

func (r *Room) launchCPUTurnIfDueLocked() (run func()) {
	match := r.match
	if !cpuToMove(match) || r.cpu.phase == TurnPhasePlanning {
		return nil
	}
	r.cpu = cpuTurn{phase: TurnPhasePlanning}
	return func() { r.runCPUTurn(match) }
}

func (r *Room) runCPUTurn(match *engine.Match) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.match != match {
		r.log.Info("CPU turn abandoned: match replaced or deleted")
		return
	}
	defer func() {
		r.cpu.phase = TurnPhaseReady
		r.lastActivity = r.deps.Now()
	}()

	if match.WinnerTeamID != engine.NoWinner {
		r.log.Info("CPU turn abandoned: match already ended")
		return
	}
	if match.WorkingState.ActiveTeam != engine.Team2 {
		r.log.Info("CPU turn abandoned: not the CPU's turn")
		return
	}

	// A recover only catches panics in its own goroutine, so this one needs its own. Forfeit
	// the turn from a clean sandbox; a panic from the forfeit itself stays fatal.
	defer func() {
		if rec := recover(); rec != nil {
			r.log.Error("CPU turn panicked, forfeiting", "panic", rec)
			match.ResetTurn()
			r.cpu.plan, r.cpu.resolve = match.ResolveTurn()
		}
	}()

	// #nosec G404 -- only breaks CPU plan ties, seeded so the logged seed reproduces them
	rng := rand.New(rand.NewPCG(r.cpuSeed, uint64(max(match.WorkingState.Turn, 0))))
	var err error
	for attempt := range maxCPUReplanAttempts {
		cmds, decideErr := r.deps.Decide(match.WorkingState.DeepCopy(), rng)
		if decideErr != nil {
			r.log.Warn("CPU decide reported errors", "attempt", attempt, "error", decideErr)
		}
		if err = applyPlan(match, cmds); err == nil {
			break
		}
		r.log.Warn("CPU plan rejected, replanning", "attempt", attempt, "error", err)
	}
	if err != nil {
		r.log.Error("CPU replan attempts exhausted, committing partial turn", "attempts", maxCPUReplanAttempts, "error", err)
	}

	r.cpu.plan, r.cpu.resolve = match.ResolveTurn()
}

func applyPlan(match *engine.Match, plan []engine.TurnCommand) error {
	for _, cmd := range plan {
		if _, err := match.ApplyTurnCommand(cmd); err != nil {
			return fmt.Errorf("command %+v rejected: %w", cmd, err)
		}
	}
	return nil
}

func (r *Room) ConsumeCPUTurn(held HeldTokens) (CPUTurnResult, error) {
	status, run, err := r.takeCPUTurn(held)
	if run != nil {
		r.deps.Spawn(run)
	}
	return status, err
}

func (r *Room) takeCPUTurn(held HeldTokens) (CPUTurnResult, func(), error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.match == nil {
		r.log.Warn("match not found")
		return CPUTurnResult{}, nil, fmt.Errorf("%w: roomID=%s", ErrMatchNotFound, r.id)
	}

	if err := r.validateAnyMatchPlayerTokenLocked(held); err != nil {
		return CPUTurnResult{}, nil, err
	}

	run := r.launchCPUTurnIfDueLocked()

	status := CPUTurnResult{Phase: r.cpu.phase, Plan: r.cpu.plan, Resolve: r.cpu.resolve}
	if status.Phase == TurnPhaseReady {
		r.cpu = cpuTurn{}
	}

	return status, run, nil
}
