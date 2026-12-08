import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame, playerMove, passTurn, runEnemyTurn, planEnemyMoves, enemyPhase, legalPlayerMoves, currentPlayer,
} from '../js/engine.js';

function emptyGame(pieces) {
  const g = newGame(1);
  g.pieces = pieces.map((p, i) => ({ id: i + 1, ...p }));
  g.nextId = pieces.length + 1;
  return g;
}

test('starting position and turn order', () => {
  const g = newGame(42);
  const colored = g.pieces.filter((p) => !['white', 'black'].includes(p.side));
  assert.equal(colored.length, 4);
  assert.equal(g.pieces.filter((p) => p.side === 'white' && p.x === 0).length, 2);
  assert.equal(g.pieces.filter((p) => p.side === 'black' && p.x === 7).length, 2);
  const order = [];
  for (let i = 0; i < 4; i++) { order.push(currentPlayer(g)); passTurn(g, true); }
  assert.deepEqual(order, ['green', 'yellow', 'blue', 'red']);
  assert.equal(g.awaitingEnemy, true);
  runEnemyTurn(g);
  assert.equal(g.round, 2);
  assert.equal(currentPlayer(g), 'green');
});

test('white pawn moves right, black pawn moves left', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 4, y: 7 },
    { side: 'white', type: 'P', x: 0, y: 0 },
    { side: 'black', type: 'P', x: 7, y: 0 },
  ]);
  g.awaitingEnemy = true; runEnemyTurn(g);
  assert.ok(g.pieces.some((p) => p.side === 'white' && p.x === 1 && p.y === 0));
  assert.ok(g.pieces.some((p) => p.side === 'black' && p.x === 6 && p.y === 0));
});

test('enemies capture each other greedily, highest value first', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'N', x: 3, y: 3 },
    { side: 'black', type: 'P', x: 4, y: 5 },
    { side: 'black', type: 'R', x: 5, y: 4 },
  ]);
  const plan = planEnemyMoves(g).find((m) => m.piece.side === 'white');
  assert.equal(plan.capture.type, 'R');
});

test('enemies skip protected colored pieces but take unprotected ones', () => {
  // White pawn on c3 attacks d4 (green knight) and d2 (yellow bishop).
  const pieces = [
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 2, y: 2 },
    { side: 'green', type: 'N', x: 3, y: 3 },
    { side: 'yellow', type: 'B', x: 3, y: 1 },
    { side: 'blue', type: 'R', x: 0, y: 3 }, // rook on a4 defends d4, not d2
  ];
  const plan = planEnemyMoves(emptyGame(pieces)).find((m) => m.piece.side === 'white');
  assert.equal(plan.capture.type, 'B');
});

test('capturing the red king ends the game', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 3, y: 3 },
    { side: 'white', type: 'P', x: 2, y: 2 },
  ]);
  g.awaitingEnemy = true; runEnemyTurn(g);
  assert.equal(g.over, true);
});

test('two enemies chasing one target: cheaper attacker takes it, other stays', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 2, y: 2 },
    { side: 'white', type: 'R', x: 3, y: 0 },
    { side: 'black', type: 'N', x: 3, y: 3 },
  ]);
  enemyPhase(g);
  const pawn = g.pieces.find((p) => p.type === 'P');
  const rook = g.pieces.find((p) => p.type === 'R');
  assert.deepEqual([pawn.x, pawn.y], [3, 3]);
  assert.deepEqual([rook.x, rook.y], [3, 0]);
});

test('pawn chains advance together', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 1, y: 0 },
    { side: 'white', type: 'P', x: 0, y: 0 },
  ]);
  enemyPhase(g);
  assert.deepEqual(g.pieces.filter((p) => p.side === 'white').map((p) => p.x).sort(), [1, 2]);
});

test('player can capture enemies, not teammates', () => {
  const g = emptyGame([
    { side: 'green', type: 'N', x: 3, y: 4 },
    { side: 'yellow', type: 'B', x: 4, y: 2 },
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 2, y: 2 },
  ]);
  const moves = legalPlayerMoves(g);
  assert.ok(!moves.some((m) => m.x === 4 && m.y === 2));
  assert.ok(playerMove(g, 2, 2));
  assert.equal(g.captures.points, 1);
});

test('same seed gives the same game', () => {
  const run = () => {
    const g = newGame(7);
    for (let i = 0; i < 40 && !g.over; i++) { passTurn(g, true); if (g.awaitingEnemy) runEnemyTurn(g); }
    return JSON.stringify(g.pieces);
  };
  assert.equal(run(), run());
});
