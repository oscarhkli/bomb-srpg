package cpu

import (
	"bomb-srpg/engine"
	"math"
)

type factorID int

const (
	factorAdvanceOpponentKingReachability factorID = iota
	factorAdvanceOpponentKingDistance
	factorKillOpponentKing
	factorKillAllyKing
	factorKillOpponents
	factorKillAllies
	factorThreatOpponentKing
	factorRiskAllyKing
	factorThreatOpponents
	factorRiskAllies
	factorSuicideAllyKing
	factorSuicideAllies
)

const (
	lastTurnBeforeOpponentActs = 0
	lastTurnBeforeAllyActs     = 1
)

type scoreFactorEntry struct {
	id     factorID
	factor scoreFactor
}

func scoreFactorsRegistry() []scoreFactorEntry {
	return []scoreFactorEntry{
		{factorAdvanceOpponentKingReachability, advanceOpponentKingReachability},
		{factorAdvanceOpponentKingDistance, advanceOpponentKingDistance},
		{factorKillOpponentKing, killOpponentKing},
		{factorKillAllyKing, killAllyKing},
		{factorKillOpponents, killOpponents},
		{factorKillAllies, killAllies},
		{factorThreatOpponentKing, threatOpponentKing},
		{factorRiskAllyKing, riskAllyKing},
		{factorThreatOpponents, threatOpponents},
		{factorRiskAllies, riskAllies},
		{factorSuicideAllyKing, suicideAllyKing},
		{factorSuicideAllies, suicideAllies},
	}
}

func defaultWeightProfile() map[factorID]int {
	return map[factorID]int{
		factorAdvanceOpponentKingReachability: 1,
		factorAdvanceOpponentKingDistance:     1,
		factorKillOpponentKing:                1,
		factorKillAllyKing:                    -1,
		factorKillOpponents:                   1,
		factorKillAllies:                      -1,
		factorThreatOpponentKing:              1,
		factorRiskAllyKing:                    -1,
		factorThreatOpponents:                 1,
		factorRiskAllies:                      -1,
		factorSuicideAllyKing:                 -1,
		factorSuicideAllies:                   -1,
	}
}

const (
	killKingScore              = 100000
	killUnitScore              = 10000
	predictedOpponentKingScore = 5000
	predictedOpponentScore     = 1000
	predictedAllyKingScore     = 3000
	predictedAllyScore         = 600
)

func distanceDeltaScore(before, after, val int) int {
	if before == after {
		return 0
	}
	if after == -1 {
		return -val
	}
	if before == -1 {
		return val
	}
	if before > after {
		return val
	}
	return -val
}

func advanceOpponentKingReachability(gs *engine.GameState, sc scoreContext, tr turnResult) int {
	if tr.destroyedSoftBlocks == 0 {
		return 0
	}
	actor := gs.Units[sc.actorID]
	if !actor.IsAlive() {
		return 0
	}
	king := gs.Units[sc.opponentKingID]
	if !king.IsAlive() {
		return 0
	}

	return distanceDeltaScore(tr.distToKingBefore, tr.distToKingAfter, maxForecastTurn-tr.turnsAhead)
}

const lastTurnMoveCounts = 0

func advanceOpponentKingDistance(gs *engine.GameState, sc scoreContext, tr turnResult) int {
	if tr.turnsAhead > lastTurnMoveCounts {
		return 0
	}
	actor := gs.Units[sc.actorID]
	if !actor.IsAlive() || actor.Position == sc.actorOrigin {
		return 0
	}
	king := gs.Units[sc.opponentKingID]
	if !king.IsAlive() {
		return 0
	}

	before := reachDistToUnit(gs, actor, sc.actorOrigin, king)
	after := reachDistToUnit(gs, actor, actor.Position, king)
	return distanceDeltaScore(before, after, maxForecastTurn-tr.turnsAhead)
}

func killOpponentKing(_ *engine.GameState, sc scoreContext, tr turnResult) int {
	if tr.turnsAhead > lastTurnBeforeOpponentActs {
		return 0
	}
	if _, ok := tr.diedUnits[sc.opponentKingID]; ok {
		return killKingScore
	}
	return 0
}

func killAllyKing(_ *engine.GameState, sc scoreContext, tr turnResult) int {
	if tr.turnsAhead > lastTurnBeforeAllyActs {
		return 0
	}
	if _, ok := tr.diedUnits[sc.allyKingID]; ok {
		return killKingScore
	}
	return 0
}

func killOpponents(_ *engine.GameState, _ scoreContext, tr turnResult) int {
	if tr.turnsAhead > lastTurnBeforeOpponentActs || tr.aliveOpponentsBefore == 0 {
		return 0
	}
	killed := tr.aliveOpponentsBefore - tr.aliveOpponentsAfter
	return killUnitScore * killed / tr.aliveOpponentsBefore
}

func killAllies(_ *engine.GameState, _ scoreContext, tr turnResult) int {
	if tr.turnsAhead > lastTurnBeforeAllyActs || tr.aliveAlliesBefore == 0 {
		return 0
	}
	killed := tr.aliveAlliesBefore - tr.aliveAlliesAfter
	return killUnitScore * killed / tr.aliveAlliesBefore
}

func suicideAllyKing(_ *engine.GameState, sc scoreContext, tr turnResult) int {
	if tr.turnsAhead <= lastTurnBeforeAllyActs {
		return 0
	}
	if _, ok := tr.alliesKilledByAllyBomb[sc.allyKingID]; ok {
		return killKingScore
	}
	return 0
}

func suicideAllies(_ *engine.GameState, sc scoreContext, tr turnResult) int {
	total := rosterSizeExcludingKing(sc.allyIDs, sc.allyKingID)
	if tr.turnsAhead <= lastTurnBeforeAllyActs || total == 0 {
		return 0
	}
	killed := 0
	for _, id := range sc.allyIDs {
		if id == sc.allyKingID {
			continue
		}
		if _, ok := tr.alliesKilledByAllyBomb[id]; ok {
			killed++
		}
	}
	return killUnitScore * killed / total
}

func escapable(gs *engine.GameState, unit *engine.Unit, affectedTiles map[engine.Coordinate]struct{}) bool {
	tiles, err := gs.FindAllowedTilesForCommand(unit.ID, engine.TurnCmdMove)
	if err != nil {
		return true
	}

	for tile := range tiles {
		if _, ok := affectedTiles[tile]; !ok {
			return true
		}
	}

	return false
}

// decayRatio: k > 0 gives a plateau-then-cliff curve.
func decayRatio(x, t int, k float64) float64 {
	if x >= t {
		return 0
	}
	kt := k * float64(t)
	return (math.Exp(kt) - math.Exp(k*float64(x))) / (math.Exp(kt) - 1)
}

const (
	riskFreeDist = 6
	kDistThreat  = 4.0 / riskFreeDist
	kDistRisk    = 1.0 / riskFreeDist
	riskFreeTurn = 5
	kTurn        = 1.0 / riskFreeTurn
)

// exposureIndex returns a unit's exposure to the nearest tile in affectedTiles, as a 0..1 ratio.
func exposureIndex(gs *engine.GameState, unitID engine.UnitID, affectedTiles map[engine.Coordinate]struct{}, tr turnResult, lastTurnBeforeVictimActs int, distSteepness float64) float64 {
	if len(affectedTiles) == 0 {
		return 0
	}

	unit := gs.Units[unitID]

	dist := nearestAffectedDist(gs, unit, affectedTiles)
	if dist == -1 {
		return 0
	}

	escapeRatio := 1.0
	if dist > 0 || (dist == 0 && escapable(gs, unit, affectedTiles)) {
		escapeRatio *= 0.5
	}

	distRisk := decayRatio(dist, riskFreeDist, distSteepness)
	turnRisk := decayRatio(max(tr.turnsAhead-lastTurnBeforeVictimActs, 0), riskFreeTurn, kTurn)

	return distRisk * turnRisk * escapeRatio
}

func threatOpponentKing(gs *engine.GameState, sc scoreContext, tr turnResult) int {
	return int(float64(predictedOpponentKingScore) * exposureIndex(gs, sc.opponentKingID, tr.affectedTiles, tr, lastTurnBeforeOpponentActs, kDistThreat))
}

// riskAllyKing scores only opponent-owned bombs: the ally team controls whether its units stay near its own.
func riskAllyKing(gs *engine.GameState, sc scoreContext, tr turnResult) int {
	return int(float64(predictedAllyKingScore) * exposureIndex(gs, sc.allyKingID, tr.opponentAffectedTiles, tr, lastTurnBeforeAllyActs, kDistRisk))
}

func rosterSizeExcludingKing(ids []engine.UnitID, kingID engine.UnitID) int {
	count := 0
	for _, id := range ids {
		if id != kingID {
			count++
		}
	}
	return count
}

func threatOpponents(gs *engine.GameState, sc scoreContext, tr turnResult) int {
	total := rosterSizeExcludingKing(sc.opponentIDs, sc.opponentKingID)
	if len(tr.affectedTiles) == 0 || total == 0 {
		return 0
	}

	sum := 0.0
	for _, unitID := range sc.opponentIDs {
		if unitID == sc.opponentKingID {
			continue
		}
		sum += exposureIndex(gs, unitID, tr.affectedTiles, tr, lastTurnBeforeOpponentActs, kDistThreat)
	}

	return int(float64(predictedOpponentScore) * sum / float64(total))
}

// riskAllies scores only opponent-owned bombs: the ally team controls whether its units stay near its own.
func riskAllies(gs *engine.GameState, sc scoreContext, tr turnResult) int {
	total := rosterSizeExcludingKing(sc.allyIDs, sc.allyKingID)
	if len(tr.opponentAffectedTiles) == 0 || total == 0 {
		return 0
	}

	sum := 0.0
	for _, unitID := range sc.allyIDs {
		if unitID == sc.allyKingID {
			continue
		}
		sum += exposureIndex(gs, unitID, tr.opponentAffectedTiles, tr, lastTurnBeforeAllyActs, kDistRisk)
	}

	return int(float64(predictedAllyScore) * sum / float64(total))
}
