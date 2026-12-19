"use strict";

function fenKey(fen) {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

function formatBoard(fen) {
  const [boardStr, side, cast, ep, half, full] = fen.trim().split(/\s+/);
  const rows = boardStr.split("/");
  const lines = ["  +---+---+---+---+---+---+---+---+"];
  for (let r = 0; r < 8; r++) {
    let row = `${8 - r} |`;
    for (const ch of rows[r]) {
      if (ch >= "1" && ch <= "8") row += "   |".repeat(+ch);
      else row += ` ${ch} |`;
    }
    lines.push(row);
    lines.push("  +---+---+---+---+---+---+---+---+");
  }
  lines.push("    a   b   c   d   e   f   g   h");
  lines.push("");
  lines.push(`FEN: ${fen}`);
  lines.push(`Turn: ${side === "w" ? "White" : "Black"} | Castling: ${cast} | EP: ${ep} | Half: ${half} | Full: ${full}`);
  return lines.join("\n");
}

module.exports = { formatBoard, fenKey };
