package room

import (
	"bomb-srpg/engine"
	"log/slog"
	"sync"
	"testing"
)

func TestRoom_WriteMethodsHoldExclusiveLock(t *testing.T) {
	r := New("room", Deps{Logger: slog.New(slog.DiscardHandler), NewMatch: engine.InitGame})
	tokens, err := r.Start(humanTurnCfg())
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}

	stop := make(chan struct{})
	var readers sync.WaitGroup
	for range 3 {
		readers.Go(func() {
			for {
				select {
				case <-stop:
					return
				default:
					_, _ = r.State()
					_, _ = r.Config()
					_, _ = r.AllowedTiles(engine.NewUnitID(1, 0), engine.TurnCmdMove)
				}
			}
		})
	}

	const cycles = 300
	for range cycles {
		_, _ = r.Submit(humanMove, tokens)
		_ = r.Reset(tokens)
		_, _, _ = r.Resolve(tokens)
		_, _ = r.Surrender(1, tokens)
		_ = r.Delete(tokens)
		tokens, err = r.Start(humanTurnCfg())
		if err != nil {
			t.Fatalf("Start() error = %v", err)
		}
		tokens, err = r.Rematch(tokens)
		if err != nil {
			t.Fatalf("Rematch() error = %v", err)
		}
	}
	close(stop)
	readers.Wait()
}
