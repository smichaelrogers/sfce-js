#!/usr/bin/env node
"use strict";

const readline = require("readline");
const { sfce, stats, START_FEN, MATE, INF } = require("./engine");
const { formatBoard, fenKey } = require("./display");

function resetStats(clearTT = false) {
  stats.nodes = 0;
  stats.qnodes = 0;
  stats.depth = 0;
  stats.seldepth = 0;
  stats.score = 0;
  stats.best = "";
  stats.pv = [];
  stats.pvs = [];
  stats.killers = [];
  stats.ttHits = 0;
  stats.cutoffs = 0;
  stats.stop = 0;
  stats.deadline = 0;
  if (clearTT) {
    stats.history = Object.create(null);
    stats.tt.clear();
  }
}

function applyMoves(startFen, uciMoves) {
  let fen = startFen;
  const hist = [fenKey(fen)];
  for (const mv of uciMoves) {
    const res = sfce(fen, -INF, INF, 0, 0, 0, [], 1);
    const found = res.moves.find((m) => m.uci === mv);
    if (!found) break;
    fen = found.fen;
    hist.push(fenKey(fen));
  }
  return { fen, hist };
}

function formatScore(score) {
  if (Math.abs(score) > MATE - 100) {
    const plies = MATE - Math.abs(score);
    const moves = Math.ceil(plies / 2);
    return `mate ${score > 0 ? moves : -moves}`;
  }
  return `cp ${score}`;
}

function perft(fen, depth) {
  if (depth === 0) return 1;
  const { moves } = sfce(fen, -INF, INF, 0, 0, 0, [], 1);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const m of moves) total += perft(m.fen, depth - 1);
  return total;
}

function search(fen, hist, opts = {}, emit = () => {}) {
  resetStats(false);
  const maxDepth = opts.depth || 64;
  const t0 = Date.now();

  if (opts.movetime) stats.deadline = t0 + opts.movetime;
  else if (opts.timeLeft) {
    const alloc = Math.max(50, Math.floor(opts.timeLeft / 25 + (opts.inc || 0) * 0.7));
    stats.deadline = t0 + alloc;
  }

  let last = { fen, best: "", score: 0, pv: [], depth: 0, nodes: 0 };
  for (let d = 1; d <= maxDepth; d++) {
    const iterNodes = stats.nodes;
    const res = sfce(fen, -INF, INF, d, 0, 0, hist, 0);
    if (stats.stop && d > 1) break;
    if (res && res.best) {
      last = res;
      const elapsed = Math.max(1, Date.now() - t0);
      const nps = Math.floor((stats.nodes / elapsed) * 1000);
      emit(
        `info depth ${d} seldepth ${stats.seldepth} score ${formatScore(res.score)} ` +
          `nodes ${stats.nodes} nps ${nps} time ${elapsed} pv ${res.pv.join(" ")}`
      );
      if (Math.abs(res.score) > MATE - 100) break;
    }
    if (opts.nodes && stats.nodes >= opts.nodes) break;
    if (stats.deadline && Date.now() >= stats.deadline) break;
    if (stats.nodes === iterNodes) break;
  }

  if (!last.best) {
    const legal = sfce(fen, -INF, INF, 0, 0, 0, [], 1).moves;
    if (legal.length) last = { ...last, best: legal[0].uci, fen: legal[0].fen };
  }
  return last;
}

function startUCI() {
  let state = { fen: START_FEN, hist: [fenKey(START_FEN)] };

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  const send = (line) => process.stdout.write(line + "\n");

  rl.on("line", (raw) => {
    const line = raw.trim();
    if (!line) return;
    const tokens = line.split(/\s+/);
    const cmd = tokens[0];

    if (cmd === "uci") {
      send("id name SFCE-JS 1.0");
      send("id author Single-Function Chess Engine");
      send("uciok");
    } else if (cmd === "isready") {
      send("readyok");
    } else if (cmd === "ucinewgame") {
      resetStats(true);
      state = { fen: START_FEN, hist: [fenKey(START_FEN)] };
    } else if (cmd === "setoption") {
      // Reserved for future UCI options
    } else if (cmd === "position") {
      let baseFen = START_FEN;
      let moveIdx = tokens.indexOf("moves");
      if (tokens[1] === "fen") {
        const end = moveIdx === -1 ? tokens.length : moveIdx;
        baseFen = tokens.slice(2, end).join(" ");
      }
      const moves = moveIdx === -1 ? [] : tokens.slice(moveIdx + 1);
      state = applyMoves(baseFen, moves);
    } else if (cmd === "go") {
      const side = state.fen.split(" ")[1];
      const opts = {};
      for (let i = 1; i < tokens.length; i++) {
        if (tokens[i] === "depth") opts.depth = +tokens[++i];
        else if (tokens[i] === "movetime") opts.movetime = +tokens[++i];
        else if (tokens[i] === "nodes") opts.nodes = +tokens[++i];
        else if (tokens[i] === "wtime" && side === "w") opts.timeLeft = +tokens[++i];
        else if (tokens[i] === "btime" && side === "b") opts.timeLeft = +tokens[++i];
        else if (tokens[i] === "winc" && side === "w") opts.inc = +tokens[++i];
        else if (tokens[i] === "binc" && side === "b") opts.inc = +tokens[++i];
        else if (tokens[i] === "infinite") opts.depth = 10;
      }
      if (!opts.depth && !opts.movetime && !opts.timeLeft && !opts.nodes) opts.depth = 5;
      const result = search(state.fen, state.hist.slice(0, -1), opts, send);
      send(`bestmove ${result.best || "0000"}`);
    } else if (cmd === "stop") {
      stats.stop = 1;
    } else if (cmd === "d" || cmd === "display") {
      send(formatBoard(state.fen));
    } else if (cmd === "perft") {
      const d = Math.max(1, +tokens[1] || 1);
      const t0 = Date.now();
      const nodes = perft(state.fen, d);
      send(`perft ${d}: ${nodes} nodes (${Date.now() - t0} ms)`);
    } else if (cmd === "quit") {
      rl.close();
      process.exit(0);
    }
  });
}

if (require.main === module) startUCI();

module.exports = { startUCI, search, applyMoves, perft, resetStats, formatScore };
