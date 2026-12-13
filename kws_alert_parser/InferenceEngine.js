/* InferenceEngine.js - decoupled forward-chaining engine with Certainty Factors (MYCIN-style) and conflict resolution. */
(function (root) {
  'use strict';
  const UNITS = ['AERIAL', 'MEDEVAC', 'RANGER', 'VET', 'FENCE', 'LIAISON'];

  class InferenceEngine {
    constructor(rules, opts = {}) { this.rules = rules; this.threshold = opts.threshold ?? 0.5; }

    // condition grammar:  name | !name | name>=0.7 | name<3 ...  (name = fact or hypothesis in working memory)
    static parse(c) {
      const m = c.match(/^(!)?([A-Za-z_0-9]+)(?:(>=|<=|>|<|=)(-?[\d.]+))?$/);
      if (!m) throw new Error('Bad condition: ' + c);
      return { not: !!m[1], name: m[2], op: m[3], val: m[4] !== undefined ? +m[4] : null };
    }
    static test(c, wm) {
      const p = InferenceEngine.parse(c), v = wm[p.name] ?? 0;
      if (p.not) return { ok: v < 0.5, deg: 1 };
      let ok;
      if (!p.op) ok = v >= 0.5;
      else ok = { '>=': v >= p.val, '<=': v <= p.val, '>': v > p.val, '<': v < p.val, '=': v === p.val }[p.op];
      return { ok, deg: v > 0 && v <= 1 ? v : 1 }; // fuzzy membership participates in min() (fuzzy AND)
    }
    // MYCIN CF combination for the same hypothesis supported by several rules
    static combine(a, b) {
      if (a >= 0 && b >= 0) return a + b * (1 - a);
      if (a <= 0 && b <= 0) return a + b * (1 + a);
      return (a + b) / (1 - Math.min(Math.abs(a), Math.abs(b)));
    }

    run(facts) {
      const wm = { ...facts }, fired = new Set(), trace = []; let cycle = 0;
      const order = new Map(this.rules.map((r, i) => [r.id, i]));
      for (;;) {
        // 1. MATCH: build conflict set from rules not yet fired (refraction)
        const agenda = [];
        this.rules.forEach(r => { if (fired.has(r.id)) return;
          const res = r.if.map(c => InferenceEngine.test(c, wm));
          if (res.every(x => x.ok)) agenda.push({ r, deg: Math.min(...res.map(x => x.deg)) }); });
        if (!agenda.length) break;
        // 2. CONFLICT RESOLUTION: salience > specificity (#conditions) > |CF| > rule order
        agenda.sort((a, b) => (b.r.sal || 0) - (a.r.sal || 0) || b.r.if.length - a.r.if.length ||
          Math.abs(b.r.cf) - Math.abs(a.r.cf) || order.get(a.r.id) - order.get(b.r.id));
        const { r, deg } = agenda[0];
        // 3. ACT: assert hypothesis with CF = rule CF x min(antecedent degrees)
        fired.add(r.id); const cf = r.cf * deg, before = wm[r.then] ?? 0;
        wm[r.then] = InferenceEngine.combine(before, cf);
        trace.push({ cycle: ++cycle, id: r.id, name: r.name, then: r.then, ruleCF: r.cf, deg, cf, before, after: wm[r.then],
          conflictSet: agenda.map(a => a.r.id), conds: r.if });
      }
      const dispatch = UNITS.map(u => ({ unit: u, cf: wm['dispatch_' + u] ?? 0 }));
      const th = k => wm['threat_' + k] ?? 0;
      const priority = th('critical') >= 0.6 ? 'P1' : th('high') >= 0.5 ? 'P2' : th('medium') >= 0.5 ? 'P3' : 'P4';
      return { wm, trace, dispatch, selected: dispatch.filter(d => d.cf >= this.threshold), priority };
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { InferenceEngine, UNITS }; else root.InferenceEngine = InferenceEngine;
})(typeof window !== 'undefined' ? window : globalThis);
