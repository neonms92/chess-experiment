import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  newGame, playerMove, passTurn, runEnemyTurn, planArmyMoves, enemyPhase, legalPlayerMoves, currentPlayer,
  previewEnemyMoves, defenseLinks, coloredThreats,
} from '../js/engine.js';

const planFor = (g, army) => planArmyMoves(g, army).plans;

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
  assert.deepEqual(order, ['red', 'blue', 'yellow', 'green']);
  assert.equal(g.awaitingEnemy, true);
  runEnemyTurn(g);
  assert.equal(g.round, 2);
  assert.equal(currentPlayer(g), 'red');
});

test('white pawn moves right, black pawn moves left, two squares on their first move', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 4, y: 7 },
    { side: 'white', type: 'P', x: 0, y: 0 },
    { side: 'black', type: 'P', x: 7, y: 0 },
  ]);
  g.awaitingEnemy = true; runEnemyTurn(g);
  const white = g.pieces.find((p) => p.id === 2), black = g.pieces.find((p) => p.id === 3);
  assert.deepEqual([white.x, white.y], [2, 0]);
  assert.deepEqual([black.x, black.y], [5, 0]);
  enemyPhase(g); // second move: one square
  assert.deepEqual([white.x, black.x], [3, 4]);
});

test('colored pawn can step two squares on its first move only', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'green', type: 'P', x: 3, y: 0 },
  ]);
  g.turnIdx = 3;
  assert.deepEqual(legalPlayerMoves(g).map((m) => m.y).sort(), [1, 2]);
  assert.ok(playerMove(g, 3, 2));
  g.awaitingEnemy = false; g.turnIdx = 3;
  assert.deepEqual(legalPlayerMoves(g).map((m) => m.y), [3]);
});

test('enemies always move when they have a legal move', () => {
  // A rook already next to the only colored piece has no "improving" move, but must still move.
  const g = emptyGame([
    { side: 'red', type: 'K', x: 0, y: 7 },
    { side: 'blue', type: 'R', x: 1, y: 6 },  // guards a7? rook b7 guards a7 and b8
    { side: 'black', type: 'R', x: 7, y: 6 },
  ]);
  enemyPhase(g);
  const r = g.pieces.find((p) => p.side === 'black');
  assert.notDeepEqual([r.x, r.y], [7, 6]);
});

test('red king and blue rook can trade places once per game', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 4, y: 3 },
    { side: 'blue', type: 'R', x: 0, y: 0 },
    { side: 'white', type: 'P', x: 0, y: 7 },
  ]);
  g.turnIdx = 0;
  const sw = legalPlayerMoves(g).find((m) => m.swap);
  assert.deepEqual([sw.x, sw.y], [0, 0]);
  assert.ok(playerMove(g, 0, 0));
  const k = g.pieces.find((p) => p.side === 'red'), r = g.pieces.find((p) => p.side === 'blue');
  assert.deepEqual([k.x, k.y, r.x, r.y], [0, 0, 4, 3]);
  assert.equal(g.swapUsed, true);
  g.awaitingEnemy = false; g.turnIdx = 0;
  assert.ok(!legalPlayerMoves(g).some((m) => m.swap));
});

test('enemies capture each other greedily, highest value first', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'N', x: 3, y: 3 },
    { side: 'black', type: 'P', x: 4, y: 5 },
    { side: 'black', type: 'R', x: 5, y: 4 },
  ]);
  const plan = planFor(g, 'white')[0];
  assert.equal(plan.capture.type, 'R');
});

test('non-pawn enemies skip protected colored pieces but take unprotected ones', () => {
  // White knight on b3 attacks d4 (green knight) and d2 (yellow bishop).
  const pieces = [
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'N', x: 1, y: 2 },
    { side: 'green', type: 'N', x: 3, y: 3 },
    { side: 'yellow', type: 'B', x: 3, y: 1 },
    { side: 'blue', type: 'R', x: 0, y: 3 }, // rook on a4 defends d4, not d2
  ];
  const g = emptyGame(pieces);
  assert.equal(planFor(g, 'white')[0].capture.type, 'B');
});

test('a defense point each time an enemy wishes it could take a defended piece', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 0, y: 6 },
    { side: 'black', type: 'R', x: 7, y: 1 }, // h2 eyes green on c2
    { side: 'green', type: 'N', x: 2, y: 1 },
    { side: 'blue', type: 'R', x: 2, y: 7 },  // c8 defends c2 down the file
    { side: 'white', type: 'P', x: 4, y: 0 }, // e1: worth less than the knight, so the rook still wishes
  ]);
  assert.deepEqual(defenseLinks(g).map((l) => [l.defender.side, l.target.side]), [['blue', 'green']]);
  enemyPhase(g);
  assert.ok(g.pieces.some((p) => p.side === 'green'));
  assert.equal(g.stats.blue.defends, 1);
});

test('no defense point when the enemy prefers another capture anyway', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 0, y: 6 },
    { side: 'black', type: 'R', x: 7, y: 1 },
    { side: 'green', type: 'N', x: 2, y: 1 },
    { side: 'blue', type: 'R', x: 2, y: 7 },
    { side: 'white', type: 'Q', x: 7, y: 0 }, // h1: the rook would rather take the queen
  ]);
  enemyPhase(g);
  assert.equal(g.stats.blue.defends, 0);
});

test('pawns take protected pieces', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 2, y: 2 },
    { side: 'green', type: 'N', x: 3, y: 3 },
    { side: 'blue', type: 'R', x: 0, y: 3 },
  ]);
  assert.equal(planFor(g, 'white')[0].capture.side, 'green');
});

test('white moves before black, and black plans against the new board', () => {
  // White pawn b2 takes black knight c3 before the knight can move.
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 1, y: 1 },
    { side: 'black', type: 'N', x: 2, y: 2 },
  ]);
  enemyPhase(g);
  assert.deepEqual(g.pieces.filter((p) => p.side !== 'red').map((p) => [p.side, p.x, p.y]), [['white', 2, 2]]);
});

test('captured players drop a pawn back in on their next turn and promote on rank 8', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'green', type: 'N', x: 3, y: 3 },
    { side: 'white', type: 'P', x: 2, y: 2 },
    { side: 'white', type: 'P', x: 0, y: 0 }, // a1 is taken, so green can't drop there
  ]);
  g.awaitingEnemy = true; runEnemyTurn(g);
  assert.equal(g.stats.green.lost, 1);
  assert.ok(!g.pieces.some((p) => p.side === 'green'));
  passTurn(g, true); // red
  assert.equal(currentPlayer(g), 'green');
  const drops = legalPlayerMoves(g);
  assert.ok(drops.every((m) => m.drop && m.y === 0));
  assert.ok(!drops.some((m) => m.x === 0) || !g.pieces.some((p) => p.x === 0 && p.y === 0));
  assert.ok(playerMove(g, 5, 0));
  const pawn = g.pieces.find((p) => p.side === 'green');
  assert.deepEqual([pawn.type, pawn.x, pawn.y], ['P', 5, 0]);
  pawn.y = 6; g.awaitingEnemy = false; g.turnIdx = 3;
  assert.ok(playerMove(g, 5, 7));
  assert.equal(pawn.type, 'N');
});

test('a player capturing an army king takes the whole army', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 4, y: 4 },
    { side: 'black', type: 'K', x: 5, y: 5 },
    { side: 'black', type: 'Q', x: 7, y: 0 },
    { side: 'black', type: 'P', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 0, y: 0 },
  ]);
  g.turnIdx = 0;
  assert.ok(playerMove(g, 5, 5));
  assert.equal(g.pieces.filter((p) => p.side === 'black').length, 0);
  assert.equal(g.stats.red.captures, 3);
  assert.ok(g.pieces.some((p) => p.side === 'white'));
});

test('intent preview never sends two pieces to one square', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'N', x: 1, y: 2 },
    { side: 'white', type: 'N', x: 1, y: 4 },
    { side: 'green', type: 'N', x: 4, y: 3 },
  ]);
  const moves = previewEnemyMoves(g);
  const dests = moves.map((m) => m.to.x + ',' + m.to.y);
  assert.equal(new Set(dests).size, dests.length);
});

test('capturing the red king ends the game', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 3, y: 3 },
    { side: 'white', type: 'P', x: 2, y: 2 },
  ]);
  g.awaitingEnemy = true; runEnemyTurn(g);
  assert.equal(g.over, true);
});

test('two enemies chasing one target: cheaper attacker takes it, the other moves elsewhere', () => {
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
  assert.notDeepEqual([rook.x, rook.y], [3, 3]);
  assert.notDeepEqual([rook.x, rook.y], [3, 0]);
});

test('pawn chains advance together', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'white', type: 'P', x: 1, y: 0, moved: true },
    { side: 'white', type: 'P', x: 0, y: 0, moved: true },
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
  g.turnIdx = 3; // green
  const moves = legalPlayerMoves(g);
  assert.ok(!moves.some((m) => m.x === 4 && m.y === 2));
  assert.ok(playerMove(g, 2, 2));
  assert.equal(g.stats.green.points, 1);
});

test('same seed gives the same game', () => {
  const run = () => {
    const g = newGame(7);
    for (let i = 0; i < 40 && !g.over; i++) { passTurn(g, true); if (g.awaitingEnemy) runEnemyTurn(g); }
    return JSON.stringify(g.pieces);
  };
  assert.equal(run(), run());
});

test('threat markers: danger vs. guarded, and check on the red king', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 3, y: 3 },
    { side: 'white', type: 'N', x: 1, y: 2 }, // attacks d4 (king) and d2
    { side: 'green', type: 'N', x: 3, y: 1 },
    { side: 'blue', type: 'R', x: 3, y: 7 },  // guards the king down the d-file
  ]);
  const th = coloredThreats(g);
  const king = th.get(1), knight = th.get(3);
  assert.equal(king.danger, false);
  assert.equal(knight.danger, true); // d2 knight: attacked, nobody guards it
});

test('capturing a queen makes a player a queen for two turns', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 7, y: 7 },
    { side: 'blue', type: 'R', x: 0, y: 0 },
    { side: 'white', type: 'Q', x: 0, y: 3 },
    { side: 'white', type: 'Q', x: 2, y: 5 },
  ]);
  const blue = g.pieces.find((p) => p.side === 'blue');
  g.turnIdx = 1;
  assert.ok(playerMove(g, 0, 3)); // takes a queen
  assert.deepEqual([blue.type, blue.queenTurns], ['Q', 2]);
  g.awaitingEnemy = false; g.turnIdx = 1;
  assert.ok(playerMove(g, 1, 4)); // turn 1 as queen
  assert.equal(blue.queenTurns, 1);
  g.awaitingEnemy = false; g.turnIdx = 1;
  assert.ok(playerMove(g, 2, 5)); // turn 2 takes another queen: resets
  assert.deepEqual([blue.type, blue.queenTurns], ['Q', 2]);
  for (const [x, y] of [[2, 4], [2, 3]]) { g.awaitingEnemy = false; g.turnIdx = 1; assert.ok(playerMove(g, x, y)); }
  assert.deepEqual([blue.type, blue.queenTurns], ['R', 0]);
});

test('red capturing a queen powers up the other three players', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 4, y: 4 },
    { side: 'blue', type: 'R', x: 0, y: 0 },
    { side: 'yellow', type: 'B', x: 7, y: 0 },
    { side: 'green', type: 'N', x: 0, y: 7 },
    { side: 'black', type: 'Q', x: 5, y: 5 },
  ]);
  g.turnIdx = 0;
  assert.ok(playerMove(g, 5, 5));
  assert.deepEqual(g.pieces.filter((p) => p.side !== 'red').map((p) => p.type), ['Q', 'Q', 'Q']);
  assert.equal(g.pieces.find((p) => p.side === 'red').type, 'K');
});

test('no king-rook swap while blue is a powered-up queen; powered pawns revert to pawns', () => {
  const g = emptyGame([
    { side: 'red', type: 'K', x: 4, y: 3 },
    { side: 'blue', type: 'Q', baseType: 'R', queenTurns: 2, x: 0, y: 0 },
    { side: 'green', type: 'P', x: 6, y: 1, moved: true },
    { side: 'white', type: 'Q', x: 7, y: 2 },
  ]);
  g.turnIdx = 0;
  assert.ok(!legalPlayerMoves(g).some((m) => m.swap));
  const green = g.pieces.find((p) => p.side === 'green');
  g.turnIdx = 3;
  assert.ok(playerMove(g, 7, 2)); // pawn takes a queen
  for (const [x, y] of [[7, 3], [7, 4]]) { g.awaitingEnemy = false; g.turnIdx = 3; assert.ok(playerMove(g, x, y)); }
  assert.deepEqual([green.type, green.queenTurns], ['P', 0]);
});
