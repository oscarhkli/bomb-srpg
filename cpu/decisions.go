package cpu

import (
	"bomb-srpg/engine"
	"cmp"
	"errors"
	"fmt"
	"maps"
	"math/rand/v2"
	"slices"
)

const maxAttempts = 15

type candidate struct {
	turnCommands []engine.TurnCommand
	score        int
	tag          string
}

type rank int

const (
	rankMoveThenPray rank = iota
	rankPrayThenMove
	rankPray
	rankMoveThenBomb
	rankBombThenMove
	rankBomb
	rankMove
	rankIdle
)

func (c candidate) priority() rank {
	prays := slices.ContainsFunc(c.turnCommands, isPray)
	switch {
	case len(c.turnCommands) == 0:
		return rankIdle
	case len(c.turnCommands) == 1 && isMove(c.turnCommands[0]):
		return rankMove
	case len(c.turnCommands) == 1 && prays:
		return rankPray
	case len(c.turnCommands) == 1:
		return rankBomb
	case isMove(c.turnCommands[0]) && prays:
		return rankMoveThenPray
	case isMove(c.turnCommands[0]):
		return rankMoveThenBomb
	case prays:
		return rankPrayThenMove
	default:
		return rankBombThenMove
	}
}

func isMove(cmd engine.TurnCommand) bool {
	_, ok := cmd.(engine.MoveCommand)
	return ok
}

func isPray(cmd engine.TurnCommand) bool {
	_, ok := cmd.(engine.PrayCommand)
	return ok
}

var ErrNoKing = errors.New("no living king")

func buildRoster(gs *engine.GameState) (allies []scoreContext, err error) {
	var base scoreContext
	var allyKing, opponentKing *engine.Unit
	for _, id := range slices.Sorted(maps.Keys(gs.Units)) {
		u := gs.Units[id]
		if !u.IsAlive() {
			continue
		}
		if u.Team == gs.ActiveTeam {
			allies = append(allies, scoreContext{actorID: u.ID, actorOrigin: u.Position})
			base.allyIDs = append(base.allyIDs, u.ID)
			if isKingRole(u) {
				allyKing = u
			}
		} else {
			base.opponentIDs = append(base.opponentIDs, u.ID)
			if isKingRole(u) {
				opponentKing = u
			}
		}
	}
	if allyKing == nil {
		return nil, fmt.Errorf("%w: CPU side", ErrNoKing)
	}
	if opponentKing == nil {
		return nil, fmt.Errorf("%w: opponent side", ErrNoKing)
	}
	for i := range allies {
		allies[i].allyIDs = base.allyIDs
		allies[i].opponentIDs = base.opponentIDs
		allies[i].allyKingID = allyKing.ID
		allies[i].opponentKingID = opponentKing.ID
	}
	return allies, nil
}

func Decide(gs *engine.GameState, rng *rand.Rand) ([]engine.TurnCommand, error) {
	allies, err := buildRoster(gs)
	if err != nil {
		return nil, err
	}

	sandbox := gs.DeepCopy()
	var cmds []engine.TurnCommand
	var errs []error
	for range maxAttempts {
		var round []candidate
		for _, sc := range allies {
			c, err := bestCandidateFor(sc, sandbox, rng)
			if err != nil {
				errs = appendOnce(errs, fmt.Errorf("unit %#x: %w", sc.actorID, err))
				continue
			}
			if len(c.turnCommands) == 0 {
				continue
			}
			round = append(round, c)
		}
		if len(round) == 0 {
			break
		}
		best := pickBest(round, func(a, b candidate) int {
			return cmp.Compare(a.score, b.score)
		}, rng)
		if err := applyCandidate(sandbox, best); err != nil {
			errs = append(errs, fmt.Errorf("apply best candidate for unit %#x: %w", best.turnCommands[0].Actor(), err))
			break
		}
		cmds = append(cmds, best.turnCommands...)
	}
	return cmds, errors.Join(errs...)
}

func appendOnce(errs []error, err error) []error {
	if slices.ContainsFunc(errs, func(e error) bool { return e.Error() == err.Error() }) {
		return errs
	}
	return append(errs, err)
}

func isKingRole(u *engine.Unit) bool {
	return u.Role == engine.RoleKing || u.Role == engine.RoleBoss
}

func bestCandidateFor(sc scoreContext, gs *engine.GameState, rng *rand.Rand) (candidate, error) {
	var candidates []candidate
	for _, p := range plansFor(gs.Units[sc.actorID], gs) {
		c, err := evaluate(sc, gs, p)
		if err != nil {
			return candidate{}, err
		}
		candidates = append(candidates, c)
	}
	return pickBest(candidates, func(a, b candidate) int {
		return cmp.Or(cmp.Compare(a.score, b.score), cmp.Compare(a.priority(), b.priority()))
	}, rng), nil
}

func pickBest(candidates []candidate, compare func(a, b candidate) int, rng *rand.Rand) candidate {
	top := slices.MaxFunc(candidates, compare)
	var tied []candidate
	for _, c := range candidates {
		if compare(c, top) == 0 {
			tied = append(tied, c)
		}
	}
	return tied[rng.IntN(len(tied))]
}

func applyCandidate(gs *engine.GameState, c candidate) error {
	for _, cmd := range c.turnCommands {
		var err error
		switch cmd := cmd.(type) {
		case engine.MoveCommand:
			_, err = gs.MoveUnit(cmd.UnitID, cmd.Target)
		case engine.PlaceBombCommand:
			_, err = gs.PlaceBomb(cmd.UnitID, cmd.Target)
		case engine.PrayCommand:
			_, err = gs.Pray(cmd.UnitID, cmd.Target)
		default:
			err = engine.ErrUnsupportedCommand
		}
		if err != nil {
			return err
		}
	}

	return nil
}
