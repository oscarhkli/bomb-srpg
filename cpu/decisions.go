package cpu

import (
	"bomb-srpg/engine"
	"cmp"
	"errors"
	"fmt"
	"slices"
)

const maxAttempts = 15

type candidate struct {
	turnCommands []engine.TurnCommand
	score        int
	tag          string
}

func (c candidate) priority() int {
	if len(c.turnCommands) == 2 && isMove(c.turnCommands[0]) {
		return 0
	}
	return 1
}

func isMove(cmd engine.TurnCommand) bool {
	_, ok := cmd.(engine.MoveCommand)
	return ok
}

var ErrNoKing = errors.New("no living king")

func buildRoster(gs *engine.GameState) (allies []*engine.Unit, base scoreContext, err error) {
	var allyKing, opponentKing *engine.Unit
	for _, u := range gs.Units {
		if u.HP <= 0 {
			continue
		}
		if team, _ := u.ID.Decode(); team == engine.Team2 {
			allies = append(allies, u)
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
		return nil, scoreContext{}, fmt.Errorf("%w: CPU side", ErrNoKing)
	}
	if opponentKing == nil {
		return nil, scoreContext{}, fmt.Errorf("%w: opponent side", ErrNoKing)
	}
	base.allyKingID = allyKing.ID
	base.opponentKingID = opponentKing.ID
	return allies, base, nil
}

func Decide(gs *engine.GameState) ([]engine.TurnCommand, error) {
	allies, base, err := buildRoster(gs)
	if err != nil {
		return nil, err
	}

	sandbox := gs.DeepCopy()
	var cmds []engine.TurnCommand
	var errs []error
	for range maxAttempts {
		var round []candidate
		for _, unit := range allies {
			sc := base
			sc.actorID = unit.ID
			sc.actorOrigin = unit.Position
			c, err := bestCandidateFor(sc, sandbox)
			if err != nil {
				errs = appendOnce(errs, unitError{id: unit.ID, err: err})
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
		best := slices.MaxFunc(round, func(a, b candidate) int {
			return cmp.Compare(a.score, b.score)
		})
		if err := applyCandidate(sandbox, best); err != nil {
			errs = append(errs, fmt.Errorf("apply best candidate for unit %#x: %w", best.turnCommands[0].Actor(), err))
			break
		}
		cmds = append(cmds, best.turnCommands...)
	}
	return cmds, errors.Join(errs...)
}

type unitError struct {
	id  engine.UnitID
	err error
}

func (e unitError) Error() string { return fmt.Sprintf("unit %#x: %v", e.id, e.err) }

func (e unitError) Unwrap() error { return e.err }

func appendOnce(errs []error, err unitError) []error {
	if slices.ContainsFunc(errs, func(e error) bool {
		var ue unitError
		return errors.As(e, &ue) && ue.id == err.id
	}) {
		return errs
	}
	return append(errs, err)
}

func isKingRole(u *engine.Unit) bool {
	return u.Role == engine.RoleKing || u.Role == engine.RoleBoss
}

func bestCandidateFor(sc scoreContext, gs *engine.GameState) (candidate, error) {
	var candidates []candidate
	for _, p := range plansFor(gs.Units[sc.actorID], gs) {
		c, err := evaluate(sc, gs, p)
		if err != nil {
			return candidate{}, err
		}
		candidates = append(candidates, c)
	}
	return slices.MaxFunc(candidates, func(a, b candidate) int {
		if d := a.score - b.score; d != 0 {
			return d
		}
		return a.priority() - b.priority()
	}), nil
}

func applyCandidate(gs *engine.GameState, c candidate) error {
	for _, cmd := range c.turnCommands {
		var err error
		switch cmd := cmd.(type) {
		case engine.MoveCommand:
			_, err = gs.MoveUnit(cmd.UnitID, cmd.Target)
		case engine.PlaceBombCommand:
			_, err = gs.PlaceBomb(cmd.UnitID, cmd.Target)
		default:
			err = engine.ErrUnsupportedCommand
		}
		if err != nil {
			return err
		}
	}

	return nil
}
