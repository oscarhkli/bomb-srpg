package cpu

import (
	"bomb-srpg/engine"
	"fmt"
	"math"
	"math/rand/v2"
	"reflect"
	"testing"
)

const playoutTurnsPastMax = 100

func TestPlayout(t *testing.T) {
	king := engine.TeamSlot{Archetype: "King", Role: engine.RoleKing}
	fighter := engine.TeamSlot{Archetype: "Fighter", Role: engine.RoleNormal}
	witch := engine.TeamSlot{Archetype: "Witch", Role: engine.RoleNormal}
	bandit := engine.TeamSlot{Archetype: "Bandit", Role: engine.RoleNormal}
	cleric := engine.TeamSlot{Archetype: "Cleric", Role: engine.RoleNormal}
	boss := engine.TeamSlot{Archetype: "Prologue", Role: engine.RoleBoss}

	prologue := engine.GameCfg{
		StagePreset: "Plain",
		P1Slots:     []engine.TeamSlot{king, fighter, witch, fighter, bandit},
		P2Slots:     []engine.TeamSlot{boss},
		MaxTurns:    30,
	}
	cases := []struct {
		name string
		cfg  engine.GameCfg
	}{
		{name: "prologue", cfg: prologue},
		{name: "full5v5", cfg: engine.GameCfg{
			StagePreset: "Standard",
			P1Slots:     []engine.TeamSlot{king, fighter, witch, bandit, cleric},
			P2Slots:     []engine.TeamSlot{king, witch, cleric, bandit, bandit},
			MaxTurns:    15,
		}},
		{name: "small3v2", cfg: engine.GameCfg{
			StagePreset: "Divided",
			P1Slots:     []engine.TeamSlot{king, fighter, witch},
			P2Slots:     []engine.TeamSlot{king, bandit},
			MaxTurns:    20,
		}},
	}
	runs := []struct {
		allowReset bool
		seed       uint64
	}{{allowReset: true, seed: 1}, {allowReset: false, seed: 2}}

	for _, c := range cases {
		for _, run := range runs {
			t.Run(fmt.Sprintf("%s/reset=%t/seed=%d", c.name, run.allowReset, run.seed), func(t *testing.T) {
				t.Parallel()
				cfg := c.cfg
				cfg.AllowResetTurn = run.allowReset
				playout(t, cfg, run.seed)
			})
		}
	}

	t.Run("replay", func(t *testing.T) {
		t.Parallel()
		cfg := prologue
		cfg.AllowResetTurn = true
		cfg.MaxTurns = 0

		firstStart, first := playout(t, cfg, 1)
		secondStart, second := playout(t, cfg, 1)

		if !reflect.DeepEqual(firstStart, secondStart) {
			t.Fatalf("seed 1 started with %+v and %+v, want equal states", firstStart.TurnStartEvents, secondStart.TurnStartEvents)
		}
		if !reflect.DeepEqual(first.WorkingState, second.WorkingState) || first.WinnerTeamID != second.WinnerTeamID {
			t.Errorf("seed 1 ended at turn %d winner %d and turn %d winner %d, want the same match",
				first.WorkingState.Turn, first.WinnerTeamID, second.WorkingState.Turn, second.WinnerTeamID)
		}
	})
}

func playout(t *testing.T, cfg engine.GameCfg, seed uint64) (start *engine.GameState, m *engine.Match) {
	t.Helper()
	m, err := engine.InitGame(cfg, *rand.NewPCG(seed, seed))
	if err != nil {
		t.Fatalf("InitGame() error = %v", err)
	}
	start = m.WorkingState.DeepCopy()
	requireSoundBoard(t, m.WorkingState)

	rng := seeded(seed)
	turns := 0
	for ; m.WinnerTeamID == 0; turns++ {
		if turns == cfg.MaxTurns+playoutTurnsPastMax {
			t.Fatalf("match still in progress after %d turns", turns)
		}
		playTurn(t, m, rng)
	}
	t.Logf("turns=%d winner=%d", turns, m.WinnerTeamID)
	return start, m
}

func playTurn(t *testing.T, m *engine.Match, rng *rand.Rand) {
	t.Helper()
	turn := m.WorkingState.Turn
	atTurnStart := trueState(m)
	input := m.WorkingState.DeepCopy()

	cmds, err := Decide(m.WorkingState, rng)

	if err != nil {
		t.Fatalf("turn %d: Decide() error = %v", turn, err)
	}
	if !reflect.DeepEqual(m.WorkingState, input) {
		t.Fatalf("turn %d: Decide() changed its input", turn)
	}
	if !reflect.DeepEqual(trueState(m), atTurnStart) {
		t.Fatalf("turn %d: Decide() changed the true state", turn)
	}
	for _, cmd := range cmds {
		if _, ok := cmd.(engine.PrayCommand); ok {
			t.Fatalf("turn %d: Decide() returned %+v, and the CPU never prays", turn, cmd)
		}
		if _, err := m.ApplyTurnCommand(cmd); err != nil {
			t.Fatalf("turn %d: ApplyTurnCommand(%+v) error = %v", turn, cmd, err)
		}
		requireSoundBoard(t, m.WorkingState)
		want := atTurnStart
		if !m.GameCfg.AllowResetTurn {
			want = m.WorkingState
		}
		if !reflect.DeepEqual(trueState(m), want) {
			t.Fatalf("turn %d: wrong true state after %+v", turn, cmd)
		}
	}

	m.ResolveTurn()
	requireSoundBoard(t, m.WorkingState)
}

func trueState(m *engine.Match) *engine.GameState {
	clone := m.Clone()
	clone.ResetTurn()
	return clone.WorkingState
}

func requireSoundBoard(t *testing.T, gs *engine.GameState) {
	t.Helper()
	for id, u := range gs.Units {
		if u.HP < 0 {
			t.Fatalf("turn %d: unit %#x has HP %d", gs.Turn, id, u.HP)
		}
		tile := gs.Grid[u.Position.Y][u.Position.X]
		if u.HP > 0 && (tile.OccupantType != engine.OccupantUnit || tile.OccupantID != int64(id)) {
			t.Fatalf("turn %d: unit %#x is not on its tile %v, which holds %+v", gs.Turn, id, u.Position, tile)
		}
	}
	for id, b := range gs.Bombs {
		tile := gs.Grid[b.Position.Y][b.Position.X]
		if tile.OccupantType != engine.OccupantBomb || tile.OccupantID != int64(id) {
			t.Fatalf("turn %d: bomb %#x is not on its tile %v, which holds %+v", gs.Turn, id, b.Position, tile)
		}
	}
	for y, row := range gs.Grid {
		for x, tile := range row {
			pos := engine.Coordinate{X: x, Y: y}
			switch tile.OccupantType {
			case engine.OccupantUnit:
				if u := gs.Units[engine.UnitID(tile.OccupantID&math.MaxUint8)]; u == nil || u.HP <= 0 || u.Position != pos {
					t.Fatalf("turn %d: tile %v holds unit %#x, which is not a living unit there", gs.Turn, pos, tile.OccupantID)
				}
			case engine.OccupantBomb:
				if b := gs.Bombs[tile.BombID()]; b == nil || b.Position != pos {
					t.Fatalf("turn %d: tile %v holds bomb %#x, which is not there", gs.Turn, pos, tile.OccupantID)
				}
			case engine.OccupantNone, engine.OccupantSoftBlock, engine.OccupantItem:
			}
		}
	}
}
