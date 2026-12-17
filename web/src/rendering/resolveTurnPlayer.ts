import type Phaser from 'phaser';
import type { BombID, Coordinate, GameEvent, GameState, SoftBlockID, UnitID } from '../api/types';
import { BLAST_SPEED_MS_PER_TILE, BLAST_DURATION_MS, FIRE_DURATION_MS } from './constants';
import { cardinalDistance, reachTimeMs } from './reachTime';
import { drawGrowingBeam, drawFireShape, type CardinalDirection } from './blastEffects';
import { renderBombCountdownText } from './boardRenderer';

export interface BombGraphics {
  container: Phaser.GameObjects.Container;
  countdownText: Phaser.GameObjects.Text;
}

export interface ResolveTurnPlayerOptions {
  scene: Phaser.Scene;
  gameStateSnapshot: GameState;
  unitSpritesById: Map<UnitID, Phaser.GameObjects.Sprite>;
  bombGraphicsById: Map<BombID, BombGraphics>;
  softBlockSpritesById: Map<SoftBlockID, Phaser.GameObjects.Sprite>;
  onError: (message: string) => void;
}

export interface PlayResult {
  ok: boolean;
  done: Promise<void>;
}

function inBounds(snapshot: GameState, p: Coordinate): boolean {
  return snapshot.grid[p.y]?.[p.x] !== undefined;
}

function numberError(type: GameEvent['type'], field: string, value: number): string | null {
  return Number.isInteger(value) && value >= 0
    ? null
    : `${type} event has an invalid ${field} ${value}`;
}

function unknownIdError<Id extends number>(
  type: GameEvent['type'],
  field: string,
  known: { id: Id }[],
  id: Id
): string | null {
  return known.some(k => k.id === id) ? null : `${type} event references unknown ${field} ${id}`;
}

function positionError(
  snapshot: GameState,
  type: GameEvent['type'],
  field: string,
  p: Coordinate
): string | null {
  return inBounds(snapshot, p)
    ? null
    : `${type} event has an out-of-bounds ${field} (${p.x}, ${p.y})`;
}

type EventOf<T extends GameEvent['type']> = Extract<GameEvent, { type: T }>;

function validateEvent(event: GameEvent, snapshot: GameState): string | null {
  switch (event.type) {
    case 'bombCountdownUpdated':
      return countdownUpdateError(event, snapshot);
    case 'bombExploded':
      return explosionError(event, snapshot);
    case 'unitDamaged':
      return damageError(event, snapshot);
    case 'unitDied':
      return deathError(event, snapshot);
    case 'softBlockDestroyed':
      return softBlockError(event, snapshot);
    case 'matchEnded':
    case 'unitMoved':
    case 'unitPrayed':
    case 'bombPlaced':
      return null;
  }
}

function countdownUpdateError(
  { type, countdown, bombId }: EventOf<'bombCountdownUpdated'>,
  snapshot: GameState
): string | null {
  return (
    numberError(type, 'countdown', countdown) ??
    unknownIdError(type, 'bombId', snapshot.bombs, bombId)
  );
}

function explosionError(
  { type, position, affectedPositions }: EventOf<'bombExploded'>,
  snapshot: GameState
): string | null {
  return (
    positionError(snapshot, type, 'position', position) ??
    affectedPositions
      .map(p => positionError(snapshot, type, 'affected position', p))
      .find(error => error !== null) ??
    null
  );
}

function damageError(
  { type, newHp, unitId, position }: EventOf<'unitDamaged'>,
  snapshot: GameState
): string | null {
  return (
    numberError(type, 'newHp', newHp) ??
    unknownIdError(type, 'unitId', snapshot.units, unitId) ??
    positionError(snapshot, type, 'position', position)
  );
}

function deathError(
  { type, unitId, position }: EventOf<'unitDied'>,
  snapshot: GameState
): string | null {
  return (
    unknownIdError(type, 'unitId', snapshot.units, unitId) ??
    positionError(snapshot, type, 'position', position)
  );
}

function softBlockError(
  { type, softBlockId, position }: EventOf<'softBlockDestroyed'>,
  snapshot: GameState
): string | null {
  return (
    unknownIdError(type, 'softBlockId', snapshot.softBlocks, softBlockId) ??
    positionError(snapshot, type, 'position', position)
  );
}

function validate(events: GameEvent[], snapshot: GameState): string | null {
  for (const event of events) {
    const error = validateEvent(event, snapshot);
    if (typeof error === 'string') {
      return error;
    }
  }
  return null;
}

interface ExplodedInfo {
  bombId: BombID;
  position: Coordinate;
  affectedPositions: Coordinate[];
  offset: number;
}

function causerOffsetFor(position: Coordinate, exploded: ExplodedInfo[]): number {
  let best: number | undefined;
  for (const e of exploded) {
    if (e.affectedPositions.some(p => p.x === position.x && p.y === position.y)) {
      const candidate = e.offset + reachTimeMs(e.position, position);
      if (best === undefined || candidate < best) {
        best = candidate;
      }
    }
  }
  return best ?? 0;
}

function directionOf(bombPos: Coordinate, tile: Coordinate): CardinalDirection | null {
  if (tile.x === bombPos.x && tile.y < bombPos.y) {
    return 'N';
  }
  if (tile.x === bombPos.x && tile.y > bombPos.y) {
    return 'S';
  }
  if (tile.y === bombPos.y && tile.x > bombPos.x) {
    return 'E';
  }
  if (tile.y === bombPos.y && tile.x < bombPos.x) {
    return 'W';
  }
  return null;
}

function directionMaxDistances(
  bombPos: Coordinate,
  affectedPositions: Coordinate[]
): Map<CardinalDirection, number> {
  const byDirection = new Map<CardinalDirection, number>();
  for (const tile of affectedPositions) {
    const dir = directionOf(bombPos, tile);
    if (!dir) {
      continue;
    }
    const dist = cardinalDistance(bombPos, tile);
    byDirection.set(dir, Math.max(byDirection.get(dir) ?? 0, dist));
  }
  return byDirection;
}

function scheduleCountdowns(events: GameEvent[], deps: ResolveTurnPlayerOptions): void {
  for (const event of events) {
    if (event.type === 'bombCountdownUpdated') {
      const { bombId, countdown } = event;
      deps.scene.time.delayedCall(0, () => {
        const bg = deps.bombGraphicsById.get(bombId);
        if (bg) {
          renderBombCountdownText(bg.countdownText, countdown);
        }
      });
    }
  }
}

function causalExplosions(events: GameEvent[]): ExplodedInfo[] {
  const explodedList: ExplodedInfo[] = [];
  for (const event of events) {
    if (event.type !== 'bombExploded') {
      continue;
    }
    const { bombId, position, affectedPositions } = event;
    const offset = causerOffsetFor(position, explodedList);
    explodedList.push({ bombId, position, affectedPositions, offset });
  }
  return explodedList;
}

function scheduleExplosions(
  explodedList: ExplodedInfo[],
  deps: ResolveTurnPlayerOptions
): number[] {
  const endTimes: number[] = [];

  for (const info of explodedList) {
    const { bombId, position, affectedPositions, offset } = info;
    const byDirection = directionMaxDistances(position, affectedPositions);

    deps.scene.time.delayedCall(offset, () => {
      const bg = deps.bombGraphicsById.get(bombId);
      if (!bg) {
        console.warn(`bombExploded event references a bomb with no live graphics: ${bombId}`);
      }
      bg?.container.destroy();
      deps.bombGraphicsById.delete(bombId);

      for (const [dir, maxDist] of byDirection) {
        const durationMs = maxDist * BLAST_SPEED_MS_PER_TILE;
        const beam = drawGrowingBeam(deps.scene, {
          origin: position,
          direction: dir,
          maxDistTiles: maxDist,
          durationMs,
        });
        deps.scene.time.delayedCall(durationMs + BLAST_DURATION_MS, () => beam.destroy());
      }
    });

    for (const maxDist of byDirection.values()) {
      endTimes.push(offset + maxDist * BLAST_SPEED_MS_PER_TILE + BLAST_DURATION_MS);
    }
  }

  return endTimes;
}

function scheduleOccupantEffects(
  events: GameEvent[],
  explodedList: ExplodedInfo[],
  deps: ResolveTurnPlayerOptions
): number[] {
  const endTimes: number[] = [];
  const fireByUnitId = new Map<UnitID, Phaser.GameObjects.Text>();

  for (const event of events) {
    if (event.type === 'unitDamaged') {
      const { unitId, newHp, position } = event;
      const offset = causerOffsetFor(position, explodedList);
      deps.scene.time.delayedCall(offset, () => {
        const fire = drawFireShape(deps.scene, position);
        fireByUnitId.set(unitId, fire);
        if (newHp > 0) {
          deps.scene.time.delayedCall(FIRE_DURATION_MS, () => {
            fire.destroy();
            fireByUnitId.delete(unitId);
          });
        }
      });
      if (newHp > 0) {
        endTimes.push(offset + FIRE_DURATION_MS);
      }
    } else if (event.type === 'unitDied') {
      const { unitId, position } = event;
      const offset = causerOffsetFor(position, explodedList);
      deps.scene.time.delayedCall(offset + FIRE_DURATION_MS, () => {
        deps.unitSpritesById.get(unitId)?.destroy();
        deps.unitSpritesById.delete(unitId);
        fireByUnitId.get(unitId)?.destroy();
        fireByUnitId.delete(unitId);
      });
      endTimes.push(offset + FIRE_DURATION_MS);
    } else if (event.type === 'softBlockDestroyed') {
      const { softBlockId, position } = event;
      const offset = causerOffsetFor(position, explodedList);
      deps.scene.time.delayedCall(offset, () => {
        const fire = drawFireShape(deps.scene, position);
        deps.scene.time.delayedCall(FIRE_DURATION_MS, () => {
          fire.destroy();
          deps.softBlockSpritesById.get(softBlockId)?.destroy();
          deps.softBlockSpritesById.delete(softBlockId);
        });
      });
      endTimes.push(offset + FIRE_DURATION_MS);
    }
  }

  return endTimes;
}

export function playResolveTurnEvents(
  events: GameEvent[],
  deps: ResolveTurnPlayerOptions
): PlayResult {
  const validationError = validate(events, deps.gameStateSnapshot);
  if (validationError !== null) {
    deps.onError(validationError);
    return { ok: false, done: Promise.resolve() };
  }

  scheduleCountdowns(events, deps);
  const explodedList = causalExplosions(events);
  const explosionEndTimes = scheduleExplosions(explodedList, deps);
  const occupantEndTimes = scheduleOccupantEffects(events, explodedList, deps);

  const maxEndTime = Math.max(0, ...explosionEndTimes, ...occupantEndTimes);
  const done = new Promise<void>(resolve => {
    deps.scene.time.delayedCall(maxEndTime, resolve);
  });

  return { ok: true, done };
}
