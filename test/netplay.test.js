import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, legalPlayerMoves, currentPlayer, playerMove, runEnemyTurn, cloneGame } from '../js/engine.js';
import { Table, randomRoom, COLORS } from '../js/netplay.js';

const firstMove = (g) => { const m = legalPlayerMoves(g)[0]; return { t: 'move', x: m.x, y: m.y }; };

test('a move by the right color plays and can be undone by that color', () => {
  const t = new Table(newGame(7));
  const start = cloneGame(t.game);
  const res = t.apply(firstMove(t.game), new Set(['red']));
  assert.equal(res.t, 'play');
  assert.equal(res.color, 'red');
  assert.equal(res.frames.length, 1);
  assert.equal(res.undo, 1);
  assert.equal(res.undoColor, 'red');
  const red = res.frames[0].state.pieces.find((p) => p.side === 'red');
  assert.deepEqual(res.undoAt, { x: red.x, y: red.y });
  assert.equal(currentPlayer(t.game), 'blue');

  assert.match(t.apply({ t: 'undo' }, new Set(['blue'])).error, /undo/);
  const u = t.apply({ t: 'undo' }, new Set(['red']));
  assert.equal(u.t, 'undo');
  assert.deepEqual(u.state.pieces, start.pieces);
  assert.equal(u.undo, 0);
});

test('a color the sender does not have is refused, and so is an illegal move', () => {
  const t = new Table(newGame(7));
  assert.match(t.apply(firstMove(t.game), new Set(['blue'])).error, /red/);
  assert.match(t.apply(firstMove(t.game), new Set()).error, /red/);
  assert.match(t.apply({ t: 'move', x: -1, y: 0 }, null).error, /legal/);
  assert.match(t.apply({ t: 'pass' }, null).error, /pass/);
  assert.match(t.apply({ t: 'fly' }, null).error, /bad/);
  assert.match(t.apply('junk', null).error, /bad/);
  assert.equal(t.v, 0);
});

test('a request made against an older position is refused', () => {
  const t = new Table(newGame(7));
  const stale = { ...firstMove(t.game), v: 0 };
  assert.equal(t.apply(stale, null).t, 'play');
  assert.match(t.apply({ ...firstMove(t.game), v: 0 }, null).error, /changed/);
  assert.equal(t.apply({ ...firstMove(t.game), v: 1 }, null).t, 'play');
});

test('the last player triggers the enemy turn: two frames, same result as playing it directly, undo cleared', () => {
  const t = new Table(newGame(11));
  const direct = newGame(11);
  for (let i = 0; i < 3; i++) {
    const a = firstMove(t.game);
    playerMove(direct, a.x, a.y);
    t.apply(a);
  }
  const a = firstMove(t.game);
  playerMove(direct, a.x, a.y);
  const afterPlayer = cloneGame(direct);
  runEnemyTurn(direct);
  const res = t.apply(a);
  assert.equal(res.frames.length, 2);
  assert.deepEqual(res.frames[0].state, afterPlayer);
  assert.equal(res.frames[1].enemy, true);
  assert.deepEqual(res.frames[1].state, cloneGame(direct));
  assert.deepEqual(res.frames[1].state.events, direct.events);
  assert.equal(res.undo, 0);
  assert.match(t.apply({ t: 'undo' }).error, /nothing/);
});

test('frames are copies: changing the table later does not change a sent message', () => {
  const t = new Table(newGame(3));
  const res = t.apply(firstMove(t.game));
  const snap = JSON.stringify(res);
  t.apply(firstMove(t.game));
  t.apply({ t: 'undo' });
  assert.equal(JSON.stringify(res), snap);
});

test('reset and sync carry the whole state', () => {
  const t = new Table(newGame(5));
  t.apply(firstMove(t.game));
  const r = t.reset(newGame(9));
  assert.equal(r.t, 'reset');
  assert.equal(r.state.seed, 9);
  assert.equal(r.undo, 0);
  const s = t.sync();
  assert.equal(s.t, 'sync');
  assert.equal(s.v, r.v);
  assert.deepEqual(s.state, r.state);
});

test('pass is allowed only when the engine allows it', () => {
  const t = new Table(newGame(5));
  assert.match(t.apply({ t: 'pass' }).error, /pass/);
  // Box red in: own pieces can't be taken and block it on every side.
  const g = t.game;
  const red = g.pieces.find((p) => p.side === 'red');
  g.pieces = [red];
  red.x = 0; red.y = 0;
  let id = 100;
  for (const [x, y] of [[1, 0], [0, 1], [1, 1]]) g.pieces.push({ id: id++, side: 'blue', type: 'P', x, y });
  assert.equal(legalPlayerMoves(g).length, 0);
  const res = t.apply({ t: 'pass' }, new Set(['red']));
  assert.equal(res.t, 'play');
  assert.equal(res.undoColor, 'red');
  assert.deepEqual(res.undoAt, { x: 0, y: 0 }); // the piece that passed, so tapping it undoes the pass
});

test('room codes are readable', () => {
  for (let i = 0; i < 50; i++) assert.match(randomRoom(), /^[A-HJ-NP-Z2-9]{5}$/);
  assert.deepEqual(COLORS, ['red', 'blue', 'yellow', 'green']);
});
