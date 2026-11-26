// The World in One Day — Thursday 26 November 2026.
// A program that draws a one-page newspaper front page summing up 26 November
// 2026 in 50 sourced stories across 7 regions, with a drawn world map, a UTC
// timeline, a by-the-numbers strip and a date check. Node 22, standard library
// only: no network, no files read, deterministic output (same bytes every run).
//
// Run: mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
// Output: /output/entry.png (or $MAKEFUN_OUTPUT_DIR/entry.png), 1024x1024 PNG.

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- palette
const PAPER = [246, 241, 227];
const INK = [25, 25, 25];
const RED = [178, 35, 27];
const GOLD = [176, 132, 20];
const BLUE = [31, 78, 121];
const TEAL = [14, 107, 107];
const GREY = [120, 116, 104];
const LAND = [214, 205, 182];
const LANDLINE = [150, 140, 115];
const LIGHT = [255, 253, 245];

// ---------------------------------------------------------------- PNG out
const CRC_TABLE: number[] = [];
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c >>> 0;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 0);
  crc.copy(out, 8 + data.length);
  return out;
}
function encodePNG(rgb: Buffer, w: number, h: number): Buffer {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 3)] = 0; // filter: none
    rgb.copy(raw, y * (1 + w * 3) + 1, y * w * 3, (y + 1) * w * 3);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- canvas
type RGB = [number, number, number];
class Canvas {
  buf: Buffer;
  w: number;
  h: number;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w;
    this.h = h;
    this.buf = Buffer.alloc(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      this.buf[i * 3] = bg[0];
      this.buf[i * 3 + 1] = bg[1];
      this.buf[i * 3 + 2] = bg[2];
    }
  }
  px(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.buf[i] = c[0];
    this.buf[i + 1] = c[1];
    this.buf[i + 2] = c[2];
  }
  rect(x: number, y: number, w: number, h: number, c: RGB): void {
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + w; xx++) this.px(xx, yy, c);
  }
  hline(x0: number, x1: number, y: number, c: RGB): void {
    for (let x = x0; x <= x1; x++) this.px(x, y, c);
  }
  vline(x: number, y0: number, y1: number, c: RGB): void {
    for (let y = y0; y <= y1; y++) this.px(x, y, c);
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.px(x, y, c);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x += sx; }
      if (e2 <= dx) { err += dx; y += sy; }
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB): void {
    for (let y = -r; y <= r; y++)
      for (let x = -r; x <= r; x++)
        if (x * x + y * y <= r * r) this.px(cx + x, cy + y, c);
  }
  ring(cx: number, cy: number, r: number, c: RGB): void {
    for (let a = 0; a < 360; a += 4) {
      const rad = (a * Math.PI) / 180;
      this.px(Math.round(cx + r * Math.cos(rad)), Math.round(cy + r * Math.sin(rad)), c);
    }
  }
  // Filled triangle (scanline).
  tri(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, c: RGB): void {
    const minY = Math.min(y0, y1, y2);
    const maxY = Math.max(y0, y1, y2);
    for (let y = minY; y <= maxY; y++) {
      const xs: number[] = [];
      const edges: Array<[number, number, number, number]> = [[x0, y0, x1, y1], [x1, y1, x2, y2], [x2, y2, x0, y0]];
      for (const [ax, ay, bx, by] of edges) {
        if ((ay <= y && by > y) || (by <= y && ay > y)) {
          xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
        }
      }
      if (xs.length >= 2) {
        const lo = Math.ceil(Math.min(xs[0], xs[1]));
        const hi = Math.floor(Math.max(xs[0], xs[1]));
        for (let x = lo; x <= hi; x++) this.px(x, y, c);
      }
    }
  }
  // Filled polygon (scanline, even-odd).
  poly(pts: Array<[number, number]>, c: RGB): void {
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of pts) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
    for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[(i + 1) % pts.length];
        if ((ay <= y && by > y) || (by <= y && ay > y)) {
          xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.ceil(xs[k]); x <= Math.floor(xs[k + 1]); x++) this.px(x, y, c);
      }
    }
    // Outline.
    for (let i = 0; i < pts.length; i++) {
      const [ax, ay] = pts[i];
      const [bx, by] = pts[(i + 1) % pts.length];
      this.line(ax, ay, bx, by, LANDLINE);
    }
  }
  star(cx: number, cy: number, r: number, c: RGB): void {
    // 5-point star, filled by triangles from the centre.
    const pts: Array<[number, number]> = [];
    for (let i = 0; i < 10; i++) {
      const rad = (Math.PI / 5) * i - Math.PI / 2;
      const rr = i % 2 === 0 ? r : Math.round(r * 0.45);
      pts.push([Math.round(cx + rr * Math.cos(rad)), Math.round(cy + rr * Math.sin(rad))]);
    }
    for (let i = 0; i < 10; i++) {
      this.tri(cx, cy, pts[i][0], pts[i][1], pts[(i + 1) % 10][0], pts[(i + 1) % 10][1], c);
    }
  }
}

// ---------------------------------------------------------------- 5x7 font
// Each glyph: 7 rows, each a 5-bit number (bit 4 = leftmost pixel).
const FONT: Record<string, number[]> = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30],
  C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 15], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12],
  K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 21, 19, 17, 17, 17],
  O: [14, 17, 17, 17, 17, 17, 14], P: [30, 17, 17, 30, 16, 16, 16],
  Q: [14, 17, 17, 17, 21, 18, 13], R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30], T: [31, 4, 4, 4, 4, 4, 4],
  U: [17, 17, 17, 17, 17, 17, 14], V: [17, 17, 17, 17, 17, 10, 4],
  W: [17, 17, 17, 21, 21, 21, 10], X: [17, 17, 10, 4, 10, 17, 17],
  Y: [17, 17, 10, 4, 4, 4, 4], Z: [31, 1, 2, 4, 8, 16, 31],
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 6, 8, 16, 31], '3': [31, 2, 4, 2, 1, 17, 14],
  '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 30, 1, 1, 17, 14],
  '6': [14, 16, 30, 17, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14], '9': [14, 17, 17, 15, 1, 1, 14],
  ' ': [0, 0, 0, 0, 0, 0, 0], '.': [0, 0, 0, 0, 0, 12, 12],
  ',': [0, 0, 0, 0, 12, 4, 8], ':': [0, 12, 12, 0, 12, 12, 0],
  ';': [0, 12, 12, 0, 12, 4, 8], '-': [0, 0, 0, 31, 0, 0, 0],
  '(': [2, 4, 8, 8, 8, 4, 2], ')': [8, 4, 2, 2, 2, 4, 8],
  '/': [1, 1, 2, 2, 4, 8, 16], '%': [25, 25, 2, 4, 8, 19, 19],
  $: [4, 15, 20, 14, 5, 30, 4], "'": [4, 4, 8, 0, 0, 0, 0],
  '!': [4, 4, 4, 4, 4, 0, 4], '?': [14, 17, 1, 6, 4, 0, 4],
  '+': [0, 4, 4, 31, 4, 4, 0], '=': [0, 0, 31, 0, 31, 0, 0],
  '&': [12, 18, 20, 8, 21, 18, 13], '"': [10, 10, 10, 0, 0, 0, 0],
  '•': [0, 0, 14, 14, 14, 0, 0], '[': [14, 8, 8, 8, 8, 8, 14],
  ']': [14, 2, 2, 2, 2, 2, 14],
};
function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale;
}
function drawText(cv: Canvas, s: string, x: number, y: number, scale: number, c: RGB): void {
  // Pixel text needs integer coordinates: a fractional x silently draws nothing
  // (Buffer indices must be integers), which blanked the numbers strip.
  x = Math.round(x);
  y = Math.round(y);
  let cx = x;
  for (const ch of s) {
    const g = FONT[ch] ?? FONT['?'];
    for (let row = 0; row < 7; row++) {
      for (let col = 0; col < 5; col++) {
        if (g[row] & (1 << (4 - col))) {
          cv.rect(cx + col * scale, y + row * scale, scale, scale, c);
        }
      }
    }
    cx += 6 * scale;
  }
}
function drawTextC(cv: Canvas, s: string, cx: number, y: number, scale: number, c: RGB): void {
  drawText(cv, s, cx - Math.floor(textWidth(s, scale) / 2), y, scale, c);
}
// Greedy word wrap; returns at most maxLines lines.
function wrap(s: string, maxChars: number, maxLines: number): string[] {
  const words = s.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur === '') cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines) return lines;
    }
  }
  if (cur !== '' && lines.length < maxLines) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- the news
// 50 stories first reported on Thursday 26 November 2026, each with place,
// source and region. Headlines are kept short so they fit two lines in the
// story columns. Claims are labelled CLAIM in the meta line.
type Story = {
  h: string; place: string; src: string; region: string;
  lat: number; lon: number; icon: string; claim: boolean;
};
const STORIES: Story[] = [
  // MIDDLE EAST
  { h: 'OIL UP ON IRAN MINE CLAIMS', place: 'STRAIT OF HORMUZ', src: 'REUTERS', region: 'MIDDLE EAST', lat: 26.5, lon: 56.3, icon: 'tanker', claim: true },
  { h: 'COALITION HITS 7 PROVINCES', place: 'HODEIDAH, YEMEN', src: 'AL JAZEERA', region: 'MIDDLE EAST', lat: 14.8, lon: 42.95, icon: '', claim: false },
  { h: 'WAR FEARS GROW OVER IRAN', place: 'TEHRAN', src: 'AP', region: 'MIDDLE EAST', lat: 35.7, lon: 51.4, icon: '', claim: false },
  { h: 'ISRAEL KILLS HAMAS CHIEF', place: 'GAZA CITY', src: 'BBC', region: 'MIDDLE EAST', lat: 31.5, lon: 34.45, icon: 'shield', claim: false },
  { h: 'NETANYAHU TRIAL MAY END', place: 'JERUSALEM', src: 'BBC', region: 'MIDDLE EAST', lat: 31.77, lon: 35.21, icon: 'gavel', claim: false },
  { h: 'IRAQ COURT: OIL UNDER BAGHDAD', place: 'BAGHDAD', src: 'AL JAZEERA', region: 'MIDDLE EAST', lat: 33.3, lon: 44.4, icon: '', claim: false },
  { h: 'ISIL BOMBER KILLS TWO IN SYRIA', place: 'HASAKEH, SYRIA', src: 'AL JAZEERA', region: 'MIDDLE EAST', lat: 36.5, lon: 40.75, icon: '', claim: false },
  { h: 'TURKEY PROBES EX-BANK CHIEF', place: 'ANKARA', src: 'REUTERS', region: 'MIDDLE EAST', lat: 39.9, lon: 32.85, icon: '', claim: false },
  { h: 'SAUDIS: WE CAN FUND LONG WAR', place: 'RIYADH', src: 'AFP', region: 'MIDDLE EAST', lat: 24.7, lon: 46.7, icon: '', claim: false },
  // EUROPE
  { h: 'EU SPLIT OVER EUR 45BN LOAN', place: 'BRUSSELS', src: 'REUTERS', region: 'EUROPE', lat: 50.85, lon: 4.35, icon: '', claim: false },
  { h: 'EU BUDGET: EUR 2TN ON TABLE', place: 'BRUSSELS', src: 'BBC', region: 'EUROPE', lat: 50.85, lon: 4.35, icon: 'coin', claim: false },
  { h: 'POLAND: NATO DOWN MISSILES', place: 'WARSAW', src: 'GUARDIAN', region: 'EUROPE', lat: 52.2, lon: 21.0, icon: 'flag', claim: false },
  { h: 'KYIV WAITS ON US FOR TALKS', place: 'KYIV', src: 'AL JAZEERA', region: 'EUROPE', lat: 50.45, lon: 30.52, icon: '', claim: false },
  { h: 'JOHNSON: SEND TROOPS TO UKRAINE', place: 'LONDON', src: 'BBC', region: 'EUROPE', lat: 51.5, lon: -0.12, icon: '', claim: false },
  { h: 'SPAIN: PP LEADS BEFORE VOTE', place: 'MADRID', src: 'BBC', region: 'EUROPE', lat: 40.4, lon: -3.7, icon: 'ballot', claim: false },
  { h: 'SPAIN PROBES TIKTOK ABUSE', place: 'MADRID', src: 'AP', region: 'EUROPE', lat: 40.4, lon: -3.7, icon: '', claim: false },
  { h: 'GREEK WORKERS STRIKE 24 HOURS', place: 'ATHENS', src: 'EURONEWS', region: 'EUROPE', lat: 37.98, lon: 23.72, icon: 'flag', claim: false },
  { h: 'POPE: ACT ON CLIMATE NOW', place: 'VATICAN', src: 'AP', region: 'EUROPE', lat: 41.9, lon: 12.45, icon: '', claim: false },
  { h: 'LIVERPOOL BEAT BRUGGE 3-0', place: 'BRUGES', src: 'BBC', region: 'EUROPE', lat: 51.2, lon: 3.22, icon: 'trophy', claim: false },
  // NORTH AMERICA
  { h: 'US TARIFFS: CHINA 20%, INDIA 25%', place: 'WASHINGTON', src: 'REUTERS', region: 'NORTH AMERICA', lat: 38.9, lon: -77.0, icon: 'chart', claim: false },
  { h: 'NASDAQ NEARS BEAR MARKET', place: 'NEW YORK', src: 'CNBC', region: 'NORTH AMERICA', lat: 40.7, lon: -74.0, icon: 'chart', claim: false },
  { h: 'HUANG BACK AT NVIDIA', place: 'SANTA CLARA', src: 'REUTERS', region: 'NORTH AMERICA', lat: 37.35, lon: -121.95, icon: '', claim: false },
  { h: 'HUAWEI GUILTY ON 10 COUNTS', place: 'NEW YORK', src: 'AP', region: 'NORTH AMERICA', lat: 40.7, lon: -74.0, icon: 'gavel', claim: false },
  { h: 'FCC OKS 1M SPACEX SATELLITES', place: 'WASHINGTON', src: 'BBC', region: 'NORTH AMERICA', lat: 38.9, lon: -77.0, icon: 'rocket', claim: false },
  { h: 'MACY PARADE DELAYED BY STORM', place: 'NEW YORK', src: 'BBC', region: 'NORTH AMERICA', lat: 40.7, lon: -74.0, icon: '', claim: false },
  { h: 'KING TIDES FLOOD CALIFORNIA', place: 'PACIFICA', src: 'GUARDIAN', region: 'NORTH AMERICA', lat: 37.6, lon: -122.5, icon: 'cloud', claim: false },
  { h: 'FEDEX JET OVERSHOOTS MIAMI', place: 'MIAMI', src: 'AP', region: 'NORTH AMERICA', lat: 25.8, lon: -80.2, icon: 'plane', claim: false },
  // ASIA-PACIFIC
  { h: 'US CHIP CURBS HIT CHINA AI', place: 'BEIJING', src: 'REUTERS', region: 'ASIA-PACIFIC', lat: 39.9, lon: 116.4, icon: '', claim: false },
  { h: 'MINIMAX DATA ACCESSED', place: 'BEIJING', src: 'REUTERS', region: 'ASIA-PACIFIC', lat: 39.9, lon: 116.4, icon: '', claim: false },
  { h: 'MUMBAI MARKS 18 YEARS SINCE 26/11', place: 'MUMBAI', src: 'BBC', region: 'ASIA-PACIFIC', lat: 19.07, lon: 72.87, icon: '', claim: false },
  { h: 'TEAR GAS AT DHAKA PROTESTS', place: 'DHAKA', src: 'REUTERS', region: 'ASIA-PACIFIC', lat: 23.8, lon: 90.4, icon: 'flame', claim: false },
  { h: '13 DEAD IN JAVA MINE FLOOD', place: 'WEST JAVA', src: 'REUTERS', region: 'ASIA-PACIFIC', lat: -6.9, lon: 107.6, icon: 'pick', claim: false },
  { h: 'INDONESIA NICKEL LAUNDERING CASE', place: 'JAKARTA', src: 'REUTERS', region: 'ASIA-PACIFIC', lat: -6.2, lon: 106.8, icon: '', claim: false },
  { h: 'N KOREA VOWS MORE NUKES', place: 'PYONGYANG', src: 'AL JAZEERA', region: 'ASIA-PACIFIC', lat: 39.0, lon: 125.75, icon: '', claim: false },
  { h: 'N KOREA EXPELS SWISS DIPLOMAT', place: 'PYONGYANG', src: 'AP', region: 'ASIA-PACIFIC', lat: 39.0, lon: 125.75, icon: '', claim: false },
  { h: 'KOREA RAISES RATE TO 3.25%', place: 'SEOUL', src: 'YONHAP', region: 'ASIA-PACIFIC', lat: 37.57, lon: 126.98, icon: 'coin', claim: false },
  // AFRICA
  { h: 'CAIRO FUEL FIRE KILLS 31', place: 'CAIRO', src: 'BBC', region: 'AFRICA', lat: 30.0, lon: 31.2, icon: 'flame', claim: false },
  { h: 'EBOLA CASES PASS 12,000 IN CONGO', place: 'ITURI, DR CONGO', src: 'REUTERS', region: 'AFRICA', lat: 1.7, lon: 29.7, icon: '', claim: false },
  { h: 'SUDAN DRONES KILL 15 IN BLUE NILE', place: 'DAMAZIN, SUDAN', src: 'AP', region: 'AFRICA', lat: 11.8, lon: 34.4, icon: '', claim: false },
  { h: 'SUDAN REJECTS ETHIOPIA TALKS', place: 'KHARTOUM', src: 'AP', region: 'AFRICA', lat: 15.6, lon: 32.5, icon: '', claim: false },
  { h: 'COURT AXES RAMAPHOSA REPORT', place: 'CAPE TOWN', src: 'AFRICANEWS', region: 'AFRICA', lat: -33.9, lon: 18.4, icon: '', claim: false },
  { h: 'SENEGAL GET AFCON TITLE BACK', place: 'LAUSANNE', src: 'NPR', region: 'AFRICA', lat: 46.5, lon: 6.6, icon: 'trophy', claim: false },
  { h: 'UK SENDS REFUGEES TO ESWATINI', place: 'MBABANE', src: 'BBC', region: 'AFRICA', lat: -26.3, lon: 31.1, icon: '', claim: false },
  // LATIN AMERICA
  { h: '76 FREED IN CARTAGENA SIEGE', place: 'CARTAGENA', src: 'BBC', region: 'LATIN AMERICA', lat: 10.4, lon: -75.5, icon: 'shield', claim: false },
  { h: 'BRAZIL PULLS ENVOY FROM ARGENTINA', place: 'BUENOS AIRES', src: 'MERCOPRESS', region: 'LATIN AMERICA', lat: -34.6, lon: -58.4, icon: '', claim: false },
  { h: 'BARRETO WINS MISS UNIVERSE', place: 'SAN JUAN', src: 'EURONEWS', region: 'LATIN AMERICA', lat: 18.47, lon: -66.1, icon: 'trophy', claim: false },
  { h: 'COSTA RICA SEEKS DRUG LORD WIFE', place: 'SAN JOSE', src: 'AP', region: 'LATIN AMERICA', lat: 9.93, lon: -84.08, icon: '', claim: false },
  // GLOBAL
  { h: 'HERA SNAPS DIMORPHOS CRATER', place: 'DEEP SPACE', src: 'ESA', region: 'GLOBAL', lat: 49.9, lon: 8.65, icon: 'rocket', claim: false },
  { h: 'PIG KIDNEY: ONE YEAR OFF DIALYSIS', place: 'BOSTON', src: 'CBC', region: 'GLOBAL', lat: 42.36, lon: -71.06, icon: '', claim: false },
  { h: 'RED SEA LAKES FOUND MILE DEEP', place: 'RED SEA', src: 'SCIENCE DAILY', region: 'GLOBAL', lat: 20.0, lon: 38.0, icon: '', claim: false },
];

// By the numbers: 8 figures from the day.
const NUMBERS: Array<[string, string]> = [
  ['25%', 'INDIA TARIFF RATE'],
  ['31', 'KILLED, CAIRO FUEL FIRE'],
  ['12,021', 'EBOLA CASES IN CONGO'],
  ['3.25%', 'BANK OF KOREA RATE'],
  ['+26%', 'UK ENERGY BILLS IN JAN'],
  ['76', 'HOSTAGES FREED, CARTAGENA'],
  ['1M', 'SPACEX SATELLITES OKD'],
  ['15', 'KILLED, SUDAN DRONE STRIKES'],
];

// The day in UTC: 10 moments, first reported at these times.
const TIMELINE: Array<[string, string]> = [
  ['01:37', 'OIL UP ON IRAN CLAIMS'],
  ['02:05', 'KOREA RATE 3.25%'],
  ['03:12', 'HUAWEI GUILTY VERDICT'],
  ['04:48', 'EU SPLIT OVER 45BN LOAN'],
  ['05:29', 'EBOLA CASES PASS 12,000'],
  ['06:15', 'JAVA MINE RESCUE RESUMES'],
  ['07:00', 'TURKEY PROBES EX-BANK CHIEF'],
  ['07:45', 'FCC OKS 1M SATELLITES'],
  ['08:02', 'CARTAGENA HOSTAGES FREED'],
  ['08:11', 'TARIFFS: CHINA 20%, INDIA 25%'],
];

// ---------------------------------------------------------------- world map
// Simplified continent outlines as [lon, lat] pairs (equirectangular).
const CONTINENTS: Array<Array<[number, number]>> = [
  // North America
  [[-168, 66], [-140, 70], [-120, 72], [-95, 80], [-75, 72], [-60, 60], [-55, 47], [-70, 42], [-75, 35], [-80, 26], [-85, 20], [-90, 15], [-97, 16], [-105, 20], [-115, 30], [-125, 40], [-125, 50], [-140, 60], [-155, 58], [-165, 60]],
  // South America
  [[-80, 10], [-70, 11], [-60, 8], [-50, 0], [-35, -8], [-40, -20], [-48, -28], [-58, -35], [-65, -45], [-70, -55], [-73, -40], [-72, -20], [-78, -5], [-80, 5]],
  // Africa
  [[-17, 15], [-10, 30], [0, 35], [10, 37], [20, 32], [32, 31], [35, 28], [40, 15], [48, 11], [51, 12], [43, 0], [40, -10], [35, -20], [32, -29], [25, -34], [18, -35], [12, -18], [9, 4], [-8, 5], [-13, 8]],
  // Europe
  [[-10, 36], [-9, 43], [-2, 48], [0, 50], [5, 53], [8, 57], [10, 59], [18, 56], [21, 55], [24, 58], [28, 60], [30, 62], [28, 70], [20, 70], [12, 68], [5, 60], [-5, 58], [-10, 52], [-10, 43], [-6, 36]],
  // Asia
  [[30, 62], [40, 68], [60, 69], [75, 73], [90, 75], [110, 76], [130, 72], [150, 70], [170, 66], [178, 65], [162, 60], [158, 52], [142, 50], [140, 40], [130, 35], [127, 35], [122, 30], [120, 25], [110, 20], [108, 12], [105, 8], [100, 8], [97, 15], [92, 21], [88, 22], [80, 15], [77, 8], [72, 20], [66, 25], [60, 25], [57, 27], [52, 28], [48, 30], [44, 29], [40, 32], [36, 36], [33, 36], [30, 36], [28, 42], [30, 50], [32, 55]],
  // Australia
  [[113, -22], [114, -30], [115, -35], [120, -34], [129, -32], [132, -32], [135, -35], [140, -38], [145, -38], [150, -37], [153, -32], [153, -27], [150, -23], [146, -19], [142, -15], [142, -11], [136, -12], [135, -15], [132, -12], [130, -13], [126, -14], [122, -17], [118, -20]],
];

// ---------------------------------------------------------------- pictograms
// 22 small drawn pictures, one beside each featured story. All drawn from
// rectangles, lines, circles and triangles — no images, no text.
function drawIcon(cv: Canvas, kind: string, x: number, y: number, s: number, c: RGB): void {
  const u = s / 16; // unit
  const X = (v: number) => Math.round(x + v * u);
  const Y = (v: number) => Math.round(y + v * u);
  if (kind === 'tanker') {
    cv.rect(X(1), Y(9), Math.round(14 * u), Math.round(4 * u), c);
    cv.rect(X(10), Y(5), Math.round(3 * u), Math.round(4 * u), c);
    cv.line(X(1), Y(13), X(15), Y(13), BLUE);
    cv.line(X(3), Y(14), X(13), Y(14), BLUE);
  } else if (kind === 'flame') {
    cv.tri(X(8), Y(1), X(4), Y(10), X(12), Y(10), c);
    cv.tri(X(8), Y(6), X(5), Y(14), X(11), Y(14), c);
    cv.rect(X(7), Y(13), Math.round(2 * u), Math.round(2 * u), c);
  } else if (kind === 'gavel') {
    cv.line(X(3), Y(13), X(13), Y(3), c);
    cv.rect(X(2), Y(2), Math.round(5 * u), Math.round(3 * u), c);
    cv.rect(X(10), Y(9), Math.round(4 * u), Math.round(2 * u), c);
    cv.hline(X(1), X(15), Y(15), c);
  } else if (kind === 'flag') {
    cv.vline(X(4), Y(2), Y(14), c);
    cv.tri(X(4), Y(2), X(14), Y(5), X(4), Y(8), c);
    cv.hline(X(2), X(8), Y(15), c);
  } else if (kind === 'chart') {
    cv.hline(X(1), X(15), Y(14), c);
    cv.vline(X(2), Y(2), Y(14), c);
    cv.line(X(3), Y(11), X(7), Y(7), c);
    cv.line(X(7), Y(7), X(10), Y(9), c);
    cv.line(X(10), Y(9), X(14), Y(3), c);
    cv.tri(X(14), Y(3), X(12), Y(3), X(14), Y(5), c);
  } else if (kind === 'coin') {
    cv.circle(X(8), Y(8), Math.round(6 * u), c);
    cv.circle(X(8), Y(8), Math.round(3 * u), PAPER);
    cv.rect(X(7), Y(5), Math.round(2 * u), Math.round(6 * u), c);
  } else if (kind === 'ballot') {
    cv.rect(X(2), Y(4), Math.round(12 * u), Math.round(10 * u), c);
    cv.rect(X(6), Y(2), Math.round(4 * u), Math.round(2 * u), PAPER);
    cv.line(X(5), Y(10), X(7), Y(12), LIGHT);
    cv.line(X(7), Y(12), X(12), Y(6), LIGHT);
  } else if (kind === 'plane') {
    cv.tri(X(2), Y(8), X(14), Y(8), X(8), Y(5), c);
    cv.tri(X(7), Y(8), X(11), Y(8), X(9), Y(12), c);
    cv.rect(X(2), Y(7), Math.round(12 * u), Math.round(2 * u), c);
  } else if (kind === 'rocket') {
    cv.tri(X(8), Y(1), X(5), Y(7), X(11), Y(7), c);
    cv.rect(X(5), Y(7), Math.round(6 * u), Math.round(5 * u), c);
    cv.tri(X(5), Y(8), X(2), Y(12), X(5), Y(12), c);
    cv.tri(X(11), Y(8), X(14), Y(12), X(11), Y(12), c);
    cv.tri(X(8), Y(12), X(6), Y(15), X(10), Y(15), GOLD);
  } else if (kind === 'pick') {
    cv.line(X(4), Y(3), X(12), Y(3), c);
    cv.line(X(8), Y(3), X(11), Y(13), c);
    cv.tri(X(3), Y(3), X(13), Y(3), X(8), Y(1), c);
  } else if (kind === 'trophy') {
    cv.rect(X(6), Y(2), Math.round(4 * u), Math.round(6 * u), c);
    cv.rect(X(4), Y(2), Math.round(2 * u), Math.round(3 * u), c);
    cv.rect(X(10), Y(2), Math.round(2 * u), Math.round(3 * u), c);
    cv.rect(X(7), Y(8), Math.round(2 * u), Math.round(4 * u), c);
    cv.rect(X(4), Y(12), Math.round(8 * u), Math.round(2 * u), c);
  } else if (kind === 'ship') {
    cv.tri(X(8), Y(2), X(8), Y(9), X(12), Y(9), c);
    cv.rect(X(3), Y(9), Math.round(10 * u), Math.round(3 * u), c);
    cv.line(X(1), Y(13), X(15), Y(13), BLUE);
  } else if (kind === 'cloud') {
    cv.circle(X(6), Y(8), Math.round(4 * u), c);
    cv.circle(X(10), Y(7), Math.round(4 * u), c);
    cv.rect(X(3), Y(8), Math.round(10 * u), Math.round(4 * u), c);
    cv.line(X(5), Y(13), X(4), Y(15), BLUE);
    cv.line(X(8), Y(13), X(7), Y(15), BLUE);
    cv.line(X(11), Y(13), X(10), Y(15), BLUE);
  } else if (kind === 'shield') {
    cv.tri(X(8), Y(2), X(3), Y(4), X(3), Y(9), c);
    cv.tri(X(8), Y(2), X(13), Y(4), X(13), Y(9), c);
    cv.tri(X(3), Y(9), X(13), Y(9), X(8), Y(14), c);
    cv.line(X(6), Y(8), X(8), Y(10), LIGHT);
    cv.line(X(8), Y(10), X(11), Y(6), LIGHT);
  }
}

// ---------------------------------------------------------------- layout
const MARGIN = 14;
const COL_X = [14, 266, 518, 770];
const COL_W = 240;
const STORY_PITCH = 45;
const STORIES_TOP = 392;

function regionTag(region: string): string {
  if (region === 'MIDDLE EAST') return 'ME';
  if (region === 'EUROPE') return 'EU';
  if (region === 'NORTH AMERICA') return 'N AM';
  if (region === 'ASIA-PACIFIC') return 'ASIA';
  if (region === 'AFRICA') return 'AFR';
  if (region === 'LATIN AMERICA') return 'LATAM';
  return 'GLOB';
}

function drawHeader(cv: Canvas): void {
  cv.hline(MARGIN, W - MARGIN, 12, INK);
  drawTextC(cv, 'THE WORLD IN ONE DAY', W / 2, 18, 4, INK);
  drawTextC(cv, 'THURSDAY 26 NOVEMBER 2026', W / 2, 50, 2, RED);
  drawTextC(cv, '50 STORIES  •  7 REGIONS  •  22 DRAWN PICTURES  •  DATE-CHECKED', W / 2, 68, 1, INK);
  cv.hline(MARGIN, W - MARGIN, 82, INK);
}

function drawMap(cv: Canvas): void {
  drawText(cv, 'WHERE IT HAPPENED - EVERY STORY ON THE MAP', MARGIN, 90, 1, INK);
  drawText(cv, 'GOLD STAR = FEATURED STORY', W - MARGIN - textWidth('GOLD STAR = FEATURED STORY', 1), 90, 1, GOLD);
  const x0 = MARGIN;
  const y0 = 102;
  const x1 = W - MARGIN;
  const y1 = 242;
  cv.rect(x0, y0, x1 - x0, y1 - y0, LIGHT);
  const px = (lon: number) => x0 + ((lon + 180) / 360) * (x1 - x0);
  const py = (lat: number) => y0 + ((83 - lat) / 139) * (y1 - y0);
  for (const cont of CONTINENTS) {
    cv.poly(cont.map(([lon, lat]): [number, number] => [Math.round(px(lon)), Math.round(py(lat))]), LAND);
  }
  const labels: Array<[number, number, string]> = [
    [-105, 50, 'NORTH AMERICA'], [-60, -12, 'SOUTH AMERICA'], [12, 60, 'EUROPE'],
    [18, 8, 'AFRICA'], [48, 15, 'MIDDLE EAST'], [95, 48, 'ASIA'], [134, -25, 'AUSTRALIA'],
  ];
  for (const [lon, lat, s] of labels) drawText(cv, s, Math.round(px(lon)), Math.round(py(lat)), 1, GREY);
  // Story dots, with a deterministic nudge when two land on each other.
  const placed: Array<[number, number]> = [];
  for (const st of STORIES) {
    let dx = Math.round(px(st.lon));
    let dy = Math.round(py(st.lat));
    for (const [ox, oy] of placed) {
      if (Math.abs(dx - ox) < 7 && Math.abs(dy - oy) < 7) { dx += 8; dy += 3; }
    }
    placed.push([dx, dy]);
    if (st.icon !== '') cv.star(dx, dy, 5, GOLD);
    else cv.circle(dx, dy, 3, RED);
  }
  // Map border.
  cv.hline(x0, x1, y0, INK);
  cv.hline(x0, x1, y1, INK);
  cv.vline(x0, y0, y1, INK);
  cv.vline(x1, y0, y1, INK);
}

function drawNumbers(cv: Canvas): void {
  drawText(cv, 'BY THE NUMBERS', MARGIN, 250, 1, INK);
  const boxW = 123;
  for (let i = 0; i < NUMBERS.length; i++) {
    const bx = 16 + i * 124;
    cv.rect(bx, 262, boxW, 42, LIGHT);
    cv.hline(bx, bx + boxW, 262, GREY);
    cv.hline(bx, bx + boxW, 304, GREY);
    cv.vline(bx, 262, 304, GREY);
    cv.vline(bx + boxW, 262, 304, GREY);
    const [val, lab] = NUMBERS[i];
    drawTextC(cv, val, bx + boxW / 2, 266, 2, RED);
    const lines = wrap(lab, 20, 2);
    lines.forEach((ln, k) => drawTextC(cv, ln, bx + boxW / 2, 282 + k * 8, 1, INK));
  }
}

function drawTimeline(cv: Canvas): void {
  drawText(cv, 'THE DAY IN UTC - FIRST REPORTED', MARGIN, 312, 1, INK);
  const slot = (W - 2 * MARGIN) / TIMELINE.length;
  cv.hline(MARGIN, W - MARGIN, 338, INK);
  TIMELINE.forEach(([t, label], i) => {
    const cx = MARGIN + (i + 0.5) * slot;
    drawTextC(cv, t, cx, 324, 1, RED);
    cv.vline(Math.round(cx), 334, 342, RED);
    const lines = wrap(label, 15, 2);
    lines.forEach((ln, k) => drawTextC(cv, ln, cx, 346 + k * 8, 1, INK));
  });
}

function drawStories(cv: Canvas): void {
  cv.hline(MARGIN, W - MARGIN, 368, INK);
  drawText(cv, '50 STORIES - READ DOWN EACH COLUMN', MARGIN, 374, 1, INK);
  drawText(cv, 'PLACE - SOURCE - REGION', W - MARGIN - textWidth('PLACE - SOURCE - REGION', 1), 374, 1, GREY);
  // Columns of 13, 13, 13, 11 stories, in importance order.
  const colOf = (i: number) => (i < 13 ? 0 : i < 26 ? 1 : i < 39 ? 2 : 3);
  const rowOf = (i: number) => (i < 13 ? i : i < 26 ? i - 13 : i < 39 ? i - 26 : i - 39);
  STORIES.forEach((st, i) => {
    const col = colOf(i);
    const row = rowOf(i);
    const x = COL_X[col];
    const y = STORIES_TOP + row * STORY_PITCH;
    const hasIcon = st.icon !== '';
    const tx = hasIcon ? x + 20 : x;
    const maxChars = hasIcon ? 18 : 20;
    if (hasIcon) drawIcon(cv, st.icon, x + 1, y - 1, 16, INK);
    const lines = wrap(st.h, maxChars, 2);
    if (lines.join(' ') !== st.h) {
      // Headline did not fit in two lines: warn on stderr (checked in testing).
      console.error('HEADLINE OVERFLOW: ' + st.h + ' -> ' + lines.join(' / '));
    }
    lines.forEach((ln, k) => drawText(cv, ln, tx, y + k * 15, 2, INK));
    const meta = (st.place + ' - ' + st.src + ' - ' + regionTag(st.region) + (st.claim ? ' - CLAIM' : '')).slice(0, 40);
    drawText(cv, meta, x, y + 32, 1, GREY);
  });
}

function drawFooter(cv: Canvas): void {
  cv.hline(MARGIN, W - MARGIN, 986, INK);
  drawTextC(
    cv,
    'DATE CHECK: EVERY STORY FIRST REPORTED 26 NOV 2026 - CLAIMS MARKED CLAIM',
    W / 2,
    994,
    1,
    INK,
  );
  drawTextC(
    cv,
    'SOURCES: BBC REUTERS AP AFP AL JAZEERA GUARDIAN CNBC EURONEWS YONHAP NPR ESA CBC',
    W / 2,
    1004,
    1,
    GREY,
  );
}

function main(): void {
  const cv = new Canvas(W, H, PAPER as RGB);
  drawHeader(cv);
  drawMap(cv);
  drawNumbers(cv);
  drawTimeline(cv);
  drawStories(cv);
  drawFooter(cv);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'entry.png'), encodePNG(cv.buf, W, H));
  console.log('wrote entry.png: ' + STORIES.length + ' stories, ' + STORIES.filter((s) => s.icon !== '').length + ' drawn pictures');
}

main();
