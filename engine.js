"use strict";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const MATE = 30000, INF = 1e9;
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };
const DIRS = {
  n: [-33, -31, -18, -14, 14, 18, 31, 33],
  b: [-17, -15, 15, 17],
  r: [-16, 16, -1, 1],
  q: [-17, -16, -15, -1, 1, 15, 16, 17],
  k: [-17, -16, -15, -1, 1, 15, 16, 17],
};
const PST = {
  p: [0,0,0,0,0,0,0,0,50,50,50,50,50,50,50,50,10,10,20,30,30,20,10,10,5,5,10,25,25,10,5,5,0,0,0,20,20,0,0,0,5,-5,-10,0,0,-10,-5,5,5,10,10,-20,-20,10,10,5,0,0,0,0,0,0,0,0],
  n: [-50,-40,-30,-30,-30,-30,-40,-50,-40,-20,0,0,0,0,-20,-40,-30,0,10,15,15,10,0,-30,-30,5,15,20,20,15,5,-30,-30,0,15,20,20,15,0,-30,-30,5,10,15,15,10,5,-30,-40,-20,0,5,5,0,-20,-40,-50,-40,-30,-30,-30,-30,-40,-50],
  b: [-20,-10,-10,-10,-10,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,10,10,5,0,-10,-10,5,5,10,10,5,5,-10,-10,0,10,10,10,10,0,-10,-10,10,10,10,10,10,10,-10,-10,5,0,0,0,0,5,-10,-20,-10,-10,-10,-10,-10,-10,-20],
  r: [0,0,0,0,0,0,0,0,5,10,10,10,10,10,10,5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,-5,0,0,0,0,0,0,-5,0,0,0,5,5,0,0,0],
  q: [-20,-10,-10,-5,-5,-10,-10,-20,-10,0,0,0,0,0,0,-10,-10,0,5,5,5,5,0,-10,-5,0,5,5,5,5,0,-5,0,0,5,5,5,5,0,-5,-10,5,5,5,5,5,0,-10,-10,0,5,0,0,0,0,-10,-20,-10,-10,-5,-5,-10,-10,-20],
  k: [-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-30,-40,-40,-50,-50,-40,-40,-30,-20,-30,-30,-40,-40,-30,-30,-20,-10,-20,-20,-20,-20,-20,-20,-10,20,20,0,0,0,0,20,20,20,30,10,0,0,10,30,20],
};
const FILES = "abcdefgh";

// only mutable values outside of single search function
const stats = {
  nodes: 0, qnodes: 0, depth: 0, seldepth: 0, score: 0, best: "", pv: [], pvs: [],
  killers: [], history: Object.create(null), tt: new Map(), ttHits: 0, cutoffs: 0,
  stop: 0, deadline: 0,
};

// full engine in a single recursive function.
// mode: 0 = search (alpha-beta negamax + quiescence), 1 = return { fen, moves } (legal moves + resulting FENs)
function sfce(fen = START_FEN, alpha = -INF, beta = INF, depth = 1, ply = 0, q = 0, hist = [], mode = 0) {
    if (!mode && (stats.stop || ((++stats.nodes & 1023) === 0 && stats.deadline && Date.now() >= stats.deadline))) {
        stats.stop = 1; return ply ? 0 : { fen, best: stats.best, score: stats.score, pv: stats.pv, depth, nodes: stats.nodes };
    }
    if (q) stats.qnodes++;
    if (ply > stats.seldepth) stats.seldepth = ply;
    if (ply === 0 && !mode) { stats.depth = depth; stats.pvs[0] = []; } else stats.pvs[ply] = [];

    // Parse FEN into 0x88 board
    const [boardStr, side, cast, epStr, halfStr, fullStr] = fen.trim().split(/\s+/);
    const w = side === "w", half = +halfStr || 0, full = +fullStr || 1;
    const key = `${boardStr} ${side} ${cast} ${epStr}`;
    const b = new Array(128).fill(0);
    let r = 0, f = 0, wk = -1, bk = -1;
    for (const ch of boardStr) {
        if (ch === "/") { r++; f = 0; }
        else if (ch >= "1" && ch <= "8") f += +ch;
        else { const sq = (r << 4) | f++; b[sq] = ch; if (ch === "K") wk = sq; else if (ch === "k") bk = sq; }
    }
    const ep = epStr === "-" ? -1 : ((8 - +epStr[1]) << 4) | FILES.indexOf(epStr[0]);

    // Draw checks (50-move rule and repetition)
    if (!mode && ply > 0 && (half >= 100 || hist.filter((h) => h === key).length >= 2)) return 0;

    // Helpers (strictly scoped inside sfce)
    const sqName = (sq) => FILES[sq & 7] + (8 - (sq >> 4));
    const atk = (br, sq, byW) => {
        const pd = byW ? [15, 17] : [-15, -17], pp = byW ? "P" : "p";
        for (const d of pd) { const s = sq + d; if (!(s & 0x88) && br[s] === pp) return 1; }
        const kn = byW ? "N" : "n", kg = byW ? "K" : "k", rk = byW ? "R" : "r", bi = byW ? "B" : "b", qu = byW ? "Q" : "q";
        for (const d of DIRS.n) { const s = sq + d; if (!(s & 0x88) && br[s] === kn) return 1; }
        for (const d of DIRS.k) { const s = sq + d; if (!(s & 0x88) && br[s] === kg) return 1; }
        for (const d of DIRS.r) for (let s = sq + d; !(s & 0x88); s += d) if (br[s]) { if (br[s] === rk || br[s] === qu) return 1; break; }
        for (const d of DIRS.b) for (let s = sq + d; !(s & 0x88); s += d) if (br[s]) { if (br[s] === bi || br[s] === qu) return 1; break; }
        return 0;
    };
    const toFen = (br, nw, nc, nep, nh, nf) => {
        let out = "";
        for (let rr = 0; rr < 8; rr++) {
        let em = 0;
        for (let ff = 0; ff < 8; ff++) {
            const pc = br[(rr << 4) | ff];
            if (pc) { if (em) { out += em; em = 0; } out += pc; } else em++;
        }
        if (em) out += em;
        if (rr < 7) out += "/";
        }
        return `${out} ${nw ? "w" : "b"} ${nc || "-"} ${nep < 0 ? "-" : sqName(nep)} ${nh} ${nf}`;
    };
    const evaluate = () => {
        let sc = 0, wb = 0, bb = 0;
        for (let sq = 0; sq < 128; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const pc = b[sq]; if (!pc) continue;
        const iw = pc === pc.toUpperCase(), l = pc.toLowerCase(), i = ((sq >> 4) << 3) | (sq & 7);
        const v = VAL[l] + PST[l][iw ? i : i ^ 56];
        sc += iw ? v : -v;
        if (l === "b") { if (iw) wb++; else bb++; }
        }
        if (wb >= 2) sc += 30;
        if (bb >= 2) sc -= 30;
        return w ? sc : -sc;
    };

    const inCheck = atk(b, w ? wk : bk, !w);

    // Transposition table probe
    const isPv = beta - alpha > 1;
    const tt = !mode && !q ? stats.tt.get(key) : null;
    if (tt && !isPv && ply > 0 && tt.d >= depth) {
        let ts = tt.s;
        if (ts > MATE - 100) ts -= ply;
        else if (ts < -MATE + 100) ts += ply;
        if (tt.f === 0 || (tt.f === 1 && ts >= beta) || (tt.f === 2 && ts <= alpha)) {
        stats.ttHits++;
        stats.pvs[ply] = tt.m ? [tt.m] : [];
        return ts;
        }
    }

    // Enter quiescence search at horizon (extend by +1 if in check)
    const ext = !q && inCheck && ply < 32 ? 1 : 0;
    if (!mode && !q && depth + ext <= 0) return sfce(fen, alpha, beta, 0, ply, 1, hist, 0);
    const effDepth = depth + ext;

    // Quiescence stand-pat
    const origAlpha = alpha;
    if (!mode && q) {
        const sp = evaluate();
        if (sp >= beta) return beta;
        if (sp > alpha) alpha = sp;
    }

    // Null-move pruning (skip in PV, check, q-search, root, or low material)
    if (!mode && !q && !isPv && !inCheck && ply > 0 && effDepth >= 3) {
        let nonPawn = 0;
        for (let sq = 0; sq < 128; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const pc = b[sq];
        if (pc && (pc === pc.toUpperCase()) === w && "nbrq".includes(pc.toLowerCase())) { nonPawn = 1; break; }
        }
        if (nonPawn) {
        const nFen = toFen(b, !w, cast, -1, half + 1, full + (w ? 0 : 1));
        const nScore = -sfce(nFen, -beta, -beta + 1, effDepth - 3, ply + 1, 0, [...hist, key], 0);
        if (stats.stop) return 0;
        if (nScore >= beta) { stats.cutoffs++; return beta; }
        }
    }

    // Pseudo-legal move generation -> filter to legal via king-safety check
    const moves = [];
    const push = (fr, to, pr = "", cap = 0, epCap = 0, castle = 0) => {
        const nb = b.slice(), pc = nb[fr], tgt = nb[to];
        nb[to] = pr ? (w ? pr.toUpperCase() : pr) : pc;
        nb[fr] = 0;
        if (epCap) nb[to + (w ? 16 : -16)] = 0;
        if (castle === 1) { nb[w ? 0x75 : 0x05] = nb[w ? 0x77 : 0x07]; nb[w ? 0x77 : 0x07] = 0; }
        if (castle === 2) { nb[w ? 0x73 : 0x03] = nb[w ? 0x70 : 0x00]; nb[w ? 0x70 : 0x00] = 0; }
        const ksq = pc.toLowerCase() === "k" ? to : (w ? wk : bk);
        if (atk(nb, ksq, !w)) return;
        const uci = sqName(fr) + sqName(to) + pr;
        let nc = cast === "-" ? "" : cast;
        if (fr === 0x74 || fr === 0x77 || to === 0x77) nc = nc.replace("K", "");
        if (fr === 0x74 || fr === 0x70 || to === 0x70) nc = nc.replace("Q", "");
        if (fr === 0x04 || fr === 0x07 || to === 0x07) nc = nc.replace("k", "");
        if (fr === 0x04 || fr === 0x00 || to === 0x00) nc = nc.replace("q", "");
        const nep = pc.toLowerCase() === "p" && Math.abs(to - fr) === 32 ? (fr + to) >> 1 : -1;
        const nh = pc.toLowerCase() === "p" || cap || epCap ? 0 : half + 1;
        const kls = stats.killers[ply] || [];
        let ord = 0;
        if (tt && tt.m === uci) ord = 1000000;
        else if (cap || epCap) ord = 100000 + (epCap ? 100 : VAL[tgt.toLowerCase()]) * 10 - VAL[pc.toLowerCase()];
        else if (pr) ord = 90000 + VAL[pr];
        else if (kls[0] === uci) ord = 80000;
        else if (kls[1] === uci) ord = 70000;
        else ord = stats.history[uci] || 0;
        moves.push({ uci, ord, cap: !!(cap || epCap), pr, fen: toFen(nb, !w, nc || "-", nep, nh, full + (w ? 0 : 1)) });
    };

    const fwd = w ? -16 : 16, startRank = w ? 6 : 1, promRank = w ? 0 : 7;
    for (let sq = 0; sq < 128; sq++) {
        if (sq & 0x88) { sq += 7; continue; }
        const pc = b[sq]; if (!pc || (pc === pc.toUpperCase()) !== w) continue;
        const t = pc.toLowerCase();
        if (t === "p") {
        const one = sq + fwd;
        if (!q && !(one & 0x88) && !b[one]) {
            if ((one >> 4) === promRank) for (const pr of ["q", "r", "b", "n"]) push(sq, one, pr);
            else {
            push(sq, one);
            const two = one + fwd;
            if ((sq >> 4) === startRank && !b[two]) push(sq, two);
            }
        }
        for (const cd of [fwd - 1, fwd + 1]) {
            const to = sq + cd; if (to & 0x88) continue;
            if (b[to] && (b[to] === b[to].toUpperCase()) !== w) {
            if ((to >> 4) === promRank) for (const pr of q ? ["q"] : ["q", "r", "b", "n"]) push(sq, to, pr, 1);
            else push(sq, to, "", 1);
            } else if (to === ep) push(sq, to, "", 0, 1);
        }
        } else if (t === "n" || t === "k") {
        for (const d of DIRS[t]) {
            const to = sq + d; if (to & 0x88) continue;
            const tp = b[to];
            if (!tp) { if (!q) push(sq, to); }
            else if ((tp === tp.toUpperCase()) !== w) push(sq, to, "", 1);
        }
        if (!q && t === "k" && !inCheck) {
            const ks = w ? "K" : "k", qs = w ? "Q" : "q", rk = w ? "R" : "r", br = w ? 0x70 : 0x00;
            if (cast.includes(ks) && b[br + 7] === rk && !b[br + 5] && !b[br + 6] && !atk(b, br + 5, !w) && !atk(b, br + 6, !w)) push(sq, br + 6, "", 0, 0, 1);
            if (cast.includes(qs) && b[br] === rk && !b[br + 1] && !b[br + 2] && !b[br + 3] && !atk(b, br + 3, !w) && !atk(b, br + 2, !w)) push(sq, br + 2, "", 0, 0, 2);
        }
        } else {
        for (const d of DIRS[t]) for (let to = sq + d; !(to & 0x88); to += d) {
            const tp = b[to];
            if (!tp) { if (!q) push(sq, to); }
            else { if ((tp === tp.toUpperCase()) !== w) push(sq, to, "", 1); break; }
        }
        }
    }

    if (mode === 1) return { fen, moves: moves.map(({ uci, fen: f2 }) => ({ uci, fen: f2 })) };

    // Check terminal position
    if (!moves.length) {
        if (q) return alpha;
        const term = inCheck ? -MATE + ply : 0;
        return ply ? term : { fen, best: "", score: term, pv: [], depth, nodes: stats.nodes };
    }

    moves.sort((a, c) => c.ord - a.ord);

    const nhist = [...hist, key];
    let best = moves[0].uci, bestFen = moves[0].fen, bestScore = -INF;
    for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        let score;
        if (q) {
        score = -sfce(m.fen, -beta, -alpha, 0, ply + 1, 1, nhist, 0);
        } else {
        // Late Move Reductions (LMR) on quiet non-check late moves
        const red = effDepth >= 3 && i >= 3 && !inCheck && !m.cap && !m.pr ? 1 : 0;
        if (i === 0) score = -sfce(m.fen, -beta, -alpha, effDepth - 1, ply + 1, 0, nhist, 0);
        else {
            score = -sfce(m.fen, -alpha - 1, -alpha, effDepth - 1 - red, ply + 1, 0, nhist, 0);
            if (score > alpha && (red || score < beta))
            score = -sfce(m.fen, -beta, -alpha, effDepth - 1, ply + 1, 0, nhist, 0);
        }
        }
        if (stats.stop) return ply ? 0 : { fen: bestFen, best: stats.best || best, score: stats.score, pv: stats.pv, depth, nodes: stats.nodes };
        if (score > bestScore) { bestScore = score; best = m.uci; bestFen = m.fen; }
        if (score > alpha) {
        alpha = score;
        stats.pvs[ply] = [m.uci, ...(stats.pvs[ply + 1] || [])];
        if (alpha >= beta) {
            stats.cutoffs++;
            if (!q && !m.cap && !m.pr) {
            const kl = (stats.killers[ply] ||= ["", ""]);
            if (kl[0] !== m.uci) { kl[1] = kl[0]; kl[0] = m.uci; }
            stats.history[m.uci] = (stats.history[m.uci] || 0) + effDepth * effDepth;
            }
            break;
        }
        }
    }

    // Store in Transposition Table
    if (!q) {
        const flag = bestScore <= origAlpha ? 2 : bestScore >= beta ? 1 : 0;
        const stored = bestScore > MATE - 100 ? bestScore + ply : bestScore < -MATE + 100 ? bestScore - ply : bestScore;
        if (stats.tt.size > 200000) stats.tt.clear();
        stats.tt.set(key, { d: effDepth, s: stored, f: flag, m: best });
    }

    if (ply === 0) {
        stats.score = bestScore;
        stats.best = best;
        stats.pv = stats.pvs[0].length ? stats.pvs[0] : [best];
        return { fen: bestFen, best, score: bestScore, pv: stats.pv, depth, nodes: stats.nodes };
    }
    return bestScore;
}

module.exports = { sfce, stats, START_FEN, MATE, INF, VAL, PST };
