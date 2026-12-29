// Automação 14 — relatório semanal → aba "Créditos" (D-070). Função pura: testada em tests/workflows/sheets.test.mjs e
// embutida em GPTM | ESTRATEGICO | CREDITOS | RELATORIO (src/credits.js vem antes).

const sheetNum = typeof fmtNum === 'function' ? fmtNum : require('./credits.js').fmtNum;
const sheetDay = (d) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

// Linha da semana na aba "Créditos" (colunas em core/src/sheets.js). Chave = segunda-feira da semana.
// O que muda a cada dia (saldo, projeção) fica como estava quando a linha foi criada (insert_only).
function creditSheetWrite(report) {
  const p = report.projection || {};
  const list = (items) => items.slice(0, 20).map((x) => `${String(x.name).slice(0, 60)}: ${sheetNum(x.credits)}`).join('\n');
  return {
    workspace_id: report.workspace_id, tab: 'credits', mode: 'write', insert_only: ['saldo', 'media_dia', 'dias_restantes', 'plano'],
    rows: [{
      semana: report.week_start, periodo: `${sheetDay(report.week_start)} a ${sheetDay(report.week_end)}`, creditos: report.credits,
      semana_anterior: report.previous_credits, variacao: report.change_pct,
      fora_do_padrao: report.anomalies.map((a) => `${sheetDay(a.day)} ${a.scope === 'total' ? 'Total' : String(a.name).slice(0, 60)}: ${sheetNum(a.credits)}`).join('\n'),
      agentes: list(report.by_agent), modelos: list(report.by_model),
      saldo: p.balance ?? null, media_dia: p.daily_average ?? null, dias_restantes: p.days_left ?? null, plano: report.plan_status,
    }],
  };
}

if (typeof module !== 'undefined') module.exports = { creditSheetWrite };
