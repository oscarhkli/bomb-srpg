package server

import (
	"bomb-srpg/cpu"
	"bomb-srpg/engine"
	"bomb-srpg/room"
	"bomb-srpg/server/api"
	"context"
	cryptorand "crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"sync"
	"time"
)

const CleanupInterval = 60 * time.Minute

var errRoomNotFound = errors.New("room not found")

func mapError(err error) (int, api.ErrorCode, string) {
	mappings := []struct {
		target error
		status int
		code   api.ErrorCode
	}{
		{engine.ErrInvalidStagePreset, http.StatusBadRequest, api.InvalidStagePreset},
		{engine.ErrInvalidTeamSize, http.StatusBadRequest, api.InvalidTeamSize},
		{engine.ErrMissingKing, http.StatusBadRequest, api.MissingKing},
		{engine.ErrInvalidStageLayout, http.StatusBadRequest, api.InvalidStageLayout},
		{engine.ErrInvalidTerrain, http.StatusBadRequest, api.InvalidTerrain},
		{engine.ErrUnknownArchetype, http.StatusBadRequest, api.UnknownArchetype},
		{engine.ErrUnitNotFound, http.StatusConflict, api.UnitNotFound},
		{engine.ErrUnitDead, http.StatusConflict, api.UnitDead},
		{engine.ErrNotActiveTeam, http.StatusConflict, api.NotActiveTeam},
		{engine.ErrAlreadyMoved, http.StatusConflict, api.AlreadyMoved},
		{engine.ErrAlreadyUsedSkill, http.StatusConflict, api.AlreadyUsedSkill},
		{engine.ErrOutOfMoveRange, http.StatusConflict, api.OutOfMoveRange},
		{engine.ErrOutOfBombRange, http.StatusConflict, api.OutOfBombRange},
		{engine.ErrCellOccupied, http.StatusConflict, api.CellOccupied},
		{engine.ErrOutOfBombs, http.StatusConflict, api.OutOfBombs},
		{engine.ErrUnsupportedCommand, http.StatusConflict, api.UnsupportedCommand},
		{engine.ErrInvalidLanding, http.StatusConflict, api.InvalidLanding},
		{engine.ErrDesynced, http.StatusConflict, api.Desynced},
		{engine.ErrOutOfBounds, http.StatusConflict, api.OutOfBounds},
		{errRoomNotFound, http.StatusNotFound, api.RoomNotFound},
		{room.ErrMatchNotFound, http.StatusNotFound, api.MatchNotFound},
		{room.ErrMatchExists, http.StatusConflict, api.MatchExists},
		{room.ErrMatchInProgress, http.StatusConflict, api.MatchInProgress},
		{room.ErrCPUTurnInProgress, http.StatusConflict, api.CPUTurnInProgress},
		{room.ErrInvalidConfig, http.StatusBadRequest, api.InvalidConfig},
		{room.ErrInvalidTurnCmd, http.StatusConflict, api.InvalidTurnCommand},
		{room.ErrInvalidToken, http.StatusUnauthorized, api.InvalidToken},
	}
	for _, m := range mappings {
		if errors.Is(err, m.target) {
			return m.status, m.code, err.Error()
		}
	}
	return http.StatusInternalServerError, api.Internal, "internal error"
}

type roomRegistry struct {
	byID sync.Map
}

func (r *roomRegistry) Load(id string) (*room.Room, bool) {
	val, ok := r.byID.Load(id)
	if !ok {
		return nil, false
	}
	rm, ok := val.(*room.Room)
	return rm, ok
}

func (r *roomRegistry) Store(id string, rm *room.Room) { r.byID.Store(id, rm) }

func (r *roomRegistry) LoadOrStore(id string, rm *room.Room) (loaded bool) {
	_, loaded = r.byID.LoadOrStore(id, rm)
	return loaded
}

func (r *roomRegistry) Delete(id string) { r.byID.Delete(id) }

func (r *roomRegistry) Range(f func(id string, rm *room.Room) bool) {
	r.byID.Range(func(key, val any) bool {
		id, _ := key.(string)
		rm, ok := val.(*room.Room)
		if !ok {
			return true
		}
		return f(id, rm)
	})
}

type ServerStateManager struct {
	rooms          roomRegistry
	generateRoomID func(int) (string, error)
	decide         func(*engine.GameState, *rand.Rand) ([]engine.TurnCommand, error)
	spawn          func(func())
	newMatch       func(engine.GameCfg, rand.PCG) (*engine.Match, error)
	Logger         *slog.Logger
}

type Option func(*ServerStateManager)

func WithLogger(logger *slog.Logger) Option {
	return func(s *ServerStateManager) {
		s.Logger = logger
	}
}

func WithDecider(decide func(*engine.GameState, *rand.Rand) ([]engine.TurnCommand, error)) Option {
	return func(s *ServerStateManager) {
		s.decide = decide
	}
}

func WithSpawner(spawn func(func())) Option {
	return func(s *ServerStateManager) {
		s.spawn = spawn
	}
}

func WithMatchFactory(newMatch func(engine.GameCfg, rand.PCG) (*engine.Match, error)) Option {
	return func(s *ServerStateManager) {
		s.newMatch = newMatch
	}
}

func WithRoomIDGenerator(generate func(int) (string, error)) Option {
	return func(s *ServerStateManager) {
		s.generateRoomID = generate
	}
}

func NewServerStateManager(opts ...Option) *ServerStateManager {
	manager := &ServerStateManager{
		generateRoomID: randomHex,
		decide:         cpu.Decide,
		spawn:          func(f func()) { go f() },
		newMatch:       engine.InitGame,
		Logger:         slog.Default(),
	}
	for _, opt := range opts {
		opt(manager)
	}

	return manager
}

const roomIDBytes = 5

func (s *ServerStateManager) createMatchRoom() (string, error) {
	maxRetry := 5

	for range maxRetry {
		id, err := s.generateRoomID(roomIDBytes)
		if err != nil {
			s.Logger.Warn("failed to generate room ID", "error", err)
			return "", fmt.Errorf("failed to generate room ID: %w", err)
		}
		rm := room.New(id, room.Deps{
			Logger:   s.Logger,
			Decide:   s.decide,
			Spawn:    s.spawn,
			NewMatch: s.newMatch,
		})
		if !s.rooms.LoadOrStore(id, rm) {
			return id, nil
		}
	}

	s.Logger.Warn("failed to generate room ID", "retries", maxRetry)
	return "", fmt.Errorf("room unavailable: failed to generate a MatchRoom ID after %d times of retry", maxRetry)
}

func (s *ServerStateManager) Room(roomID string) (*room.Room, error) {
	rm, ok := s.rooms.Load(roomID)
	if !ok {
		s.Logger.Warn("match room not found", "roomID", roomID)
		return nil, fmt.Errorf("%w: roomID=%s", errRoomNotFound, roomID)
	}
	return rm, nil
}

func randomHex(byteLength int) (string, error) {
	b := make([]byte, byteLength)
	if _, err := cryptorand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func (s *ServerStateManager) RunCleanupLoop(ctx context.Context, interval time.Duration, now func() time.Time) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.cleanupInactiveRooms(now())
		}
	}
}

const roomInactivityTimeout = 60 * time.Minute

func (s *ServerStateManager) cleanupInactiveRooms(now time.Time) {
	s.rooms.Range(func(id string, rm *room.Room) bool {
		if rm.Expired(now, roomInactivityTimeout) {
			s.rooms.Delete(id)
			s.Logger.Info("removed room", "roomID", id, "inactive", true)
		}
		return true
	})
}
