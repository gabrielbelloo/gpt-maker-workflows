// Voz do cliente (automação 7, D-079). Funções puras: testadas em tests/workflows/voc.test.mjs e embutidas em
// GPTM | ESTRATEGICO | VOC | CLASSIFICACAO e | RELATORIO (mask, sheets, approvals e decisions de core/src antes).
//
// O analista de IA separa o que o cliente disse em assunto e tipo (prompts/voc). Assunto novo é só sugestão: não vira categoria do
// relatório sem a aprovação de uma pessoa. Contagem, tendência e recorrência são regra fixa, sempre por clientes diferentes.

const vocMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const vocDate = typeof apDate === 'function' ? apDate : require('../../core/src/approvals.js').apDate;
const vocCore = typeof sheetDecisions === 'function' ? { sheetDecisions, decisionWrite, tenantFailure, contactLabel } : require('../../core/src/decisions.js');

// approved: o mesmo limite de analysis-subjects.sql, para a lista inteira caber no pedido à IA.
const VOC_LIMITS = { jobs: 100, name: 60, summary: 200, approved: 80 };
const VOC_MIN_CONFIDENCE = 0.6;
const VOC_KINDS = { complaint: 'Reclamação', difficulty: 'Dificuldade', need: 'Necessidade', praise: 'Elogio' };
const VOC_REPORT = { weeks: 4, min_people: 20, min_change: 3, up: 1.5, down: 0.5, recurring_weeks: 3 };
const VOC_WHO = {
  classify: { workflow: 'GPTM | ESTRATEGICO | VOC | CLASSIFICACAO', prefix: 'voc', label: 'VOC' },
  report: { workflow: 'GPTM | ESTRATEGICO | VOC | RELATORIO', prefix: 'voc-relatorio', label: 'VOC RELATORIO' },
};
const vocJson = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch (e) { return null; } };
const vocList = (v) => { const x = vocJson(v); return Array.isArray(x) ? x : []; };
const vocOwn = (o, k) => o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
const vocKey = (name) => String(name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const vocName = (name) => vocMask(String(name ?? '').replace(/\s+/g, ' ').trim().replace(/[.;:,]+$/, ''));
const vocCap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// job: linha de voc-jobs.sql. Devolve as menções a gravar; lista vazia: a análise só é marcada como aproveitada.
function vocItems(job) {
  const o = vocJson(job.output), said = vocJson(job.messages) || {}, out = [], seen = new Set();
  for (const x of vocList(o && o.items)) {
    if (!vocOwn(VOC_KINDS, x.kind) || !(Number(x.confidence) >= VOC_MIN_CONFIDENCE)) continue;
    const e = vocList(x.evidence).find((q) => vocOwn(said, String(q.message_id))); // só fala do cliente ainda não contada
    const category = vocCap(vocName(x.category)), key = vocKey(category), summary = vocMask(String(x.summary ?? '').replace(/\s+/g, ' ').trim()).slice(0, VOC_LIMITS.summary);
    if (!e || key.length < 3 || category.length > VOC_LIMITS.name || !summary) continue;
    const id = [e.message_id, key, x.kind].join('\n');
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ key, category, kind: x.kind, summary, quote: e.quote, message_id: e.message_id, said_at: said[e.message_id], confidence: Number(x.confidence) }); // o trecho já vem mascarado
  }
  return out;
}

const VOC_STATUS = { suggested: 'Aguardando decisão', approved: 'Aprovada', rejected: 'Recusada', merged: 'Juntada a' };

// c: item de categories em voc-queue.sql.
function vocCategoryRow(c) {
  return { category_id: String(c.id), criada_em: vocDate(c.created_at), categoria: c.name, clientes: c.people, reclamacoes: c.complaint, dificuldades: c.difficulty, necessidades: c.need,
    elogios: c.praise, exemplos: vocList(c.examples).join('\n'), situacao: VOC_STATUS[c.status] + (c.status === 'merged' ? ` "${c.merged_name}"` : '') + (c.decided_by ? `, por ${c.decided_by}` : '') };
}

const vocTyped = (r) => vocName(r.nome_final);
function vocSheet(categories) {
  const others = (key, c) => categories.find((x) => String(x.id) !== String(c.id) && vocKey(x.name) === key);
  let approved = categories.filter((x) => x.status === 'approved').length; // conta também as aprovadas nesta rodada
  return {
    key: 'category_id', mark: 'criada_em', field: 'decisao', input: 'nome_final', values: { APROVAR: 'approve', JUNTAR: 'merge', RECUSAR: 'reject' },
    id: (c) => c.id, row: vocCategoryRow, checked: ['criada_em', 'categoria'],
    // Já aplicada numa execução anterior que não conseguiu atualizar a planilha: só limpa a decisão.
    done: (c, r, d) => (d === 'approve' ? c.status === 'approved' && (!vocTyped(r) || vocCap(vocTyped(r)) === c.name)
      : d === 'merge' ? c.status === 'merged' && vocKey(vocTyped(r)) === vocKey(c.merged_name) : c.status === 'rejected'),
    problem: (c, r, d) => {
      const typed = vocTyped(r), key = vocKey(typed), other = typed ? others(key, c) : null;
      if (d === 'reject') return '';
      if (d === 'merge') {
        if (!typed) return 'Escreva em "Nome final" a categoria aprovada que vai receber esta.';
        return other && other.status === 'approved' ? '' : `Não há outra categoria aprovada com o nome "${typed.slice(0, VOC_LIMITS.name)}".`;
      }
      if (typed && (key.length < 3 || typed.length > VOC_LIMITS.name)) return `Nome final precisa ter de 3 a ${VOC_LIMITS.name} caracteres.`;
      if (other) return `Já existe a categoria "${other.name}". Para somar as duas, use JUNTAR.`;
      if (c.status !== 'approved' && (approved += 1) > VOC_LIMITS.approved) return `Já há ${VOC_LIMITS.approved} categorias aprovadas: junte ou recuse alguma antes.`;
      return '';
    },
    notes: { changed: 'A linha mudou e já foi atualizada. Confira e decida de novo.', repeated: 'Havia linhas repetidas desta categoria. Decida de novo nesta linha.',
      unknown: 'Decisão desconhecida: use APROVAR, JUNTAR ou RECUSAR.' },
  };
}

// Resultado de sheetDecisions com as decisões prontas para voc-decide.sql.
function evaluateCategories(sheetRows, categories) {
  const out = vocCore.sheetDecisions(sheetRows, categories, vocSheet(categories));
  out.decisions = out.decisions.map((d) => {
    const typed = vocName(d.value), target = d.decision === 'merge' ? categories.find((c) => c.status === 'approved' && String(c.id) !== d.id && vocKey(c.name) === vocKey(typed)) : null;
    return { id: d.id, decision: d.decision, by: d.by, name: d.decision === 'approve' && typed ? vocCap(typed) : '', key: d.decision === 'approve' ? vocKey(typed) : '', target_id: target ? String(target.id) : null };
  });
  return out;
}

// applied: IDs que voc-decide.sql aplicou. A decisão aplicada sai da planilha: a coluna Situação mostra quem decidiu.
function categoryWrite(workspaceId, evaluation, categories, applied) {
  const done = new Set((applied || []).map(String)), notes = Object.assign({}, evaluation.notes), clear = [...evaluation.clear];
  for (const d of evaluation.decisions) {
    if (done.has(d.id)) { clear.push(d.id); notes[d.id] = 'Decisão aplicada.'; } else notes[d.id] = 'Decisão não aplicada: o nome já existe ou a categoria mudou. Confira e tente de novo.';
  }
  return vocCore.decisionWrite(workspaceId, 'voc_categories', Object.assign({}, evaluation, { clear }), categories, notes, vocSheet(categories));
}

const vocPercent = (part, whole) => (whole ? Math.round((part / whole) * 100) : 0);

// Compara com o que se esperaria pela proporção das 4 semanas anteriores: mais clientes na semana não é, sozinho, um assunto subindo.
function vocTrend(now, people, before, peopleBefore) {
  if (peopleBefore < VOC_REPORT.min_people) return 'Sem histórico';
  const expected = (before / peopleBefore) * people, change = now - expected;
  if (before === 0) return now >= VOC_REPORT.min_change ? 'Nova' : 'Estável';
  if (now >= expected * VOC_REPORT.up && change >= VOC_REPORT.min_change) return 'Subindo';
  if (now <= expected * VOC_REPORT.down && -change >= VOC_REPORT.min_change) return 'Caindo';
  return 'Estável';
}

// row: linha de voc-weeks.sql. Uma linha por semana e categoria aprovada, mais uma com o total da semana. Nulo: nada analisado.
// Só contagens: estas linhas ficam na planilha sem prazo, então nada do que o cliente disse entra aqui.
function vocWeeks(row) {
  const weeks = vocList(row.weeks), counts = vocList(row.counts), rows = [];
  const at = (n, id) => counts.find((c) => c.n === n && (c.category_id ?? null) === id);
  const names = new Map(counts.filter((c) => c.category_id && c.status === 'approved').map((c) => [c.category_id, c.name]));
  const day = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  for (const w of weeks.slice(0, VOC_REPORT.weeks)) {
    if (!w.people) continue;
    const before = weeks.slice(w.n + 1, w.n + 5), peopleBefore = before.reduce((t, x) => t + x.people, 0);
    const line = (id, name, extra) => {
      const c = at(w.n, id) || {}, sum = before.reduce((t, x) => t + ((at(x.n, id) || {}).people || 0), 0);
      const problems = [w, ...before.slice(0, 3)].map((x) => (at(x.n, id) || {}).problem || 0), hit = problems.filter((p) => p > 0).length;
      return Object.assign({ linha: `${w.start}|${id === null ? 'total' : id}`, semana: w.start, periodo: `${day(w.start)} a ${day(w.end)}`, categoria: name, clientes: c.people || 0, percentual: vocPercent(c.people || 0, w.people),
        reclamacoes: c.complaint || 0, dificuldades: c.difficulty || 0, necessidades: c.need || 0, elogios: c.praise || 0,
        antes: peopleBefore >= VOC_REPORT.min_people ? vocPercent(sum, peopleBefore) : null, tendencia: vocTrend(c.people || 0, w.people, sum, peopleBefore),
        recorrente: hit >= VOC_REPORT.recurring_weeks && problems.reduce((t, p) => t + p, 0) >= VOC_REPORT.min_change ? `Sim, em ${hit} das últimas 4 semanas` : '',
        analisados: null, fora: null }, extra);
    };
    const outside = counts.filter((c) => c.n === w.n && c.category_id && c.status !== 'approved').reduce((t, c) => t + c.mentions, 0);
    rows.push(line(null, 'TODOS OS ASSUNTOS', { analisados: w.people, fora: outside, tendencia: '', recorrente: '' }));
    // Assunto que sumiu nesta semana também aparece, se alguém falou dele nas 4 anteriores.
    for (const [id, name] of names) if (at(w.n, id) || before.some((x) => at(x.n, id))) rows.push(line(id, name));
  }
  const kept = new Set(rows.map((r) => r.linha));
  const stale = weeks.slice(0, VOC_REPORT.weeks).flatMap((w) => [...vocList(row.all_ids), 'total'].map((id) => `${w.start}|${id}`)).filter((k) => !kept.has(k));
  return rows.length ? { workspace_id: row.workspace_id, tab: 'voc_weeks', mode: 'write', rows, delete_keys: stale } : null;
}

// x: item de items em voc-items.sql.
function vocItemRow(x) {
  const category = { approved: x.category, suggested: `Nova: ${x.category} (aguardando decisão)` }[x.status] || 'Sem categoria (recusada)';
  return { item_id: String(x.id), dito_em: vocDate(x.said_at), cliente: vocCore.contactLabel(x.contact), categoria: category, tipo: VOC_KINDS[x.kind], resumo: x.summary, trecho: `"${x.quote}"`, agente: x.agent_name || '' };
}
// Aba sem decisão humana: a leitura só serve para tirar as linhas que saíram do período.
const VOC_ITEM_SHEET = { key: 'item_id', mark: 'dito_em', field: '_none', values: {}, id: (x) => x.id, row: vocItemRow, checked: [], notes: {} };
function vocItemsWrite(workspaceId, sheetRows, items) {
  return vocCore.decisionWrite(workspaceId, 'voc_items', vocCore.sheetDecisions(sheetRows, items, VOC_ITEM_SHEET), items, {}, VOC_ITEM_SHEET);
}

const vocFailure = (who, workspaceId, step, item, nowMs) => vocCore.tenantFailure(VOC_WHO[who], workspaceId, step, item, nowMs);

if (typeof module !== 'undefined') {
  module.exports = { VOC_LIMITS, VOC_WHO, VOC_KINDS, vocKey, vocItems, vocCategoryRow, evaluateCategories, categoryWrite, vocTrend, vocWeeks, vocItemRow, vocItemsWrite, vocFailure };
}
