// Headless test av Blobb-motoren: henter <script id="engine"> fra index.html og kjører den i Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const src = html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1];
const sandbox = { Math, Object, Array, String, Number, console };
sandbox.globalThis = sandbox;
vm.runInNewContext(src, sandbox);
const { createWorld, CFG, T, massOf, viewScale } = sandbox.BlobbEngine;

function seeded(seed = 1) { return () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646; }
const EMPTY = { FOOD_COUNT: 0, VIRUS_COUNT: 0, BOT_COUNT: 0 };
function setup(cfg = {}) {
  const w = createWorld({ rng: seeded(7), cfg: { ...EMPTY, ...cfg } });
  const p = w.addPlayer('A');
  return { w, p };
}
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const total = p => p.cells.reduce((s, c) => s + massOf(c.r), 0);

test('bevegelse: fart = min(d, 2.2*r^-0.45*40)', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, 100);
  p.tx = 8000; p.ty = 4500;
  w.step();
  near(p.cells[0].x - 4500, 2.2 * Math.pow(100, -0.45) * 40);
  p.tx = p.cells[0].x + 1; w.step();
  near(p.cells[0].x, p.tx);
});

test('splitt: halv masse, boost 780*r^0.0122, avtar med 1/9 per tick', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, 100);
  p.tx = 9000; p.ty = 4500; p.speedMul = 0; p.splitQueue = 1;
  w.step();
  assert.equal(p.cells.length, 2);
  for (const c of p.cells) near(c.r, 100 / Math.SQRT2);
  const child = p.cells[1];
  const B = 780 * Math.pow(100 / Math.SQRT2, 0.0122);
  near(child.boost, B * 8 / 9);
  near(child.x - 4500, B / 9);
});

test('splitt-grense 20 masse, én split per tick, maks 16 celler', () => {
  let { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(19.99 * 100)); p.splitQueue = 1; w.step();
  assert.equal(p.cells.length, 1);
  ({ w, p } = setup());
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(20 * 100)); p.splitQueue = 1; w.step();
  assert.equal(p.cells.length, 2);
  for (const c of p.cells) near(massOf(c.r), 10, 1e-6);
  ({ w, p } = setup());
  w.spawnPlayer(p, 4500, 4500, 200); p.splitQueue = 2; w.step();
  assert.equal(p.cells.length, 2, '2×: første split i første tick');
  w.step();
  assert.equal(p.cells.length, 4, '2×: andre split i neste tick');
  ({ w, p } = setup());
  w.spawnPlayer(p, 4500, 4500, 500); p.splitQueue = 4;
  for (let i = 0; i < 4; i++) w.step();
  assert.equal(p.cells.length, 16, '16-splitt over 4 tick');
  near(total(p), 2500, 1e-6);
  p.splitQueue = 1; w.step();
  assert.equal(p.cells.length, 16);
});

test('egne celler < 13 tick kolliderer ikke, deretter masseveid stiv push', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, 100);
  const b = w.addCell(p, 4550, 4500, 50);
  p.speedMul = 0; p.mergeAt = 1e9;
  w.step();
  near(p.cells[0].x, 4500); near(b.x, 4550);
  for (const c of p.cells) c.born = -20;
  p.mergeAt = 1e9;
  w.step();
  const [a] = p.cells;
  // to retninger per tick som i MultiOgar; større celle flytter seg mindre
  assert.ok(4500 - a.x > 0 && b.x - 4550 > 4 * (4500 - a.x) * 0.9, `a=${a.x} b=${b.x}`);
});

test('merge: felles timer, tak 30 s; egne celler smelter når d < R - r/3', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(400 * 100));
  p.speedMul = 0; p.splitQueue = 1;
  w.step();
  assert.equal(p.mergeAt - (w.tick - 1), Math.ceil((8 + 0.003 * 400) * 25), 'timer = (8 + 0,3 % av 400) s');
  const { w: w3, p: big } = setup();
  w3.spawnPlayer(big, 4500, 4500, Math.sqrt(20000 * 100)); big.speedMul = 0; big.splitQueue = 1;
  w3.step();
  assert.equal(big.mergeAt - (w3.tick - 1), 30 * 25, 'aldri over 30 s');
  const { w: w2, p: q } = setup();
  w2.spawnPlayer(q, 4000, 4500, 100); w2.addCell(q, 4000 + 100 - 50 / 3 + 0.5, 4500, 50);
  q.speedMul = 0; q.mergeAt = 1e9; for (const c of q.cells) c.born = -100;
  w2.step();
  assert.equal(q.cells.length, 2, 'ikke før timeren');
  q.mergeAt = 0;
  const two = q.cells.slice();
  two[1].x = two[0].x + 100 - 50 / 3 - 0.5;
  w2.step();
  assert.equal(q.cells.length, 1, 'smelter når overlapp er nok');
  near(massOf(q.cells[0].r), 125, 1e-6);
  assert.equal(w2.mergeFx.length, 1, 'glide-effekt meldt til grafikken');
});

test('spising: byttets masse * 1.25 <= egen masse og d < R - r/5', () => {
  const mk = (mBig, mSmall, dist = 0) => {
    const { w, p } = setup();
    const q = w.addPlayer('B');
    w.spawnPlayer(p, 4500, 4500, Math.sqrt(mBig * 100)); w.spawnPlayer(q, 4500 + dist, 4500, Math.sqrt(mSmall * 100));
    p.speedMul = q.speedMul = 0;
    w.step();
    return { p, q };
  };
  assert.equal(mk(124.9, 100).q.alive, true, '1.249 x masse: ikke spist');
  const r = mk(125.01, 100);
  assert.equal(r.q.alive, false, '1.25 x masse: spist');
  near(massOf(r.p.cells[0].r), 225.01, 1e-6);
  // dybde: R - r/5 for 370 vs 240 = 192.35 - 30.98 = 161.37
  assert.equal(mk(370, 240, 161.0).q.alive, false, 'innenfor dybden');
  assert.equal(mk(370, 240, 161.8).q.alive, true, 'utenfor dybden');
});

test('370 masse kjører rett over 240 masse og spiser den; splittet 2x185 kan ikke', () => {
  let { w, p } = setup();
  let q = w.addPlayer('B');
  w.spawnPlayer(p, 3000, 4500, Math.sqrt(37000)); w.spawnPlayer(q, 3600, 4500, Math.sqrt(24000));
  q.speedMul = 0; p.tx = 6000; p.ty = 4500;
  for (let i = 0; i < 250 && q.alive; i++) w.step();
  assert.equal(q.alive, false);
  assert.ok(w.totalMass(p) > 600, "370 + 240 minus litt decay");
  ({ w, p } = setup());
  q = w.addPlayer('B');
  w.spawnPlayer(p, 3000, 4500, Math.sqrt(18500)); w.addCell(p, 3000, 4800, Math.sqrt(18500));
  p.mergeAt = 1e9; // som etter en ekte splitt
  w.spawnPlayer(q, 3600, 4500, Math.sqrt(24000));
  q.speedMul = 0; p.tx = 6000; p.ty = 4500;
  for (let i = 0; i < 250; i++) w.step();
  assert.equal(q.alive, true, 'to celler på 185 er for små hver for seg');
});

test('eject: -30 masse, pellet 30 masse, cooldown 3 tick, min 40', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, 100);
  p.tx = 9000; p.ty = 4500; p.speedMul = 0; p.ejectHeld = true; // 100 -> 70 -> 40 -> 10, så stopp
  for (let i = 0; i < 6; i++) w.step();
  assert.equal(w.ejected.length, 2);
  near(massOf(p.cells[0].r), 100 - 2 * 30);
  near(massOf(w.ejected[0].r), 30);
  for (let i = 0; i < 6; i++) w.step();
  assert.equal(w.ejected.length, 3, '40 masse kan skyte ned til 10');
  near(massOf(p.cells[0].r), 10);
  for (let i = 0; i < 6; i++) w.step();
  assert.equal(w.ejected.length, 3, 'under 40 masse: ingen flere skudd');
  for (const e of w.ejected) assert.ok(e.x > 4500);
});

test('virus: teller pellets, skyter nytt virus etter 7', () => {
  const { w } = setup();
  const v = w.makeNode(T.VIRUS, 4500, 4500, 100); w.viruses.push(v);
  for (let i = 0; i < 7; i++) {
    assert.equal(w.viruses.length, 1);
    const e = w.makeNode(T.EJECT, 4500, 4500, CFG.EJECT_R); w.setBoost(e, 0, 0); w.ejected.push(e);
    w.step();
  }
  assert.equal(w.viruses.length, 2);
  near(w.viruses[0].r, 100);
  assert.ok(w.viruses[1].boost > 0);
});

test('virus-pop: 200 masse -> 9 celler (potens-av-2), masse bevart; 16 celler = ingen pop', () => {
  let { w, p } = setup();
  w.viruses.push(w.makeNode(T.VIRUS, 4500, 4500, 100));
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(200 * 100)); p.speedMul = 0;
  w.step();
  assert.equal(w.viruses.length, 0);
  assert.equal(p.cells.length, 9);
  near(total(p), 300, 1e-6);
  for (const c of p.cells.slice(1)) near(massOf(c.r), 300 / 9, 1e-6);
  // stor celle: halveringsfordeling, maks 16
  ({ w, p } = setup());
  w.viruses.push(w.makeNode(T.VIRUS, 4500, 4500, 100));
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(3000 * 100)); p.speedMul = 0;
  w.step();
  assert.equal(p.cells.length, 16);
  near(total(p), 3100, 1e-6);
  ({ w, p } = setup());
  w.spawnPlayer(p, 2000, 2000, 300);
  for (let i = 0; i < 15; i++) w.addCell(p, 300 + i * 100, 8000, 40);
  w.viruses.push(w.makeNode(T.VIRUS, 2000, 2000, 100)); p.speedMul = 0;
  w.step();
  assert.equal(p.cells.length, 16);
  near(p.cells[0].r, Math.sqrt(300 * 300 + 100 * 100));
});

test('decay hvert sekund (0.2 %) og auto-splitt ved r >= 1500', () => {
  let { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, 1000); p.speedMul = 0;
  for (let i = 0; i < 25; i++) w.step();
  near(p.cells[0].r, Math.sqrt(1000 * 1000 * 0.998));
  ({ w, p } = setup());
  w.spawnPlayer(p, 4500, 4500, 1501); p.speedMul = 0;
  w.step();
  assert.equal(p.cells.length, 2);
});

test('kartgrense reflekterer boost', () => {
  const { w } = setup();
  const e = w.makeNode(T.EJECT, CFG.MAP - 30, 4500, CFG.EJECT_R); w.setBoost(e, 780, 0); w.ejected.push(e);
  w.step();
  assert.ok(e.bdx < 0 && e.x <= CFG.MAP - 18.03 + 1e-9);
});

test('full simulering med 28 boter: stabil, ingen NaN, rask nok', () => {
  const w = createWorld({ rng: seeded(42) });
  w.populate();
  let deaths = 0; w.onDeath = () => deaths++;
  const t0 = performance.now();
  const N = 4500; // 3 minutter spilltid
  for (let i = 0; i < N; i++) w.step();
  const ms = (performance.now() - t0) / N;
  for (const n of [...w.cells, ...w.food, ...w.viruses, ...w.ejected]) {
    assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.r));
    assert.ok(n.x >= 0 && n.x <= CFG.MAP && n.y >= 0 && n.y <= CFG.MAP);
  }
  for (const p of w.players) assert.ok(p.cells.length <= 16);
  assert.ok(w.food.length > 2000);
  const top = w.leaderboard[0];
  console.log(`  ${ms.toFixed(2)} ms/tick, ${deaths} dødsfall, topp: ${top.p.name} ${Math.floor(top.mass)} masse, virus ${w.viruses.length}`);
  assert.ok(deaths > 0, 'boter bør spise hverandre');
  assert.ok(top.mass > 200, 'boter bør vokse');
  assert.ok(ms < 8);
});

test('startmasse 32, decay stopper ved 10', () => {
  const { w, p } = setup();
  w.spawnPlayer(p);
  near(massOf(p.cells[0].r), 32);
  near(CFG.START_R, 56.5685424949, 1e-9);
  near(massOf(CFG.MIN_R), 10);
});

test('måling: 16-split ved 400 masse -> én celle igjen', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 4500, 4500, 200);
  p.tx = 4500; p.ty = 4500; p.splitQueue = 4;
  for (let i = 0; i < 4; i++) w.step();
  assert.equal(p.cells.length, 16);
  const start = w.tick;
  while (p.cells.length > 1 && w.tick - start < 25 * 120) w.step();
  assert.equal(p.cells.length, 1);
  const sec = (w.tick - start) * 0.04;
  console.log(`  16-split ved 400 masse -> én celle etter ${sec.toFixed(2)} s (${w.tick - start} tick), sluttmasse ${massOf(p.cells[0].r).toFixed(1)}`);
});

test('trygg spawn + menneskelige boter: passiv spiller på 32 masse overlever >= 30 s i snitt (20 runder)', () => {
  const w = createWorld({ rng: seeded(99) });
  w.populate();
  const kinds = w.players.reduce((a, p) => (a[p.kind] = (a[p.kind] || 0) + 1, a), {});
  for (let i = 0; i < 1500; i++) w.step(); // 60 s oppvarming så botene har vokst
  const me = w.addPlayer('Passiv');
  const CAP = 25 * 120, times = [];
  let safe = 0;
  for (let round = 0; round < 20; round++) {
    w.spawnPlayer(me);
    const nearest = Math.min(...w.cells.filter(c => c.owner !== me && c.r > me.cells[0].r)
      .map(c => Math.hypot(c.x - me.cells[0].x, c.y - me.cells[0].y)));
    if (nearest >= 1500) safe++;
    const t0 = w.tick;
    while (me.alive && w.tick - t0 < CAP) w.step();
    times.push((w.tick - t0) * 0.04);
  }
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  console.log(`  personligheter ${JSON.stringify(kinds)}; overlevelse snitt ${avg.toFixed(1)} s, min ${Math.min(...times).toFixed(1)} s, ` +
    `${times.filter(t => t >= 120).length}/20 levde hele 120 s, ${safe}/20 spawns >= 1500 fra større celler`);
  assert.ok(safe >= 18, `trygge spawns ${safe}`);
  assert.ok(avg >= 30, `snitt ${avg}`);
});

test('masse bevart: 2000 masse delt i 4 skyter 60 pellets i hjørnet og spiser alle igjen (decay av)', () => {
  const w = createWorld({ rng: seeded(3), cfg: { ...EMPTY, DECAY_RATE: 0 } });
  const p = w.addPlayer('A');
  w.spawnPlayer(p, 700, 700, Math.sqrt(2000 * 100));
  p.tx = 0; p.ty = 0; p.speedMul = 0; p.splitQueue = 2;
  w.step(); w.step();
  assert.equal(p.cells.length, 4);
  const before = w.totalMass(p);
  // spre de 4 cellene i en bue 1000 enheter fra hjørnet, så pellets lander i hjørnet
  p.cells.forEach((c, i) => {
    const ang = (8 + i * 25.3) * Math.PI / 180;
    c.x = c.px = 1000 * Math.cos(ang); c.y = c.py = 1000 * Math.sin(ang); c.boost = 0; c.born = w.tick - 13;
  });
  p.ejectHeld = true;
  // tell skudd via id-er (pellets kan bli spist av egne celler i samme tick)
  const firstId = w.makeNode(T.FOOD, 0, 0, 1).id;
  let probes = 0, shots = 0, guard = 0;
  while (shots < 60 && guard++ < 500) {
    w.step();
    shots = w.makeNode(T.FOOD, 0, 0, 1).id - firstId - ++probes;
  }
  p.ejectHeld = false;
  assert.equal(shots, 60);
  for (let i = 0; i < 40; i++) w.step(); // la pellets lande
  const inAir = w.ejected.length;
  const corner = w.ejected.filter(e => Math.hypot(e.x, e.y) < 400).length;
  const mid = w.totalMass(p) + w.ejected.reduce((a, e) => a + massOf(e.r), 0);
  p.speedMul = 1;
  let t = 0;
  while (w.ejected.length && t++ < 25 * 300) {
    const c = p.cells.reduce((a, b) => (a.r > b.r ? a : b));
    const e = w.ejected.reduce((a, b) => (Math.hypot(a.x - c.x, a.y - c.y) < Math.hypot(b.x - c.x, b.y - c.y) ? a : b));
    p.tx = e.x; p.ty = e.y;
    w.step();
  }
  const after = w.totalMass(p);
  console.log(`  ${shots} skudd, ${inAir} pellets ute (${corner} innen 400 fra hjørnet); masse før ${before.toFixed(4)}, celler+pellets ${mid.toFixed(4)}, etter ${after.toFixed(4)}, avvik ${(after - before).toExponential(2)}; ${p.cells.length} celler, ${(t * 0.04).toFixed(1)} s for å spise opp`);
  assert.equal(w.ejected.length, 0);
  assert.ok(Math.abs(after - before) < 1);
});

test('erfarne boter: 5 minutter uten spiller', () => {
  const w = createWorld({ rng: seeded(2026) });
  w.populate();
  for (let i = 0; i < 25 * 300; i++) w.step();
  const st = w.stats;
  console.log(`  ${JSON.stringify(st)}`);
  for (const k of ['splitKills', 'virusShotsAimed', 'frenzies', 'alliances', 'betrayals', 'escapes']) assert.ok(st[k] > 0, k);
});

test('16-split ved 2000 masse uten styring: tick fra første merge til én celle', () => {
  const w = createWorld({ rng: seeded(5), cfg: { ...EMPTY, DECAY_RATE: 0 } });
  const p = w.addPlayer('A');
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(2000 * 100));
  p.speedMul = 0; p.splitQueue = 4;
  for (let i = 0; i < 4; i++) w.step();
  assert.equal(p.cells.length, 16);
  let first = null;
  while (p.cells.length > 1 && w.tick < 25 * 120) {
    const n = p.cells.length;
    w.step();
    if (first === null && p.cells.length < n) {
      first = w.tick;
      console.log(`  timer ute etter ${((p.mergeAt - 1) * 0.04).toFixed(2)} s; første merge tick ${first}, ${p.cells.length} celler igjen`);
    }
  }
  assert.equal(p.cells.length, 1);
  near(massOf(p.cells[0].r), 2000, 1e-6);
  console.log(`  ${w.tick - first + 1} tick fra første merge til én celle (merge-hendelser ${w.stats.merges})`);
});

test('minions MAT MEG: 10 minions øker massen min over 60 s', () => {
  const w = createWorld({ rng: seeded(11), cfg: { BOT_COUNT: 0 } });
  w.populate();
  const me = w.addPlayer('Meg');
  w.spawnPlayer(me, 4500, 4500, Math.sqrt(200 * 100));
  me.speedMul = 0;
  w.setMinions({ owner: me, on: true, mode: 'feed', count: 10 });
  assert.equal(w.players.filter(p => p.isMinion).length, 10);
  const before = w.totalMass(me);
  for (let i = 0; i < 25 * 60; i++) w.step();
  const after = w.totalMass(me);
  assert.equal(w.leaderboard.some(e => e.p.isMinion), false, 'ikke på topplisten');
  console.log(`  MAT MEG: masse ${before.toFixed(0)} -> ${after.toFixed(0)} på 60 s; ${w.stats.minionEaten} minions spist av meg, ${w.stats.minionSpawns} spawns`);
  assert.ok(after > before);
  w.setMinions({ on: false });
  assert.equal(w.players.filter(p => p.isMinion).length, 0, 'av = borte med en gang');
});

test('minions SIRKEL: hver minion skyter seg bort og respawner', () => {
  const w = createWorld({ rng: seeded(12), cfg: { BOT_COUNT: 0 } });
  w.populate();
  const me = w.addPlayer('Meg');
  w.spawnPlayer(me, 4500, 4500, Math.sqrt(200 * 100));
  w.setMinions({ owner: me, on: true, mode: 'circle', count: 10 });
  const minions = w.players.filter(p => p.isMinion);
  const vanished = new Map(minions.map(m => [m, 0])), respawned = new Map(minions.map(m => [m, 0]));
  const wasAlive = new Map(minions.map(m => [m, true]));
  for (let i = 0; i < 25 * 10; i++) {
    w.step();
    for (const m of minions) {
      if (wasAlive.get(m) && !m.alive) vanished.set(m, vanished.get(m) + 1);
      if (!wasAlive.get(m) && m.alive) respawned.set(m, respawned.get(m) + 1);
      wasAlive.set(m, m.alive);
    }
  }
  const v = [...vanished.values()], r = [...respawned.values()];
  console.log(`  SIRKEL 10 s: forsvant per minion ${JSON.stringify(v)}, respawnet ${JSON.stringify(r)}, pellets ute ${w.ejected.length}`);
  assert.ok(v.every(x => x >= 1) && r.every(x => x >= 1));
});

test('merge-timer: 14 s ved 2000, 23 s ved 5000; virus-sprekk nullstiller ikke, egen splitt gjør', () => {
  for (const [m, sec] of [[2000, 14], [5000, 23]]) {
    const { w, p } = setup();
    w.spawnPlayer(p, 4500, 4500, Math.sqrt(m * 100)); p.speedMul = 0; p.splitQueue = 1;
    w.step();
    near((p.mergeAt - (w.tick - 1)) * 0.04, sec, 0.05);
  }
  const { w, p } = setup();
  w.spawnPlayer(p, 3000, 4500, Math.sqrt(1000 * 100)); p.speedMul = 0; p.tx = 3000; p.ty = 4500; p.splitQueue = 1;
  w.step();
  const timer = p.mergeAt;
  for (let i = 0; i < 50; i++) w.step();
  const big = p.cells.reduce((a, b) => (a.r > b.r ? a : b));
  w.viruses.push(w.makeNode(T.VIRUS, big.x, big.y, 100));
  w.step();
  assert.ok(p.cells.length > 2, 'sprakk');
  assert.equal(p.mergeAt, timer, 'virus-sprekk endret ikke timeren');
  // egen splitt mens timeren går: starter på nytt
  const { w: w2, p: q } = setup();
  w2.spawnPlayer(q, 4500, 4500, Math.sqrt(1000 * 100)); q.speedMul = 0; q.splitQueue = 1;
  w2.step();
  const t2 = q.mergeAt;
  for (let i = 0; i < 50; i++) w2.step();
  q.splitQueue = 1; w2.step();
  assert.equal(q.cells.length, 4);
  assert.ok(q.mergeAt > t2, 'egen splitt starter timeren på nytt');
});

test('bot-mot-bot-drap: 5 minutter uten meg, minst 15 drap', () => {
  const w = createWorld({ rng: seeded(77) });
  w.populate();
  for (let i = 0; i < 25 * 300; i++) w.step();
  const st = w.stats;
  console.log(`  drap (bot døde helt): ${st.botKills}, uten split ${st.botKillsNoSplit}; celler spist bot-mot-bot: ${st.botCellKills}, uten split ${st.botCellKillsNoSplit}; jakt-splitter ${st.huntSplits}`);
  assert.ok(st.botKills >= 15, `drap ${st.botKills}`);
});

test('16-split mot høyre ved 2000 masse: rett strek etter 1 s', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 3000, 4500, Math.sqrt(2000 * 100));
  p.tx = 8000; p.ty = 4500; p.splitQueue = 4;
  for (let i = 0; i < 25; i++) w.step();
  assert.equal(p.cells.length, 16);
  const xs = p.cells.map(c => c.x), len = Math.max(...xs) - Math.min(...xs);
  const dev = Math.max(...p.cells.map(c => Math.abs(c.y - 4500)));
  console.log(`  rett strek: lengde ${len.toFixed(0)}, største avvik ${dev.toFixed(2)} (${(dev / len * 100).toFixed(2)} %)`);
  assert.ok(dev / len < 0.15);
});

test('splitte på nytt når en bit blir spist: 15 -> 16 med én split', () => {
  const { w, p } = setup();
  w.spawnPlayer(p, 3000, 4500, Math.sqrt(2000 * 100));
  p.tx = 8000; p.ty = 4500; p.splitQueue = 4;
  for (let i = 0; i < 25; i++) w.step();
  const end = p.cells.reduce((a, b) => (a.x > b.x ? a : b));
  const bot = w.addPlayer('Bot', true);
  w.spawnPlayer(bot, end.x + 10, end.y, 135); bot.speedMul = 0; bot.nextThink = 1e9;
  w.step();
  const left = p.cells.length;
  assert.ok(left < 16, 'en bit ble spist');
  bot.cells[0].x = 8500; bot.cells[0].y = 500; // boten går videre
  p.splitQueue = 1; w.step();
  console.log(`  etter at boten spiste: ${left} celler; etter én split: ${p.cells.length}`);
  assert.equal(p.cells.length, 16);
});

test('16× i runder: 400 masse i 3 biter og 200 masse gir 16; rapport for 150', () => {
  const run = (masses) => {
    const { w, p } = setup();
    w.spawnPlayer(p, 3000, 4500, Math.sqrt(masses[0] * 100));
    masses.slice(1).forEach((m, i) => w.addCell(p, 3000, 3000 + i * 600, Math.sqrt(m * 100)));
    p.mergeAt = 1e9; p.tx = 8000; p.ty = 4500; p.splitToMax = true; p.splitRounds = 0;
    let ticks = 0;
    while (p.splitToMax && ticks < 20) { w.step(); ticks++; }
    return { n: p.cells.length, ticks, min: Math.min(...p.cells.map(c => massOf(c.r))) };
  };
  const a = run([200, 120, 80]), b = run([200]), c = run([150]);
  console.log(`  400 (200+120+80): ${a.n} celler etter ${a.ticks} tick; 200: ${b.n} celler etter ${b.ticks} tick; 150: ${c.n} celler, minste bit ${c.min.toFixed(2)} masse`);
  assert.equal(a.n, 16); assert.equal(b.n, 16);
});

test('16-split ved 5000 masse: sekunder fra split til én celle', () => {
  const w = createWorld({ rng: seeded(9), cfg: { ...EMPTY } });
  const p = w.addPlayer('A');
  w.spawnPlayer(p, 4500, 4500, Math.sqrt(5000 * 100));
  p.tx = 4500; p.ty = 4500; p.splitToMax = true; p.splitRounds = 0;
  const t0 = w.tick;
  while ((p.cells.length > 1 || w.tick - t0 < 10) && w.tick - t0 < 25 * 60) w.step();
  const sec = (w.tick - t0) * 0.04;
  console.log(`  5000 masse: timer ${((p.mergeAt - t0) * 0.04).toFixed(2)} s, én celle etter ${sec.toFixed(2)} s`);
  assert.equal(p.cells.length, 1);
  assert.ok(sec < 35);
});

test('kamera: synlig bredde (1920x1080) før og etter ny zoomformel', () => {
  const old = sumR => Math.max(Math.pow(Math.min(64 / sumR, 1), 0.4), 0.15);
  const rows = [100, 1000, 5000, 15000].map(m => {
    const r = Math.sqrt(m * 100);
    return `${m}: ${Math.round(1920 / old(r))} -> ${Math.round(1920 / viewScale(r))}`;
  });
  console.log(`  synlig bredde i verdensenheter (masse: før -> etter): ${rows.join(' | ')}`);
  near(viewScale(Math.sqrt(15000 * 100)), Math.max(Math.pow(64 / Math.sqrt(1500000), 0.5), 0.06));
});
