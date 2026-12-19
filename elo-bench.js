"use strict";

const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");
const { sfce, START_FEN, INF } = require("./engine");
const { fenKey } = require("./display");

const SF_BIN = path.join(__dirname, "node_modules", "stockfish", "bin", "stockfish-19-lite-single.js");
const SFCE_BIN = path.join(__dirname, "uci.js");

// Balanced opening book (played twice each: SFCE as White, then SFCE as Black)
const OPENINGS = [
  { name: "Start", moves: [] },
  { name: "Italian", moves: ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"] },
  { name: "Sicilian", moves: ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4", "g8f6"] },
  { name: "QGD", moves: ["d2d4", "d7d5", "c2c4", "e7e6", "b1c3", "g8f6"] },
  { name: "French", moves: ["e2e4", "e7e6", "d2d4", "d7d5"] },
  { name: "Caro-Kann", moves: ["e2e4", "c7c6", "d2d4", "d7d5"] },
  { name: "Ruy Lopez", moves: ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6"] },
  { name: "London", moves: ["d2d4", "d7d5", "c1f4", "g8f6", "e2e3", "c7c5"] },
];

class UCIClient {
  constructor(scriptPath, name) {
    this.name = name;
    this.proc = spawn(process.execPath, [scriptPath]);
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.waiters = [];
    this.history = [];
    this.rl.on("line", (line) => {
      this.history.push(line);
      if (this.history.length > 20) this.history.shift();
      const idx = this.waiters.findIndex((w) => w.pred(line));
      if (idx !== -1) {
        const [w] = this.waiters.splice(idx, 1);
        w.resolve(line);
      }
    });
  }
  send(cmd) {
    this.proc.stdin.write(cmd + "\n");
  }
  waitFor(pred, label = "line", timeoutMs = 15000) {
    // Check recent lines already received? Only for non-move init handshakes
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(new Error(`UCI timeout on ${this.name} waiting for ${label}. Last output: ${this.history.slice(-3).join(" | ")}`));
      }, timeoutMs);
      const entry = {
        pred,
        resolve: (line) => { clearTimeout(timer); resolve(line); },
      };
      this.waiters.push(entry);
    });
  }
  async init(options = {}) {
    const uciOk = this.waitFor((l) => l.trim() === "uciok", "uciok");
    this.send("uci");
    await uciOk;
    for (const [k, v] of Object.entries(options)) {
      this.send(`setoption name ${k} value ${v}`);
    }
    const readyOk = this.waitFor((l) => l.trim() === "readyok", "readyok");
    this.send("isready");
    await readyOk;
  }
  async bestMove(moves, goCmd) {
    const bm = this.waitFor((l) => l.startsWith("bestmove "), `bestmove (${goCmd})`);
    this.send(moves.length ? `position startpos moves ${moves.join(" ")}` : "position startpos");
    this.send(goCmd);
    const line = await bm;
    return line.split(/\s+/)[1];
  }
  close() {
    try { this.send("quit"); } catch {}
    this.rl.close();
    setTimeout(() => { try { this.proc.kill(); } catch {} }, 100);
  }
}

function isInsufficientMaterial(fen) {
  const pieces = fen.split(" ")[0].replace(/[0-9/]/g, "").toLowerCase();
  if (/[qrbpn]/.test(pieces.replace(/[bn]/g, ""))) return false;
  if (pieces.length <= 2) return true; // K vs K
  if (pieces.length === 3 && /[bn]/.test(pieces)) return true; // K+B/N vs K
  return false;
}

function inCheck(fen) {
  const [boardStr, side] = fen.split(" ");
  const w = side === "w";
  const b = new Array(128).fill(0);
  let r = 0, f = 0, ksq = -1;
  for (const ch of boardStr) {
    if (ch === "/") { r++; f = 0; }
    else if (ch >= "1" && ch <= "8") f += +ch;
    else { const sq = (r << 4) | f++; b[sq] = ch; if (ch === (w ? "K" : "k")) ksq = sq; }
  }
  const pd = !w ? [15, 17] : [-15, -17], pp = !w ? "P" : "p";
  for (const d of pd) { const s = ksq + d; if (!(s & 0x88) && b[s] === pp) return true; }
  for (const d of [-33, -31, -18, -14, 14, 18, 31, 33]) { const s = ksq + d; if (!(s & 0x88) && b[s] === (!w ? "N" : "n")) return true; }
  for (const d of [-17, -16, -15, -1, 1, 15, 16, 17]) { const s = ksq + d; if (!(s & 0x88) && b[s] === (!w ? "K" : "k")) return true; }
  for (const d of [-16, 16, -1, 1]) for (let s = ksq + d; !(s & 0x88); s += d) if (b[s]) { if (b[s] === (!w ? "R" : "r") || b[s] === (!w ? "Q" : "q")) return true; break; }
  for (const d of [-17, -15, 15, 17]) for (let s = ksq + d; !(s & 0x88); s += d) if (b[s]) { if (b[s] === (!w ? "B" : "b") || b[s] === (!w ? "Q" : "q")) return true; break; }
  return false;
}

function playOpeningMoves(moves) {
  let fen = START_FEN;
  const counts = new Map([[fenKey(fen), 1]]);
  for (const mv of moves) {
    const legal = sfce(fen, -INF, INF, 0, 0, 0, [], 1).moves;
    const found = legal.find((m) => m.uci === mv);
    if (!found) break;
    fen = found.fen;
    const k = fenKey(fen);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return { fen, counts };
}

async function playGame(sfceClient, sfClient, sfceIsWhite, openingMoves, goSfce, goSf, maxPlies = 160) {
  sfceClient.send("ucinewgame");
  sfClient.send("ucinewgame");
  const moves = [...openingMoves];
  let { fen, counts } = playOpeningMoves(moves);

  while (moves.length < maxPlies) {
    const legal = sfce(fen, -INF, INF, 0, 0, 0, [], 1).moves;
    if (!legal.length) {
      if (inCheck(fen)) {
        const whiteTurn = fen.split(" ")[1] === "w";
        const whiteWon = !whiteTurn;
        return { result: whiteWon === sfceIsWhite ? 1 : 0, reason: "mate", plies: moves.length };
      }
      return { result: 0.5, reason: "stalemate", plies: moves.length };
    }
    const half = +fen.split(" ")[4] || 0;
    if (half >= 100) return { result: 0.5, reason: "50-move", plies: moves.length };
    if ((counts.get(fenKey(fen)) || 0) >= 3) return { result: 0.5, reason: "repetition", plies: moves.length };
    if (isInsufficientMaterial(fen)) return { result: 0.5, reason: "material", plies: moves.length };

    const whiteTurn = fen.split(" ")[1] === "w";
    const engine = whiteTurn === sfceIsWhite ? sfceClient : sfClient;
    const goCmd = whiteTurn === sfceIsWhite ? goSfce : goSf;
    const uci = await engine.bestMove(moves, goCmd);
    const chosen = legal.find((m) => m.uci === uci);
    if (!chosen) {
      const sfceMoved = whiteTurn === sfceIsWhite;
      return { result: sfceMoved ? 0 : 1, reason: `illegal(${uci})`, plies: moves.length };
    }
    moves.push(uci);
    fen = chosen.fen;
    const k = fenKey(fen);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  return { result: 0.5, reason: "max-plies", plies: moves.length };
}

function estimateElo(wins, draws, losses, opponentElo) {
  const n = wins + draws + losses;
  const score = (wins + 0.5 * draws) / n;
  // Clamp slightly so 0% or 100% still prints a finite bound
  const clamped = Math.min(0.99, Math.max(0.01, score));
  const diff = -400 * Math.log10(1 / clamped - 1);
  const stderr = Math.sqrt(Math.max(0.0001, score * (1 - score)) / n);
  const lo = Math.max(0.01, score - 1.96 * stderr);
  const hi = Math.min(0.99, score + 1.96 * stderr);
  const diffLo = -400 * Math.log10(1 / lo - 1);
  const diffHi = -400 * Math.log10(1 / hi - 1);
  return {
    score,
    diff: Math.round(diff),
    elo: Math.round(opponentElo + diff),
    ciLow: Math.round(opponentElo + diffLo),
    ciHigh: Math.round(opponentElo + diffHi),
  };
}

async function runMatch({ opponentElo, games = 8, movetime = 150, sfMovetime = 100, skillLevel = null }) {
  const sfceClient = new UCIClient(SFCE_BIN, "SFCE-JS");
  const sfClient = new UCIClient(SF_BIN, "Stockfish 19");

  await sfceClient.init();
  const sfOpts = skillLevel !== null
    ? { "Skill Level": skillLevel }
    : { UCI_LimitStrength: true, UCI_Elo: opponentElo };
  await sfClient.init(sfOpts);

  let w = 0, d = 0, l = 0;
  const label = skillLevel !== null ? `Stockfish 19 Skill Level ${skillLevel}` : `Stockfish 19 (UCI_Elo ${opponentElo})`;
  console.log(`\n=== Match: SFCE-JS (${movetime}ms/move) vs ${label} (${sfMovetime}ms/move), ${games} games ===`);

  for (let i = 0; i < games; i++) {
    const op = OPENINGS[Math.floor(i / 2) % OPENINGS.length];
    const sfceIsWhite = i % 2 === 0;
    const g = await playGame(sfceClient, sfClient, sfceIsWhite, op.moves, `go movetime ${movetime}`, `go movetime ${sfMovetime}`);
    if (g.result === 1) w++;
    else if (g.result === 0.5) d++;
    else l++;
    const tag = g.result === 1 ? "WIN " : g.result === 0.5 ? "DRAW" : "LOSS";
    console.log(`  Game ${String(i + 1).padStart(2)} (${op.name.padEnd(9)}, SFCE=${sfceIsWhite ? "W" : "B"}): ${tag} in ${g.plies} plies (${g.reason})`);
  }

  sfceClient.close();
  sfClient.close();

  const stats = estimateElo(w, d, l, opponentElo);
  console.log(`  Result: +${w} =${d} -${l}  (score ${(stats.score * 100).toFixed(1)}%)`);
  if (skillLevel === null) {
    console.log(`  Estimated Elo: ${stats.elo}  (Δ ${stats.diff >= 0 ? "+" : ""}${stats.diff} vs ${opponentElo}, 95% CI: ${stats.ciLow}–${stats.ciHigh})`);
  }
  return { w, d, l, ...stats };
}

async function main() {
  const sfceMs = +(process.env.SFCE_MS || 150);
  const games = +(process.env.GAMES || 10);
  const sfElo = +(process.env.SF_ELO || 1320);

  await runMatch({ opponentElo: sfElo, games, movetime: sfceMs, sfMovetime: 100 });
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = { runMatch, estimateElo };
