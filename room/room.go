package room

import (
	"bomb-srpg/engine"
	cryptorand "crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"math/rand/v2"
	"slices"
	"sync"
	"time"
)

var (
	ErrMatchInProgress   = errors.New("match still in progress")
	ErrMatchExists       = errors.New("match already exists")
	ErrMatchNotFound     = errors.New("match not found")
	ErrInvalidConfig     = errors.New("invalid game config")
	ErrInvalidTurnCmd    = errors.New("invalid turn command")
	ErrInvalidToken      = errors.New("invalid player token")
	ErrCPUTurnInProgress = errors.New("cpu turn in progress")
)

type Deps struct {
	Logger   *slog.Logger
	Decide   func(*engine.GameState, *rand.Rand) ([]engine.TurnCommand, error)
	Spawn    func(func())
	NewMatch func(engine.GameCfg, rand.PCG) (*engine.Match, error)
	Now      func() time.Time
	NewSeed  func() uint64
}

type Room struct {
	mu           sync.RWMutex
	id           string
	match        *engine.Match
	cfg          *engine.GameCfg
	lastActivity time.Time
	cpu          cpuTurn
	cpuSeed      uint64
	tokens       HeldTokens
	log          *slog.Logger
	deps         Deps
}

func New(id string, deps Deps) *Room {
	if deps.Now == nil {
		deps.Now = time.Now
	}
	if deps.NewSeed == nil {
		deps.NewSeed = randomSeed
	}
	return &Room{
		id:           id,
		lastActivity: deps.Now(),
		log:          deps.Logger.With("roomID", id),
		deps:         deps,
	}
}

func randomHex(byteLength int) string {
	b := make([]byte, byteLength)
	_, _ = cryptorand.Read(b)
	return hex.EncodeToString(b)
}

const tokenBytes = 16

type HeldTokens [2]string

func generatePlayerTokens() HeldTokens {
	return HeldTokens{randomHex(tokenBytes), randomHex(tokenBytes)}
}

func matchToken(held, stored string) bool {
	return held != "" && subtle.ConstantTimeCompare([]byte(held), []byte(stored)) == 1
}

func (r *Room) validatePlayerTokenLocked(teamID engine.Team, held HeldTokens) error {
	idx := int(teamID - engine.Team1)
	if idx < 0 || idx >= len(r.tokens) {
		return ErrInvalidConfig
	}

	if !matchToken(held[idx], r.tokens[idx]) {
		return ErrInvalidToken
	}
	return nil
}

func (r *Room) rejectDuringCPUTurnLocked() error {
	if r.cpu.phase == TurnPhasePlanning {
		return ErrCPUTurnInProgress
	}
	return nil
}

func (r *Room) validateAnyMatchPlayerTokenLocked(held HeldTokens) error {
	for i := range r.tokens {
		if matchToken(held[i], r.tokens[i]) {
			return nil
		}
	}
	return ErrInvalidToken
}

func (r *Room) buildMatchLocked(cfg engine.GameCfg) (*engine.Match, error) {
	cfg.P1Slots = slices.Clone(cfg.P1Slots)
	cfg.P2Slots = slices.Clone(cfg.P2Slots)
	match, err := r.deps.NewMatch(cfg, *rand.NewPCG(r.deps.NewSeed(), r.deps.NewSeed()))
	if err != nil {
		r.log.Error("invalid game config", "gameCfg", cfg, "error", err)
		return nil, fmt.Errorf("%w: %w", ErrInvalidConfig, err)
	}
	return match.Clone(), nil
}

func (r *Room) setMatchLocked(match *engine.Match) {
	r.match = match
	r.cpu = cpuTurn{}
	if match == nil {
		return
	}
	r.cpuSeed = r.deps.NewSeed()
	if match.GameCfg.VsCPU {
		r.log.Info("CPU seed drawn", "cpuSeed", r.cpuSeed)
	}
}

func (r *Room) Start(cfg engine.GameCfg) (HeldTokens, error) {
	cfg.P1Slots = slices.Clone(cfg.P1Slots)
	cfg.P2Slots = slices.Clone(cfg.P2Slots)

	r.mu.Lock()
	defer r.mu.Unlock()

	if r.match != nil {
		r.log.Warn("match already exists")
		return HeldTokens{}, fmt.Errorf("%w: roomID=%s", ErrMatchExists, r.id)
	}

	match, err := r.buildMatchLocked(cfg)
	if err != nil {
		return HeldTokens{}, err
	}

	tokens := generatePlayerTokens()

	r.setMatchLocked(match)
	r.cfg = &cfg
	r.tokens = tokens
	r.lastActivity = r.deps.Now()

	return tokens, nil
}

func (r *Room) Rematch(held HeldTokens) (HeldTokens, error) {
	r.mu.Lock()
	defer r.mu.Unlock()

	if err := r.validateAnyMatchPlayerTokenLocked(held); err != nil {
		return HeldTokens{}, err
	}

	if r.cfg == nil {
		r.log.Warn("previous match not found")
		return HeldTokens{}, fmt.Errorf("%w: roomID=%s", ErrMatchNotFound, r.id)
	}

	match, err := r.buildMatchLocked(*r.cfg)
	if err != nil {
		return HeldTokens{}, err
	}

	r.setMatchLocked(match)
	r.lastActivity = r.deps.Now()

	return r.tokens, nil
}

func (r *Room) Delete(held HeldTokens) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if err := r.validateAnyMatchPlayerTokenLocked(held); err != nil {
		return err
	}

	if r.match == nil {
		r.log.Info("match not found, no-op")
		return nil
	}

	if r.match.WinnerTeamID == engine.NoWinner {
		r.log.Warn("match still in progress")
		return fmt.Errorf("%w: roomID=%s", ErrMatchInProgress, r.id)
	}

	r.setMatchLocked(nil)

	return nil
}

func (r *Room) matchNotFound() error {
	r.log.Warn("match not found")
	return fmt.Errorf("%w: roomID=%s", ErrMatchNotFound, r.id)
}

func (r *Room) read(f func(*engine.Match) error) error {
	r.mu.RLock()
	defer r.mu.RUnlock()

	if r.match == nil {
		return r.matchNotFound()
	}
	return f(r.match)
}

type cpuPolicy int

const (
	rejectInCPUTurn cpuPolicy = iota
	allowInCPUTurn
)

func activeTeam(match *engine.Match) engine.Team { return match.WorkingState.ActiveTeam }

func (r *Room) command(held HeldTokens, teamOf func(*engine.Match) engine.Team, policy cpuPolicy, f func(*engine.Match) error) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if r.match == nil {
		return r.matchNotFound()
	}
	if err := r.validatePlayerTokenLocked(teamOf(r.match), held); err != nil {
		return err
	}
	if policy == rejectInCPUTurn {
		if err := r.rejectDuringCPUTurnLocked(); err != nil {
			return err
		}
	}
	if err := f(r.match); err != nil {
		return err
	}
	r.lastActivity = r.deps.Now()
	return nil
}

// State returns a copy of the WorkingState, safe to marshal after the lock is released.
func (r *Room) State() (*engine.GameState, error) {
	var gs *engine.GameState
	err := r.read(func(match *engine.Match) error {
		gs = match.WorkingState.DeepCopy()
		return nil
	})
	return gs, err
}

func (r *Room) Config() (engine.GameCfg, error) {
	var cfg engine.GameCfg
	err := r.read(func(match *engine.Match) error {
		cfg = match.GameCfg
		cfg.P1Slots = slices.Clone(cfg.P1Slots)
		cfg.P2Slots = slices.Clone(cfg.P2Slots)
		return nil
	})
	return cfg, err
}

func (r *Room) AllowedTiles(unitID engine.UnitID, turnCmdType engine.TurnCmdType) ([]engine.Coordinate, error) {
	var tiles []engine.Coordinate
	err := r.read(func(match *engine.Match) error {
		allowedTiles, err := match.WorkingState.FindAllowedTilesForCommand(unitID, turnCmdType)
		if err != nil {
			return err
		}
		tiles = slices.Collect(maps.Keys(allowedTiles))
		return nil
	})
	return tiles, err
}

func (r *Room) Submit(cmd engine.TurnCommand, held HeldTokens) ([]engine.GameEvent, error) {
	teamID, _ := cmd.Actor().Decode()
	var gameEvents []engine.GameEvent
	err := r.command(held, func(*engine.Match) engine.Team { return teamID }, rejectInCPUTurn, func(match *engine.Match) error {
		events, err := match.ApplyTurnCommand(cmd)
		if err != nil {
			r.log.Error("invalid turn command", "turnCommand", cmd, "error", err)
			return fmt.Errorf("%w: %w", ErrInvalidTurnCmd, err)
		}
		gameEvents = events
		return nil
	})
	return gameEvents, err
}

func (r *Room) Reset(held HeldTokens) error {
	return r.command(held, activeTeam, rejectInCPUTurn, func(match *engine.Match) error {
		match.ResetTurn()
		return nil
	})
}

func (r *Room) Resolve(held HeldTokens) (plan, resolved []engine.GameEvent, err error) {
	err = r.command(held, activeTeam, rejectInCPUTurn, func(match *engine.Match) error {
		plan, resolved = match.ResolveTurn()
		return nil
	})
	return plan, resolved, err
}

func (r *Room) Surrender(teamID engine.Team, held HeldTokens) ([]engine.GameEvent, error) {
	if teamID != engine.Team1 && teamID != engine.Team2 {
		return nil, fmt.Errorf("%w: team must be 1 or 2", ErrInvalidConfig)
	}

	var gameEvents []engine.GameEvent
	err := r.command(held, func(*engine.Match) engine.Team { return teamID }, allowInCPUTurn, func(match *engine.Match) error {
		gameEvents = match.Surrender(teamID)
		return nil
	})
	return gameEvents, err
}

func (r *Room) Expired(now time.Time, idle time.Duration) bool {
	r.mu.RLock()
	defer r.mu.RUnlock()

	return now.Sub(r.lastActivity) > idle
}
