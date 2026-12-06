# Technical Design Specification

## 1. Architectural Principles

- **Authoritative Server / Zero Trust**: The backend (`engine`) acts as the single source of truth. Incoming user command payloads are treated as unverified requests. The engine recalculates all pathfinding and rules independently before mutating memory.
  - _Zero-Trust Parameters_: Property deductions—such as initial bomb countdowns based on terrain or player skills—are processed authoritatively on the server boundary. Client payloads cannot dictate property states.
- **State Sandboxing Pattern**: At the start of a turn, the engine clones the definitive `GameState` into a temporary `WorkingState` sandbox. All mid-turn actions (moving, placing bombs, picking up power-ups) alter this sandbox layer.
  - A `/reset` or `ResetTurn()` command discards the sandbox and re-clones the definitive checkpoint (`m.trueState`), wiping any uncommitted player actions.
  - A `/resolve` or `ResolveTurn()` command executes batch-resolution loops against the sandbox, advances the timeline, and permanently promotes the sandboxed state to the master history via a deep-copy clone.
- **Batch Resolution**: All damage calculations, terrain updates, bomb explosions, and chain reactions are deferred until a turn is committed. The resolution engine runs synchronously and `ResolveTurn()` returns two chronological event arrays to the client — `PlanGameEvents` and `ResolveTurnGameEvents`.
- **Synchronous Execution Bound**: Given the low-density metrics (16x16 maximum matrix, <= 10 active characters), all grid lookups, BFS pathfinding, and explosion cascade evaluations are run synchronously to avoid multi-threaded race conditions.

## 2. Spatial Mapping & State Model Definitions

- **Stage Dimensions**: Dynamic N x M grid layout (supporting ranges from 7x7 up to a maximum bound of 16x16).
- **Storage Type**: The board is a `Grid`, whose rows are dynamic Go slices of `Tile`, to support custom asymmetrical maps without recompiling code.
- **Coordinate Mapping**: Layout is indexed as `Grid[Y][X]`. The top-left corner of the map is designated as `(0,0)`.
- **Dynamic Boundary Rule**: Every check evaluates dynamically against active bounds: `0 <= X < len(grid[0])` and `0 <= Y < len(grid)`.
- **Memory Normalization**: The Board Matrix tracks tile references via minimal structural fields (`OccupantType`, `OccupantID`). The GameState Engine maintains the master map directory of active entities. Moving an object updates only the cell metadata, leaving base entity metrics untouched.

## 3. Strongly Typed Identity Contracts & Bitmask Configurations

- **Compile-Time Contract Safety**: To guarantee type safety and eliminate argument-swapping bugs, core entity lookups are wrapped in custom, power-of-2 byte-aligned semantic primitives.
- **UnitID (uint8)**: Split internally into two equal 4-bit nibbles via `(TeamID << 4) | PlayerIndex`. This accommodates up to 15 unique teams and 15 players per team, mapping perfectly onto a single hexadecimal byte for clear log readability (e.g., `0x23` means Team 2, Player 3).
- **BombID (uint32)**: Packed to represent absolute timeline metadata using clear byte boundaries: `(UnitID << 24) | (CurrentTurn << 16) | BombCounter`.
- **TurnBombCounter Invariant**: A state-bound tracking sequence index that advances on the active sandbox frame. Because it is bound directly to the sandbox container, it resets on a turn-reset request, preventing ID collisions or frontend asset desynchronization.
- **SystemUnitID Contract**: The identifier `UnitID(0)` (Team 0, Player 0) is explicitly reserved as the authoritative environmental actor. It is utilized to log and process automated environmental events, such as sudden-death hazards, without creating phantom player models.

## 4. Pathfinding, Trajectory Vectors & Collision Engine

- **Transient Snapshot Pattern**: Instead of heavy OOP decorator patterns or permanent state mutations, movement capabilities are passed into pathfinding as a short-lived, discardable `MovementRule` context instruction slip generated on the fly using active character statistics.
- **High-Performance Bitmask Matrix**: Entity pass-through permissions are packed into a highly optimized, 1-byte bitmask field (`PassPermissions`, a `PassFlag` uint8). This completely eliminates nested slice iteration loops inside the pathfinder, collapsing obstacle evaluation down to a bitwise operation.
- **Separation of Concerns (Reachability vs. Legality)**:
  - The pathfinder function (`FindReachableTiles`) has exactly one job: mapping spatial reachability and step distance tracking (`map[Coordinate]int`), treating the origin tile as step 0.
  - Target landing restrictions (e.g., landing on an item tile or targeting allies) are business rules evaluated independently by respective **Action Handlers** _after_ pathfinding returns.
- **Unified Impact Absorption Crucible**: Straight-line calculation rays (character walking, bomb explosions) and corner-wrapping paths (sanity check). An explicit impact flag (`StopOnObstacle`) forces the ray to register a valid hit on a solid obstacle (SoftBlock, Bomb, Item) but instantly terminates the vector to shield cells behind it.
- **Snapshot-Based Detonation**: All cascading bomb explosions within an intra-turn phase resolve at the exact same physical millisecond. To prevent ray-truncation anomalies, the engine queries a read-only 2D snapshot copy of the board captured at the start of the resolution pass (`cloneGridSnapshot()`). Destructible soft blocks flag their destruction inside delayed registries but remain solid, ray-blocking obstacles until the end of the pass to ensure perfect unit shielding.
- **Intra-Turn Damage Capping**: Units caught in overlapping blast patterns or multiple cascading explosions lose a flat maximum of exactly 1 HP, matching the low-density 1-HP character pacing rules. Damage calculations utilize a local boolean presence set to record injuries rather than an accumulator, preventing health overflow. Unit damage, soft wall dissolutions, and their tile clears execute as a simultaneous batch flush at the very end of the loop.

## 5. Online Multiplayer Synchronisation & State Machine Loops

- **Turn Secrecy Pattern**: Active turn planning is fully hidden from the opposing player to preserve the Turn Reset capability. Opponents see a passive waiting status during the planning phase.
- **Unified Event Broadcast**: Upon turn commitment, the backend generates an identical chronological Action Queue array and distributes it to both clients.
- **Frontend Queue Playback**: Clients process incoming batch payloads using scheduled timers (the CPU's planning events play one at a time), ensuring both players watch animations unfold with perfect deterministic lockstep alignment.
- **Engine-Driven Turn Start**: The engine begins every turn itself: turn 1 when the match is created, each later turn at the end of `ResolveTurn()`. Sudden-death bombs are placed at that moment and show up in `GET /match/state` as `turnStartEvents`, so the UI can render the state and animate the drops.
- **Turn Startup Sudden Death Checks**: The sudden-death rule runs when the engine begins a turn: from the turn after `GameCfg.MaxTurns` onward it injects the sudden-death bombs before any player can input commands, unless the match has ended. Setting `MaxTurns = 0` forces sudden death from turn 1. The bomb positions come from the random source passed to `InitGame`, which `Match` holds by value, so a clone never advances the original's sequence.
- **Decoupled Analytical Queries**: Victory evaluations (`evaluateVictoryConditions()`) are written as pure, read-only, stateless functions that return data structures without producing side effects. The top-level `ResolveTurn()` orchestrator handles updating properties and injecting the definitive termination token (`MatchEndedEvent`) into the public stream, allowing AI modules to securely query hypothetical sandboxes without corrupting telemetry arrays.
- **Stateless Lounge-to-Game Manager**: Session lifetimes are managed via a `server.ServerStateManager`. Each room starts in a "Lounge" state, dynamically allocates a match pointer (`engine.InitGame`) upon user action, and triggers a clean teardown (`room.Room`'s `match = nil`) upon match completion, returning to the Lounge.

## 6. Monolithic Architectural Separation & Presentation Boundaries

- **Data-Isolated Presentation Boundary**: Decouples rendering from the core transaction state machine. To enforce turn secrecy and prevent sandbox memory leaks across boundaries, UI layouts receive an isolated pointer to `engine.GameState` (`WorkingState`) instead of the parent `engine.Match` orchestrator.
- **Mapped Wire Types on the Web Boundary**: `server/http_handlers.go` maps engine values to the wire types generated from the OpenAPI spec (`server/api`), and the generated strict server writes them as JSON. The compiler checks each success response against the spec, and the engine's own types never reach the wire.
- **Flat Package Web Architecture**: The `/server` package holds the HTTP handlers, routing and middleware in one flat package. Each distinct concept gets its own small package beside it (`/engine`, `/room`, `/cpu`), and the OpenAPI spec and the API code generated from it live in `server/api`.
- **Pointer-Driven Memory Persistence (`*engine.Match`)**: HTTP handlers act on the match through `room.Room`, which holds a `*engine.Match` reference, so user actions mutate the match in place and no copy of the grid is made.
- **Service Entry Gate (`ApplyTurnCommand`)**: HTTP handlers build one of the sealed `TurnCommand` variants (`MoveCommand`, `PlaceBombCommand`, `PrayCommand`) and pass it to `ApplyTurnCommand`, so the engine works as a decoupled command processor. Events are sealed the same way (`GameEvent` has one struct per kind), and `gochecksumtype` fails any type switch that misses a variant.

## 7. Network Sync, Transaction Pipeline & Idempotency Invariants

- **Client-side selection state**: choosing a command and a target is UI state in the client. The Go engine computes the allowed tiles; the client fetches them when the player picks a command, and the open command panel holds them.
- **Atomic Command Transaction Execution**: Each action passes through a single atomic `POST /api/match-rooms/{roomID}/match/turn-commands` transaction. The backend parses the payload packet, pushes it into the master engine loop, applies verification rules, and returns the events it produced. Turn commitment (`/resolve`) returns the planning and resolution event arrays.
- **Retained Playback Logs**: The sequence remains preserved throughout the turn resolution pass to drive localized client actions (canvas animation frames and audio triggers). The array is wiped clean on the initialization boundary of a new turn sequence.
- **Idempotency and Self-Healing Synchronization**: Network drops and state desynchronizations drop down to zero-overhead overwriting loops. Because `GET /match/state` delivers the absolute state, the client handles that payload as immutable truth, instantly wiping and rewriting local memory allocations without complex rolling diff checks.

## 8. Phase 2 HTTP API Design (REST)

### 8.1 Architecture Boundary

```
Client (Phaser.js)                Server (net/http)           Engine (pure Go)
────────────────────────────────────────────────────────────────────────────
Controls flow                     Mediates                    Pure calc
Renders/animates                  Validates requests          Rules, math
User input                        Serializes JSON             No I/O
                                  Manages rooms/matches       No time
                                  Calls engine methods
```

### 8.2 Turn Lifecycle (Engine-Driven)

The engine begins turn 1 when the match is created and the next turn at the end of each resolve. Sudden-death bombs are placed then and appear in `GET /state` as `turnStartEvents`.

1. Creating the match begins turn 1; with `MaxTurns=0` its state already holds the hazard bombs
2. Planning changes only the sandbox; the hazards and `turnStartEvents` survive a reset
3. Resolving returns the events; the next turn has already begun
4. Loop: read state → planning → resolve → ...

Surrender: either team, any time.

### 8.3 Key Decisions

- **State exposure**: `WorkingState` only (sandbox), never `trueState`
- **Surrender**: Either team, validated as 1 or 2
- **Locking**: Per-room `sync.RWMutex` on each `room.Room`; the room table itself is a `sync.Map` (no global manager mutex)
- **Stale cleanup**: 60min timeout, 60min interval, `lastActivity` updated on match creation, rematch, accepted turn actions and CPU turn completion (not on reads)
- **CreateMatch**: Full GameCfg required (Phase 2); partial/join deferred to Phase 7
- **Player authorization with anonymous tokens**: Room IDs and UnitIDs are guessable. Without tokens, any client with a room ID can impersonate any player. The solution is per-team cryptographically random tokens generated for a new match and stored in its `room.Room`. Creating a match or a rematch sets them as the cookies `team1-token` and `team2-token` (`HttpOnly`, `SameSite=Strict`, session-scoped, `Path=/api/match-rooms/{roomID}`, so two rooms in two tabs keep separate cookies) and returns no token in the body, so page script never reads one. A rematch sets the same tokens. Deleting a match expires both cookies. The browser sends both cookies on every request in the room, so `room.HeldTokens` carries both and each operation checks the slot of the team it needs: `Submit` the team of the command's actor, `Surrender` the body's `teamId`, `Reset` and `Resolve` the active team; `Rematch`, `Delete` and `ConsumeCPUTurn` accept either team. An empty slot never authorizes. Tokens are validated in mutation endpoints via constant-time comparison (`crypto/subtle.ConstantTimeCompare`). No restriction to read-only endpoints at the moment, and a `GET` never changes state (`server/get_readonly_test.go`), because `http.CrossOriginProtection` lets `GET` through. A REST client keeps a cookie jar (`curl -c` and `-b`).
- **Cross-site writes**: `SameSite=Strict` treats another port or a sibling subdomain of the same host as the same site, so `http.CrossOriginProtection` wraps every route and answers 403 to a `POST` or `DELETE` whose `Sec-Fetch-Site` or `Origin` is not this server. A request with neither header (curl) passes.
- **Secure is a server setting**: the cookies are `Secure` unless `INSECURE_COOKIES` is `1` or `true`, because a reverse proxy that ends HTTPS hides the scheme from the Go server, and WebKit drops a `Secure` cookie on `http://localhost`. `make run-server` and the e2e server set it.
- **Security hardening (`server/middleware.go`)**: `SecurityHeaders` middleware sets baseline hardening headers on every response (`X-Content-Type-Options`, `X-Frame-Options`, HSTS, CSP, `Referrer-Policy`). `RecoverPanic` middleware turns a handler panic into a structured log entry and a clean 500 instead of a dropped connection. `AccessLog` writes one line per request, chained as `SecurityHeaders(AccessLog(RecoverPanic(protection.Handler(mux))))` so that a recovered panic is logged with its 500. Nothing between `AccessLog` and the mux (`CrossOriginProtection` included) may call `r.WithContext`, because the mux sets `r.Pattern` on the request it receives and a copy would leave the logged `pattern` empty. The line carries no headers, query string or client IP. Room IDs are generated via `crypto/rand` + hex encoding, not a predictable scheme.

## 9. Phase 3 Frontend Toolchain & Decisions

- **Build Tool**: Vite provides native ESM and instant hot-module reloading (HMR), eliminating webpack-style rebuild delays during development.
- **Language**: TypeScript (strict mode) mirrors Go's compile-time safety and catches index/type errors before browser execution.
- **Game Framework**: Phaser 4 (breaking changes from v3: renderer, filter system, tint mechanism).
- **Logical Resolution**: Canvas is `640x360` (16×9 aspect ratio).
- **Input Model**: Click-only interaction for Phase 3 (keyboard shortcuts deferred to the Phase 8 UI refinement pass).
- **Retro Art Strategy**: Units, Bombs, and SoftBlocks in `MatchScene` render as pixel-art `Sprite`s (`this.load.aseprite(...)`). Tiles render as a pixel-art Stage background `Image`, one per `StagePreset`, keyed off `gameCfg.stagePreset`. Explosions remain procedural: `Graphics` blast beams. `MatchSettingsScene`'s `UnitPage` reuses the same unit `Sprite`s.

## 10. VS CPU

- **VS-CPU Turn Handoff**: The CPU's turn runs in a goroutine kicked off by the first `POST /cpu-turn/consume` of the CPU's turn, buffering events on the `Room` (`room.Room`, under its lock) until the frontend polls them. The room starts the goroutine after releasing its lock. See [VS-CPU Turn Sequence](diagrams/vs-cpu-turn-sequence.md).
- **Boss Prologue over Full VS-COM**: the first CPU opponent is a single `RoleBoss` unit against a 5-unit human team. This is a narrower rules surface that ships single-player sooner and acs a future Tutorial/Story Mode.
- **CPU Decision Boundary**: `cpu.Decide()` is pure for a given state and random source, and plans for the active team; `room` alone makes the CPU team 2. `room.Room` is the sole caller (through `runCPUTurn`), passing it a copy of `WorkingState` and applying the returned commands to the real `WorkingState` via `ApplyTurnCommand` under the room mutex.
- **Propose-Then-Validate, Bounded Replan**: `cpu` never pre-validates a plan. `ApplyTurnCommand`'s legality checks are the sole authority, and a failed apply mid-plan triggers a re-`Decide()` for the remaining scope, bounded by `maxCPUReplanAttempts`, rather than being treated as a contract violation. A `Decide` error is logged and its commands are still applied.

## 11. CPU Decision Making

- **Utility AI + Greedy Allocation**: Each unit's candidate plans are scored independently by a weighted sum of `scoreFactor`s (utility AI); `Decide()` then greedily assigns the single best-scoring unit/plan pair per round, repeating against the mutated sandbox until every unit's best plan is to do nothing (at most `maxAttempts` rounds), rather than searching joint multi-unit plans.
- **Shared Bomb-or-Skill Slot**: Pray competes with a bomb for the unit's one slot and is scored by the same factors, with no Pray-specific factor.
- **Forecast-by-Replay Scoring**: A candidate isn't scored off the immediate post-move state. `evaluate()` applies it to a scratch sandbox, then replays `ResolveBombExplosionAndDamage()` forward for `maxForecastTurn` turns, accumulating weighted factor output each turn. This lets delayed-fuse bomb outcomes score correctly instead of only what's true the instant the plan is applied. The scratch copy caps every bomb countdown at `maxForecastTurn`, so a bomb delayed past the horizon never looks removed.
- **Self-Destruction Veto via Suicide Attribution**: `evaluate()` tags an ally death as a suicide when the death tile falls inside that turn's ally-owned blast set (`allyAffectedTiles`), letting `suicideAllyKing`/`suicideAllies` factors carry a steep negative weight independent of the general `killAllies` factor.

## Gameplay

### UX Lifecycle and Screen States

The game flow operates through a decoupled presentation layer managed entirely on the frontend via Phaser.js. The interface transitions through three distinct layout states:

1. **The Title Screen (Front Page)**
   - Displays game title logo (`Bomb Tactics`) and primary navigation routes.
   - User choices: `Battle Mode` (Local vs. Human), `Online Mode` (Phase 7), `Story Mode` (VS CPU prologue).

2. **The Match Lounge (Setup Screen)**
   - Triggered by selecting `Battle Mode`.
   - Provides interface controllers to adjust configuration parameters before a game starts:
     - Map presets (Stages)
     - Max Turn limitations
     - Character Archetype choices for 2 Teams, etc.
   - Action Button: Clicking `[Start Game]` validates choices, bundles the parameters into a `GameCfg` JSON structure, and sends a `POST /api/match-rooms` request to create a room, followed by `POST /api/match-rooms/{roomId}/match` to create the match within it.

3. **The Active Gameplay Canvas**
   - Phaser.js captures the initialized `WorkingState` JSON reply from the server and instantly renders the 2D grid matrix world.
   - The user conducts their gameplay rounds step-by-step until an engine victory or surrender condition updates `WinnerTeamID != 0`.
   - Upon match resolution, the UI resets and routes the player cleanly back to the Match Lounge configuration state (VS CPU returns to the Title Screen; a rematch is also offered).

### In-Turn Action Economy Rules

To preserve strategic depth and prevent infinite execution exploits within a single sandbox turn planning cycle, each individual `Unit` is strictly bounded by a rigid action economy:

- **The Rule of 1-Move & 1-Bomb-or-Skill**: Within a single turn loop, all alive character units are permitted to execute a maximum of **one move action** and **one of a bomb placement or a skill** each.
- **Order Independent**: The execution sequence is completely flexible. A unit may choose to:
  - Move first, then drop a bomb or use a skill.
  - Drop a bomb or use a skill first, then move away.
  - Execute _only_ a move action or _only_ a bomb or skill action.
  - Do nothing.
- **Sandbox Verification**: These status restrictions operate entirely within the engine's `WorkingState` scratchpad.
  - Executing a `/reset` system command completely restores a unit's action availability flags.
  - Transitioning via an authoritative `/resolve` command completely flushes and refreshes these action limits back to zero when the engine begins the next round.
