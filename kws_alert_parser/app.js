/* app.js - orchestrates NLP -> clustering -> inference -> 3D bridge + XAI HUD */
(async function () {
  const $ = id => document.getElementById(id), scene = document.querySelector('a-scene'), mk = window.KWS_mk, TY = window.KWS_TY;
  let KB; try { KB = await (await fetch('kb.json')).json(); } catch (e) { KB = window.KB_FALLBACK; }   // file:// fallback -> kb.js
  let nlp, inf, clus, n = 0; const alerts = {};
  const init = () => { nlp = new NLPEngine(KB); inf = new InferenceEngine(KB.rules, { threshold: KB.meta.dispatchThreshold }); clus = new AlertClusterer(); $('rcount').textContent = KB.rules.length; };
  init();
  const fire = () => scene.emit('kb-ready', { kb: KB }); scene.hasLoaded ? fire() : scene.addEventListener('loaded', fire);

  const PRESETS = ['5 elephants broke the fence at Mutara Gate', 'Ndovu 5 wamevunja uzio Mutara gate', 'Lion killed 3 goats at Naro Moru gate, no one hurt',
    'URGENT!! Farmer mauled by lion near Mtito Andei gate at night 2am', 'Fasta! mbogi ya ndovu imevunja uzio Mweiga, mtu amejeruhiwa',
    'Ndovu 12 wameingia shamba la mahindi karibu na Lumo, tafadhali haraka', 'Elephant calf trapped in a snare at Kamboyo gate',
    'Fisi wameshambulia mbuzi 4 Rumuruti, hakuna majeruhi', 'Man killed by buffalo at Sangare Gate'];
  $('preset').innerHTML = '<option value="">-- sample alerts --</option>' + PRESETS.map(p => `<option>${p}</option>`).join('');
  $('preset').onchange = e => { if (e.target.value) $('sms').value = e.target.value; };

  const f2 = x => (x >= 0 ? '+' : '') + x.toFixed(2);
  function hudText(a, dup, r) {
    const toks = `lang: ${a.lang} | herd=${a.herdSize} | urgency=${a.urgency.toFixed(2)}\n` + a.tokens.slice(0, 16).map(t => `${t.i} ${t.s} -> ${t.cat || t.pos}${t.key ? ':' + t.key : ''}${t.lang && t.lang !== '*' ? '[' + t.lang + ']' : ''} ${t.neg ? '(NEG) ' : ''}${t.ner !== 'O' ? t.ner : ''}`).join('\n') +
      `\nSECTOR: ${a.sector ? a.sector.name : 'unknown'}\nDUP: ${dup.dup ? 'YES of #' + dup.of : 'no'} cos=${dup.cos.toFixed(2)} jac=${dup.jac.toFixed(2)}`;
    const rules = r.trace.slice(0, 18).map(t => `#${t.cycle} ${t.id} ${t.name}\n   CF ${f2(t.ruleCF)} x ${t.deg.toFixed(2)} = ${f2(t.cf)} -> ${t.then} ${t.before.toFixed(2)}>${t.after.toFixed(2)}`).join('\n') + (r.trace.length > 18 ? `\n... +${r.trace.length - 18} more` : '');
    const decision = `PRIORITY ${r.priority} | DISPATCH: ` + (r.selected.map(s => `${s.unit} ${s.cf.toFixed(2)}`).join(', ') || 'NONE') + ` | Suppressed/low: ` + r.dispatch.filter(d => d.cf < inf.threshold && d.cf !== 0).map(d => `${d.unit} ${d.cf.toFixed(2)}`).join(', ');
    return { tokens: toks, rules: rules || '(no rule fired)', decision };
  }

  function pos(sec) { return sec ? { x: sec.x, z: sec.z } : { x: 0, z: 0 }; }
  function nearestOutpost(p) { return KB.map.outposts.reduce((b, o) => !b || Math.hypot(o.x - p.x, o.z - p.z) < Math.hypot(b.x - p.x, b.z - p.z) ? o : b, null); }

  function handle(text) {
    if (!text.trim()) return; const id = ++n, a = nlp.analyze(text), f = nlp.facts(a), dup = clus.check(a, id); f.duplicate = +dup.dup;
    const r = inf.run(f), hud = hudText(a, dup, r);
    scene.emit('xai', hud); $('explain').textContent = [hud.tokens, '', hud.rules, '', hud.decision].join('\n');
    $('kiosk-text').setAttribute('value', `#${id} ${r.priority} ${a.species.join('/') || 'unknown'} @ ${a.sector ? a.sector.name : '?'}\n${dup.dup ? 'DUPLICATE of #' + dup.of + ' - no new deployment' : 'Dispatch: ' + (r.selected.map(s => s.unit).join(', ') || 'monitor')}`);
    $('log').textContent = `#${id} [${a.lang}] ${r.priority} ${dup.dup ? 'DUP of #' + dup.of : r.selected.map(s => s.unit).join(',') || 'monitor'}\n` + $('log').textContent;
    const p = pos(a.sector);
    if (dup.dup) { const m = alerts[dup.of] || alerts[Object.keys(alerts).find(k => alerts[k].cluster === dup.cluster)]; if (m && m.el.components && m.el.components['threat-marker']) m.el.components['threat-marker'].dupFlash(); return; }
    const jx = (Math.sin(id * 12.9) * 4), jz = (Math.cos(id * 7.7) * 4), mx = p.x + jx, mz = p.z + jz, sp = a.species[0] || 'unknown';
    const el = mk($('actors'), 'a-entity', { position: `${mx} ${TY(mx, mz)} ${mz}`, 'threat-marker': `species:${sp};herd:${a.herdSize || 1};level:${r.priority};label:#${id} ${sp.toUpperCase()} x${a.herdSize || 1}` });
    alerts[id] = { el, cluster: dup.cluster, pending: r.selected.length, x: mx, z: mz, fence: a.fence }; if (a.fence) scene.kwsMap.breach(mx, mz);
    r.selected.forEach((s, k) => { const b = s.unit === 'RANGER' ? nearestOutpost({ x: mx, z: mz }) : KB.map.bases[s.unit];
      setTimeout(() => mk($('actors'), 'a-entity', { 'patrol-unit': `type:${s.unit};tag:#${id};from:${b.x} 0 ${b.z};to:${mx + k} 0 ${mz + 2}` }), k * 400); });
    if (!r.selected.length) setTimeout(() => el.components['threat-marker'] && el.components['threat-marker'].resolve(), 8000);
  }
  scene.addEventListener('unit-arrived', e => { const d = e.detail, id = +d.tag.slice(1), al = alerts[id]; if (!al) return;
    if (d.type === 'FENCE') scene.kwsMap.repair(al.x, al.z);
    if (--al.pending <= 0) setTimeout(() => al.el.components['threat-marker'] && al.el.components['threat-marker'].resolve(), 3000); });

  $('send').onclick = () => { handle($('sms').value); $('sms').value = ''; };
  $('sms').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('send').click(); } };
  $('clear').onclick = () => { $('actors').innerHTML = ''; Object.keys(alerts).forEach(k => delete alerts[k]); init(); $('log').textContent = ''; };
  $('mic').onclick = () => { const SR = window.SpeechRecognition || window.webkitSpeechRecognition; if (!SR) return alert('Speech recognition not supported in this browser'); const r = new SR(); r.lang = 'en-KE'; r.onresult = e => { $('sms').value = e.results[0][0].transcript; }; r.start(); };
  // live KB editing (viva): changes take effect immediately on the next SMS
  $('lx-add').onclick = () => { const c = $('lx-cat').value.trim(), k = $('lx-key').value.trim(), t = $('lx-term').value.trim(); if (!t) return;
    if (c === 'species') (KB.lexicon.species[k] = KB.lexicon.species[k] || []).push(t); else if (c === 'urgency') KB.lexicon.urgency[t] = 0.5; else KB.lexicon[c].push(t);
    nlp.load(KB); $('log').textContent = `Lexicon: added ${t} to ${c}\n` + $('log').textContent; };
  $('ru-set').onclick = () => { const r = KB.rules.find(x => x.id === $('ru-id').value.trim().toUpperCase()), cf = +$('ru-cf').value; if (!r || isNaN(cf) || cf < -1 || cf > 1) return alert('Bad rule id or CF');
    r.cf = cf; inf = new InferenceEngine(KB.rules, { threshold: KB.meta.dispatchThreshold }); $('log').textContent = `Rule ${r.id} CF set to ${cf}\n` + $('log').textContent; };
  $('rules-show').onclick = () => { $('rules-list').textContent = KB.rules.map(r => `${r.id} ${r.if.join(' & ')} => ${r.then} [${r.cf}] sal=${r.sal}`).join('\n'); };
  window.KWS = { handle, get KB() { return KB; } };
})();
