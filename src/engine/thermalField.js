/**
 * Thermal Control Field Calculator
 * Computes real-time White vs. Black attack pressure across all 64 squares.
 *
 * Square indexing: idx = rankIdx * 8 + fileIdx
 *   rankIdx 0 = chess rank 8 (a8..h8), rankIdx 7 = chess rank 1 (a1..h1)
 *   fileIdx 0 = file 'a', fileIdx 7 = file 'h'
 *
 * Output Float32Array(64) in [-1.0, +1.0]:
 *   +1.0 = Dominant White thermal control (ice-cyan plasma)
 *   -1.0 = Dominant Black thermal control (molten amber-crimson)
 *    0.0 = Neutral / contested equilibrium
 */

const ATTACK_WEIGHT = {
  p: 1.35, // Pawns exert fierce territorial control
  n: 1.05,
  b: 1.0,
  r: 0.9,
  q: 0.75,
  k: 0.65,
};

const KNIGHT_DELTAS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2],  [1, 2],  [2, -1],  [2, 1],
];
const KING_DELTAS = [
  [-1, -1], [-1, 0], [-1, 1], [0, -1],
  [0, 1],   [1, -1], [1, 0],  [1, 1],
];
const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const QUEEN_DIRS = [...BISHOP_DIRS, ...ROOK_DIRS];

/**
 * Computes signed thermal pressure & raw contention per square from a chess.js instance.
 * @param {import('chess.js').Chess} chess
 * @returns {{ pressure: Float32Array, contention: Float32Array }}
 */
export function computeThermalField(chess) {
  const board = chess.board(); // 8x8 array: board[0][0] = a8, board[7][7] = h1
  const whiteAttack = new Float32Array(64);
  const blackAttack = new Float32Array(64);

  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const cell = board[r][f];
      if (!cell) continue;
      const targetArr = cell.color === 'w' ? whiteAttack : blackAttack;
      const w = ATTACK_WEIGHT[cell.type] || 1.0;

      // Subtle presence warmth under the piece itself
      targetArr[r * 8 + f] += 0.35;

      if (cell.type === 'p') {
        const dr = cell.color === 'w' ? -1 : 1;
        const nr = r + dr;
        if (nr >= 0 && nr < 8) {
          if (f - 1 >= 0) targetArr[nr * 8 + (f - 1)] += w;
          if (f + 1 < 8) targetArr[nr * 8 + (f + 1)] += w;
        }
      } else if (cell.type === 'n') {
        for (const [dr, df] of KNIGHT_DELTAS) {
          const nr = r + dr;
          const nf = f + df;
          if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
            targetArr[nr * 8 + nf] += w;
          }
        }
      } else if (cell.type === 'k') {
        for (const [dr, df] of KING_DELTAS) {
          const nr = r + dr;
          const nf = f + df;
          if (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
            targetArr[nr * 8 + nf] += w;
          }
        }
      } else {
        const dirs = cell.type === 'b' ? BISHOP_DIRS : cell.type === 'r' ? ROOK_DIRS : QUEEN_DIRS;
        for (const [dr, df] of dirs) {
          let nr = r + dr;
          let nf = f + df;
          let xrayAtten = 1.0;
          while (nr >= 0 && nr < 8 && nf >= 0 && nf < 8) {
            targetArr[nr * 8 + nf] += w * xrayAtten;
            if (board[nr][nf]) {
              // Slight x-ray heat behind first blocker for smoother field flow
              if (xrayAtten < 1.0) break;
              xrayAtten = 0.22;
            }
            nr += dr;
            nf += df;
          }
        }
      }
    }
  }

  const pressure = new Float32Array(64);
  const contention = new Float32Array(64);

  for (let i = 0; i < 64; i++) {
    const wa = whiteAttack[i];
    const ba = blackAttack[i];
    const diff = wa - ba;
    // Smooth tanh normalization into [-1, 1]
    pressure[i] = Math.tanh(diff * 0.52);
    // High contention when both sides fiercely attack the same square
    contention[i] = Math.tanh(Math.min(wa, ba) * 0.65);
  }

  return { pressure, contention };
}
