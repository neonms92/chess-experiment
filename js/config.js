// Central tuning knobs for Crossfire. Everything balance-related lives here.
// Coordinates: x = file (0 = a, 7 = h), y = rank (0 = rank 1, 7 = rank 8).

export const CONFIG = {
  boardSize: 8,

  // The four co-op players, in turn order.
  players: [
    { id: 'green',  name: 'Green',  type: 'N', start: 'd5' },
    { id: 'yellow', name: 'Yellow', type: 'B', start: 'e5' },
    { id: 'blue',   name: 'Blue',   type: 'R', start: 'd4' },
    { id: 'red',    name: 'Red',    type: 'K', start: 'e4' },
  ],

  // Game ends when any of these player pieces is captured.
  // (Other captured players are knocked out and their turns are skipped.)
  losingPieces: ['red'],

  // Piece values. Enemies capture greedily by these numbers.
  values: { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 },

  // When an enemy could take either a colored piece or an opposite-army piece
  // of the same value, prefer the colored piece.
  preferColoredOnTie: true,

  // Spec rule: enemies never take a colored piece another colored piece defends.
  //   'never'     = exactly that.
  //   'favorable' = also take a defended piece when the attacker is worth less than it
  //                 (a trade that favors the enemy).
  enemyTakesProtected: 'never',

  // Can players skip their move? Off by default, like chess. A player with no
  // legal move always passes. (With passing allowed and 'never' above, a tight
  // cluster that never moves can't be captured at all.)
  allowPass: false,

  // Armies. White enters on the left edge and pushes right; black the mirror.
  armies: {
    white: { spawnFile: 0, dir: +1 },
    black: { spawnFile: 7, dir: -1 },
  },

  // What happens when an enemy pawn reaches the far edge: 'queen' | 'remove' | 'stay'.
  pawnPromotion: 'queen',

  spawn: {
    // Pieces placed per army before round 1.
    initialPawns: 2,
    // Expected spawns per army per round = base + growth * round, capped.
    // The fractional part is the chance of one extra spawn.
    rateBase: 0.35,
    rateGrowth: 0.04,
    rateMax: 3,
    // Relative odds of each piece type, as a function of the round number.
    // A type with weight <= 0 can't spawn yet. Higher pieces ramp up over time,
    // so the average spawned value climbs.
    weights: {
      P: (r) => 10,
      N: (r) => (r >= 4 ? (r - 3) * 0.6 : 0),
      B: (r) => (r >= 6 ? (r - 5) * 0.6 : 0),
      R: (r) => (r >= 10 ? (r - 9) * 0.4 : 0),
      Q: (r) => (r >= 18 ? (r - 17) * 0.25 : 0),
    },
  },

  // Delay (ms) between player phase and enemy phase animation steps.
  enemyStepDelay: 350,
};

export const PLAYER_ORDER = CONFIG.players.map((p) => p.id);
