"use strict";

const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
const { sfce, stats, START_FEN, MATE, INF } = require("./engine");
const { formatBoard, fenKey } = require("./display");
const { perft, resetStats, search, applyMoves } = require("./uci");

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    failed++;
  }
}

console.log("\n=== 1. Perft Move Generation Verification ===");
test("Start position perft(1) = 20", () => {
  assert.strictEqual(perft(START_FEN, 1), 20);
});
test("Start position perft(2) = 400", () => {
  assert.strictEqual(perft(START_FEN, 2), 400);
});
test("Start position perft(3) = 8902", () => {
  assert.strictEqual(perft(START_FEN, 3), 8902);
});
test("Kiwipete perft(1) = 48", () => {
  const kiwi = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
  assert.strictEqual(perft(kiwi, 1), 48);
});
test("Kiwipete perft(2) = 2039", () => {
  const kiwi = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
  assert.strictEqual(perft(kiwi, 2), 2039);
});
test("EP horizontal pin edge case (position 3) perft(1) = 14", () => {
  const pos3 = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
  assert.strictEqual(perft(pos3, 1), 14);
});
test("EP horizontal pin edge case (position 3) perft(2) = 191", () => {
  const pos3 = "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1";
  assert.strictEqual(perft(pos3, 2), 191);
});
test("Promotion & check edge case (position 4) perft(1) = 6", () => {
  const pos4 = "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1";
  assert.strictEqual(perft(pos4, 1), 6);
});
test("Castling blocked when passing through check", () => {
  // Black rook on f8 attacks f1, so White cannot castle kingside
  const fen = "4kr2/8/8/8/8/8/8/4K2R w K - 0 1";
  const moves = sfce(fen, -INF, INF, 0, 0, 0, [], 1).moves.map((m) => m.uci);
  assert.ok(!moves.includes("e1g1"), "e1g1 should be illegal through check");
});
test("Castling allowed when legal (both sides)", () => {
  const fen = "4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1";
  const moves = sfce(fen, -INF, INF, 0, 0, 0, [], 1).moves.map((m) => m.uci);
  assert.ok(moves.includes("e1g1"), "Kingside castle should be legal");
  assert.ok(moves.includes("e1c1"), "Queenside castle should be legal");
});
test("En passant capture executes and clears captured pawn", () => {
  const fen = "4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1";
  const res = sfce(fen, -INF, INF, 0, 0, 0, [], 1).moves.find((m) => m.uci === "e5d6");
  assert.ok(res, "e5d6 en passant must be legal");
  assert.ok(!res.fen.includes("p"), "Captured black pawn must be removed");
});

console.log("\n=== 2. Return Contract & Single-Function Search ===");
test("Root call returns { fen, best, score, pv, depth, nodes }", () => {
  resetStats(true);
  const res = sfce(START_FEN, -INF, INF, 2);
  assert.strictEqual(typeof res, "object");
  assert.strictEqual(typeof res.fen, "string");
  assert.strictEqual(res.fen.split(" ").length, 6);
  assert.match(res.best, /^[a-h][1-8][a-h][1-8][qrbn]?$/);
  assert.strictEqual(typeof res.score, "number");
  assert.ok(Array.isArray(res.pv) && res.pv.length >= 1);
  assert.strictEqual(res.pv[0], res.best);
  assert.ok(res.nodes > 0);
});

console.log("\n=== 3. Tactical Puzzles & Evaluation ===");
test("Finds Mate-in-1 (Qxh7# / Qf7# Scholar's Mate)", () => {
  resetStats(true);
  const fen = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
  const res = search(fen, [], { depth: 3 });
  assert.strictEqual(res.best, "h5f7");
  assert.ok(res.score > MATE - 10, `Expected mate score, got ${res.score}`);
});
test("Finds Mate-in-1 (Back-rank mate Ra8#)", () => {
  resetStats(true);
  const fen = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1";
  const res = search(fen, [], { depth: 2 });
  assert.strictEqual(res.best, "a1a8");
  assert.ok(res.score > MATE - 10);
});
test("Finds Mate-in-2 (1. Re8+ Rxe8 2. Qxe8# or 1. Qd8+)", () => {
  resetStats(true);
  const fen = "4r1k1/5ppp/8/8/8/8/5PPP/3QR1K1 w - - 0 1";
  const res = search(fen, [], { depth: 4 });
  assert.ok(["e1e8", "d1d8"].includes(res.best), `Unexpected move ${res.best}`);
  assert.ok(res.score > MATE - 10, `Expected mate-in-2 score, got ${res.score}`);
});
test("Captures hanging Black queen", () => {
  resetStats(true);
  const fen = "4k3/8/8/4q3/8/8/4R3/4K3 w - - 0 1";
  const res = search(fen, [], { depth: 3 });
  assert.strictEqual(res.best, "e2e5");
  assert.ok(res.score >= 450, `Expected rook-up score >= 450, got ${res.score}`);
});
test("Promotes pawn to queen when unopposed", () => {
  resetStats(true);
  const fen = "7k/P7/8/8/8/8/8/4K3 w - - 0 1";
  const res = search(fen, [], { depth: 3 });
  assert.strictEqual(res.best, "a7a8q");
  assert.ok(res.score > 800);
});

console.log("\n=== 4. Search Enhancements & Draw Detection ===");
test("Tracks PV, killers, history, TT hits, and quiescence nodes", () => {
  resetStats(true);
  const kiwi = "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1";
  const res = search(kiwi, [], { depth: 4 });
  assert.ok(stats.nodes > 0, "nodes > 0");
  assert.ok(stats.qnodes > 0, "quiescence nodes > 0");
  assert.ok(stats.tt.size > 0, "TT populated");
  assert.ok(stats.cutoffs > 0, "alpha-beta cutoffs > 0");
  assert.ok(res.pv.length >= 2, "PV has multiple plies");
  assert.ok(stats.killers.some((k) => k && (k[0] || k[1])), "killer moves recorded");
});
test("Detects stalemate as score 0", () => {
  resetStats(true);
  const stalemate = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1";
  const res = sfce(stalemate, -INF, INF, 2);
  assert.strictEqual(res.score, 0);
  assert.strictEqual(res.best, "");
});
test("Detects 50-move rule draw inside search", () => {
  resetStats(true);
  const fen = "4k3/8/8/8/8/8/4Q3/4K3 w - - 100 60";
  const score = sfce(fen, -INF, INF, 2, 1);
  assert.strictEqual(score, 0);
});
test("Detects repetition draw via history list", () => {
  resetStats(true);
  const fen = "4k3/8/8/8/8/8/4Q3/4K3 w - - 0 1";
  const k = fenKey(fen);
  const score = sfce(fen, -INF, INF, 2, 1, 0, [k, k]);
  assert.strictEqual(score, 0);
});

console.log("\n=== 5. Display & Move Application Utilities ===");
test("formatBoard renders all 8 ranks and FEN", () => {
  const out = formatBoard(START_FEN);
  assert.ok(out.includes("a   b   c   d   e   f   g   h"));
  assert.ok(out.includes(START_FEN));
  assert.ok(out.includes("White"));
});
test("applyMoves tracks position and history", () => {
  const { fen, hist } = applyMoves(START_FEN, ["e2e4", "e7e5", "g1f3"]);
  assert.ok(fen.includes(" b "));
  assert.strictEqual(hist.length, 4);
});

console.log("\n=== 6. Full UCI Protocol Integration Test ===");
testAsync("Spawns uci.js and handles uci, isready, position, d, go depth, quit", async () => {
  const lines = await new Promise((resolve, reject) => {
    const proc = spawn(process.execPath, [path.join(__dirname, "uci.js")]);
    let buf = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error("UCI subprocess timed out"));
    }, 10000);
    proc.stdout.on("data", (d) => { buf += d.toString(); });
    proc.stderr.on("data", (d) => { reject(new Error(d.toString())); });
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) reject(new Error(`Exit code ${code}`));
      else resolve(buf.trim().split("\n"));
    });
    const cmds = [
      "uci",
      "isready",
      "ucinewgame",
      "position startpos moves e2e4 e7e5",
      "d",
      "go depth 3",
      "position fen r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4",
      "go depth 2",
      "quit",
    ];
    proc.stdin.write(cmds.join("\n") + "\n");
  });

  assert.ok(lines.some((l) => l.startsWith("id name SFCE-JS")), "Missing id name");
  assert.ok(lines.includes("uciok"), "Missing uciok");
  assert.ok(lines.includes("readyok"), "Missing readyok");
  assert.ok(lines.some((l) => l.includes("info depth 3")), "Missing depth 3 info line");
  const bestMoves = lines.filter((l) => l.startsWith("bestmove "));
  assert.strictEqual(bestMoves.length, 2, `Expected 2 bestmove responses, got ${bestMoves.length}`);
  assert.strictEqual(bestMoves[1], "bestmove h5f7", `Expected Scholar's mate, got ${bestMoves[1]}`);
});

// Finish after async tests settle
setTimeout(() => {
  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}, 500);
