// The World in One Day — Thursday 26 November 2026.
// A dense newspaper front page drawn from scratch: 50 stories, 7 regions,
// a world map with every story dotted, a by-the-numbers strip, a 10-moment
// UTC timeline and a date check. Standard library only, no network, no reads.
// Deterministic: the same input always produces the same PNG bytes.

import * as fs from "node:fs";
import * as zlib from "node:zlib";

const W = 1024;
const H = 1024;
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || "/output";

// ---- palette (paper, ink, red, gold, blue water, grey meta, tan land) ----
const PAPER = [247, 240, 220];
const INK = [20, 18, 16];
const RED = [176, 32, 32];
const GOLD = [217, 164, 22];
const WATER = [168, 200, 220];
const GREY = [107, 101, 88];
const TAN = [216, 196, 154];
const TANLINE = [150, 128, 90];
const LIGHTLINE = [190, 178, 150];

// ---- CRC32 + PNG encoder (RGB, 8-bit, filter 0 per scanline) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(rgb, w, h) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (1 + w * 3) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---- raster canvas ----
const px = new Uint8Array(W * H * 3);
for (let i = 0; i < W * H; i++) {
  px[i * 3] = PAPER[0];
  px[i * 3 + 1] = PAPER[1];
  px[i * 3 + 2] = PAPER[2];
}

function dot(x, y, c) {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= W || yi >= H) return;
  const o = (yi * W + xi) * 3;
  px[o] = c[0];
  px[o + 1] = c[1];
  px[o + 2] = c[2];
}

function box(x, y, w, h, c) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(W, Math.round(x + w));
  const y1 = Math.min(H, Math.round(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const o = (yy * W + xx) * 3;
      px[o] = c[0];
      px[o + 1] = c[1];
      px[o + 2] = c[2];
    }
  }
}

function hline(x, y, w, c, th = 1) {
  box(x, y, w, th, c);
}

function vline(x, y, h, c, th = 1) {
  box(x, y, th, h, c);
}

function seg(x0, y0, x1, y1, c) {
  // Bresenham
  let ax = Math.round(x0);
  let ay = Math.round(y0);
  const bx = Math.round(x1);
  const by = Math.round(y1);
  const dx = Math.abs(bx - ax);
  const dy = -Math.abs(by - ay);
  const sx = ax < bx ? 1 : -1;
  const sy = ay < by ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    dot(ax, ay, c);
    if (ax === bx && ay === by) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      ax += sx;
    }
    if (e2 <= dx) {
      err += dx;
      ay += sy;
    }
  }
}

function disc(cx, cy, r, c) {
  const rr = Math.round(r);
  for (let dy = -rr; dy <= rr; dy++) {
    const half = Math.floor(Math.sqrt(rr * rr - dy * dy));
    for (let dx = -half; dx <= half; dx++) dot(cx + dx, cy + dy, c);
  }
}

function tri(x0, y0, x1, y1, x2, y2, c) {
  const minY = Math.max(0, Math.ceil(Math.min(y0, y1, y2)));
  const maxY = Math.min(H - 1, Math.floor(Math.max(y0, y1, y2)));
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    const edges = [
      [x0, y0, x1, y1],
      [x1, y1, x2, y2],
      [x2, y2, x0, y0],
    ];
    for (const [ax, ay, bx, by] of edges) {
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    }
    if (xs.length >= 2) {
      const lo = Math.max(0, Math.ceil(Math.min(...xs)));
      const hi = Math.min(W - 1, Math.floor(Math.max(...xs)));
      for (let x = lo; x <= hi; x++) dot(x, y, c);
    }
  }
}

function poly(points, c) {
  // scanline fill, even-odd rule: correct for concave shapes too
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of points) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  for (let y = Math.max(0, Math.ceil(minY)); y <= Math.min(H - 1, Math.floor(maxY)); y++) {
    const xs = [];
    for (let i = 0; i < points.length; i++) {
      const [ax, ay] = points[i];
      const [bx, by] = points[(i + 1) % points.length];
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(ax + ((y - ay) / (by - ay)) * (bx - ax));
      }
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const lo = Math.max(0, Math.ceil(xs[k]));
      const hi = Math.min(W - 1, Math.floor(xs[k + 1]));
      for (let x = lo; x <= hi; x++) dot(x, y, c);
    }
  }
}

function star(cx, cy, rOut, rIn, c) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rOut : rIn;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  poly(pts, c);
}

function frame(x, y, w, h, c, th = 1) {
  hline(x, y, w, c, th);
  hline(x, y + h - th, w, c, th);
  vline(x, y, h, c, th);
  vline(x + w - th, y, h, c, th);
}

// ---- 5x7 bitmap font (uppercase letters, digits, punctuation only) ----
// Each glyph is 7 rows of 5 cells; '#' is ink, '.' is blank.
const GLYPHS = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "\u2022": ["00000", "00100", "01110", "01110", "01110", "00100", "00000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
};
const MISSING = ["01110", "10001", "00001", "00110", "00100", "00000", "00100"];

function glyphFor(ch) {
  return GLYPHS[ch] || MISSING;
}

function textWidth(s, scale) {
  return s.length * 6 * scale - scale;
}

function drawText(x, y, s, scale, c) {
  let cx = x;
  for (const ch of s) {
    const g = glyphFor(ch);
    for (let r = 0; r < 7; r++) {
      for (let col = 0; col < 5; col++) {
        if (g[r][col] === "1") box(cx + col * scale, y + r * scale, scale, scale, c);
      }
    }
    cx += 6 * scale;
  }
}

function drawTextC(cx, y, s, scale, c) {
  drawText(cx - Math.floor(textWidth(s, scale) / 2), y, s, scale, c);
}

// Greedy word wrap: returns lines that fit maxW pixels at the given scale.
function wrapText(s, maxW, scale) {
  const words = s.split(" ");
  const lines = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? cur + " " + w : w;
    if (textWidth(trial, scale) <= maxW || !cur) {
      cur = trial;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---- pictograms: each drawn in an 18x18 box from primitives ----
function drawIcon(kind, x, y, c) {
  const s = 18;
  switch (kind) {
    case "tanker": // hull + deck + funnel
      box(x + 1, y + 11, 16, 4, c);
      tri(x + 1, y + 11, x + 17, y + 11, x + 14, y + 15, c);
      box(x + 3, y + 7, 10, 4, c);
      box(x + 12, y + 3, 3, 4, c);
      break;
    case "flame":
      tri(x + 9, y + 1, x + 3, y + 13, x + 15, y + 13, c);
      tri(x + 9, y + 7, x + 6, y + 14, x + 12, y + 14, GOLD);
      break;
    case "gavel":
      seg(x + 3, y + 14, x + 14, y + 3, c);
      box(x + 11, y + 1, 6, 4, c);
      box(x + 2, y + 13, 6, 2, c);
      break;
    case "flag":
      vline(x + 3, y + 2, 14, c, 2);
      tri(x + 5, y + 2, x + 16, y + 5, x + 5, y + 8, c);
      break;
    case "chart":
      hline(x + 2, y + 15, 14, c, 1);
      vline(x + 2, y + 3, 13, c, 1);
      box(x + 5, y + 10, 3, 5, c);
      box(x + 9, y + 7, 3, 8, c);
      box(x + 13, y + 4, 3, 11, c);
      break;
    case "coin":
      disc(x + 9, y + 9, 7, c);
      disc(x + 9, y + 9, 4, PAPER);
      disc(x + 9, y + 9, 2, c);
      break;
    case "ballot":
      frame(x + 2, y + 2, 12, 12, c, 1);
      seg(x + 4, y + 9, x + 7, y + 12, c);
      seg(x + 7, y + 12, x + 13, y + 4, c);
      break;
    case "plane":
      tri(x + 2, y + 9, x + 16, y + 9, x + 9, y + 5, c);
      seg(x + 4, y + 9, x + 2, y + 13, c);
      seg(x + 13, y + 9, x + 15, y + 13, c);
      seg(x + 9, y + 9, x + 9, y + 14, c);
      break;
    case "rocket":
      tri(x + 9, y + 1, x + 5, y + 9, x + 13, y + 9, c);
      box(x + 6, y + 9, 6, 5, c);
      tri(x + 9, y + 17, x + 6, y + 13, x + 12, y + 13, GOLD);
      break;
    case "pick":
      seg(x + 5, y + 16, x + 12, y + 3, c);
      seg(x + 3, y + 4, x + 15, y + 4, c);
      seg(x + 3, y + 4, x + 5, y + 8, c);
      seg(x + 15, y + 4, x + 13, y + 8, c);
      break;
    case "trophy":
      box(x + 5, y + 2, 8, 6, c);
      seg(x + 5, y + 3, x + 2, y + 6, c);
      seg(x + 13, y + 3, x + 16, y + 6, c);
      box(x + 8, y + 8, 2, 4, c);
      box(x + 5, y + 12, 8, 2, c);
      break;
    case "ship":
      vline(x + 9, y + 2, 9, c, 1);
      tri(x + 10, y + 2, x + 10, y + 9, x + 16, y + 9, c);
      tri(x + 2, y + 11, x + 16, y + 11, x + 13, y + 15, c);
      break;
    case "cloud":
      disc(x + 6, y + 10, 4, c);
      disc(x + 11, y + 9, 5, c);
      disc(x + 14, y + 11, 3, c);
      box(x + 3, y + 10, 12, 4, c);
      break;
    case "shield":
      poly(
        [
          [x + 9, y + 1],
          [x + 16, y + 4],
          [x + 16, y + 10],
          [x + 9, y + 17],
          [x + 2, y + 10],
          [x + 2, y + 4],
        ],
        c
      );
      break;
    default:
      disc(x + 9, y + 9, 5, c);
  }
}

// ---- story data: 50 stories in importance order ----
// [headline, place, source, region, lat, lon, icon or "", claim?]
const STORIES = [
  ["OIL UP ON IRAN MINE CLAIMS", "STRAIT OF HORMUZ", "REUTERS", "MIDDLE EAST", 26.5, 56.3, "tanker", true],
  ["COALITION HITS 7 PROVINCES", "HODEIDAH, YEMEN", "AL JAZEERA", "MIDDLE EAST", 14.8, 42.95, "", false],
  ["WAR FEARS GROW OVER IRAN", "TEHRAN", "AP", "MIDDLE EAST", 35.7, 51.4, "", false],
  ["ISRAEL KILLS HAMAS CHIEF", "GAZA CITY", "BBC", "MIDDLE EAST", 31.5, 34.45, "shield", false],
  ["NETANYAHU TRIAL MAY END", "JERUSALEM", "BBC", "MIDDLE EAST", 31.77, 35.21, "gavel", false],
  ["IRAQ COURT: OIL UNDER BAGHDAD", "BAGHDAD", "AL JAZEERA", "MIDDLE EAST", 33.3, 44.4, "", false],
  ["ISIL BOMBER KILLS TWO IN SYRIA", "HASAKEH, SYRIA", "AL JAZEERA", "MIDDLE EAST", 36.5, 40.75, "", false],
  ["TURKEY PROBES EX-BANK CHIEF", "ANKARA", "REUTERS", "MIDDLE EAST", 39.9, 32.85, "", false],
  ["SAUDIS: WE CAN FUND LONG WAR", "RIYADH", "AFP", "MIDDLE EAST", 24.7, 46.7, "", false],
  ["EU SPLIT OVER EUR 45BN LOAN", "BRUSSELS", "REUTERS", "EUROPE", 50.85, 4.35, "", false],
  ["EU BUDGET: EUR 2TN ON TABLE", "BRUSSELS", "BBC", "EUROPE", 50.85, 4.35, "coin", false],
  ["POLAND: NATO DOWN MISSILES", "WARSAW", "GUARDIAN", "EUROPE", 52.2, 21.0, "flag", false],
  ["KYIV WAITS ON US FOR TALKS", "KYIV", "AL JAZEERA", "EUROPE", 50.45, 30.52, "", false],
  ["JOHNSON: SEND TROOPS TO UKRAINE", "LONDON", "BBC", "EUROPE", 51.5, -0.12, "", false],
  ["SPAIN: PP LEADS BEFORE VOTE", "MADRID", "BBC", "EUROPE", 40.4, -3.7, "ballot", false],
  ["SPAIN PROBES TIKTOK ABUSE", "MADRID", "AP", "EUROPE", 40.4, -3.7, "", false],
  ["GREEK WORKERS STRIKE 24 HOURS", "ATHENS", "EURONEWS", "EUROPE", 37.98, 23.72, "flag", false],
  ["POPE: ACT ON CLIMATE NOW", "VATICAN", "AP", "EUROPE", 41.9, 12.45, "", false],
  ["LIVERPOOL BEAT BRUGGE 3-0", "BRUGES", "BBC", "EUROPE", 51.2, 3.22, "trophy", false],
  ["US TARIFFS: CHINA 20%, INDIA 25%", "WASHINGTON", "REUTERS", "NORTH AMERICA", 38.9, -77.0, "chart", false],
  ["NASDAQ NEARS BEAR MARKET", "NEW YORK", "CNBC", "NORTH AMERICA", 40.7, -74.0, "chart", false],
  ["HUANG BACK AT NVIDIA", "SANTA CLARA", "REUTERS", "NORTH AMERICA", 37.35, -121.95, "", false],
  ["HUAWEI GUILTY ON 10 COUNTS", "NEW YORK", "AP", "NORTH AMERICA", 40.7, -74.0, "gavel", false],
  ["FCC OKS 1M SPACEX SATELLITES", "WASHINGTON", "BBC", "NORTH AMERICA", 38.9, -77.0, "rocket", false],
  ["MACY PARADE DELAYED BY STORM", "NEW YORK", "BBC", "NORTH AMERICA", 40.7, -74.0, "", false],
  ["KING TIDES FLOOD CALIFORNIA", "PACIFICA", "GUARDIAN", "NORTH AMERICA", 37.6, -122.5, "cloud", false],
  ["FEDEX JET OVERSHOOTS MIAMI", "MIAMI", "AP", "NORTH AMERICA", 25.8, -80.2, "plane", false],
  ["US CHIP CURBS HIT CHINA AI", "BEIJING", "REUTERS", "ASIA-PACIFIC", 39.9, 116.4, "", false],
  ["MINIMAX DATA ACCESSED", "BEIJING", "REUTERS", "ASIA-PACIFIC", 39.9, 116.4, "", false],
  ["MUMBAI MARKS 18 YEARS SINCE 26/11", "MUMBAI", "BBC", "ASIA-PACIFIC", 19.07, 72.87, "", false],
  ["TEAR GAS AT DHAKA PROTESTS", "DHAKA", "REUTERS", "ASIA-PACIFIC", 23.8, 90.4, "flame", false],
  ["13 DEAD IN JAVA MINE FLOOD", "WEST JAVA", "REUTERS", "ASIA-PACIFIC", -6.9, 107.6, "pick", false],
  ["INDONESIA NICKEL LAUNDERING CASE", "JAKARTA", "REUTERS", "ASIA-PACIFIC", -6.2, 106.8, "", false],
  ["N KOREA VOWS MORE NUKES", "PYONGYANG", "AL JAZEERA", "ASIA-PACIFIC", 39.0, 125.75, "", false],
  ["N KOREA EXPELS SWISS DIPLOMAT", "PYONGYANG", "AP", "ASIA-PACIFIC", 39.0, 125.75, "", false],
  ["KOREA RAISES RATE TO 3.25%", "SEOUL", "YONHAP", "ASIA-PACIFIC", 37.57, 126.98, "coin", false],
  ["CAIRO FUEL FIRE KILLS 31", "CAIRO", "BBC", "AFRICA", 30.0, 31.2, "flame", false],
  ["EBOLA CASES PASS 12,000 IN CONGO", "ITURI, DR CONGO", "REUTERS", "AFRICA", 1.7, 29.7, "", false],
  ["SUDAN DRONES KILL 15 IN BLUE NILE", "DAMAZIN, SUDAN", "AP", "AFRICA", 11.8, 34.4, "", false],
  ["SUDAN REJECTS ETHIOPIA TALKS", "KHARTOUM", "AP", "AFRICA", 15.6, 32.5, "", false],
  ["COURT AXES RAMAPHOSA REPORT", "CAPE TOWN", "AFRICANEWS", "AFRICA", -33.9, 18.4, "", false],
  ["SENEGAL GET AFCON TITLE BACK", "LAUSANNE", "NPR", "AFRICA", 46.5, 6.6, "trophy", false],
  ["UK SENDS REFUGEES TO ESWATINI", "MBABANE", "BBC", "AFRICA", -26.3, 31.1, "", false],
  ["76 FREED IN CARTAGENA SIEGE", "CARTAGENA", "BBC", "LATIN AMERICA", 10.4, -75.5, "shield", false],
  ["BRAZIL PULLS ENVOY FROM ARGENTINA", "BUENOS AIRES", "MERCOPRESS", "LATIN AMERICA", -34.6, -58.4, "", false],
  ["BARRETO WINS MISS UNIVERSE", "SAN JUAN", "EURONEWS", "LATIN AMERICA", 18.47, -66.1, "trophy", false],
  ["COSTA RICA SEEKS DRUG LORD WIFE", "SAN JOSE", "AP", "LATIN AMERICA", 9.93, -84.08, "", false],
  ["HERA SNAPS DIMORPHOS CRATER", "DEEP SPACE", "ESA", "GLOBAL", 49.9, 8.65, "rocket", false],
  ["PIG KIDNEY: ONE YEAR OFF DIALYSIS", "BOSTON", "CBC", "GLOBAL", 42.36, -71.06, "", false],
  ["RED SEA LAKES FOUND MILE DEEP", "RED SEA", "SCIENCE DAILY", "GLOBAL", 20.0, 38.0, "", false],
];

const REGION_TAG = {
  "MIDDLE EAST": "ME",
  EUROPE: "EU",
  "NORTH AMERICA": "N AM",
  "ASIA-PACIFIC": "ASIA",
  AFRICA: "AFR",
  "LATIN AMERICA": "LATAM",
  GLOBAL: "GLOB",
};

// ---- by the numbers: [figure, label line 1, label line 2] ----
const NUMBERS = [
  ["25%", "INDIA TARIFF", "RATE"],
  ["31", "KILLED, CAIRO", "FUEL FIRE"],
  ["12,021", "EBOLA CASES", "IN CONGO"],
  ["3.25%", "BANK OF KOREA", "RATE"],
  ["+26%", "UK ENERGY BILLS", "IN JAN"],
  ["76", "HOSTAGES FREED,", "CARTAGENA"],
  ["1M", "SPACEX SATELLITES", "OKD"],
  ["15", "KILLED, SUDAN", "DRONE STRIKES"],
];

// ---- timeline: [UTC time, label] ----
const MOMENTS = [
  ["01:37", "OIL UP ON IRAN CLAIMS"],
  ["02:05", "KOREA RATE 3.25%"],
  ["03:12", "HUAWEI GUILTY VERDICT"],
  ["04:48", "EU SPLIT OVER 45BN LOAN"],
  ["05:29", "EBOLA CASES PASS 12,000"],
  ["06:15", "JAVA MINE RESCUE RESUMES"],
  ["07:00", "TURKEY PROBES EX-BANK CHIEF"],
  ["07:45", "FCC OKS 1M SATELLITES"],
  ["08:02", "CARTAGENA HOSTAGES FREED"],
  ["08:11", "TARIFFS: CHINA 20%, INDIA 25%"],
];

// ---- world map: simplified continents, equirectangular ----
// Each continent is a list of [lon, lat] corners, drawn in my own rough outline.
const CONTINENTS = [
  [ // North America
    [-168, 66], [-140, 70], [-125, 72], [-110, 73], [-95, 80], [-85, 70], [-80, 73],
    [-70, 62], [-60, 55], [-55, 47], [-65, 44], [-75, 35], [-80, 26], [-90, 21],
    [-97, 16], [-105, 20], [-115, 28], [-125, 40], [-125, 49], [-140, 60], [-155, 58],
  ],
  [ // Greenland
    [-55, 60], [-40, 60], [-30, 68], [-20, 70], [-30, 76], [-55, 76], [-60, 70],
  ],
  [ // South America
    [-80, 10], [-75, 5], [-80, -5], [-80, -15], [-70, -20], [-70, -30], [-65, -40],
    [-70, -50], [-65, -55], [-55, -35], [-40, -25], [-35, -8], [-45, -3], [-55, 5], [-65, 10],
  ],
  [ // Africa
    [-17, 15], [-10, 30], [0, 35], [10, 37], [20, 32], [30, 31], [35, 28], [43, 12],
    [51, 11], [48, 0], [40, -10], [35, -20], [32, -28], [20, -35], [12, -18], [9, -1], [9, 4], [-8, 5],
  ],
  [ // Europe
    [-10, 36], [-9, 43], [-2, 48], [0, 50], [5, 53], [8, 57], [10, 59], [18, 56],
    [21, 55], [24, 58], [28, 60], [30, 62], [28, 66], [20, 70], [15, 69], [10, 64],
    [5, 60], [-2, 57], [-5, 50], [-10, 44],
  ],
  [ // Asia
    [30, 62], [40, 68], [55, 70], [70, 72], [90, 75], [110, 76], [130, 72], [150, 70],
    [170, 66], [178, 65], [170, 60], [160, 55], [158, 50], [150, 45], [140, 40], [135, 35],
    [130, 33], [127, 38], [122, 31], [120, 25], [110, 20], [105, 10], [100, 8], [95, 15],
    [90, 22], [85, 20], [80, 10], [75, 8], [70, 20], [60, 25], [55, 26], [50, 29],
    [48, 30], [40, 36], [35, 36], [30, 42],
  ],
  [ // Australia
    [113, -22], [114, -30], [120, -34], [130, -32], [140, -38], [150, -37], [153, -27],
    [146, -19], [142, -11], [136, -12], [132, -11], [126, -14], [120, -20],
  ],
];

const MAP = { x: 30, y: 158, w: 964, h: 110, latTop: 85, latBot: -60 };

function project(lon, lat) {
  const x = MAP.x + ((lon + 180) / 360) * MAP.w;
  const y = MAP.y + ((MAP.latTop - lat) / (MAP.latTop - MAP.latBot)) * MAP.h;
  return [x, y];
}

function drawMap() {
  box(MAP.x, MAP.y, MAP.w, MAP.h, WATER);
  for (const cont of CONTINENTS) {
    const pts = cont.map(([lo, la]) => project(lo, la));
    poly(pts, TAN);
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      seg(ax, ay, bx, by, TANLINE);
    }
  }
  const labels = [
    ["NORTH AMERICA", -100, 56],
    ["SOUTH AMERICA", -60, -18],
    ["EUROPE", 12, 55],
    ["AFRICA", 18, 8],
    ["ASIA", 95, 56],
    ["OCEANIA", 135, -28],
  ];
  for (const [txt, lo, la] of labels) {
    const [x, y] = project(lo, la);
    drawTextC(x, y, txt, 1, INK);
  }
  // one dot per story; gold star when the story has a pictogram
  const placed = [];
  STORIES.forEach((s, idx) => {
    let [x, y] = project(s[5], s[4]);
    for (const [px2, py2] of placed) {
      if (Math.abs(x - px2) < 8 && Math.abs(y - py2) < 8) {
        x += ((idx * 7) % 13) - 6;
        y += ((idx * 11) % 11) - 5;
        break;
      }
    }
    placed.push([x, y]);
    if (s[6]) star(x, y, 7, 3, GOLD);
    else disc(x, y, 3, RED);
  });
}

// ---- layout ----
const MX = 24; // page margin
const CW = 976; // content width

// 1. Header
hline(MX, 14, CW, INK, 3);
drawTextC(512, 26, "THE WORLD IN ONE DAY", 7, INK);
drawTextC(512, 84, "THURSDAY 26 NOVEMBER 2026", 3, RED);
drawTextC(512, 108, "50 STORIES \u2022 7 REGIONS \u2022 22 DRAWN PICTURES \u2022 DATE-CHECKED", 2, GREY);
hline(MX, 126, CW, INK, 2);

// 2. World map panel
frame(MX, 134, CW, 140, INK, 1);
drawText(MX + 8, 140, "WHERE IT HAPPENED - EVERY STORY ON THE MAP", 2, INK);
drawText(992 - textWidth("GOLD STAR = FEATURED STORY", 1), 143, "GOLD STAR = FEATURED STORY", 1, GREY);
drawMap();

// 3. By the numbers
drawText(MX, 284, "BY THE NUMBERS", 2, INK);
NUMBERS.forEach(([fig, l1, l2], i) => {
  const bx = MX + i * 122;
  frame(bx, 302, 116, 56, LIGHTLINE, 1);
  const fscale = textWidth(fig, 3) > 104 ? 2 : 3;
  drawTextC(bx + 58, 308, fig, fscale, RED);
  drawTextC(bx + 58, 332, l1, 1, INK);
  drawTextC(bx + 58, 341, l2, 1, INK);
});

// 4. UTC timeline
drawText(MX, 368, "THE DAY IN UTC - FIRST REPORTED", 2, INK);
hline(MX, 390, CW, INK, 2);
MOMENTS.forEach(([t, label], i) => {
  const sx = MX + i * 97.6;
  const cx = sx + 48;
  drawTextC(cx, 398, t, 2, RED);
  vline(Math.round(cx), 414, 7, INK, 2);
  const lines = wrapText(label, 92, 1);
  lines.slice(0, 2).forEach((ln, j) => drawTextC(cx, 424 + j * 9, ln, 1, INK));
});

// 5. Fifty stories, four columns, read down each column
drawText(MX, 456, "50 STORIES - READ DOWN EACH COLUMN", 2, INK);
drawText(1000 - textWidth("PLACE - SOURCE - REGION", 1), 460, "PLACE - SOURCE - REGION", 1, GREY);
let overflows = 0;
const COLW = 240;
const ROWH = 37;
const ROWY0 = 478;
for (let col = 0; col < 4; col++) {
  const cx0 = MX + col * 244;
  const count = col < 3 ? 13 : 11;
  for (let r = 0; r < count; r++) {
    const s = STORIES[col * 13 + r];
    const ry = ROWY0 + r * ROWH;
    const tx = cx0 + (s[6] ? 22 : 0);
    if (s[6]) drawIcon(s[6], cx0, ry, INK);
    const lines = wrapText(s[0], COLW - (s[6] ? 22 : 0) - 2, 1);
    if (lines.length > 2) {
      overflows++;
      console.error("headline overflow: " + s[0]);
    }
    lines.slice(0, 2).forEach((ln, j) => drawText(tx, ry + j * 9, ln, 1, INK));
    let meta = s[1] + " - " + s[2] + " - " + REGION_TAG[s[3]];
    if (s[7]) meta += " - CLAIM";
    // meta sits below the 18px icon, so it can use the full column width
    const maxMeta = Math.floor((COLW - 2) / 6);
    drawText(cx0, ry + 20, meta.slice(0, maxMeta), 1, GREY);
  }
}

// 6. Footer
hline(MX, 966, CW, INK, 2);
drawTextC(512, 976, "DATE CHECK: EVERY STORY FIRST REPORTED 26 NOV 2026 - CLAIMS MARKED CLAIM", 2, INK);
drawTextC(
  512,
  998,
  "SOURCES: BBC REUTERS AP AFP AL JAZEERA GUARDIAN CNBC EURONEWS YONHAP NPR ESA CBC",
  1,
  GREY
);

// ---- write output ----
const pictures = STORIES.filter((s) => s[6]).length;
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_DIR + "/entry.png", encodePng(px, W, H));
console.log("wrote entry.png: " + STORIES.length + " stories, " + pictures + " drawn pictures");
if (overflows > 0) console.error("headline overflows: " + overflows);
