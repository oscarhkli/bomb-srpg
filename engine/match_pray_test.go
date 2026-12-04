package engine

import (
	"errors"
	"reflect"
	"slices"
	"testing"
)

var (
	prayCleric = NewUnitID(1, 1)
	prayOrigin = Coordinate{3, 3}
	prayTarget = Coordinate{3, 1}
)

func newPrayTurn(t *testing.T) (*Match, BombID) {
	t.Helper()
	m := newActiveMatch(9, 9)
	m.addUnit(1, 0, mustArchetype(t, "King"), RoleKing, Coordinate{8, 8}, 1)
	m.addUnit(1, 1, mustArchetype(t, "Cleric"), RoleNormal, prayOrigin, 1)
	m.addUnit(2, 0, mustArchetype(t, "King"), RoleKing, Coordinate{8, 0}, 1)
	m.addUnit(2, 1, mustArchetype(t, "Fighter"), RoleNormal, Coordinate{7, 0}, 1)
	m.addBomb(1, NewUnitID(2, 1), prayTarget, 2, 5)
	m.trueState = m.WorkingState.DeepCopy()
	return m, m.WorkingState.Grid[prayTarget.Y][prayTarget.X].BombID()
}

func mustPray(t *testing.T, m *Match) []GameEvent {
	t.Helper()
	events, err := m.ApplyTurnCommand(NewPrayCommand(prayCleric, prayTarget))
	if err != nil {
		t.Fatalf("ApplyTurnCommand() error = %v", err)
	}
	return events
}

func prayEvents(bombID BombID) []GameEvent {
	return []GameEvent{
		UnitPrayed{UnitID: prayCleric, Target: prayTarget},
		BombCountdownUpdated{BombID: bombID, Position: prayTarget, Countdown: 6},
	}
}

func TestMatch_Pray(t *testing.T) {
	m, bombID := newPrayTurn(t)
	m.WorkingState.Units[prayCleric].BombUsed = 1

	events := mustPray(t, m)

	if want := prayEvents(bombID); !reflect.DeepEqual(events, want) {
		t.Errorf("events = %#v, want %#v", events, want)
	}
	if got := m.WorkingState.Bombs[bombID].Countdown; got != 6 {
		t.Errorf("Countdown = %d, want 6", got)
	}
	unit := m.WorkingState.Units[prayCleric]
	if !unit.HasUsedSkill || unit.BombUsed != 1 {
		t.Errorf("HasUsedSkill = %v, BombUsed = %d, want true, 1", unit.HasUsedSkill, unit.BombUsed)
	}
}

func TestGameState_Pray_TwoClericsStack(t *testing.T) {
	m, bombID := newPrayTurn(t)
	m.addUnit(1, 2, mustArchetype(t, "Cleric"), RoleNormal, Coordinate{0, 1}, 1)
	mustPray(t, m)

	_, err := m.WorkingState.Pray(NewUnitID(1, 2), prayTarget)

	if err != nil {
		t.Fatalf("Pray() error = %v", err)
	}
	if got := m.WorkingState.Bombs[bombID].Countdown; got != 7 {
		t.Errorf("Countdown = %d, want 7", got)
	}
}

func TestGameState_Pray_AndMove(t *testing.T) {
	t.Run("a bomb in line only from the new tile is accepted after a move", func(t *testing.T) {
		m, _ := newPrayTurn(t)
		m.addBomb(2, prayCleric, Coordinate{5, 2}, 2, 5)
		if _, err := m.WorkingState.MoveUnit(prayCleric, Coordinate{3, 2}); err != nil {
			t.Fatalf("MoveUnit() error = %v", err)
		}

		if _, err := m.WorkingState.Pray(prayCleric, Coordinate{5, 2}); err != nil {
			t.Errorf("Pray() error = %v", err)
		}
	})
	t.Run("the unit can still move after praying", func(t *testing.T) {
		m, _ := newPrayTurn(t)
		mustPray(t, m)

		if _, err := m.WorkingState.MoveUnit(prayCleric, Coordinate{3, 4}); err != nil {
			t.Errorf("MoveUnit() error = %v", err)
		}
	})
}

func TestGameState_Pray_Refusals(t *testing.T) {
	tests := []struct {
		name    string
		unitID  UnitID
		target  Coordinate
		arrange func(m *Match)
		want    error
	}{
		{name: "unknown unit", unitID: NewUnitID(1, 4), target: prayTarget, want: ErrUnitNotFound},
		{name: "dead unit", unitID: prayCleric, target: prayTarget, want: ErrUnitDead,
			arrange: func(m *Match) { m.WorkingState.Units[prayCleric].HP = 0 }},
		{name: "wrong team", unitID: prayCleric, target: prayTarget, want: ErrNotActiveTeam,
			arrange: func(m *Match) { m.WorkingState.ActiveTeam = 2 }},
		{name: "no Pray", unitID: prayCleric, target: prayTarget, want: errNoSkill,
			arrange: func(m *Match) { m.WorkingState.Units[prayCleric].ActiveSkills = nil }},
		{name: "Pray already used", unitID: prayCleric, target: prayTarget, want: ErrAlreadyUsedSkill,
			arrange: func(m *Match) { _, _ = m.WorkingState.Pray(prayCleric, prayTarget) }},
		{name: "bomb already placed", unitID: prayCleric, target: prayTarget, want: ErrAlreadyUsedSkill,
			arrange: func(m *Match) { _, _ = m.WorkingState.PlaceBomb(prayCleric, Coordinate{3, 4}) }},
		{name: "off the cardinal lines", unitID: prayCleric, target: Coordinate{4, 4}, want: errInvalidPrayTarget,
			arrange: func(m *Match) { m.addBomb(2, prayCleric, Coordinate{4, 4}, 2, 5) }},
		{name: "out of range", unitID: prayCleric, target: prayTarget, want: errInvalidPrayTarget,
			arrange: func(m *Match) {
				m.WorkingState.Units[prayCleric].ActiveSkills = []ActiveSkill{{Name: SkillPray, Range: 1}}
			}},
		{name: "out of bounds", unitID: prayCleric, target: Coordinate{3, -1}, want: errInvalidPrayTarget},
		{name: "not a bomb", unitID: prayCleric, target: Coordinate{3, 2}, want: errInvalidPrayTarget},
		{name: "bomb that never explodes", unitID: prayCleric, target: prayTarget, want: errInvalidPrayTarget,
			arrange: func(m *Match) {
				m.WorkingState.Bombs[m.WorkingState.Grid[prayTarget.Y][prayTarget.X].BombID()].Countdown = -1
			}},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m, _ := newPrayTurn(t)
			if tt.arrange != nil {
				tt.arrange(m)
			}
			before := m.WorkingState.DeepCopy()

			_, err := m.WorkingState.Pray(tt.unitID, tt.target)

			if !errors.Is(err, tt.want) {
				t.Fatalf("Pray() error = %v, want %v", err, tt.want)
			}
			if !reflect.DeepEqual(m.WorkingState, before) {
				t.Error("a refused Pray changed the state")
			}
		})
	}
}

func TestGameState_PlaceBomb_AfterPray(t *testing.T) {
	m, _ := newPrayTurn(t)
	mustPray(t, m)

	_, err := m.WorkingState.PlaceBomb(prayCleric, Coordinate{3, 4})

	if !errors.Is(err, ErrAlreadyUsedSkill) {
		t.Errorf("PlaceBomb() error = %v, want %v", err, ErrAlreadyUsedSkill)
	}
}

func TestMatch_Pray_Reset(t *testing.T) {
	t.Run("reset allowed restores the countdown and the skill", func(t *testing.T) {
		m, bombID := newPrayTurn(t)
		m.GameCfg.AllowResetTurn = true
		mustPray(t, m)

		m.ResetTurn()

		if got := m.WorkingState.Bombs[bombID].Countdown; got != 5 {
			t.Errorf("Countdown = %d, want 5", got)
		}
		mustPray(t, m)
	})
	t.Run("reset not allowed keeps the Pray", func(t *testing.T) {
		m, bombID := newPrayTurn(t)
		mustPray(t, m)

		m.ResetTurn()

		if got := m.WorkingState.Bombs[bombID].Countdown; got != 6 {
			t.Errorf("Countdown = %d, want 6", got)
		}
		if _, err := m.ApplyTurnCommand(NewPrayCommand(prayCleric, prayTarget)); !errors.Is(err, ErrAlreadyUsedSkill) {
			t.Errorf("ApplyTurnCommand() error = %v, want %v", err, ErrAlreadyUsedSkill)
		}
	})
}

func TestMatch_Pray_Resolve(t *testing.T) {
	t.Run("the plan events hold both Pray events in order", func(t *testing.T) {
		m, bombID := newPrayTurn(t)
		mustPray(t, m)

		plan, _ := m.ResolveTurn()

		if want := prayEvents(bombID); !reflect.DeepEqual(plan, want) {
			t.Errorf("plan events = %#v, want %#v", plan, want)
		}
	})
	t.Run("a bomb prayed to 6 explodes on the sixth resolve", func(t *testing.T) {
		m, bombID := newPrayTurn(t)
		owner := NewUnitID(2, 1)
		m.WorkingState.Units[owner].BombUsed = 1
		mustPray(t, m)

		for resolve := 1; resolve <= 5; resolve++ {
			m.ResolveTurn()
			if _, ok := m.WorkingState.Bombs[bombID]; !ok || m.WorkingState.Units[owner].BombUsed != 1 {
				t.Fatalf("resolve %d: bomb present = %v, owner BombUsed = %d", resolve, ok, m.WorkingState.Units[owner].BombUsed)
			}
		}
		_, events := m.ResolveTurn()

		if !slices.ContainsFunc(events, eventIs[BombExploded]) || m.WorkingState.Units[owner].BombUsed != 0 {
			t.Errorf("sixth resolve: events = %#v, owner BombUsed = %d", events, m.WorkingState.Units[owner].BombUsed)
		}
	})
	t.Run("the Cleric prays again on its next turn", func(t *testing.T) {
		m, _ := newPrayTurn(t)
		mustPray(t, m)
		m.ResolveTurn()
		m.ResolveTurn()

		mustPray(t, m)
	})
}
