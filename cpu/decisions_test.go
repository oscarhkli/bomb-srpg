package cpu

import (
	"bomb-srpg/engine"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"testing"
)

func TestApplyCandidate(t *testing.T) {
	tests := []struct {
		name         string
		turnCommands func(unit *engine.Unit) []engine.TurnCommand
		wantErr      error
	}{
		{
			name: "Move succeeds",
			turnCommands: func(unit *engine.Unit) []engine.TurnCommand {
				return []engine.TurnCommand{engine.NewMoveCommand(unit.ID, engine.Coordinate{X: 2, Y: 0})}
			},
		},
		{
			name: "PlaceBomb succeeds",
			turnCommands: func(unit *engine.Unit) []engine.TurnCommand {
				return []engine.TurnCommand{engine.NewPlaceBombCommand(unit.ID, engine.Coordinate{X: 2, Y: 0})}
			},
		},
		{
			name: "Move then PlaceBomb",
			turnCommands: func(unit *engine.Unit) []engine.TurnCommand {
				return []engine.TurnCommand{
					engine.NewMoveCommand(unit.ID, engine.Coordinate{X: 2, Y: 0}),
					engine.NewPlaceBombCommand(unit.ID, engine.Coordinate{X: 2, Y: 2}),
				}
			},
		},
		{
			name: "Nil command",
			turnCommands: func(unit *engine.Unit) []engine.TurnCommand {
				return []engine.TurnCommand{nil}
			},
			wantErr: engine.ErrUnsupportedCommand,
		},
		{
			name: "Move to unreachable target",
			turnCommands: func(unit *engine.Unit) []engine.TurnCommand {
				return []engine.TurnCommand{engine.NewMoveCommand(unit.ID, engine.Coordinate{X: 4, Y: 4})}
			},
			wantErr: engine.ErrOutOfMoveRange,
		},
		{
			name: "Second command fails: first command's effect still stands",
			turnCommands: func(unit *engine.Unit) []engine.TurnCommand {
				return []engine.TurnCommand{
					engine.NewMoveCommand(unit.ID, engine.Coordinate{X: 2, Y: 0}),
					engine.NewMoveCommand(unit.ID, engine.Coordinate{X: 2, Y: 1}),
				}
			},
			wantErr: engine.ErrAlreadyMoved,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(5, 5)
			gs.ActiveTeam = 1
			unit := addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})

			err := applyCandidate(gs, candidate{turnCommands: tt.turnCommands(unit)})

			if tt.wantErr != nil {
				if !errors.Is(err, tt.wantErr) {
					t.Fatalf("applyCandidate() err = %v, want %v", err, tt.wantErr)
				}
			} else if err != nil {
				t.Fatalf("applyCandidate() unexpected err = %v", err)
			}
		})
	}

	t.Run("Move succeeds: position updated", func(t *testing.T) {
		gs := newTestGameState(5, 5)
		gs.ActiveTeam = 1
		unit := addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})
		want := engine.Coordinate{X: 2, Y: 0}

		if err := applyCandidate(gs, candidate{turnCommands: []engine.TurnCommand{engine.NewMoveCommand(unit.ID, want)}}); err != nil {
			t.Fatalf("applyCandidate() unexpected err = %v", err)
		}
		if got := gs.Units[unit.ID].Position; got != want {
			t.Errorf("Position = %+v, want %+v", got, want)
		}
	})

	t.Run("PlaceBomb succeeds: bomb registered", func(t *testing.T) {
		gs := newTestGameState(5, 5)
		gs.ActiveTeam = 1
		unit := addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})
		target := engine.Coordinate{X: 2, Y: 0}

		if err := applyCandidate(gs, candidate{turnCommands: []engine.TurnCommand{engine.NewPlaceBombCommand(unit.ID, target)}}); err != nil {
			t.Fatalf("applyCandidate() unexpected err = %v", err)
		}
		found := false
		for _, b := range gs.Bombs {
			if b.Position == target && b.OwnerID == unit.ID {
				found = true
			}
		}
		if !found {
			t.Errorf("gs.Bombs = %+v, want an entry owned by %v at %+v", gs.Bombs, unit.ID, target)
		}
	})

	t.Run("Pray succeeds: bomb countdown rises by 1", func(t *testing.T) {
		gs := newTestGameState(5, 5)
		gs.ActiveTeam = 1
		unit := addUnit(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0}, "Cleric", engine.RoleNormal)
		target := engine.Coordinate{X: 3, Y: 0}
		addBomb(gs, 1, target)
		gs.Bombs[1].Countdown = 3

		if err := applyCandidate(gs, candidate{turnCommands: []engine.TurnCommand{engine.NewPrayCommand(unit.ID, target)}}); err != nil {
			t.Fatalf("applyCandidate() unexpected err = %v", err)
		}
		if got := gs.Bombs[1].Countdown; got != 4 {
			t.Errorf("Countdown = %d, want 4", got)
		}
	})

	t.Run("Second command fails: first command's move is not rolled back", func(t *testing.T) {
		gs := newTestGameState(5, 5)
		gs.ActiveTeam = 1
		unit := addFighter(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})
		first := engine.Coordinate{X: 2, Y: 0}
		cmds := []engine.TurnCommand{
			engine.NewMoveCommand(unit.ID, first),
			engine.NewMoveCommand(unit.ID, engine.Coordinate{X: 2, Y: 1}),
		}

		err := applyCandidate(gs, candidate{turnCommands: cmds})
		if !errors.Is(err, engine.ErrAlreadyMoved) {
			t.Fatalf("applyCandidate() err = %v, want %v", err, engine.ErrAlreadyMoved)
		}
		if got := gs.Units[unit.ID].Position; got != first {
			t.Errorf("Position = %+v, want %+v (first command's effect should stand)", got, first)
		}
	})
}

func TestBestCandidateFor(t *testing.T) {
	t.Run("Picks the highest-scoring plan", func(t *testing.T) {
		gs := newTestGameState(9, 1)
		allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
		actor := addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 2, Y: 0})
		actor.BombUsed = actor.MaxBombCount
		opponentKing := addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 0})

		bombID := engine.BombID(1)
		bombPos := engine.Coordinate{X: 4, Y: 0}
		gs.Bombs[bombID] = &engine.Bomb{ID: bombID, OwnerID: engine.NewUnitID(9, 9), Position: bombPos, Range: 2, Countdown: 1}
		gs.Grid[bombPos.Y][bombPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombID)}

		sc := scoreContext{actorID: actor.ID, allyIDs: []engine.UnitID{actor.ID}, allyKingID: allyKing.ID, opponentKingID: opponentKing.ID, actorOrigin: actor.Position}

		got, err := bestCandidateFor(sc, gs, seeded(1))
		if err != nil {
			t.Fatalf("bestCandidateFor() unexpected err = %v", err)
		}

		if want := "move(1,0)"; got.tag != want {
			t.Errorf("bestCandidateFor() tag = %q, want %q (score %d)", got.tag, want, got.score)
		}
		if want := 942; got.score != want {
			t.Errorf("bestCandidateFor() score = %d, want %d", got.score, want)
		}
	})

	t.Run("Exact tie: move+bomb never wins a tie it shares with a same-shaped alternative", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		actor, allyKing, opponentKing := isolatedKingsNeutral(gs)

		sc := scoreContext{
			actorID:        actor.ID,
			allyIDs:        []engine.UnitID{actor.ID},
			allyKingID:     allyKing.ID,
			opponentKingID: opponentKing.ID,
			actorOrigin:    actor.Position,
		}

		got, err := bestCandidateFor(sc, gs, seeded(1))
		if err != nil {
			t.Fatalf("bestCandidateFor() unexpected err = %v", err)
		}

		if len(got.turnCommands) == 2 && isMove(got.turnCommands[0]) {
			t.Errorf("bestCandidateFor() = %+v (tag %q), move+bomb must not win a tie (score %d)", got.turnCommands, got.tag, got.score)
		}
	})

	t.Run("Fully boxed in: only Idle available", func(t *testing.T) {
		gs := newTestGameState(9, 9)
		allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
		center := engine.Coordinate{X: 4, Y: 4}
		actor := addFighter(gs, engine.NewUnitID(2, 2), center)
		radius := max(actor.Speed, actor.BombMaxRange)
		for _, off := range crossOffsets(radius) {
			setTerrainBlock(gs, engine.Coordinate{X: center.X + off.X, Y: center.Y + off.Y})
		}
		opponentKing := addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 8})

		sc := scoreContext{actorID: actor.ID, allyIDs: []engine.UnitID{actor.ID}, allyKingID: allyKing.ID, opponentKingID: opponentKing.ID, actorOrigin: actor.Position}

		got, err := bestCandidateFor(sc, gs, seeded(1))
		if err != nil {
			t.Fatalf("bestCandidateFor() unexpected err = %v", err)
		}
		if want := "Idle"; got.tag != want {
			t.Errorf("bestCandidateFor() tag = %q, want %q", got.tag, want)
		}
		if got.score != 0 {
			t.Errorf("bestCandidateFor() score = %d, want %d", got.score, 0)
		}
	})
}

func TestDecide_NoKingOnASide_ReturnsErr(t *testing.T) {
	tests := []struct {
		name  string
		setup func(gs *engine.GameState)
	}{
		{"CPU side has no units", func(gs *engine.GameState) {
			addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 4, Y: 4})
		}},
		{"opponent side has no units", func(gs *engine.GameState) {
			addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(5, 5)
			tt.setup(gs)

			got, err := Decide(gs, seeded(1))

			if !errors.Is(err, ErrNoKing) {
				t.Errorf("Decide() error = %v, want ErrNoKing", err)
			}
			if len(got) != 0 {
				t.Errorf("Decide() = %+v, want empty", got)
			}
		})
	}
}

func TestDecide_DeadAllyExcludedFromPlanning(t *testing.T) {
	gs := newTestGameState(9, 9)
	allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
	deadAlly := addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 0, Y: 8})
	deadAlly.HP = 0
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 8})

	got := mustDecide(t, gs)

	if len(got) == 0 || got[0].Actor() != allyKing.ID {
		t.Fatalf("Decide() = %+v, want at least one command from the live ally King %v", got, allyKing.ID)
	}
	for _, cmd := range got {
		if cmd.Actor() == deadAlly.ID {
			t.Errorf("Decide() = %+v, want no command from dead ally %v", got, deadAlly.ID)
		}
	}
}

func corridorWithBreakthrough(gs *engine.GameState) {
	for x := range 9 {
		setTerrainBlock(gs, engine.Coordinate{X: x, Y: 1})
	}
	addFighter(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
	addSoftBlock(gs, 1, engine.Coordinate{X: 3, Y: 0})
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 0})
	addKing(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 8, Y: 1})
}

func isolatedKingsNeutral(gs *engine.GameState) (actor, allyKing, opponentKing *engine.Unit) {
	actor = addFighter(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 1, Y: 0})

	allyKing = addKing(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 8, Y: 8})
	setTerrainBlock(gs, engine.Coordinate{X: 7, Y: 8})
	setTerrainBlock(gs, engine.Coordinate{X: 8, Y: 7})

	opponentKing = addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 8})
	setTerrainBlock(gs, engine.Coordinate{X: 1, Y: 8})
	setTerrainBlock(gs, engine.Coordinate{X: 0, Y: 7})

	return actor, allyKing, opponentKing
}

func twinCorridorWithBreakthrough(gs *engine.GameState, frozen bool) (fighter1, fighter2 *engine.Unit) {
	fighter1 = addFighter(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
	fighter1.HasMoved = frozen
	addSoftBlock(gs, 1, engine.Coordinate{X: 3, Y: 0})
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 0})

	for x := range 8 {
		setTerrainBlock(gs, engine.Coordinate{X: x, Y: 1})
		if x != 2 {
			setTerrainBlock(gs, engine.Coordinate{X: x, Y: 2})
		}
	}

	fighter2 = addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 0, Y: 3})
	fighter2.HasMoved = frozen
	addSoftBlock(gs, 2, engine.Coordinate{X: 3, Y: 3})
	addFighter(gs, engine.NewUnitID(1, 2), engine.Coordinate{X: 2, Y: 2})

	for x := range 9 {
		setTerrainBlock(gs, engine.Coordinate{X: x, Y: 4})
	}
	allyKing := addKing(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 8, Y: 4})
	allyKing.HasMoved = true
	allyKing.BombUsed = allyKing.MaxBombCount

	return fighter1, fighter2
}

func TestDecide_FrozenFighterNeverSuicides(t *testing.T) {
	gs := newTestGameState(9, 5)
	twinCorridorWithBreakthrough(gs, true)
	before := gs.DeepCopy()

	got := mustDecide(t, gs)

	for _, cmd := range got {
		if _, ok := cmd.(engine.PlaceBombCommand); ok {
			t.Errorf("Decide() = %+v, must not place a bomb that guarantees self-destruction", got)
		}
	}
	if !reflect.DeepEqual(gs, before) {
		t.Errorf("Decide() mutated its input GameState")
	}
}

func TestDecide_MobileFighterMovesThenBombsSafely(t *testing.T) {
	gs := newTestGameState(9, 5)
	fighter1, fighter2 := twinCorridorWithBreakthrough(gs, false)
	before := gs.DeepCopy()

	got := mustDecide(t, gs)

	if len(got) != 4 {
		t.Fatalf("Decide() = %+v, want 4 commands (move+bomb from each fighter)", got)
	}
	for _, fighter := range []*engine.Unit{fighter1, fighter2} {
		var moved, bombed bool
		for _, cmd := range got {
			if cmd.Actor() != fighter.ID {
				continue
			}
			moved = moved || isMove(cmd)
			_, isBomb := cmd.(engine.PlaceBombCommand)
			bombed = bombed || isBomb
		}
		if !moved || !bombed {
			t.Errorf("Decide() = %+v, want a move and a placeBomb from %v", got, fighter.ID)
		}
	}
	if !reflect.DeepEqual(gs, before) {
		t.Errorf("Decide() mutated its input GameState")
	}
}

func bombThreatensBothKings(gs *engine.GameState) (actor *engine.Unit) {
	allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 1})
	allyKing.BombUsed = allyKing.MaxBombCount
	actor = addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 5, Y: 0})
	actor.BombUsed = actor.MaxBombCount
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 2, Y: 1})

	bombID := engine.BombID(1)
	bombPos := engine.Coordinate{X: 0, Y: 0}
	gs.Bombs[bombID] = &engine.Bomb{ID: bombID, OwnerID: engine.NewUnitID(0, 0), Position: bombPos, Range: 2, Countdown: 3}
	gs.Grid[bombPos.Y][bombPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombID)}

	return actor
}

func TestDecide_MoveCommandWinsOnItsOwn(t *testing.T) {
	gs := newTestGameState(9, 2)
	actor := bombThreatensBothKings(gs)
	before := gs.DeepCopy()

	want := []engine.TurnCommand{
		engine.NewMoveCommand(actor.ID, engine.Coordinate{X: 7, Y: 0}),
		engine.NewMoveCommand(engine.NewUnitID(2, 1), engine.Coordinate{X: 7, Y: 1}),
	}

	got := mustDecide(t, gs)

	if !slices.Equal(got, want) {
		t.Errorf("Decide() = %+v, want %+v", got, want)
	}
	if !reflect.DeepEqual(gs, before) {
		t.Errorf("Decide() mutated its input GameState")
	}
}

func TestDecide_MovesEvenWhenEveryPlanScoresBelowNeutral(t *testing.T) {
	gs := newTestGameState(20, 20)
	allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 4})
	allyKing.HP = 5
	allyKing.BombUsed = allyKing.MaxBombCount
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 19, Y: 19})

	bombID := engine.BombID(1)
	bombPos := engine.Coordinate{X: 4, Y: 5}
	gs.Bombs[bombID] = &engine.Bomb{ID: bombID, OwnerID: engine.NewUnitID(0, 0), Position: bombPos, Range: 1, Countdown: 3}
	gs.Grid[bombPos.Y][bombPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombID)}

	before := gs.DeepCopy()

	got := mustDecide(t, gs)

	if len(got) != 1 || !isMove(got[0]) || got[0].Actor() != allyKing.ID {
		t.Fatalf("Decide() = %+v, want a single move from %v", got, allyKing.ID)
	}
	if !reflect.DeepEqual(gs, before) {
		t.Errorf("Decide() mutated its input GameState")
	}
}

func TestDecide_PrefersFartherSafeTile(t *testing.T) {
	gs := newTestGameState(20, 20)
	boss := addUnit(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 2}, "Prologue", engine.RoleBoss)
	boss.HP = 1
	boss.BombUsed = boss.MaxBombCount
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 19, Y: 19})

	bombA := engine.BombID(1)
	bombAPos := engine.Coordinate{X: 4, Y: 3}
	gs.Bombs[bombA] = &engine.Bomb{ID: bombA, OwnerID: engine.NewUnitID(1, 0), Position: bombAPos, Range: 1, Countdown: 1}
	gs.Grid[bombAPos.Y][bombAPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombA)}

	bombB := engine.BombID(2)
	bombBPos := engine.Coordinate{X: 2, Y: 2}
	gs.Bombs[bombB] = &engine.Bomb{ID: bombB, OwnerID: engine.NewUnitID(1, 0), Position: bombBPos, Range: 2, Countdown: 2}
	gs.Grid[bombBPos.Y][bombBPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombB)}

	got := mustDecide(t, gs)

	if len(got) != 1 {
		t.Fatalf("Decide() = %+v, want a single move from %v", got, boss.ID)
	}
	move, ok := got[0].(engine.MoveCommand)
	if !ok || move.UnitID != boss.ID {
		t.Fatalf("Decide() = %+v, want a single move from %v", got, boss.ID)
	}
	if move.Target == (engine.Coordinate{X: 5, Y: 2}) {
		t.Errorf("Decide() moved to %+v, want a tile farther from bombB's blast", move.Target)
	}
}

func TestDecide_MovesToFarthestSafeTile(t *testing.T) {
	gs := newTestGameState(20, 20)
	boss := addUnit(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 5, Y: 3}, "Prologue", engine.RoleBoss)
	boss.HP = 5
	boss.BombUsed = boss.MaxBombCount
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 19, Y: 19})

	bombB := engine.BombID(1)
	bombBPos := engine.Coordinate{X: 5, Y: 4}
	gs.Bombs[bombB] = &engine.Bomb{ID: bombB, OwnerID: boss.ID, Position: bombBPos, Range: 2, Countdown: 3}
	gs.Grid[bombBPos.Y][bombBPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombB)}

	bombA := engine.BombID(2)
	bombAPos := engine.Coordinate{X: 3, Y: 3}
	gs.Bombs[bombA] = &engine.Bomb{ID: bombA, OwnerID: engine.NewUnitID(1, 0), Position: bombAPos, Range: 2, Countdown: 4}
	gs.Grid[bombAPos.Y][bombAPos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(bombA)}

	farTiles := []engine.Coordinate{{X: 5, Y: 1}, {X: 7, Y: 3}}

	got := mustDecide(t, gs)

	var move engine.MoveCommand
	if len(got) == 1 {
		move, _ = got[0].(engine.MoveCommand)
	}
	if len(got) != 1 || move.UnitID != boss.ID || !slices.Contains(farTiles, move.Target) {
		t.Errorf("Decide() = %+v, want a single move from %v to one of %+v", got, boss.ID, farTiles)
	}
}

func TestDecide(t *testing.T) {
	tests := []struct {
		name  string
		setup func() *engine.GameState
		want  []engine.TurnCommand
	}{
		{
			name: "Both allies fully boxed in: no positive option",
			setup: func() *engine.GameState {
				gs := newTestGameState(9, 9)
				center := engine.Coordinate{X: 4, Y: 4}
				king := addKing(gs, engine.NewUnitID(2, 1), center)
				for _, off := range crossOffsets(max(king.Speed, king.BombMaxRange)) {
					setTerrainBlock(gs, engine.Coordinate{X: center.X + off.X, Y: center.Y + off.Y})
				}
				addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})
				return gs
			},
			want: nil,
		},
		{
			name: "Single ally: takes the one plan scoring above neutral",
			setup: func() *engine.GameState {
				gs := newTestGameState(9, 2)
				corridorWithBreakthrough(gs)
				return gs
			},
			want: []engine.TurnCommand{
				engine.NewMoveCommand(engine.NewUnitID(2, 1), engine.Coordinate{}),
				engine.NewPlaceBombCommand(engine.NewUnitID(2, 1), engine.Coordinate{}),
			},
		},
		{
			name: "Two allies: only the scoring one contributes",
			setup: func() *engine.GameState {
				gs := newTestGameState(9, 2)
				corridorWithBreakthrough(gs)
				addFighter(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 0, Y: 1})
				return gs
			},
			want: []engine.TurnCommand{
				engine.NewMoveCommand(engine.NewUnitID(2, 1), engine.Coordinate{}),
				engine.NewPlaceBombCommand(engine.NewUnitID(2, 1), engine.Coordinate{}),
			},
		},
		{
			name: "Open plain, no obstacles: ally King still advances toward the opponent King",
			setup: func() *engine.GameState {
				gs := newTestGameState(9, 9)
				addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
				addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 8})
				return gs
			},
			want: []engine.TurnCommand{engine.NewMoveCommand(engine.NewUnitID(2, 1), engine.Coordinate{})},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := tt.setup()
			before := gs.DeepCopy()

			got := mustDecide(t, gs)

			if len(got) != len(tt.want) {
				t.Fatalf("Decide() = %+v, want %+v", got, tt.want)
			}
			for i, cmd := range got {
				if reflect.TypeOf(cmd) != reflect.TypeOf(tt.want[i]) || cmd.Actor() != tt.want[i].Actor() {
					t.Errorf("Decide()[%d] = %+v, want kind %T actor %v", i, cmd, tt.want[i], tt.want[i].Actor())
				}
			}
			if !reflect.DeepEqual(gs, before) {
				t.Errorf("Decide() mutated its input GameState")
			}
		})
	}
}

func TestCandidatePriority_FollowsTieOrder(t *testing.T) {
	move := engine.NewMoveCommand(engine.NewUnitID(2, 1), engine.Coordinate{X: 1, Y: 0})
	bomb := engine.NewPlaceBombCommand(engine.NewUnitID(2, 1), engine.Coordinate{X: 1, Y: 0})
	pray := engine.NewPrayCommand(engine.NewUnitID(2, 1), engine.Coordinate{X: 1, Y: 0})

	highestFirst := []struct {
		name         string
		turnCommands []engine.TurnCommand
	}{
		{"Idle", nil},
		{"Move only", []engine.TurnCommand{move}},
		{"Bomb only", []engine.TurnCommand{bomb}},
		{"Bomb then move", []engine.TurnCommand{bomb, move}},
		{"Move then bomb", []engine.TurnCommand{move, bomb}},
		{"Pray only", []engine.TurnCommand{pray}},
		{"Pray then move", []engine.TurnCommand{pray, move}},
		{"Move then pray", []engine.TurnCommand{move, pray}},
	}
	for i, lower := range highestFirst[1:] {
		higher := highestFirst[i]
		h := candidate{turnCommands: higher.turnCommands}.priority()
		l := candidate{turnCommands: lower.turnCommands}.priority()
		if h <= l {
			t.Errorf("priority(%s) = %d, want above priority(%s) = %d", higher.name, h, lower.name, l)
		}
	}
}

func TestIsKingRole_CoversBoss(t *testing.T) {
	tests := []struct {
		role engine.UnitRole
		want bool
	}{
		{engine.RoleKing, true},
		{engine.RoleBoss, true},
		{engine.RoleNormal, false},
	}
	for _, tt := range tests {
		t.Run(tt.role.String(), func(t *testing.T) {
			got := isKingRole(&engine.Unit{Role: tt.role})
			if got != tt.want {
				t.Errorf("isKingRole(%v) = %v, want %v", tt.role, got, tt.want)
			}
		})
	}
}

func TestDecide_Roster(t *testing.T) {
	ally := func(n int) engine.UnitID { return engine.NewUnitID(2, n) }
	opp := func(n int) engine.UnitID { return engine.NewUnitID(1, n) }
	tests := []struct {
		name     string
		setup    func(gs *engine.GameState)
		wantErr  bool
		wantNone []engine.UnitID
	}{
		{
			name: "team 1 unit never planned",
			setup: func(gs *engine.GameState) {
				addKing(gs, ally(1), engine.Coordinate{X: 0, Y: 0})
				addKing(gs, opp(1), engine.Coordinate{X: 8, Y: 8})
				addFighter(gs, opp(2), engine.Coordinate{X: 8, Y: 0})
			},
			wantNone: []engine.UnitID{opp(1), opp(2)},
		},
		{
			name: "no ally King",
			setup: func(gs *engine.GameState) {
				addFighter(gs, ally(1), engine.Coordinate{X: 0, Y: 0})
				addKing(gs, opp(1), engine.Coordinate{X: 8, Y: 8})
			},
			wantErr: true,
		},
		{
			name: "no opponent King",
			setup: func(gs *engine.GameState) {
				addKing(gs, ally(1), engine.Coordinate{X: 0, Y: 0})
				addFighter(gs, opp(1), engine.Coordinate{X: 8, Y: 8})
			},
			wantErr: true,
		},
		{
			name: "Boss counts as the ally king",
			setup: func(gs *engine.GameState) {
				addUnit(gs, ally(1), engine.Coordinate{X: 0, Y: 0}, "King", engine.RoleBoss)
				addKing(gs, opp(1), engine.Coordinate{X: 8, Y: 8})
			},
			wantNone: []engine.UnitID{opp(1)},
		},
		{
			name: "Boss counts as the opponent king",
			setup: func(gs *engine.GameState) {
				addKing(gs, ally(1), engine.Coordinate{X: 0, Y: 0})
				addUnit(gs, opp(1), engine.Coordinate{X: 8, Y: 8}, "King", engine.RoleBoss)
			},
			wantNone: []engine.UnitID{opp(1)},
		},
		{
			name: "dead ally Boss",
			setup: func(gs *engine.GameState) {
				addUnit(gs, ally(1), engine.Coordinate{X: 0, Y: 0}, "King", engine.RoleBoss).HP = 0
				addFighter(gs, ally(2), engine.Coordinate{X: 0, Y: 4})
				addKing(gs, opp(1), engine.Coordinate{X: 8, Y: 8})
			},
			wantErr: true,
		},
		{
			name: "dead opponent Boss",
			setup: func(gs *engine.GameState) {
				addKing(gs, ally(1), engine.Coordinate{X: 0, Y: 0})
				addUnit(gs, opp(1), engine.Coordinate{X: 8, Y: 8}, "King", engine.RoleBoss).HP = 0
			},
			wantErr: true,
		},
		{
			name: "dead ally King ignored",
			setup: func(gs *engine.GameState) {
				addKing(gs, ally(1), engine.Coordinate{X: 0, Y: 0}).HP = 0
				addFighter(gs, ally(2), engine.Coordinate{X: 0, Y: 4})
				addKing(gs, opp(1), engine.Coordinate{X: 8, Y: 8})
			},
			wantErr: true,
		},
		{
			name: "dead opponent King ignored",
			setup: func(gs *engine.GameState) {
				addKing(gs, ally(1), engine.Coordinate{X: 0, Y: 0})
				addKing(gs, opp(1), engine.Coordinate{X: 8, Y: 8}).HP = 0
			},
			wantErr: true,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			tt.setup(gs)

			got, err := Decide(gs, seeded(1))

			if tt.wantErr {
				if !errors.Is(err, ErrNoKing) {
					t.Fatalf("Decide() error = %v, want ErrNoKing", err)
				}
				if len(got) != 0 {
					t.Fatalf("Decide() = %+v, want empty", got)
				}
				return
			}
			if err != nil {
				t.Fatalf("Decide() error = %v", err)
			}
			for _, cmd := range got {
				if slices.Contains(tt.wantNone, cmd.Actor()) {
					t.Errorf("Decide() = %+v, want no command from %v", got, cmd.Actor())
				}
			}
		})
	}
}

func TestDecide_EmptyPlansEndLoop(t *testing.T) {
	gs := newTestGameState(9, 9)
	center := engine.Coordinate{X: 4, Y: 4}
	king := addKing(gs, engine.NewUnitID(2, 1), center)
	for _, off := range crossOffsets(max(king.Speed, king.BombMaxRange)) {
		setTerrainBlock(gs, engine.Coordinate{X: center.X + off.X, Y: center.Y + off.Y})
	}
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})

	if got := mustDecide(t, gs); len(got) != 0 {
		t.Errorf("Decide() = %+v, want no commands", got)
	}
}

func TestDecide_SingleBestMove(t *testing.T) {
	gs := newTestGameState(9, 2)
	corridorWithBreakthrough(gs)
	addFighter(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 0, Y: 1})

	got := mustDecide(t, gs)

	fighter := engine.NewUnitID(2, 1)
	want := []engine.TurnCommand{
		engine.NewMoveCommand(fighter, engine.Coordinate{X: 2, Y: 0}),
		engine.NewPlaceBombCommand(fighter, engine.Coordinate{X: 4, Y: 0}),
	}
	if !slices.Equal(got, want) {
		t.Errorf("Decide() = %+v, want %+v", got, want)
	}
}

func TestDecide_DoesNotMutateInput(t *testing.T) {
	tests := []struct {
		name  string
		setup func(gs *engine.GameState)
	}{
		{"move and bomb plan", func(gs *engine.GameState) { corridorWithBreakthrough(gs) }},
		{"two fighters", func(gs *engine.GameState) { twinCorridorWithBreakthrough(gs, false) }},
		{"king advance", func(gs *engine.GameState) {
			addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
			addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 4})
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 5)
			tt.setup(gs)
			want := gs.DeepCopy()

			if got := mustDecide(t, gs); len(got) == 0 {
				t.Fatalf("Decide() = empty, want commands so the sandbox is exercised")
			}

			if !reflect.DeepEqual(gs, want) {
				t.Errorf("Decide() mutated its input GameState")
			}
		})
	}
}

func TestDecide_HighestScoringAllyActsFirst(t *testing.T) {
	gs := newTestGameState(9, 5)
	fighter1, fighter2 := twinCorridorWithBreakthrough(gs, false)

	got := mustDecide(t, gs)

	if len(got) != 4 || got[0].Actor() != fighter1.ID || got[1].Actor() != fighter1.ID ||
		got[2].Actor() != fighter2.ID || got[3].Actor() != fighter2.ID {
		t.Errorf("Decide() = %+v, want %v's plan first, then %v's", got, fighter1.ID, fighter2.ID)
	}
}

func TestBuildRoster_OneContextPerLivingAlly(t *testing.T) {
	gs := newTestGameState(9, 9)
	deadAlly := addFighter(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
	deadAlly.HP = 0
	ally := addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 1, Y: 0})
	allyKing := addKing(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 2, Y: 0})
	opponentKing := addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 8})
	opponent := addFighter(gs, engine.NewUnitID(1, 2), engine.Coordinate{X: 7, Y: 8})
	allyIDs := []engine.UnitID{ally.ID, allyKing.ID}
	opponentIDs := []engine.UnitID{opponentKing.ID, opponent.ID}

	got, err := buildRoster(gs)

	want := []scoreContext{
		{actorID: ally.ID, actorOrigin: ally.Position, allyIDs: allyIDs, opponentIDs: opponentIDs, allyKingID: allyKing.ID, opponentKingID: opponentKing.ID},
		{actorID: allyKing.ID, actorOrigin: allyKing.Position, allyIDs: allyIDs, opponentIDs: opponentIDs, allyKingID: allyKing.ID, opponentKingID: opponentKing.ID},
	}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Errorf("buildRoster() = %+v, %v, want %+v", got, err, want)
	}
}

func TestDecide_IdleAllyDoesNotEndRound(t *testing.T) {
	gs := newTestGameState(7, 5)
	setTerrainBlock(gs, engine.Coordinate{X: 1, Y: 3})
	addSoftBlock(gs, 1, engine.Coordinate{X: 3, Y: 0})
	addSoftBlock(gs, 2, engine.Coordinate{X: 3, Y: 2})
	addSoftBlock(gs, 3, engine.Coordinate{X: 0, Y: 4})
	allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 2, Y: 0})
	allyKing.BombUsed = allyKing.MaxBombCount
	fighter := addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 5, Y: 1})
	fighter.BombUsed = fighter.MaxBombCount
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 6, Y: 3})
	addFighter(gs, engine.NewUnitID(1, 2), engine.Coordinate{X: 6, Y: 1})
	for i, b := range []struct {
		pos       engine.Coordinate
		countdown int
	}{{engine.Coordinate{X: 4, Y: 2}, 3}, {engine.Coordinate{X: 0, Y: 3}, 1}} {
		id := engine.NewBombID(0, 0, engine.SystemUnitID) + engine.BombID(i)
		gs.Bombs[id] = &engine.Bomb{ID: id, OwnerID: engine.SystemUnitID, Position: b.pos, Range: 2, Countdown: b.countdown}
		gs.Grid[b.pos.Y][b.pos.X] = engine.Tile{Type: engine.TerrainPlain, OccupantType: engine.OccupantBomb, OccupantID: int64(id)}
	}

	got := mustDecide(t, gs)

	want := []engine.TurnCommand{
		engine.NewMoveCommand(fighter.ID, engine.Coordinate{X: 5, Y: 3}),
		engine.NewMoveCommand(allyKing.ID, engine.Coordinate{X: 1, Y: 0}),
	}
	if !slices.Equal(got, want) {
		t.Errorf("Decide() = %+v, want %+v (an ally whose best plan is empty must not end the round)", got, want)
	}
}

func TestDecide_SkippedUnitFailureKeepsOtherUnitsCommands(t *testing.T) {
	gs := newTestGameState(9, 2)
	corridorWithBreakthrough(gs)
	addFighter(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 0, Y: 1})
	broken := addFighter(gs, engine.NewUnitID(2, 4), engine.Coordinate{X: 7, Y: 0})
	gs.Grid[broken.Position.Y][broken.Position.X].OccupantID = 0xFF

	cmds, err := Decide(gs, seeded(1))

	if !errors.Is(err, engine.ErrDesynced) {
		t.Fatalf("Decide() error = %v, want %v", err, engine.ErrDesynced)
	}
	if len(cmds) == 0 {
		t.Errorf("Decide() = no commands, want the commands of the units that did not fail")
	}
	if want := fmt.Sprintf("%#x", broken.ID); !strings.Contains(err.Error(), want) {
		t.Errorf("Decide() error = %q, want it to name unit %s", err, want)
	}
}

func TestDecide_PlansForTheActiveTeam(t *testing.T) {
	gs := newTestGameState(9, 9)
	gs.ActiveTeam = 1
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 0})
	addFighter(gs, engine.NewUnitID(1, 2), engine.Coordinate{X: 2, Y: 0})
	addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 8, Y: 8})

	cmds := mustDecide(t, gs)

	if len(cmds) == 0 {
		t.Fatal("Decide() = no commands, want team 1's plan")
	}
	for _, cmd := range cmds {
		if team, _ := cmd.Actor().Decode(); team != engine.Team1 {
			t.Errorf("Decide() command %+v, want only team 1 units", cmd)
		}
	}
}

func TestDecide_ReturnsErrorWhenAllyDesynced(t *testing.T) {
	gs := newTestGameState(9, 5)
	fighter1, fighter2 := twinCorridorWithBreakthrough(gs, false)
	gs.Grid[fighter1.Position.Y][fighter1.Position.X].OccupantID = int64(fighter2.ID)

	cmds, err := Decide(gs, seeded(1))

	if !errors.Is(err, engine.ErrDesynced) {
		t.Fatalf("Decide() error = %v, want %v", err, engine.ErrDesynced)
	}
	if want := fmt.Sprintf("%#x", fighter1.ID); !strings.Contains(err.Error(), want) {
		t.Errorf("Decide() error = %q, want it to name unit %s", err, want)
	}
	if len(cmds) == 0 {
		t.Fatal("Decide() = no commands, want the healthy ally's plan")
	}
	for _, cmd := range cmds {
		if cmd.Actor() != fighter2.ID {
			t.Errorf("Decide() command %+v, want only unit %#x", cmd, fighter2.ID)
		}
	}
}

func TestDecide_RepeatedUnitFailure_ReportedOnce(t *testing.T) {
	tests := []struct {
		name         string
		failing      []engine.UnitID
		allyKingFail bool
		wantErrs     int
		wantCmds     bool
	}{
		{name: "one failing fighter", failing: []engine.UnitID{engine.NewUnitID(2, 2)}, wantErrs: 1, wantCmds: true},
		{name: "two failing fighters", failing: []engine.UnitID{engine.NewUnitID(2, 2), engine.NewUnitID(2, 3)}, wantErrs: 2, wantCmds: true},
		{name: "every CPU unit fails", failing: []engine.UnitID{engine.NewUnitID(2, 2)}, allyKingFail: true, wantErrs: 2},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs := newTestGameState(9, 9)
			allyKing := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
			addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 8})
			if tt.allyKingFail {
				gs.Grid[allyKing.Position.Y][allyKing.Position.X].OccupantID = 0xFF
			}
			for i, id := range tt.failing {
				fighter := addFighter(gs, id, engine.Coordinate{X: 0, Y: 2 + i})
				gs.Grid[fighter.Position.Y][fighter.Position.X].OccupantID = 0xFF
			}

			got, err := Decide(gs, seeded(1))

			if !errors.Is(err, engine.ErrDesynced) {
				t.Fatalf("Decide() error = %v, want ErrDesynced", err)
			}
			joined, ok := err.(interface{ Unwrap() []error })
			if !ok {
				t.Fatalf("Decide() error %T does not unwrap to a list", err)
			}
			if n := len(joined.Unwrap()); n != tt.wantErrs {
				t.Errorf("Decide() joined %d errors, want %d", n, tt.wantErrs)
			}
			if tt.wantCmds != slices.ContainsFunc(got, func(c engine.TurnCommand) bool { return c.Actor() == allyKing.ID }) {
				t.Errorf("Decide() = %+v, want ally king command = %v", got, tt.wantCmds)
			}
			if !tt.wantCmds && len(got) != 0 {
				t.Errorf("Decide() = %+v, want no commands", got)
			}
		})
	}
}

func tiedFighters(gs *engine.GameState) (left, right *engine.Unit) {
	addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 4, Y: 0})
	setTerrainBlock(gs, engine.Coordinate{X: 3, Y: 0})
	setTerrainBlock(gs, engine.Coordinate{X: 5, Y: 0})
	setTerrainBlock(gs, engine.Coordinate{X: 4, Y: 1})
	left = addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 1, Y: 0})
	right = addFighter(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 7, Y: 0})
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 4, Y: 8})
	return left, right
}

func TestDecide_SameSeedGivesSameCommands(t *testing.T) {
	gs := newTestGameState(9, 9)
	tiedFighters(gs)

	want := mustDecide(t, gs)

	for range 49 {
		if got := mustDecide(t, gs); !reflect.DeepEqual(got, want) {
			t.Fatalf("Decide() = %+v, want %+v", got, want)
		}
	}
}

func TestDecide_TiedUnitsAreDrawn(t *testing.T) {
	gs := newTestGameState(9, 9)
	left, right := tiedFighters(gs)

	actedFirst := map[engine.UnitID]bool{}
	for seed := range uint64(20) {
		cmds, err := Decide(gs, seeded(seed))
		if err != nil {
			t.Fatalf("Decide() error = %v", err)
		}
		i := slices.IndexFunc(cmds, func(c engine.TurnCommand) bool {
			return c.Actor() == left.ID || c.Actor() == right.ID
		})
		if i < 0 {
			t.Fatalf("Decide() = %+v, want a fighter command", cmds)
		}
		actedFirst[cmds[i].Actor()] = true
	}

	if !actedFirst[left.ID] || !actedFirst[right.ID] {
		t.Errorf("fighters that acted first = %v, want both %v and %v", actedFirst, left.ID, right.ID)
	}
}

func TestDecide_TiedUnitsWithDifferentActionKindsAreDrawn(t *testing.T) {
	gs := newTestGameState(5, 3)
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 0, Y: 1})
	king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 2})
	king.HasMoved, king.HasUsedSkill = true, true
	bomber := addFighter(gs, engine.NewUnitID(2, 2), engine.Coordinate{X: 1, Y: 2})
	mover := addFighter(gs, engine.NewUnitID(2, 3), engine.Coordinate{X: 3, Y: 1})
	setTerrainBlock(gs, engine.Coordinate{X: 1, Y: 1})
	addSoftBlock(gs, 1, engine.Coordinate{X: 2, Y: 0})

	actedFirst := map[engine.UnitID]bool{}
	for seed := range uint64(20) {
		cmds, err := Decide(gs, seeded(seed))
		if err != nil {
			t.Fatalf("Decide() error = %v", err)
		}
		if len(cmds) == 0 {
			t.Fatal("Decide() = no commands, want a fighter command")
		}
		actedFirst[cmds[0].Actor()] = true
	}

	if !actedFirst[bomber.ID] || !actedFirst[mover.ID] {
		t.Errorf("fighters that acted first = %v, want both %v and %v", actedFirst, bomber.ID, mover.ID)
	}
}

func TestDecide_TiedTilesAreDrawn(t *testing.T) {
	gs := newTestGameState(9, 9)
	king := addKing(gs, engine.NewUnitID(2, 1), engine.Coordinate{X: 0, Y: 0})
	addKing(gs, engine.NewUnitID(1, 1), engine.Coordinate{X: 8, Y: 8})
	down := engine.NewMoveCommand(king.ID, engine.Coordinate{X: 0, Y: 1})
	right := engine.NewMoveCommand(king.ID, engine.Coordinate{X: 1, Y: 0})

	seen := map[engine.TurnCommand]bool{}
	for seed := range uint64(20) {
		cmds, err := Decide(gs, seeded(seed))
		if err != nil {
			t.Fatalf("Decide() error = %v", err)
		}
		if len(cmds) != 1 || (cmds[0] != down && cmds[0] != right) {
			t.Fatalf("Decide() = %+v, want %+v or %+v", cmds, down, right)
		}
		seen[cmds[0]] = true
	}

	if len(seen) != 2 {
		t.Errorf("moves seen = %v, want both %+v and %+v", seen, down, right)
	}
}

type prayBoard struct {
	cleric, allyKing, opponentKing engine.Coordinate
	countdown                      int
	allyOwnsBomb                   bool
}

var prayBombPos = engine.Coordinate{X: 6, Y: 2}

func (b prayBoard) build() (gs *engine.GameState, cleric *engine.Unit, bomb *engine.Bomb) {
	gs = newTestGameState(13, 13)
	allyKing := addKing(gs, engine.NewUnitID(2, 1), b.allyKing)
	allyKing.HasMoved, allyKing.HasUsedSkill = true, true
	cleric = addUnit(gs, engine.NewUnitID(2, 2), b.cleric, "Cleric", engine.RoleNormal)
	cleric.BombUsed = cleric.MaxBombCount
	owner := addKing(gs, engine.NewUnitID(1, 1), b.opponentKing).ID
	if b.allyOwnsBomb {
		owner = allyKing.ID
	}

	id := engine.NewBombID(0, 0, owner)
	addBomb(gs, id, prayBombPos)
	bomb = gs.Bombs[id]
	bomb.OwnerID, bomb.Range, bomb.Countdown = owner, 2, b.countdown
	return gs, cleric, bomb
}

var pastHorizonBoard = prayBoard{
	cleric:       engine.Coordinate{X: 6, Y: 10},
	allyKing:     engine.Coordinate{X: 9, Y: 4},
	opponentKing: engine.Coordinate{X: 12, Y: 12},
	countdown:    5,
}

func TestDecide_Pray(t *testing.T) {
	clericID := engine.NewUnitID(2, 2)
	pray := engine.NewPrayCommand(clericID, prayBombPos)
	tests := []struct {
		name       string
		board      prayBoard
		clericDone bool
		hardBlocks []engine.Coordinate
		wantExact  []engine.TurnCommand
	}{
		{
			name: "Pray alone",
			board: prayBoard{
				cleric:       engine.Coordinate{X: 6, Y: 10},
				allyKing:     engine.Coordinate{X: 9, Y: 4},
				opponentKing: engine.Coordinate{X: 12, Y: 12},
				countdown:    3,
			},
			clericDone: true,
			wantExact:  []engine.TurnCommand{pray},
		},
		{
			name: "Move then Pray",
			board: prayBoard{
				cleric:       engine.Coordinate{X: 5, Y: 10},
				allyKing:     engine.Coordinate{X: 9, Y: 4},
				opponentKing: engine.Coordinate{X: 12, Y: 12},
				countdown:    3,
			},
			wantExact: []engine.TurnCommand{engine.NewMoveCommand(clericID, engine.Coordinate{X: 6, Y: 10}), pray},
		},
		{
			name: "Pray then move",
			board: prayBoard{
				cleric:       engine.Coordinate{X: 6, Y: 10},
				allyKing:     engine.Coordinate{X: 9, Y: 4},
				opponentKing: engine.Coordinate{X: 12, Y: 10},
				countdown:    3,
			},
			wantExact: []engine.TurnCommand{pray, engine.NewMoveCommand(clericID, engine.Coordinate{X: 7, Y: 10})},
		},
		{
			name: "Harmful",
			board: prayBoard{
				cleric:       engine.Coordinate{X: 6, Y: 10},
				allyKing:     engine.Coordinate{X: 0, Y: 12},
				opponentKing: engine.Coordinate{X: 4, Y: 2},
				countdown:    3,
				allyOwnsBomb: true,
			},
		},
		{
			name: "Neutral",
			board: prayBoard{
				cleric:       engine.Coordinate{X: 6, Y: 10},
				allyKing:     engine.Coordinate{X: 0, Y: 12},
				opponentKing: engine.Coordinate{X: 12, Y: 12},
				countdown:    3,
			},
			hardBlocks: []engine.Coordinate{{X: 5, Y: 2}, {X: 7, Y: 2}, {X: 6, Y: 1}, {X: 6, Y: 3}},
		},
		{name: "Past the horizon", board: pastHorizonBoard},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gs, cleric, _ := tt.board.build()
			cleric.HasMoved = tt.clericDone
			for _, pos := range tt.hardBlocks {
				setTerrainBlock(gs, pos)
			}
			if tt.wantExact == nil {
				targets, err := gs.FindAllowedTilesForCommand(cleric.ID, engine.TurnCmdPray)
				if _, ok := targets[prayBombPos]; err != nil || !ok {
					t.Fatalf("Pray targets = %v, %v, want %v among them", targets, err, prayBombPos)
				}
			}

			for seed := range uint64(50) {
				got, err := Decide(gs, seeded(seed))
				if err != nil {
					t.Fatalf("seed %d: Decide() error = %v", seed, err)
				}
				if tt.wantExact != nil {
					if !slices.Equal(got, tt.wantExact) {
						t.Fatalf("seed %d: Decide() = %+v, want %+v", seed, got, tt.wantExact)
					}
					continue
				}
				if slices.ContainsFunc(got, func(c engine.TurnCommand) bool {
					_, ok := c.(engine.PrayCommand)
					return ok
				}) {
					t.Fatalf("seed %d: Decide() = %+v, want no Pray", seed, got)
				}
			}
		})
	}
}
