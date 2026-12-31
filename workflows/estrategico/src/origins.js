// Origem e conversão dos contatos (automação 8, D-081). Funções puras: testadas em tests/workflows/origins.test.mjs e embutidas em
// GPTM | ESTRATEGICO | ORIGEM | RELATORIO (mask, sheets e decisions de core/src antes).
//
// Só contagens: a origem sai do que o GPT Maker informou (sem dado, "Desconhecida") e o resultado, do que uma pessoa marcou.

const orMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('../../core/src/mask.js').maskPersonalData;
const orChannels = typeof CHANNEL_NAMES === 'object' ? CHANNEL_NAMES : require('../../core/src/decisions.js').CHANNEL_NAMES;

const ORIGIN_KINDS = { ad: 'Anúncio', referral: 'Outra indicação de origem', none: 'Sem anúncio', unknown: 'Desconhecida' };
const ORIGIN_CUTS = { total: 'Total', origem: 'Origem', anuncio: 'Anúncio ou indicação', canal: 'Canal', agente: 'Agente' };
const ORIGIN_REPORT = {
  min_people: 20, // com menos contatos, a proporção de ganhos engana: a célula fica vazia
  max_lines: 40, // por recorte e mês; o resto vai somado em "Outros" (a planilha aceita 500 linhas por gravação)
};
const ORIGIN_COUNTS = ['people', 'returned', 'human', 'interested', 'likely', 'won', 'lost', 'open'];

const orList = (v) => { const x = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(x) ? x : []; };
const orText = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// O anúncio é identificado pelo ID; sem ele, pelo título; sem os dois, pelo endereço. "Sem detalhe": veio de anúncio, mas não se sabe qual.
function originAd(g) {
  const id = /^[\w.:-]{1,64}$/.test(g.ref_id ?? '') ? g.ref_id : '', title = orMask(orText(g.title, 80)), url = orMask(orText(g.url, 120).replace(/^https?:\/\//i, ''));
  return { key: `${g.kind}:${id || title.toLowerCase() || url.toLowerCase() || '-'}`, name: title || (id && `Anúncio ${id}`) || url || 'Sem detalhe', detail: id || (title ? url : '') };
}

// row: linha de origin-months.sql. Uma linha por mês de chegada e recorte: total, origem, anúncio, canal e agente.
function originRows(row) {
  const groups = orList(row.groups), agents = new Map(orList(row.agents).map((a) => [a.id, a.name])), results = row.has_results === true, rows = [];
  const cuts = (g) => {
    const out = [['total', '', 'TODOS OS CONTATOS', ''], ['origem', g.kind, ORIGIN_KINDS[g.kind], ''], ['canal', g.chat_type ?? '-', orChannels[g.chat_type] || g.chat_type || 'Não informado', ''],
      ['agente', g.agent_id ?? '-', orText(agents.get(g.agent_id), 80) || 'Agente não identificado', '']];
    if (g.kind === 'ad' || g.kind === 'referral') { const a = originAd(g); out.push(['anuncio', a.key, a.name, a.detail]); }
    return out;
  };
  orList(row.months).forEach((month, n) => {
    const lines = Object.fromEntries(Object.keys(ORIGIN_CUTS).map((cut) => [cut, new Map()]));
    const add = (cut, key, name, detail, from) => {
      const line = lines[cut].get(key) || Object.assign({ key, name, detail }, ...ORIGIN_COUNTS.map((k) => ({ [k]: 0 })));
      for (const k of ORIGIN_COUNTS) line[k] += Number(from[k]);
      lines[cut].set(key, line);
    };
    for (const g of groups.filter((x) => x.n === n)) for (const [cut, key, name, detail] of cuts(g)) add(cut, key, name, detail, g);
    const total = lines.total.get('');
    for (const cut of Object.keys(ORIGIN_CUTS)) {
      const sorted = () => [...lines[cut].values()].sort((a, b) => b.people - a.people || (a.key < b.key ? -1 : 1));
      const rest = sorted().slice(ORIGIN_REPORT.max_lines);
      for (const x of rest) { lines[cut].delete(x.key); add(cut, '~outros', 'Outros', '', x); }
      for (const x of sorted()) {
        const result = (v) => (results ? v : null); // sem o radar ligado, zero ganhos seria um dado inventado
        rows.push({ linha: `${month}|${cut}|${x.key}`, mes: month, situacao: n === 0 ? 'Em andamento' : 'Encerrado', recorte: ORIGIN_CUTS[cut], nome: x.name, detalhe: x.detail,
          contatos: x.people, percentual: Math.round((x.people / total.people) * 100), voltaram: x.returned, pessoa: x.human, interesse: result(x.interested), provaveis: result(x.likely),
          ganhos: result(x.won), perdidos: result(x.lost), abertos: result(x.open), conversao: x.people >= ORIGIN_REPORT.min_people ? result(Math.round((x.won / x.people) * 100)) : null });
      }
    }
  });
  return rows;
}

// sheetRows: a aba lida agora. Uma linha some quando o contato muda de recorte (a origem chegou depois, ou duas conversas viraram uma
// pessoa); só saem linhas nossas, dos meses recalculados. Nulo: nada a gravar nem a tirar.
function originWrite(row, sheetRows) {
  const rows = originRows(row), kept = new Set(rows.map((r) => r.linha)), months = orList(row.months), ours = new RegExp(`^(\\d{4}-\\d{2})\\|(${Object.keys(ORIGIN_CUTS).join('|')})\\|`);
  const stale = (sheetRows || []).map((r) => String(r.linha ?? '').trim()).filter((k) => !kept.has(k) && months.includes((ours.exec(k) || [])[1]));
  return rows.length || stale.length ? { workspace_id: row.workspace_id, tab: 'origins', mode: 'write', rows, delete_keys: [...new Set(stale)] } : null;
}

if (typeof module !== 'undefined') module.exports = { ORIGIN_KINDS, ORIGIN_REPORT, originAd, originRows, originWrite };
