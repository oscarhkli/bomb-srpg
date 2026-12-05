package engine

const (
	SystemUnitID UnitID = 0

	UnitLocalShift = 0
	UnitTeamShift  = 4

	UnitLocalMask = 0x0F
	UnitTeamMask  = 0x0F

	BombCounterShift = 0
	BombTurnShift    = 16
	BombUnitIDShift  = 24

	BombCounterMask uint32 = 0xFFFF
	BombTurnMask    uint32 = 0xFF
	BombUnitIDMask  uint32 = 0xFF
)

func NewUnitID(teamID Team, counter int) UnitID {
	return UnitID(teamID&UnitTeamMask)<<UnitTeamShift | UnitID(counter&UnitLocalMask)<<UnitLocalShift
}

func (id UnitID) Decode() (teamID Team, index int) {
	teamID = Team(id >> UnitTeamShift & UnitTeamMask)
	index = int(id >> UnitLocalShift & UnitLocalMask)
	return
}

func NewBombID(turn int, counter int, unitID UnitID) BombID {
	return BombID(
		(uint32(unitID) << BombUnitIDShift) |
			(uint32(turn&int(BombTurnMask)) << BombTurnShift) |
			(uint32(counter&int(BombCounterMask)) << BombCounterShift),
	)
}

func (id BombID) Decode() (turn int, counter int, ownerID UnitID) {
	ownerID = UnitID((uint32(id) >> BombUnitIDShift) & BombUnitIDMask)
	turn = int((uint32(id) >> BombTurnShift) & BombTurnMask)
	counter = int((uint32(id) >> BombCounterShift) & BombCounterMask)
	return turn, counter, ownerID
}
