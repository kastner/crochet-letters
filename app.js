// Shows the yarn from the crochet simulator and lets you step through the pattern that made it.
import * as THREE from './lib/three.js';
const { OrbitControls } = THREE;
const $ = id => document.getElementById(id), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches, phone = matchMedia('(pointer: coarse)').matches;
const COLORS = { pastel: ['#9cc8ea', '#c3def3', '#cbbff0', '#b2e2dc', '#aebcf0', '#b1d2f5'], mono: Array(6).fill('#aad0ee') };

// What the pattern says for each row: words[letter][piece] = [part name, {row: text}]
const same = n => `Single crochet in each stitch. (${n})`;
const three = { 0: 'Chain 4.', 1: 'Single crochet in the 2nd chain from the hook and in each of the next 2 chains. (3)' };
const base8 = { 0: 'Chain 9.', 1: 'Single crochet in the 2nd chain from the hook and in each chain across. (8)', 2: same(8), 3: same(8), 4: 'Single crochet in the first 3 stitches. Leave the rest unworked. (3)' };
const WORDS = {
  I: [['', three]], L: [['', base8]],
  C: [['', { ...base8, 8: 'Single crochet in each stitch, then chain 6 and turn. (3)', 9: 'Single crochet in the 2nd chain from the hook and in each of the next 4 chains, then in each of the 3 stitches. (8)', 10: same(8), 11: same(8) }]],
  A: [['First leg', three], ['Second leg', { ...three, 4: 'Join the legs: single crochet in each of the 3 stitches, chain 3, then single crochet in the 3 stitches of the first leg. (6, plus 3 chains)', 5: 'Single crochet in each stitch and in each chain. (9)', 6: 'First side: single crochet in the first 3 stitches. Leave the rest unworked. (3)' }],
    ['Second side', { 6: 'Skip the 3 middle stitches of Row 5 and join the yarn in the next one. Single crochet in that stitch and in the last 2. (3)', 9: 'Close the top: single crochet in each of the 3 stitches, chain 3, then single crochet in the 3 stitches of the first side. (6, plus 3 chains)', 10: 'Single crochet in each stitch and in each chain. (9)', 11: 'Slip stitch in the first stitch, then single crochet in the next 7. Leave the last one unworked. (7)' }]],
};

const [meta, buf] = await Promise.all([fetch('steps.json').then(r => r.json()), fetch('yarn.bin').then(r => r.arrayBuffer())]);
const data = new DataView(buf), YR = meta.radius, RAD = 8;

const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 1, .5, 400), ctl = new OrbitControls(cam, renderer.domElement);
ctl.enablePan = false; ctl.enableDamping = true; ctl.minDistance = 4; ctl.maxDistance = 160;
scene.add(new THREE.HemisphereLight('#ffffff', '#a9bfd8', 1.75));
const sun = new THREE.DirectionalLight('#fff6ea', 2.5), rim = new THREE.DirectionalLight('#fff6ea', 1.6), lamp = new THREE.DirectionalLight('#fff6ea', 0); scene.add(sun, sun.target, rim, rim.target, lamp, lamp.target);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .03; sun.shadow.radius = 2;

// Yarn surface: three twisted plies made of fibers, drawn in the shader on a plain tube.
function yarnMaterial(color) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: .92, metalness: 0 });
  m.onBeforeCompile = s => {
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 ring; attribute vec4 yarn; varying vec3 vRing; varying vec4 vYarn;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
      vRing = normalMatrix * ring; vYarn = yarn;`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vRing; varying vec4 vYarn;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      float soft(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      float turn_ = atan(vYarn.y, vYarn.x) / 6.2831853, along = vYarn.z;
      float ply = 3. * turn_ - along * ${(3 / .8).toFixed(3)}, w_ = fract(ply) - .5;
      float detail = 1. - smoothstep(.25, .9, length(fwidth(vYarn.xy)) * .48 + fwidth(along) * 3.75);
      vec2 fp = vec2(w_ * 7. + floor(ply) * 9., along * 5. + w_ * 5.);
      float fiber = soft(fp * vec2(1.6, .8)) - .5, fiber2 = soft(fp * vec2(3.4, 1.1) + 7.) - .5;
      normal = normalize(normal + normalize(vRing) * (w_ * 1.55 + fiber * .55 + fiber2 * .4) * detail);
      float groove = mix(1., .58 + .42 * sqrt(max(0., 1. - 3.6 * w_ * w_)), detail);
      diffuseColor.rgb *= vYarn.w * groove * (1. + (fiber * .16 + fiber2 * .12) * detail);`);
  };
  return m;
}

// Tube around a strand of points; `occ` points toward crowding neighbours and darkens that side.
function tube(P, O, strands, rad = RAD) {
  const n = P.length / 3, V = rad + 1, pos = new Float32Array(n * V * 3), nor = new Int8Array(n * V * 4), ring = new Int8Array(n * V * 4), yarn = new Float32Array(n * V * 4);
  const idx = new Uint32Array((n - strands.length) * rad * 6), starts = []; let k = 0, b = 0;
  for (const len of strands) {
    let ax = .3, ay = .5, az = .8, s = 0; starts.push(k);
    for (let j = 0; j < len; j++) {
      const i = b + j, p = Math.max(j - 1, 0) + b, q = Math.min(j + 1, len - 1) + b;
      let tx = P[q * 3] - P[p * 3], ty = P[q * 3 + 1] - P[p * 3 + 1], tz = P[q * 3 + 2] - P[p * 3 + 2]; const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      const d = ax * tx + ay * ty + az * tz; ax -= d * tx; ay -= d * ty; az -= d * tz; const al = Math.hypot(ax, ay, az) || 1; ax /= al; ay /= al; az /= al;
      const bx = ty * az - tz * ay, by = tz * ax - tx * az, bz = tx * ay - ty * ax;
      if (j) s += Math.hypot(P[i * 3] - P[i * 3 - 3], P[i * 3 + 1] - P[i * 3 - 2], P[i * 3 + 2] - P[i * 3 - 1]);
      for (let r = 0; r < V; r++) {
        const a = r / rad * 6.2831853, c = Math.cos(a), e = Math.sin(a), nx = c * ax + e * bx, ny = c * ay + e * by, nz = c * az + e * bz, v = i * V + r;
        pos[v * 3] = P[i * 3] + nx * YR; pos[v * 3 + 1] = P[i * 3 + 1] + ny * YR; pos[v * 3 + 2] = P[i * 3 + 2] + nz * YR;
        nor[v * 4] = nx * 127; nor[v * 4 + 1] = ny * 127; nor[v * 4 + 2] = nz * 127;
        ring[v * 4] = (c * bx - e * ax) * 127; ring[v * 4 + 1] = (c * by - e * ay) * 127; ring[v * 4 + 2] = (c * bz - e * az) * 127;
        const near = O ? Math.max(0, nx * O[i * 3] + ny * O[i * 3 + 1] + nz * O[i * 3 + 2]) : 0;
        yarn[v * 4] = c; yarn[v * 4 + 1] = e; yarn[v * 4 + 2] = s; yarn[v * 4 + 3] = 1 - .62 * near;
        if (j < len - 1 && r < rad) { const u = v + V; idx[k++] = v; idx[k++] = v + 1; idx[k++] = u; idx[k++] = u; idx[k++] = v + 1; idx[k++] = u + 1; }
      }
    }
    b += len;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true)); g.setAttribute('ring', new THREE.BufferAttribute(ring, 4, true)); g.setAttribute('yarn', new THREE.BufferAttribute(yarn, 4));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); return g;
}
function fuzz(P, per) {                                             // loose fibers, two short segments each
  const n = P.length / 3, m = Math.floor(n * per), out = new Float32Array(m * 12); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - .5;
  for (let i = 0; i < m; i++) {
    const j = Math.min(n - 1, Math.floor(i / per)) * 3, v = new THREE.Vector3(rnd(), rnd(), rnd()).normalize(), w = new THREE.Vector3(rnd(), rnd(), rnd()).multiplyScalar(.34); let o = i * 12;
    for (const [a, b] of [[.95, 0], [1.75, .45], [1.75, .45], [2.1, 1.15]]) for (const c of ['x', 'y', 'z']) out[o++] = P[j + (c === 'x' ? 0 : c === 'y' ? 1 : 2)] + v[c] * YR * a + w[c] * b;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(out, 3)); return g;
}

const GAP = 2.7, HALF = 5.5 * meta.rowh, total = meta.letters.reduce((a, l) => a + l.w + GAP, -GAP), steps = []; let x0 = -total / 2;
const FUZZ = phone ? .5 : 1;
const letters = meta.letters.map((l, li) => {
  const P = new Float32Array(l.n * 3), O = new Float32Array(l.n * 3);
  for (let i = 0; i < l.n; i++) for (let a = 0; a < 3; a++) { P[i * 3 + a] = data.getInt16((l.at + i) * 10 + a * 2, true) / 1000; O[i * 3 + a] = data.getInt8((l.at + i) * 10 + 6 + a) / 127; }
  const g = new THREE.Group(), mat = yarnMaterial(COLORS.pastel[li]), body = new THREE.Mesh(tube(P, O, l.strands), mat), hair = new THREE.LineSegments(fuzz(P, FUZZ), new THREE.LineBasicMaterial({ color: COLORS.pastel[li], transparent: true, opacity: .55 }));
  body.castShadow = body.receiveShadow = true; body.frustumCulled = hair.frustumCulled = false; g.add(body, hair); g.position.x = x0 + l.w / 2; x0 += l.w + GAP; scene.add(g);
  const first = steps.length; let from = 0, strandEnds = []; l.strands.reduce((a, n) => (strandEnds.push(a + n), a + n), 0);
  l.steps.forEach(([piece, op, row, col, to]) => { const s0 = piece ? strandEnds[piece - 1] : 0; if (from < s0) from = s0; steps.push({ li, piece, op, row, col, from, to }); from = to; });
  return { ...l, P, g, body, hair, mat, first, last: steps.length, strandEnds };
});
const N = steps.length; $('scrub').max = N;
steps.forEach((s, i) => {                                           // "2 of 3" within each run of the same stitch
  const like = q => q && q.li === s.li && q.piece === s.piece && q.row === s.row && q.op === s.op; let a = i, b = i;
  while (like(steps[a - 1])) a--; while (like(steps[b + 1])) b++; s.k = i - a + 1; s.of = b - a + 1; s.key = `${s.li}/${s.piece}/${s.row}`;
});

// Aluminium hook: a lathed shape with a notch cut into one side of the head. The yarn sits in the notch at the origin.
const hook = new THREE.Group(); {
  const prof = [[0, -.52], [.05, -.51], [.11, -.44], [.155, -.34], [.17, -.22], [.17, -.1], [.165, .05], [.15, .2], [.135, .4], [.135, .7], [.15, .95], [.185, 1.3], [.19, 9.6], [.17, 9.75], [0, 9.8]], fine = [];
  for (let i = 0; i < prof.length - 1; i++) for (let j = 0; j < 6; j++) fine.push(new THREE.Vector2(...[0, 1].map(a => prof[i][a] + (prof[i + 1][a] - prof[i][a]) * j / 6)));
  const g = new THREE.LatheGeometry(fine, 28), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i), cut = y > -.24 && y < .62 ? (y < -.02 ? .17 - (y + .24) / .22 * .19 : -.02 + Math.pow((y + .02) / .64, 1.4) * .17) : 9; if (p.getX(i) > cut) p.setX(i, cut); }
  g.computeVertexNormals(); const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: '#d9a7b4', roughness: .3, metalness: .35 })); m.castShadow = true; hook.add(m);
  const dir = new THREE.Vector3(.62, -.5, .62).normalize(), notch = new THREE.Vector3(-.2, 1, .5), z = new THREE.Vector3().crossVectors(notch, dir).normalize(), x = new THREE.Vector3().crossVectors(dir, z);
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, dir, z)); scene.add(hook);
}
// Ball of yarn and the strand running to it
const ball = (() => {
  const m = 5200, P = new Float32Array(m * 3);
  for (let i = 0; i < m; i++) {
    const s = i * .075, tilt = .66 + .5 * Math.sin(s * .031) + .25 * Math.sin(s * .11), az = s * .0605 + .7 * Math.sin(s * .012), r = 1.5 - .1 * (Math.sin(s * .37) + 1), a = Math.cos(s), b = Math.sin(s) * Math.cos(tilt);
    P[i * 3] = (a * Math.cos(az) - b * Math.sin(az)) * r; P[i * 3 + 1] = (a * Math.sin(az) + b * Math.cos(az)) * r; P[i * 3 + 2] = Math.sin(s) * Math.sin(tilt) * r;
  }
  const O = P.map(v => -v * .33), b = new THREE.Mesh(tube(P, O, [m], 6), yarnMaterial('#fff')); b.castShadow = b.receiveShadow = true; scene.add(b); return b;
})();
const feed = new THREE.Mesh(new THREE.BufferGeometry(), ball.material); feed.castShadow = true; feed.frustumCulled = false; scene.add(feed);

let p = N, goal = N, playing = false, view = 'name', speed = 2.5, palette = 'pastel', dist = null, touched = false, side = 0, shown = -1, home = false, clock = performance.now(), dirty = true;
const tip = new THREE.Vector3(), tipNow = new THREE.Vector3(), want = new THREE.Vector3(), v1 = new THREE.Vector3();
const at = () => clamp(Math.ceil(p - 1e-6) - 1, 0, N - 1), finished = () => p >= N - 1e-6;
const size = { stitch: [8, 7], letter: [19, 15], name: [total + 10, 16] };
const fit = v => { const [w, h] = size[v], t = Math.tan(cam.fov * Math.PI / 360); return Math.max(h / 2 / t, w / 2 / t / cam.aspect); };
function setView(v) { view = v; dist = fit(v); document.querySelector(`#viewSet [value=${v}]`).checked = true; dirty = true; }

function layout() { const r = $('stage').getBoundingClientRect(); renderer.setSize(r.width, r.height, false); cam.aspect = r.width / r.height; cam.updateProjectionMatrix(); dist = fit(view); dirty = true; }
new ResizeObserver(layout).observe($('stage')); layout();
cam.position.set(-.38, -.2, 1).normalize().multiplyScalar(fit('name')); ctl.addEventListener('start', () => { touched = true; home = false; dist = null; $('hint').style.opacity = 0; });

const NAME = { sc: 'Single crochet', ch: 'Chain', sl: 'Slip stitch' };
function describe(i) {
  const s = steps[i], l = letters[s.li], [part, rows] = WORDS[l.ch][s.piece], row = s.row;
  $('where').textContent = finished() ? 'Alicia, finished' : `${l.ch}, ${row ? 'Row ' + row : part ? part.toLowerCase() : 'the starting chain'}`;
  $('now').textContent = finished() ? '323 single crochets' : s.op === 'turn' ? (row ? 'Chain 1 and turn' : 'One more chain to turn with') : s.op === 'off' ? 'Fasten off and weave in the end' : NAME[s.op] + (s.of > 1 ? ` ${s.k} of ${s.of}` : '');
  $('row').textContent = finished() ? 'Press Start to watch it from the first chain, or pick a letter.' : (part && row && row < 4 ? part + ': ' : '') + (rows[row] || same(3));
  for (const b of $('letters').children) b.setAttribute('aria-current', !finished() && +b.dataset.i === s.li);
  if (!finished()) $('hint').style.opacity = 0;
  chart(s.li, i); $('scrub').value = Math.round(p); $('go').textContent = playing ? 'Pause' : finished() ? 'Start' : 'Play';
}
let charted = -1;
function chart(li, i) {
  const l = letters[li], svg = $('chart'), c = 12, W = l.w * c + 28;
  if (charted !== li) {
    charted = li; svg.setAttribute('viewBox', `0 0 ${W} ${12 * c + 4}`); let h = '';
    for (let k = l.first; k < l.last; k++) {
      const s = steps[k]; if (!NAME[s.op]) continue; const x = 14 + s.col * c, y = 2 + (11 - s.row) * c, X = x + c / 2, Y = y + c / 2;
      h += `<g data-k="${k}"><rect class="bx" x="${x}" y="${y}" width="${c}" height="${c}" rx="2" fill="none"/>` + (s.op === 'sc' ? `<path class="mk" d="M${X - 3} ${Y - 3}l6 6m0-6l-6 6"/>` : s.op === 'ch' ? `<ellipse class="mk" cx="${X}" cy="${Y}" rx="4.2" ry="2.3"/>` : `<circle class="mk" cx="${X}" cy="${Y}" r="1.2"/>`) + `<rect class="hit" x="${x}" y="${y}" width="${c}" height="${c}"/></g>`;
    }
    for (let r = 1; r < 12; r++) h += `<text x="${r % 2 ? W - 12 : 11}" y="${2 + (11 - r) * c + 8.6}" text-anchor="${r % 2 ? 'start' : 'end'}">${r}</text>`;
    svg.innerHTML = h;
  }
  for (const g of svg.querySelectorAll('g')) { const k = +g.dataset.k; g.setAttribute('class', finished() || k < i ? 'done' : k === i ? 'cur' : ''); }
}

function draw(dt) {
  const i = at(), s = steps[i], f = clamp(p - i, 0, 1), done = finished(), head = p <= 0 ? 0 : s.from + (s.to - s.from) * f;
  letters.forEach((l, k) => {
    const rings = done || k < s.li ? l.n - 1 : k > s.li ? 0 : head, over = l.strandEnds.filter(e => e <= rings).length;
    l.g.visible = rings > 0; l.body.geometry.setDrawRange(0, Math.max(0, Math.floor(rings - over)) * RAD * 6); l.hair.geometry.setDrawRange(0, Math.floor(rings * FUZZ) * 4);
    const g = $('turn').checked && !done && k === s.li && s.row % 2 === 0 && s.row > 0 ? Math.PI : 0; if (Math.abs(l.g.rotation.y - g) > .001) { l.g.rotation.y += (g - l.g.rotation.y) * (1 - Math.exp(-dt * 7)); dirty = true; }
  });
  const l = letters[s.li], h0 = Math.min(Math.floor(head), l.n - 2), h1 = h0 + 1, t = head - h0;
  tip.set(...[0, 1, 2].map(a => l.P[h0 * 3 + a] * (1 - t) + l.P[h1 * 3 + a] * t)); l.g.updateMatrixWorld(); l.g.localToWorld(tip);
  const jump = tipNow.distanceTo(tip) > 9; tipNow.lerp(tip, jump ? 1 : 1 - Math.exp(-dt * 14));
  const back = s.row % 2 === 0 ? Math.PI : 0; side += (back - side) * (1 - Math.exp(-dt * 7)); if (Math.abs(back - side) > .002) dirty = true;
  hook.visible = ball.visible = feed.visible = !done; hook.position.copy(tipNow); hook.rotation.y = side + l.g.rotation.y;
  if (!done) {
    const left = 1 - (p - l.first) / (l.last - l.first), r = .45 + .55 * Math.cbrt(Math.max(0, left)); ball.scale.setScalar(r); ball.position.set(l.g.position.x + l.w / 2 + 3.1, -HALF + 1.5 * r - .3, 0); ball.rotation.z = p * .22; ball.rotation.x = p * .13; ball.material.color.copy(l.mat.color);
    const a = tipNow, b = ball.position, sd = Math.cos(side), c = new THREE.CatmullRomCurve3([a.clone(), new THREE.Vector3(a.x + .35 * sd, a.y - .55, a.z - .8 * sd), new THREE.Vector3((a.x + b.x) / 2, Math.min(a.y, b.y) - 1.6, a.z - 1.6 * sd), new THREE.Vector3(b.x - .5, b.y - 1.45 * r, -.4), new THREE.Vector3(b.x + .3, b.y - 1.35 * r, .2)]);
    feed.geometry.dispose(); feed.geometry = tube(new Float32Array(c.getSpacedPoints(90).flatMap(q => [q.x, q.y, q.z])), null, [91], 6);
  }
  if (done && view !== 'name') want.set(l.g.position.x, 0, 0); else if (view === 'name') want.set(0, 0, 0); else if (view === 'letter') want.set(l.g.position.x + 1.6, -.2, 0); else want.copy(tipNow);
  const o = view === 'name' ? 34 : 13; if (sun.shadow.camera.right !== o) { const c = sun.shadow.camera; c.left = c.bottom = -o; c.right = c.top = o; c.near = 1; c.far = 120; c.updateProjectionMatrix(); }
  const focus = view === 'name' ? v1.set(0, 0, 0) : v1.set(l.g.position.x, 0, 0); sun.target.position.copy(focus); sun.position.copy(focus).add({ x: -16, y: 30, z: 40 }); rim.target.position.copy(focus); rim.position.copy(focus).add({ x: 16, y: 28, z: -40 });
}

function frame(now) {
  requestAnimationFrame(frame); const dt = Math.min(.05, (now - clock) / 1000), before = p; clock = now;
  if (playing) { p = goal = Math.min(N, p + speed * dt); if (finished()) { playing = false; shown = -1; setView('name'); } }
  else if (p !== goal) { const v = Math.max(2.4, Math.abs(goal - p) * 5) * dt; p = Math.abs(goal - p) <= v ? goal : p + Math.sign(goal - p) * v; }
  if (p !== before || tipNow.distanceToSquared(tip) > 1e-6) dirty = true;
  const moved = v1.copy(want).sub(ctl.target).lengthSq() > 1e-6;
  if (dirty || moved) draw(dt);
  const step = v1.copy(want).sub(ctl.target).multiplyScalar(calm ? 1 : 1 - Math.exp(-dt * 4.5)); ctl.target.add(step); cam.position.add(step);
  if (dist !== null) { const o = cam.position.clone().sub(ctl.target), L = o.length(), n = calm ? dist : L + (dist - L) * (1 - Math.exp(-dt * 4)); cam.position.copy(ctl.target).add(o.multiplyScalar(n / L)); if (Math.abs(n - dist) < .02) dist = null; }
  if (home) {                                                         // swing back round to the front
    const o = cam.position.clone().sub(ctl.target), R = o.length(), th = Math.atan2(o.x, o.z), ph = Math.acos(clamp(o.y / R, -1, 1)), k = calm ? 1 : 1 - Math.exp(-dt * 5), a = -.36 - th, b = 1.75 - ph, t = th + a * k, q = ph + b * k;
    cam.position.copy(ctl.target).add(new THREE.Vector3(R * Math.sin(q) * Math.sin(t), R * Math.cos(q), R * Math.sin(q) * Math.cos(t))); if (Math.abs(a) + Math.abs(b) < .01) home = false;
  }
  if (finished() && !touched && !calm) { const o = cam.position.clone().sub(ctl.target), r = o.length(), a = -.36 + .3 * Math.sin(now / 2600); cam.position.copy(ctl.target).add(new THREE.Vector3(Math.sin(a), -.2, Math.cos(a)).setLength(r)); }
  ctl.update(); lamp.position.copy(cam.position); lamp.target.position.copy(ctl.target); lamp.intensity = 1.7 * clamp(.5 - .9 * (cam.position.z - ctl.target.z) / cam.position.distanceTo(ctl.target), 0, 1);   // light the back when you look at it
  if (dirty) { renderer.shadowMap.needsUpdate = true; dirty = false; }
  renderer.render(scene, cam);
  const tag = at() + (finished() ? .5 : 0) + (playing ? 1e4 : 0); if (tag !== shown) { shown = tag; describe(at()); }
}

const leave = () => { playing = false; shown = -1; if (view === 'name') setView('letter'); };
const seek = (k, jump) => { leave(); goal = clamp(k, 0, N); if (jump) p = goal; dirty = true; };
$('go').onclick = () => { if (playing) { playing = false; goal = Math.min(N, Math.ceil(p)); } else { if (finished()) { p = goal = 0; } if (view === 'name') setView('letter'); touched = true; playing = true; } shown = -1; dirty = true; };
$('next').onclick = () => seek(finished() ? 1 : Math.floor(goal + 1e-6) + 1, finished());
$('prev').onclick = () => seek(Math.ceil(goal - 1e-6) - 1);
$('nextRow').onclick = () => { if (finished()) return seek(1, true); let k = clamp(Math.round(goal), 0, N - 1); const key = steps[k].key; while (k < N && steps[k].key === key) k++; seek(k); };
$('prevRow').onclick = () => { let k = clamp(Math.round(goal) - 1, 0, N - 1); const key = steps[k].key; while (k > 0 && steps[k - 1].key === key) k--; seek(k); };
$('scrub').oninput = e => seek(+e.target.value, true);
$('chart').onclick = e => { const g = e.target.closest('g'); if (g) seek(+g.dataset.k + 1, true); };
$('letters').innerHTML = letters.map((l, i) => `<button data-i="${i}" aria-label="Letter ${i + 1}, ${l.ch}">${l.ch}</button>`).join('');
$('letters').onclick = e => { const b = e.target.closest('button'); if (b) { touched = true; seek(letters[b.dataset.i].first + 1, true); } };
$('viewSet').onclick = e => { if (e.target.value) { touched = home = true; setView(e.target.value); } }; $('speedSet').onchange = e => { speed = +e.target.value; }; $('turn').onchange = () => { dirty = true; };
function paint() { letters.forEach((l, i) => { l.mat.color.set(COLORS[palette][i]); l.hair.material.color.set(COLORS[palette][i]).lerp(new THREE.Color('#fff'), .25); $('letters').children[i].style.setProperty('--c', COLORS[palette][i]); }); dirty = true; }
$('colorSet').onchange = e => { palette = e.target.value; paint(); }; paint();
addEventListener('keydown', e => { if (/INPUT|BUTTON|A/.test(e.target.tagName) && e.key === ' ') return; if (e.target.type === 'radio' || e.target.type === 'range') return; const k = { ArrowRight: 'next', ArrowLeft: 'prev', ArrowUp: 'nextRow', ArrowDown: 'prevRow', ' ': 'go' }[e.key]; if (k) { e.preventDefault(); $(k).click(); } });
$('load').remove(); requestAnimationFrame(frame);
window.crochet = { steps, letters, angle: () => ctl.getAzimuthalAngle(), state: () => ({ p, goal, playing, view, step: steps[at()] }) };
