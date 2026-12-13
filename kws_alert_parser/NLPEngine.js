/* NLPEngine.js - client-side NLP for KWS SMS alerts (English / Kiswahili / Sheng). No external APIs. */
(function (root) {
  'use strict';
  const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
  const POS = { SPECIES: 'NOUN', INJURY: 'ADJ', FATALITY: 'VERB', DISTRESS: 'ADJ', CROP: 'NOUN', LIVESTOCK: 'NOUN',
    FENCE: 'NOUN/VERB', NIGHT: 'NOUN', HUMAN: 'NOUN', HERD: 'NOUN', NEGATOR: 'NEG' };

  function lev(a, b) { // Levenshtein distance (typo tolerance)
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }

  class NLPEngine {
    constructor(kb) { this.load(kb); }

    load(kb) {
      this.kb = kb; const L = kb.lexicon;
      this.index = new Map(); this.urg = new Map(); this.num = new Map(); this.stop = new Map();
      const split = s => { const [t, l] = s.split('|'); return [t.replace(/'/g, '').toLowerCase(), l || 'en']; };
      const items = [];
      Object.entries(L.species).forEach(([k, v]) => v.forEach(s => items.push(['SPECIES', k, s])));
      ['injury', 'fatality', 'distress', 'crop', 'livestock', 'fence', 'night', 'human', 'herd', 'negator']
        .forEach(c => (L[c] || []).forEach(s => items.push([c.toUpperCase(), c, s])));
      items.forEach(([cat, key, s]) => { const [t, lang] = split(s); this.index.set(t, { cat, key, lang }); });
      items.forEach(([cat, key, s]) => { const [t, lang] = split(s); const st = this.stem(t); if (!this.index.has(st)) this.index.set(st, { cat, key, lang }); });
      Object.entries(L.urgency).forEach(([s, v]) => { const [t, lang] = split(s); this.urg.set(t, { v, lang }); });
      Object.entries(L.numbers).forEach(([s, v]) => { const [t, lang] = split(s); this.num.set(t, { v, lang }); });
      L.stop_en.forEach(w => this.stop.set(w, 'en')); L.stop_sw.forEach(w => this.stop.set(w, 'sw'));
    }

    /* ---- Layer 1: tokenisation ---- */
    tokenize(text) {
      const clean = String(text).toLowerCase().replace(/ng'/g, 'ng').replace(/'/g, '');
      return clean.match(/\d+:\d+|\d+(?:am|pm)|[a-z0-9]+|!/g) || [];
    }

    /* ---- Layer 2: stemming (English suffix stripping + Kiswahili subject/tense prefix stripping) ---- */
    stem(w) {
      if (/^\d/.test(w) || w.length < 4) return w;
      const m = w.match(/^(?:wa|a|u|i|li|ya|zi|ki|vi|tu|ni|m)(?:me|li|na|ta)(.{3,})$/);
      if (m) return m[1];
      return w.replace(/ies$/, 'y').replace(/sses$/, 'ss').replace(/(ing|ed|ly)$/, '').replace(/([^s])s$/, '$1');
    }

    /* ---- Layer 3: token tagging (lemma/category, language, coarse POS) ---- */
    tag(s, i) {
      const t = { i, s, stem: this.stem(s), cat: '', key: '', lang: '', pos: 'X', ner: 'O', val: null, neg: false };
      if (/^\d+$/.test(s)) Object.assign(t, { cat: 'NUM', val: +s, pos: 'NUM', lang: '*' });
      else if (this.num.has(s)) { const n = this.num.get(s); Object.assign(t, { cat: 'NUM', val: n.v, pos: 'NUM', lang: n.lang }); }
      else if (this.urg.has(s)) { const u = this.urg.get(s); Object.assign(t, { cat: 'URG', val: u.v, pos: 'ADV', lang: u.lang }); }
      else if (/^\d+:\d+$|^\d+(am|pm)$/.test(s)) Object.assign(t, { cat: 'TIME', pos: 'NUM', lang: '*' });
      else if (s === '!') Object.assign(t, { cat: 'EXCL', pos: 'PUNCT', lang: '*' });
      else {
        let e = this.index.get(s) || this.index.get(t.stem);
        if (!e && s.length >= 6) { // typo tolerance, edit distance 1
          for (const [k, v] of this.index) if (k.length >= 5 && Math.abs(k.length - s.length) <= 1 && lev(s, k) === 1) { e = v; t.fuzzy = k; break; }
        }
        if (e) Object.assign(t, { cat: e.cat, key: e.key, lang: e.lang, pos: POS[e.cat] || 'X' });
        else if (this.stop.has(s)) Object.assign(t, { cat: 'STOP', pos: 'FUNC', lang: this.stop.get(s) });
      }
      return t;
    }

    /* ---- Layer 4: NER + feature extraction + negation / valence ---- */
    analyze(text) {
      const toks = this.tokenize(text).map((s, i) => this.tag(s, i));
      const near = (i, r, ...cats) => toks.some(t => Math.abs(t.i - i) <= r && cats.includes(t.cat));
      const ents = [];
      toks.forEach(t => { if (['INJURY', 'FATALITY', 'DISTRESS'].includes(t.cat))
        for (let j = Math.max(0, t.i - 3); j < t.i; j++) if (toks[j].cat === 'NEGATOR') t.neg = true; });

      // species + herd size
      const species = []; let herdSize = 0;
      toks.filter(t => t.cat === 'SPECIES').forEach(t => {
        t.ner = 'B-SPECIES'; if (!species.includes(t.key)) species.push(t.key);
        let size = 0;
        for (const d of [-1, 1, -2, 2]) { const n = toks[t.i + d];
          if (n && n.cat === 'NUM') { const after = toks[n.i + 1]; if (after && ['LIVESTOCK', 'HUMAN', 'CROP'].includes(after.cat)) continue; size = n.val; n.ner = 'B-HERD'; break; } }
        if (!size) { const h = toks.find(x => x.cat === 'HERD' && Math.abs(x.i - t.i) <= 2);
          if (h) { size = 8; h.ner = 'B-HERD'; } else size = /s$/.test(t.s) && t.lang === 'en' ? 3 : 1; }
        herdSize = Math.max(herdSize, size);
        ents.push({ type: 'SPECIES', text: t.s, value: t.key });
      });
      if (herdSize) ents.push({ type: 'HERD', text: String(herdSize), value: herdSize });

      // injury / fatality / distress with human-context disambiguation and negation
      let injury = false, fatality = false, distress = false, negInj = false;
      toks.forEach(t => {
        if (!['INJURY', 'FATALITY', 'DISTRESS'].includes(t.cat)) return;
        const human = near(t.i, 4, 'HUMAN'), sp = near(t.i, 2, 'SPECIES'), stock = near(t.i, 3, 'LIVESTOCK');
        let kind = t.cat;
        if (kind === 'FATALITY' && !human) kind = null;
        else if (kind === 'INJURY' && !human) kind = stock ? null : (sp ? 'DISTRESS' : 'INJURY');
        else if (kind === 'DISTRESS' && human) kind = 'INJURY';
        if (!kind) return;
        if (t.neg && kind !== 'DISTRESS') { negInj = true; t.ner = 'B-INJURY(NEG)'; ents.push({ type: 'INJURY', text: t.s, value: 'negated' }); return; }
        if (kind === 'FATALITY') { fatality = injury = true; t.ner = 'B-FATALITY'; }
        else if (kind === 'INJURY') { injury = true; t.ner = 'B-INJURY'; }
        else { distress = true; t.ner = 'B-ANIMAL_DISTRESS'; }
        ents.push({ type: kind, text: t.s, value: true });
      });

      // incident types
      const has = c => { const t = toks.find(x => x.cat === c); if (t) { t.ner = 'B-INCIDENT'; ents.push({ type: 'INCIDENT', text: t.s, value: c.toLowerCase() }); } return !!t; };
      const crop = has('CROP'), livestock = has('LIVESTOCK'), fence = has('FENCE');

      // night / time
      let night = toks.some(t => t.cat === 'NIGHT');
      toks.filter(t => t.cat === 'TIME').forEach(t => { const m = t.s.match(/^(\d+)(?::\d+)?(am|pm)?$/); let h = +m[1];
        if (m[2] === 'pm' && h < 12) h += 12; if (m[2] === 'am' && h === 12) h = 0; if (h >= 19 || h <= 5) night = true; ents.push({ type: 'TIME', text: t.s, value: h }); });
      if (night) ents.push({ type: 'TIME', text: 'night', value: 'night' });

      // sector gazetteer (multi-word NER)
      const padded = ' ' + toks.map(t => t.s).join(' ') + ' '; let sector = null, best = 1e9;
      this.kb.sectors.forEach(sec => sec.aliases.forEach(al => { const p = padded.indexOf(' ' + al + ' ');
        if (p >= 0 && (p < best || (p === best && sector && al.length > sector._al.length))) { best = p; sector = { ...sec, _al: al }; } }));
      if (sector) { const before = padded.slice(0, best).trim(); const st = before ? before.split(' ').length : 0;
        sector._al.split(' ').forEach((_, k) => { if (toks[st + k]) toks[st + k].ner = k ? 'I-SECTOR' : 'B-SECTOR'; });
        ents.push({ type: 'SECTOR', text: sector._al, value: sector.id }); }

      // fuzzy urgency (sum of lexical weights + exclamations)
      const urgency = clamp(toks.filter(t => t.cat === 'URG').reduce((s, t) => s + t.val, 0) + 0.1 * toks.filter(t => t.cat === 'EXCL').length);
      if (urgency > 0) ents.push({ type: 'URGENCY', text: urgency.toFixed(2), value: urgency });

      // language profile
      const c = {}; toks.forEach(t => { if (t.lang && t.lang !== '*') c[t.lang] = (c[t.lang] || 0) + 1; });
      const lang = [c.en ? 'English' : '', c.sw ? 'Kiswahili' : '', c.sh ? 'Sheng' : ''].filter(Boolean).join('+') || 'Unknown';

      return { text, tokens: toks, entities: ents, species, herdSize, injury, negInj, fatality, distress, crop, livestock, fence, night, sector, urgency, lang };
    }

    /* ---- Fuzzy sets + flat fact base handed to the inference engine ---- */
    facts(a) {
      const f = { herd_size: a.herdSize, herd_large: clamp((a.herdSize - 3) / 7), herd_small: clamp((6 - a.herdSize) / 4),
        injury: +a.injury, injury_negated: +a.negInj, fatality: +a.fatality, animal_distress: +a.distress,
        incident_crop: +a.crop, incident_livestock: +a.livestock, incident_fence: +a.fence, night: +a.night,
        urgency: a.urgency, sector_known: +!!a.sector, sector_hotspot: +!!(a.sector && a.sector.hotspot), duplicate: 0,
        species_dangerous: +a.species.some(s => ['elephant', 'lion', 'buffalo'].includes(s)) };
      a.species.forEach(s => f['species_' + s] = 1);
      return f;
    }
  }

  /* ---- Duplicate-alert clustering: TF-IDF cosine + Jaccard ---- */
  class AlertClusterer {
    constructor(opts = {}) { this.docs = []; this.cosT = opts.cos || 0.55; this.jacT = opts.jac || 0.5; this.nextCluster = 1; }
    terms(a) {
      const out = [];
      a.tokens.forEach(t => { if (['STOP', 'NEGATOR', 'EXCL', 'URG'].includes(t.cat)) return;
        out.push(t.cat === 'SPECIES' ? 's:' + t.key : t.key ? 'c:' + t.key : t.stem); });
      if (a.sector) out.push('loc:' + a.sector.id);
      return out;
    }
    static jaccard(A, B) { const a = new Set(A), b = new Set(B); const i = [...a].filter(x => b.has(x)).length; return i / (a.size + b.size - i || 1); }
    static cosine(A, B, docs) {
      const N = docs.length + 2, df = w => docs.filter(d => d.terms.includes(w)).length + (A.includes(w) ? 1 : 0) + (B.includes(w) ? 1 : 0);
      const vec = T => { const v = {}; T.forEach(w => v[w] = (v[w] || 0) + 1); Object.keys(v).forEach(w => v[w] *= Math.log(N / df(w)) + 1); return v; };
      const x = vec(A), y = vec(B); let dot = 0, nx = 0, ny = 0;
      Object.keys(x).forEach(w => { nx += x[w] ** 2; if (y[w]) dot += x[w] * y[w]; }); Object.values(y).forEach(v => ny += v ** 2);
      return nx && ny ? dot / Math.sqrt(nx * ny) : 0;
    }
    check(a, id) {
      const terms = this.terms(a); let best = null;
      this.docs.forEach(d => {
        const sameLoc = !a.sector || !d.sector || a.sector.id === d.sector;
        const spOK = !a.species.length || !d.species.length || a.species.some(s => d.species.includes(s));
        if (!sameLoc || !spOK) return;
        const cos = AlertClusterer.cosine(terms, d.terms, this.docs), jac = AlertClusterer.jaccard(terms, d.terms);
        if ((cos >= this.cosT || jac >= this.jacT) && (!best || cos > best.cos)) best = { dup: true, of: d.id, cluster: d.cluster, cos, jac };
      });
      const res = best || { dup: false, of: null, cluster: this.nextCluster++, cos: 0, jac: 0 };
      this.docs.push({ id, terms, species: a.species, sector: a.sector && a.sector.id, cluster: res.cluster });
      return res;
    }
  }

  const API = { NLPEngine, AlertClusterer };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else Object.assign(root, API);
})(typeof window !== 'undefined' ? window : globalThis);
