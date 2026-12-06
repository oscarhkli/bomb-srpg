package room

import (
	"bomb-srpg/engine"
	"errors"
	"testing"
)

var wrongTokens = HeldTokens{"x", "x"}

func onlyTeam(tokens HeldTokens, team int) HeldTokens {
	var held HeldTokens
	held[team-1] = tokens[team-1]
	return held
}

func TestMatchToken_EmptyHeldNeverMatches(t *testing.T) {
	tests := []struct {
		name   string
		held   string
		stored string
		want   bool
	}{
		{"empty held against empty stored", "", "", false},
		{"empty held against a stored token", "", "abc", false},
		{"equal tokens", "abc", "abc", true},
		{"different tokens", "abc", "abd", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := matchToken(tt.held, tt.stored); got != tt.want {
				t.Errorf("matchToken(%q, %q) = %v, want %v", tt.held, tt.stored, got, tt.want)
			}
		})
	}
}

func TestRoom_TeamOperationsNeedTheirOwnTeamsToken(t *testing.T) {
	for _, c := range commandCases() {
		t.Run(c.name, func(t *testing.T) {
			tests := []struct {
				name string
				held func(HeldTokens) HeldTokens
			}{
				{"only the other team's token", func(tokens HeldTokens) HeldTokens { return onlyTeam(tokens, 3-c.team) }},
				{"no token", func(HeldTokens) HeldTokens { return HeldTokens{} }},
				{"the other team's value in this team's slot", func(tokens HeldTokens) HeldTokens {
					var held HeldTokens
					held[c.team-1] = tokens[2-c.team]
					return held
				}},
			}
			for _, tt := range tests {
				t.Run(tt.name, func(t *testing.T) {
					f := humanFixture(t)
					if err := c.call(f.r, tt.held(f.tokens)); !errors.Is(err, ErrInvalidToken) {
						t.Errorf("error = %v, want %v", err, ErrInvalidToken)
					}
				})
			}
			t.Run("only its own team's token", func(t *testing.T) {
				f := humanFixture(t)
				if err := c.call(f.r, onlyTeam(f.tokens, c.team)); err != nil {
					t.Errorf("error = %v, want nil", err)
				}
			})
		})
	}
}

func TestRoom_EitherTeamOperationsRejectNoToken(t *testing.T) {
	calls := []struct {
		name string
		call func(r *Room, tokens HeldTokens) error
	}{
		{"Rematch", func(r *Room, tokens HeldTokens) error { _, err := r.Rematch(tokens); return err }},
		{"Delete", func(r *Room, tokens HeldTokens) error { return r.Delete(tokens) }},
		{"ConsumeCPUTurn", func(r *Room, tokens HeldTokens) error { _, err := r.ConsumeCPUTurn(tokens); return err }},
	}
	for _, c := range calls {
		t.Run(c.name, func(t *testing.T) {
			t.Run("started room", func(t *testing.T) {
				f := humanFixture(t)
				if err := c.call(f.r, HeldTokens{}); !errors.Is(err, ErrInvalidToken) {
					t.Errorf("error = %v, want %v", err, ErrInvalidToken)
				}
			})
			t.Run("only the team 2 token passes", func(t *testing.T) {
				f := humanFixture(t)
				if err := c.call(f.r, onlyTeam(f.tokens, 2)); errors.Is(err, ErrInvalidToken) {
					t.Errorf("error = %v", err)
				}
			})
		})
	}

	for _, name := range []string{"Rematch", "Delete"} {
		t.Run(name+" on a fresh room", func(t *testing.T) {
			f := newFixture()
			var err error
			if name == "Rematch" {
				_, err = f.r.Rematch(HeldTokens{})
			} else {
				err = f.r.Delete(HeldTokens{})
			}
			if !errors.Is(err, ErrInvalidToken) {
				t.Errorf("error = %v, want %v", err, ErrInvalidToken)
			}
		})
	}

	t.Run("a team operation on a fresh room answers match not found", func(t *testing.T) {
		f := newFixture()
		cmd := engine.NewMoveCommand(engine.NewUnitID(1, 0), engine.Coordinate{X: 4, Y: 7})
		if _, err := f.r.Submit(cmd, HeldTokens{}); !errors.Is(err, ErrMatchNotFound) {
			t.Errorf("error = %v, want %v", err, ErrMatchNotFound)
		}
	})
}
