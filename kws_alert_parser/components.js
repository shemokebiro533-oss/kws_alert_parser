/* components.js - custom A-Frame components (registered synchronously; the KB arrives later via 'kb-ready'). */
const TY = (x, z) => 3 * Math.sin(x * .07) * Math.cos(z * .06) + 2 * Math.sin((x + z) * .04) + Math.max(0, -z - 10) * .08;
window.KWS_TY = TY;
const UCOL = { AERIAL: '#4aa3ff', RANGER: '#3ddc84', MEDEVAC: '#ffffff', VET: '#b66bff', FENCE: '#ff9f1c', LIAISON: '#ffe14a' };
const LCOL = { P1: '#ff2d2d', P2: '#ff8c1a', P3: '#ffd21a', P4: '#4aa3ff' };
function mk(parent, tag, attrs) { const e = document.createElement(tag); Object.entries(attrs || {}).forEach(([k, v]) => e.setAttribute(k, v)); parent.appendChild(e); return e; }
window.KWS_mk = mk;

AFRAME.registerComponent('billboard', { tick() { const c = this.el.sceneEl.camera; if (!c) return; const v = new THREE.Vector3(); c.getWorldPosition(v); this.el.object3D.lookAt(v); } });

/* Topographic map: terrain mesh, electric fence perimeter, gates/sectors, ranger outposts */
AFRAME.registerComponent('kws-map', {
  init() { this.fence = []; this.el.sceneEl.kwsMap = this; this.el.sceneEl.addEventListener('kb-ready', e => this.build(e.detail.kb)); },
  build(kb) {
    const el = this.el, M = kb.map;
    const g = new THREE.PlaneGeometry(110, 90, 64, 52); g.rotateX(-Math.PI / 2);
    const p = g.attributes.position, cols = [];
    for (let i = 0; i < p.count; i++) { const y = TY(p.getX(i), p.getZ(i)); p.setY(i, y); const h = Math.min(1, Math.max(0, (y + 5) / 12)); const c = new THREE.Color().setHSL(.30 - .2 * h, .45, .24 + .16 * h); cols.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); g.computeVertexNormals();
    el.setObject3D('terrain', new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })));
    // electric fence (closed polyline)
    M.fence.forEach((a, i) => { const b = M.fence[(i + 1) % M.fence.length]; const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const s = mk(el, 'a-entity', { geometry: `primitive:box;width:.15;height:1.4;depth:${len}`, material: 'color:#9aa;emissive:#2af;emissiveIntensity:.5',
        position: `${mx} ${TY(mx, mz) + .8} ${mz}`, rotation: `0 ${(-Math.atan2(b[1] - a[1], b[0] - a[0]) * 180 / Math.PI) + 90} 0` });
      this.fence.push({ el: s, x: mx, z: mz }); });
    // sectors / gates
    kb.sectors.forEach(s => { const y = TY(s.x, s.z);
      mk(el, 'a-entity', { geometry: 'primitive:ring;radiusInner:3;radiusOuter:3.4', material: `color:${s.hotspot ? '#ff5a3c' : '#9fe'};side:double`, rotation: '-90 0 0', position: `${s.x} ${y + .15} ${s.z}` });
      [-1.6, 1.6].forEach(dx => mk(el, 'a-cylinder', { radius: .2, height: 3, color: '#ddd', position: `${s.x + dx} ${y + 1.5} ${s.z}` }));
      mk(el, 'a-text', { value: s.name + (s.hotspot ? ' *' : ''), align: 'center', width: 14, color: '#fff', position: `${s.x} ${y + 4.2} ${s.z}`, billboard: '' }); });
    // ranger outposts
    M.outposts.forEach(o => { const y = TY(o.x, o.z);
      mk(el, 'a-box', { width: 2.4, height: 1.6, depth: 2.4, color: '#7a5a3a', position: `${o.x} ${y + .8} ${o.z}` });
      mk(el, 'a-cone', { radiusBottom: 2, radiusTop: 0, height: 1.2, color: '#a33', position: `${o.x} ${y + 2.2} ${o.z}` });
      mk(el, 'a-text', { value: o.name, align: 'center', width: 12, color: '#ffd', position: `${o.x} ${y + 4} ${o.z}`, billboard: '' }); });
    Object.entries(M.bases).forEach(([u, b]) => { const y = TY(b.x, b.z);
      mk(el, 'a-cylinder', { radius: 1.2, height: .3, color: UCOL[u], position: `${b.x} ${y + .2} ${b.z}` });
      mk(el, 'a-text', { value: u + ' base', align: 'center', width: 9, color: UCOL[u], position: `${b.x} ${y + 2} ${b.z}`, billboard: '' }); });
    this.el.sceneEl.emit('map-ready');
  },
  nearestFence(x, z) { return this.fence.reduce((b, f) => (!b || Math.hypot(f.x - x, f.z - z) < Math.hypot(b.x - x, b.z - z)) ? f : b, null); },
  breach(x, z) { const f = this.nearestFence(x, z); if (f) { f.el.setAttribute('material', 'color:#f22;emissive:#f00;emissiveIntensity:1'); f.el.setAttribute('animation__b', 'property:scale;dir:alternate;loop:true;from:1 1 1;to:1.8 1.8 1;dur:500'); } return f; },
  repair(x, z) { const f = this.nearestFence(x, z); if (f) { f.el.removeAttribute('animation__b'); f.el.object3D.scale.set(1, 1, 1); f.el.setAttribute('material', 'color:#9aa;emissive:#2af;emissiveIntensity:.5'); } }
});

/* Dynamically spawned wildlife threat marker */
AFRAME.registerComponent('threat-marker', {
  schema: { species: { default: 'elephant' }, herd: { default: 1 }, level: { default: 'P3' }, label: { default: '' } },
  init() {
    const d = this.data, el = this.el; this.dups = 0;
    const col = { elephant: '#8d8d99', lion: '#d9a441', hyena: '#8a6a4f', buffalo: '#4a3a3a' }[d.species] || '#aaa';
    const n = Math.min(6, Math.max(1, Math.round(d.herd / 3))), r = d.species === 'elephant' ? 1.1 : d.species === 'buffalo' ? .9 : .6;
    for (let i = 0; i < n; i++) mk(el, 'a-sphere', { radius: r, color: col, position: `${(i % 3 - 1) * 1.8} ${r} ${Math.floor(i / 3) * 1.8}` });
    this.ring = mk(el, 'a-torus', { radius: 3.2, 'radius-tubular': .15, rotation: '90 0 0', position: '0 .3 0', material: 'shader:flat' });
    this.beam = mk(el, 'a-cylinder', { radius: .08, height: 14, position: '0 7 0', material: 'shader:flat;opacity:.6;transparent:true' });
    this.txt = mk(el, 'a-text', { align: 'center', width: 12, position: '0 9 0', billboard: '', color: '#fff' });
  },
  update() { const d = this.data, c = LCOL[d.level]; ['ring', 'beam'].forEach(k => this[k].setAttribute('material', 'color', c)); this.txt.setAttribute('value', `${d.label} ${d.level}${this.dups ? ' (+' + this.dups + ' dup)' : ''}`); this.txt.setAttribute('color', c); },
  tick(t) { if (this.ring) { const s = 1 + .12 * Math.sin(t / 250) + (this.flash || 0); this.ring.object3D.scale.set(s, s, s); this.flash *= .92; } },
  dupFlash() { this.dups++; this.flash = .6; this.update(); },
  resolve() { ['ring', 'beam'].forEach(k => this[k].setAttribute('material', 'color', '#3ddc84')); this.txt.setAttribute('value', this.data.label + ' RESOLVED'); setTimeout(() => this.el.remove(), 5000); }
});

/* Animated patrol unit (ground vehicles follow terrain; aerial units fly an arc with a spinning rotor) */
AFRAME.registerComponent('patrol-unit', {
  schema: { type: { default: 'RANGER' }, from: { type: 'vec3' }, to: { type: 'vec3' }, speed: { default: 12 }, tag: { default: '' } },
  init() {
    const d = this.data, c = UCOL[d.type], air = d.type === 'AERIAL' || d.type === 'MEDEVAC'; this.air = air; this.t = 0; this.done = false;
    this.dist = Math.hypot(d.to.x - d.from.x, d.to.z - d.from.z) || 1; if (air) this.speed = d.speed * 2.2; else this.speed = d.speed;
    mk(this.el, 'a-box', { width: 1.6, height: .8, depth: 2.6, color: c, position: '0 .5 0' });
    if (air) { this.rotor = mk(this.el, 'a-box', { width: 4, height: .06, depth: .2, color: '#222', position: '0 1.1 0' });
      if (d.type === 'MEDEVAC') mk(this.el, 'a-box', { width: .9, height: .2, depth: .3, color: '#e22', position: '0 1.0 0' }); }
    mk(this.el, 'a-text', { value: d.type + ' ' + d.tag, align: 'center', width: 8, color: c, position: '0 2.2 0', billboard: '' });
    this.el.object3D.lookAt(d.to.x, 0, d.to.z);
  },
  tick(time, dt) {
    if (this.done) { if (this.rotor) this.rotor.object3D.rotation.y += dt * .03; return; }
    const d = this.data; this.t = Math.min(1, this.t + this.speed * dt / 1000 / this.dist);
    const x = d.from.x + (d.to.x - d.from.x) * this.t, z = d.from.z + (d.to.z - d.from.z) * this.t;
    const y = TY(x, z) + (this.air ? 6 + 6 * Math.sin(Math.PI * this.t) : .2);
    this.el.object3D.position.set(x, y, z); this.el.object3D.lookAt(d.to.x, y, d.to.z);
    if (this.rotor) this.rotor.object3D.rotation.y += dt * .03;
    if (this.t >= 1) { this.done = true; this.el.sceneEl.emit('unit-arrived', { tag: d.tag, type: d.type, x: d.to.x, z: d.to.z }); setTimeout(() => this.el.remove(), 7000); }
  }
});

/* Explainable-NLP floating HUD: updated through 'xai' events from the app */
AFRAME.registerComponent('xai-hud', {
  init() {
    this.el.sceneEl.addEventListener('xai', e => { const d = e.detail;
      this.el.querySelector('#hud-tokens').setAttribute('text', 'value', d.tokens);
      this.el.querySelector('#hud-rules').setAttribute('text', 'value', d.rules);
      this.el.querySelector('#hud-dec').setAttribute('text', 'value', d.decision); });
    window.addEventListener('keydown', e => { if (e.key === 'h' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) this.el.object3D.visible = !this.el.object3D.visible; });
  }
});
