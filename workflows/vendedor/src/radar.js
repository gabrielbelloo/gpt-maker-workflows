// Radar de intenção de compra (automação 1, D-073). Funções puras: testadas em tests/workflows/radar.test.mjs e embutidas
// em GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE (mask, actions, sheets, approvals e decisions de core/src antes).
//
// O analista de IA dá nota, etapa e sinais (prompts/intent). Aqui só há regra fixa: sem evidência não há oportunidade,
// nota de corte e produtos vêm da configuração do cliente, e só uma pessoa marca ganha ou perdida (Grill R4-Q4).

const rdMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const rdDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const rdCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

const RADAR_LIMITS = { jobs: 50 };
const RADAR_WHO = { workflow: 'GPTM | VENDEDOR | RADAR DE INTENCAO | ANALISE', prefix: 'radar', label: 'RADAR' };
const HOT_SCORE = 70;                    // padrão do Grill R4-Q1; rules.intent.hot_score muda por cliente
const ALERT_MAX_AGE_MS = 2 * 3600000;    // depois disso o alerta não ajuda mais: fica só na planilha
const STAGES = { curioso: 'Curioso', avaliando: 'Avaliando', negociando: 'Negociando', pronto: 'Pronto para comprar' };
const rdJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const rdObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const rdNorm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

// rules: config.rules.intent. products: textos ou {name, ...} (os outros campos só ajudam o modelo).
function radarRules(rules) {
  const r = rdObj(rdJson(rules)) ? rdJson(rules) : {};
  const hot = typeof r.hot_score === 'number' && r.hot_score >= 1 && r.hot_score <= 100 ? r.hot_score : HOT_SCORE;
  const products = (Array.isArray(r.products) ? r.products : []).map((p) => (rdObj(p) ? p.name : p)).filter((p) => typeof p === 'string' && p.trim());
  return { hot_score: hot, products };
}

// Resposta validada do analista (analyst_runs.output) → o que vai para o banco. Nula: resposta que não existe mais.
function radarResult(output, rules) {
  const o = rdJson(output);
  if (!rdObj(o)) return null;
  const { hot_score: hotScore, products } = radarRules(rules);
  const catalog = new Map(products.map((p) => [rdNorm(p), p.trim()]));
  const seen = new Set();
  const signals = [];
  for (const s of Array.isArray(o.signals) ? o.signals : []) {
    const text = String(s.value ?? '').trim();
    const ev = Array.isArray(s.evidence) ? s.evidence[0] : null;
    if (!text || !ev) continue;
    const listed = s.kind === 'product' ? catalog.get(rdNorm(text)) : undefined;
    const value = listed || rdMask(text);
    const key = `${s.kind}\n${rdNorm(value)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    signals.push({ kind: s.kind, value, in_catalog: s.kind === 'product' ? listed !== undefined : null, confidence: s.confidence,
      evidence_message_id: ev.message_id, evidence_quote: ev.quote });
  }
  const proven = signals.length > 0 || (Array.isArray(o.evidence) && o.evidence.length > 0);
  const stage = proven && Object.prototype.hasOwnProperty.call(STAGES, String(o.stage)) ? o.stage : null;
  const score = stage ? o.score : 0;
  return { score, stage, confidence: o.confidence, hot: score >= hotScore, signals: stage ? signals : [] };
}

const radarValues = (o, kind) => (o.signals || []).filter((s) => s.kind === kind && s.value)
  .map((s) => (s.kind === 'product' && s.in_catalog === false ? `${s.value} (fora da lista)` : s.value));

// O trecho que mais aproxima da compra. Sem sinal com trecho, vazio.
function radarQuote(o) {
  for (const kind of ['closing', 'deadline', 'urgency', 'budget', 'product', 'objection']) {
    const s = (o.signals || []).find((x) => x.kind === kind && x.evidence_quote);
    if (s) return s.evidence_quote;
  }
  return '';
}

const RADAR_STATUS = { open: 'Aberta', won: 'Ganha', lost: 'Perdida' };

// o: item de opportunities em radar-queue.sql.
function radarRow(o) {
  const list = (kind) => radarValues(o, kind).join('; ');
  return { opportunity_id: String(o.opportunity_id), aberta_em: rdDate(o.opened_at), cliente: rdCore.contactLabel(o.contact), nota: Number(o.score),
    etapa: o.stage ? STAGES[o.stage] : 'Sem interesse agora', produtos: list('product'), prazo: list('deadline'), orcamento: list('budget'), urgencia: list('urgency'),
    objecoes: list('objection'), fechamento: list('closing'), trecho: radarQuote(o), ultima_mensagem: rdDate(o.last_customer_message_at),
    situacao: RADAR_STATUS[o.status] + (o.closed_by ? `, por ${o.closed_by}` : '') };
}

// Alertas a pedir: aberta, na nota de corte agora, etapa ainda não avisada e análise recente.
function radarAlerts(tenant, nowMs) {
  const { hot_score: hotScore } = radarRules(tenant.rules);
  return (rdJson(tenant.opportunities) || [])
    .filter((o) => o.status === 'open' && o.stage && Number(o.score) >= hotScore && !(o.alerted_stages || []).includes(o.stage)
      && nowMs - new Date(o.analyzed_at).getTime() <= ALERT_MAX_AGE_MS)
    .map((o) => {
      const line = (label, kind) => { const v = radarValues(o, kind); return v.length ? `${label}: ${v.join('; ')}` : ''; };
      const quote = radarQuote(o);
      const text = [`Cliente com alta intenção de compra: ${rdCore.contactLabel(o.contact)}`, `Nota ${o.score} de 100 · ${STAGES[o.stage]}`,
        line('Produto', 'product'), line('Prazo', 'deadline'), line('Orçamento', 'budget'), line('Urgência', 'urgency'), line('Objeção', 'objection'),
        line('Fechamento', 'closing'), quote ? `"${quote}"` : ''].filter(Boolean).join('\n').slice(0, 2900);
      return { workspace_id: tenant.workspace_id, source: 'a1:oportunidade', dedup_key: `${o.opportunity_id}:${o.stage}`, text,
        opportunity_id: String(o.opportunity_id), stage: o.stage };
    });
}

const RADAR_SHEET = {
  key: 'opportunity_id', mark: 'aberta_em', field: 'resultado', values: { GANHA: 'won', PERDIDA: 'lost', ABERTA: 'open' },
  id: (o) => o.opportunity_id, row: radarRow, current: (o) => o.status, checked: ['aberta_em', 'cliente'],
  notes: { changed: 'A linha mudou e já foi atualizada. Confira o cliente e marque o resultado de novo.',
    repeated: 'Havia linhas repetidas desta oportunidade. Marque o resultado de novo nesta linha.', unknown: 'Resultado desconhecido: use GANHA, PERDIDA ou ABERTA.' },
};

const evaluateRadar = (sheetRows, opportunities) => rdCore.sheetDecisions(sheetRows, opportunities, RADAR_SHEET);

// applied: IDs que radar-decide.sql alterou. Reabrir é recusado quando o mesmo chat já tem outra oportunidade aberta.
function radarWrite(workspaceId, evaluation, opportunities, applied) {
  const notes = Object.assign({}, evaluation.notes);
  const done = new Set((applied || []).map(String));
  for (const d of evaluation.decisions) {
    if (done.has(d.id)) continue;
    notes[d.id] = d.decision === 'open' ? 'Não reaberta: esta conversa já tem outra oportunidade aberta.' : 'Resultado não aplicado: tente de novo.';
  }
  return rdCore.decisionWrite(workspaceId, 'opportunities', evaluation, opportunities, notes, RADAR_SHEET);
}

const radarFailure = (workspaceId, step, item, nowMs) => rdCore.tenantFailure(RADAR_WHO, workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { RADAR_LIMITS, RADAR_WHO, radarRules, radarResult, radarRow, radarAlerts, evaluateRadar, radarWrite, radarFailure };
}
