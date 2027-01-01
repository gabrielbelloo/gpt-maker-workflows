// Google Sheets: abas do projeto, leitura e gravação por chave (D-008, D-070). Funções puras: testadas em
// tests/workflows/sheets.test.mjs e embutidas em GPTM | CORE | SAIDA | SHEETS pelo workflows/tools/build.py
// (src/mask.js vem antes).
//
// Regras:
// - A planilha vem da configuração do cliente (sheets.spreadsheet_id), nunca de quem chama.
// - Toda gravação relê a aba e grava só a diferença, pela coluna-chave: repetir o pedido não duplica linhas.
// - Colunas de pessoa ("human") nunca são preenchidas pelo sistema; no máximo limpas (_clear).
// - Texto vai como stringValue: "=..." vindo de um cliente fica texto, nunca vira fórmula.
// - Um pedido spreadsheets.batchUpdate por gravação: o Google aplica tudo ou nada (documentado).

const sheetsMask = typeof maskPersonalData === 'function' ? maskPersonalData : require('./mask.js').maskPersonalData;

const sys = (key, header, width) => ({ key, header, width: width || 110, owner: 'system' });
const human = (key, header, width, options) => ({ key, header, width: width || 130, owner: 'human', options: options || null });

const SHEET_TABS = {
  approvals: {
    sheet_id: 1000001, title: 'Aprovações', key: 'action_id',
    mark: { key: 'codigo', pattern: /^[a-f0-9]{8}$/i }, // reconhece linha nossa que ficou sem o ID
    columns: [sys('action_id', 'ID', 60), sys('codigo', 'Código', 80), sys('criada_em', 'Criada em', 130), sys('tipo', 'Tipo', 140), sys('destino', 'Destino', 170),
      sys('conteudo', 'Conteúdo', 420), sys('vence_em', 'Vence em', 130), sys('situacao', 'Situação', 190),
      human('decisao', 'Decisão', 110, ['APROVAR', 'REJEITAR']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  credits: {
    sheet_id: 1000014, title: 'Créditos', key: 'semana',
    columns: [sys('semana', 'Semana', 100), sys('periodo', 'Período', 120), sys('creditos', 'Créditos', 90), sys('semana_anterior', 'Semana anterior', 120),
      sys('variacao', 'Variação (%)', 100), sys('fora_do_padrao', 'Dias fora do padrão', 260), sys('agentes', 'Por agente', 300), sys('modelos', 'Por modelo', 300),
      sys('saldo', 'Saldo ao gerar', 120), sys('media_dia', 'Média por dia', 110), sys('dias_restantes', 'Dias restantes', 110), sys('plano', 'Plano', 90)],
  },
  identity: {
    sheet_id: 1000015, title: 'Identidade', key: 'review_id',
    mark: { key: 'criada_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('review_id', 'ID', 60), sys('criada_em', 'Criada em', 130), sys('contato', 'Contato', 260), sys('candidato', 'Pode ser a mesma pessoa que', 260),
      sys('motivo', 'Motivo', 260), sys('situacao', 'Situação', 210),
      human('decisao', 'Decisão', 170, ['MESMA PESSOA', 'PESSOAS DIFERENTES']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  unresolved: {
    sheet_id: 1000004, title: 'Não resolvidos', key: 'case_id',
    mark: { key: 'aberto_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('case_id', 'ID', 60), sys('aberto_em', 'Aberto em', 130), sys('gravidade', 'Gravidade', 90), sys('cliente', 'Cliente', 260), sys('assunto', 'Assunto', 220),
      sys('motivo', 'O que faltou', 360), sys('sinais', 'Sinais', 260), sys('trechos', 'Trechos da conversa', 340), sys('agente', 'Agente', 150), sys('encerrado_em', 'Atendimento encerrado em', 160),
      sys('situacao', 'Situação', 190),
      human('status', 'Status', 140, ['EM TRATAMENTO', 'RESOLVIDO', 'FALSO POSITIVO', 'ABERTO']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  unresolved_weeks: {
    sheet_id: 1000005, title: 'Resumo de não resolvidos', key: 'semana',
    columns: [sys('semana', 'Semana', 100), sys('periodo', 'Período', 120), sys('atendimentos', 'Atendimentos analisados', 150), sys('casos', 'Casos', 80), sys('percentual', 'Casos (%)', 90),
      sys('semana_anterior', 'Casos na semana anterior', 160), sys('graves', 'Graves', 80), sys('medios', 'Médios', 80), sys('leves', 'Leves', 80), sys('sinais', 'Por sinal', 300),
      sys('assuntos', 'Assuntos mais comuns', 300), sys('pendentes', 'Ainda pendentes', 120), sys('resolvidos', 'Resolvidos', 100), sys('falsos', 'Falsos positivos', 120)],
  },
  voc_categories: {
    sheet_id: 1000071, title: 'Categorias', key: 'category_id',
    mark: { key: 'criada_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('category_id', 'ID', 60), sys('criada_em', 'Criada em', 130), sys('categoria', 'Categoria', 220), sys('clientes', 'Clientes (28 dias)', 130),
      sys('reclamacoes', 'Reclamações', 100), sys('dificuldades', 'Dificuldades', 100), sys('necessidades', 'Necessidades', 110), sys('elogios', 'Elogios', 80),
      sys('exemplos', 'Exemplos', 360), sys('situacao', 'Situação', 220),
      human('decisao', 'Decisão', 120, ['APROVAR', 'JUNTAR', 'RECUSAR']), human('nome_final', 'Nome final', 220), human('responsavel', 'Responsável', 130),
      human('observacao', 'Observação', 220), sys('aviso', 'Aviso', 300)],
  },
  voc_weeks: {
    sheet_id: 1000007, title: 'Voz do cliente', key: 'linha',
    columns: [sys('linha', 'ID', 60), sys('semana', 'Semana', 100), sys('periodo', 'Período', 120), sys('categoria', 'Categoria', 220), sys('clientes', 'Clientes', 80),
      sys('percentual', '% dos clientes', 110), sys('antes', '% nas 4 semanas anteriores', 170), sys('tendencia', 'Tendência', 110), sys('recorrente', 'Problema recorrente', 200),
      sys('reclamacoes', 'Reclamações', 100), sys('dificuldades', 'Dificuldades', 100), sys('necessidades', 'Necessidades', 110), sys('elogios', 'Elogios', 80),
      sys('analisados', 'Clientes analisados', 140), sys('fora', 'Menções fora das categorias aprovadas', 240)],
  },
  voc_items: {
    sheet_id: 1000072, title: 'Falas de clientes', key: 'item_id',
    mark: { key: 'dito_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('item_id', 'ID', 60), sys('dito_em', 'Dito em', 130), sys('cliente', 'Cliente', 260), sys('categoria', 'Categoria', 220), sys('tipo', 'Tipo', 110),
      sys('resumo', 'Resumo', 300), sys('trecho', 'Trecho do cliente', 360), sys('agente', 'Agente', 150)],
  },
  churn: {
    sheet_id: 1000021, title: 'Retenção de clientes', key: 'case_id',
    mark: { key: 'aberto_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('case_id', 'ID', 60), sys('aberto_em', 'Aberto em', 130), sys('risco', 'Risco', 80), sys('cliente', 'Cliente', 260), sys('motivo', 'Motivo', 220),
      sys('justificativa', 'Justificativa', 400), sys('sinais', 'Sinais', 240), sys('trechos', 'Trechos do cliente', 340), sys('ultimo_sinal', 'Último sinal em', 130), sys('agente', 'Agente', 150),
      sys('situacao', 'Situação', 190),
      human('status', 'Status', 140, ['EM CONTATO', 'MANTIDO', 'PERDIDO', 'FALSO POSITIVO', 'ABERTO']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  bottlenecks: {
    sheet_id: 1000018, title: 'Gargalos', key: 'dia',
    columns: [sys('dia', 'Dia', 100), sys('atendimentos', 'Atendimentos', 110), sys('resposta', '1ª resposta (min)', 120), sys('resposta_limite', 'Normal até (1ª resposta)', 150),
      sys('sem_resposta', 'Sem resposta', 100), sys('pedidos', 'Pedidos de pessoa', 130), sys('espera', 'Espera por pessoa (min)', 160), sys('espera_limite', 'Normal até (espera)', 140),
      sys('sem_pessoa', 'Sem ninguém assumir', 150), sys('encerrados', 'Encerrados', 100), sys('duracao', 'Duração (min)', 110), sys('duracao_limite', 'Normal até (duração)', 150),
      sys('horarios', 'Horários com mais espera', 280), sys('atendentes', 'Por atendente', 280), sys('agentes', 'Por agente', 320), sys('acima', 'Acima do normal', 420)],
  },
  origins: {
    sheet_id: 1000008, title: 'Origem dos contatos', key: 'linha',
    columns: [sys('linha', 'ID', 60), sys('mes', 'Mês de chegada', 120), sys('situacao', 'Situação do mês', 130), sys('recorte', 'Recorte', 150), sys('nome', 'Nome', 260), sys('detalhe', 'Detalhe', 200),
      sys('contatos', 'Contatos novos', 120), sys('percentual', '% do mês', 90), sys('voltaram', 'Voltaram em outro dia', 150), sys('pessoa', 'Atendidos por pessoa', 150),
      sys('interesse', 'Com intenção de compra', 160), sys('provaveis', 'Provável ganho (sugestão da IA)', 210), sys('ganhos', 'Ganhos', 80), sys('perdidos', 'Perdidos', 80),
      sys('abertos', 'Em aberto', 90), sys('conversao', '% de ganhos', 100)],
  },
  audit: {
    sheet_id: 1000024, title: 'Auditoria de agentes', key: 'recommendation_id',
    mark: { key: 'encontrada_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('recommendation_id', 'ID', 60), sys('encontrada_em', 'Encontrada em', 130), sys('prioridade', 'Prioridade', 90), sys('agente', 'Agente', 150), sys('tipo', 'Tipo', 170),
      sys('achado', 'O que foi encontrado', 360), sys('trechos', 'Onde aparece', 360), sys('recomendacao', 'O que fazer', 360), sys('origem', 'Como foi achado', 130), sys('verificada_em', 'Última verificação', 130),
      sys('situacao', 'Situação', 210),
      human('status', 'Status', 130, ['APLICADA', 'DESCARTADA', 'ABERTA']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  knowledge: {
    sheet_id: 1000009, title: 'Perguntas sem resposta', key: 'group_id',
    mark: { key: 'primeira_vez', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('group_id', 'ID', 60), sys('primeira_vez', 'Registrada em', 130), sys('agente', 'Agente', 150), sys('pergunta', 'Pergunta', 280), sys('exemplos', 'Como perguntaram', 300),
      sys('vezes', 'Vezes', 70), sys('conversas', 'Conversas', 90), sys('ultima_vez', 'Última vez', 130), sys('causa', 'Causa provável', 170), sys('explicacao', 'Explicação', 340),
      sys('texto', 'Texto do treinamento', 360), sys('fontes', 'Fontes', 340), sys('situacao', 'Situação', 230),
      human('seu_texto', 'Seu texto', 320), human('status', 'Status', 150, ['USAR MEU TEXTO', 'RESOLVIDA', 'DESCARTADA', 'ABERTA']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  audit_agents: {
    sheet_id: 1000241, title: 'Agentes verificados', key: 'agent_id',
    mark: { key: 'verificado_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('agent_id', 'ID', 60), sys('agente', 'Agente', 180), sys('situacao', 'Situação', 150), sys('verificado_em', 'Verificado em', 130), sys('mudou_em', 'Textos mudaram em', 140),
      sys('abertas', 'Recomendações abertas', 160), sys('altas', 'Prioridade alta', 110), sys('treinamentos', 'Treinamentos', 110), sys('intencoes', 'Intenções', 90),
      sys('analise', 'Análise da IA', 220), sys('fora', 'O que não foi conferido', 360)],
  },
  opportunities: {
    sheet_id: 1000101, title: 'Oportunidades', key: 'opportunity_id',
    mark: { key: 'aberta_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('opportunity_id', 'ID', 60), sys('aberta_em', 'Aberta em', 130), sys('cliente', 'Cliente', 260), sys('nota', 'Nota', 60), sys('etapa', 'Etapa', 150),
      sys('produtos', 'Produtos', 200), sys('prazo', 'Prazo', 150), sys('orcamento', 'Orçamento', 150), sys('urgencia', 'Urgência', 200), sys('objecoes', 'Objeções', 220),
      sys('fechamento', 'Sinal de fechamento', 200), sys('trecho', 'Trecho do cliente', 320), sys('ultima_mensagem', 'Última mensagem do cliente', 170), sys('situacao', 'Situação', 170),
      human('resultado', 'Resultado', 110, ['GANHA', 'PERDIDA', 'ABERTA']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220),
      sys('aviso', 'Aviso', 300)],
  },
  crm: {
    sheet_id: 1000102, title: 'CRM', key: 'field_id',
    mark: { key: 'aberta_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('field_id', 'ID', 100), sys('aberta_em', 'Oportunidade de', 130), sys('cliente', 'Cliente', 260), sys('campo', 'Campo', 150), sys('valor', 'Valor', 260),
      sys('origem', 'Origem', 200), sys('trecho', 'Trecho do cliente', 300), sys('dito_em', 'Dito em', 130), sys('sugestao', 'Sugestão da IA', 260),
      sys('confianca', 'Confiança da sugestão', 110), sys('trecho_sugestao', 'Trecho da sugestão', 300),
      human('decisao', 'Decisão', 120, ['ACEITAR', 'RECUSAR', 'CORRIGIR', 'APAGAR']), human('valor_correto', 'Valor correto', 220), human('responsavel', 'Responsável', 130),
      human('observacao', 'Observação', 220), sys('aviso', 'Aviso', 300)],
  },
  recovery: {
    sheet_id: 1000103, title: 'Recuperação', key: 'attempt_id',
    mark: { key: 'criada_em', pattern: /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/ },
    columns: [sys('attempt_id', 'ID', 60), sys('criada_em', 'Criada em', 130), sys('cliente', 'Cliente', 260), sys('ultima_mensagem', 'Última mensagem do cliente', 170),
      sys('nota', 'Nota', 60), sys('etapa', 'Etapa', 150), sys('tentativa', 'Tentativa', 80), sys('mensagem', 'Mensagem proposta', 420), sys('motivo', 'Motivo', 300),
      sys('situacao', 'Situação', 260), sys('contatar', 'Pode contatar?', 220),
      human('decisao', 'Decisão', 140, ['NÃO CONTATAR', 'LIBERAR']), human('responsavel', 'Responsável', 130), human('observacao', 'Observação', 220), sys('aviso', 'Aviso', 300)],
  },
};
const SHEET_LIMITS = { rows: 500, cell: 49000, grid: 1000 };
const SPREADSHEET_ID = /^[A-Za-z0-9_-]{20,100}$/;
const SHEET_WS = /^[A-Za-z0-9]{1,64}$/;

const shObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const shText = (v) => String(v ?? '').replace(/\r\n?/g, '\n');
const shHeader = (v) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const shEmpty = (v) => v === null || v === undefined || v === '';

function sheetFail(state, errorClass, code, message) {
  return Object.assign({}, state, { next: 'finish', ok: false, error_class: errorClass, error_code: code, error: sheetsMask(String(message || '')).slice(0, 300) });
}

// input: {workspace_id, tab, mode: 'read' | 'write', rows, delete_keys, delete_duplicates, insert_only}.
// row: linha da consulta ao cadastro ({status, config}).
function sheetPrepare(input, row) {
  const state = { workspace_id: shObj(input) && typeof input.workspace_id === 'string' ? input.workspace_id : null, tab: shObj(input) ? input.tab ?? null : null };
  const bad = (msg) => sheetFail(state, 'permanent', 'invalid_input', msg);
  if (!shObj(input) || !SHEET_WS.test(String(input.workspace_id ?? ''))) return bad('workspace_id inválido');
  if (!Object.prototype.hasOwnProperty.call(SHEET_TABS, String(input.tab))) return bad('aba desconhecida');
  const tab = SHEET_TABS[input.tab];
  const mode = input.mode === undefined ? 'write' : input.mode;
  if (!['read', 'write'].includes(mode)) return bad('mode precisa ser read ou write');
  const rows = input.rows ?? [];
  const deleteKeys = input.delete_keys ?? [];
  if (!Array.isArray(rows) || rows.length > SHEET_LIMITS.rows || !Array.isArray(deleteKeys)) return bad(`rows precisa ser lista de até ${SHEET_LIMITS.rows} linhas`);
  const seen = new Set();
  for (const r of rows) {
    if (!shObj(r) || shEmpty(r[tab.key])) return bad(`linha sem a chave ${tab.key}`);
    if (seen.has(String(r[tab.key]))) return bad('chave repetida no pedido');
    seen.add(String(r[tab.key]));
    for (const c of tab.columns) if (c.owner === 'human' && r[c.key] !== undefined) return bad(`coluna ${c.key} é de preenchimento humano`);
  }
  if (!shObj(row) || row.status !== 'active') return sheetFail(state, 'permanent', 'tenant_not_active', 'cliente inativo ou sem cadastro');
  let config = row.config;
  if (typeof config === 'string') { try { config = JSON.parse(config); } catch (e) { config = null; } }
  const id = shObj(config) && shObj(config.sheets) ? config.sheets.spreadsheet_id : null;
  if (shEmpty(id)) return sheetFail(state, 'permanent', 'config_missing', 'cliente sem planilha configurada (sheets.spreadsheet_id)');
  if (typeof id !== 'string' || !SPREADSHEET_ID.test(id)) return sheetFail(state, 'permanent', 'config_invalid', 'sheets.spreadsheet_id inválido');
  return Object.assign(state, { next: 'request', mode, spreadsheet_id: id, rows,
    request: { path: `/v4/spreadsheets/${id}`, query: { fields: 'sheets.properties(sheetId,title,gridProperties.rowCount)' } }, delete_keys: deleteKeys.map(String),
    delete_duplicates: input.delete_duplicates === true, insert_only: Array.isArray(input.insert_only) ? input.insert_only : [] });
}

// Resposta do node HTTP (fullResponse + neverError) ou item de erro do node.
function googleResult(item) {
  const status = shObj(item) ? item.statusCode : undefined;
  let body = shObj(item) ? item.body : null;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (typeof status !== 'number') {
    const e = shObj(item) ? item.error : null;
    const text = String((shObj(e) ? e.message : e) || 'sem resposta do Google');
    if (/invalid_grant|refresh|credential|oauth|unauthori[sz]ed|authoriz/i.test(text)) {
      return { ok: false, error_class: 'permanent', error_code: 'google_auth', error: `reconecte a credencial do Google Sheets no n8n: ${text}` };
    }
    return { ok: false, error_class: 'transient', error_code: 'google_unreachable', error: text };
  }
  if (status >= 200 && status < 300) {
    return shObj(body) ? { ok: true, data: body } : { ok: false, error_class: 'permanent', error_code: 'unexpected_response', error: 'resposta fora do formato conhecido' };
  }
  const message = shObj(body) && shObj(body.error) && typeof body.error.message === 'string' ? body.error.message : 'sem mensagem';
  if (status === 429 || status >= 500) return { ok: false, error_class: 'transient', error_code: status === 429 ? 'google_rate_limit' : 'google_unavailable', error: `${status}: ${message}` };
  const code = { 401: 'google_auth', 403: 'google_forbidden', 404: 'spreadsheet_not_found' }[status] || 'google_rejected';
  return { ok: false, error_class: 'permanent', error_code: code, error: `${status}: ${message}` };
}

// Localiza a aba pelo sheetId que o projeto definiu (vale mesmo se alguém renomear) ou pelo título.
function sheetLocate(state, item) {
  const r = googleResult(item);
  if (!r.ok) return sheetFail(state, r.error_class, r.error_code, r.error);
  if (r.data.sheets !== undefined && !Array.isArray(r.data.sheets)) return sheetFail(state, 'permanent', 'unexpected_response', 'lista de abas fora do formato conhecido');
  const tab = SHEET_TABS[state.tab];
  const list = (r.data.sheets || []).map((s) => (shObj(s) && shObj(s.properties) ? s.properties : {}));
  const found = list.find((p) => (p.sheetId ?? 0) === tab.sheet_id) || list.find((p) => p.title === tab.title);
  if (!found) return Object.assign({}, state, { next: 'plan', located: null });
  return Object.assign({}, state, { next: 'rows', located: { sheet_id: found.sheetId ?? 0, row_count: shObj(found.gridProperties) ? found.gridProperties.rowCount : undefined },
    request: { path: `/v4/spreadsheets/${state.spreadsheet_id}/values:batchGet`,
      query: { ranges: `'${String(found.title).replace(/'/g, "''")}'`, majorDimension: 'ROWS', valueRenderOption: 'UNFORMATTED_VALUE' } } });
}

// Linhas da aba por chave de coluna. _row é o índice (0 = cabeçalho). Coluna mudada de lugar é aceita; ausente, não.
function sheetParse(tab, data) {
  const ranges = shObj(data) ? data.valueRanges : null;
  if (!Array.isArray(ranges) || !shObj(ranges[0])) return { error: 'unexpected_response', message: 'valores fora do formato conhecido' };
  const values = Array.isArray(ranges[0].values) ? ranges[0].values : [];
  if (!values.some((line) => Array.isArray(line) && line.some((v) => !shEmpty(v)))) return { empty: true, map: null, rows: [] };
  const header = (Array.isArray(values[0]) ? values[0] : []).map(shHeader);
  const map = {};
  for (const c of tab.columns) {
    const at = header.reduce((acc, h, i) => (h === shHeader(c.header) ? [...acc, i] : acc), []);
    if (at.length !== 1) return { error: 'header_mismatch', message: `coluna "${c.header}" ${at.length ? 'repetida' : 'ausente'} na aba "${tab.title}": restaure o cabeçalho` };
    [map[c.key]] = at;
  }
  const rows = [];
  values.slice(1).forEach((line, i) => {
    if (!Array.isArray(line) || line.every(shEmpty)) return;
    const row = { _row: i + 1 };
    for (const c of tab.columns) row[c.key] = shEmpty(line[map[c.key]]) ? '' : line[map[c.key]];
    rows.push(row);
  });
  return { empty: false, map, rows };
}

function sheetCell(value) {
  if (shEmpty(value)) return {};
  if (typeof value === 'number' && Number.isFinite(value)) return { userEnteredValue: { numberValue: value } };
  return { userEnteredValue: { stringValue: shText(value).slice(0, SHEET_LIMITS.cell) } };
}
function sheetSame(current, wanted) {
  if (shEmpty(current) || shEmpty(wanted)) return shEmpty(current) && shEmpty(wanted);
  return shText(current).trimEnd() === shText(wanted).slice(0, SHEET_LIMITS.cell).trimEnd();
}

function headerRequest(tab, sheetId) {
  return { updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, fields: 'userEnteredValue,userEnteredFormat.textFormat.bold',
    rows: [{ values: tab.columns.map((c) => ({ userEnteredValue: { stringValue: c.header }, userEnteredFormat: { textFormat: { bold: true } } })) }] } };
}

function createRequests(tab) {
  const out = [{ addSheet: { properties: { sheetId: tab.sheet_id, title: tab.title, gridProperties: { rowCount: SHEET_LIMITS.grid, columnCount: tab.columns.length, frozenRowCount: 1 } } } }, headerRequest(tab, tab.sheet_id)];
  tab.columns.forEach((c, i) => {
    out.push({ updateDimensionProperties: { range: { sheetId: tab.sheet_id, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 }, properties: { pixelSize: c.width }, fields: 'pixelSize' } });
    // Aviso (não bloqueio) ao editar coluna do sistema. A garantia é a conferência com o banco, não esta proteção.
    if (c.owner === 'system') {
      out.push({ addProtectedRange: { protectedRange: { range: { sheetId: tab.sheet_id, startColumnIndex: i, endColumnIndex: i + 1 }, description: 'Preenchido pelo sistema', warningOnly: true } } });
    }
  });
  return out;
}

// Diferença entre a aba lida e o pedido, em ordem segura: células, exclusões (de baixo para cima), linhas novas.
function sheetPlan(state, item) {
  const tab = SHEET_TABS[state.tab];
  let parsed = { empty: true, map: null, rows: [] };
  if (state.located) {
    const r = googleResult(item);
    if (!r.ok) return sheetFail(state, r.error_class, r.error_code, r.error);
    parsed = sheetParse(tab, r.data);
    if (parsed.error) return sheetFail(state, 'permanent', parsed.error, parsed.message);
  }
  const out = Object.assign({}, state, { ok: true, current: parsed.rows, created_tab: false, appended: 0, updated: 0, deleted: 0 });
  if (state.mode === 'read') return Object.assign(out, { next: 'finish' });

  const sheetId = state.located ? state.located.sheet_id : tab.sheet_id;
  const requests = [];
  if (!state.located) { requests.push(...createRequests(tab)); out.created_tab = true; } else if (parsed.empty) requests.push(headerRequest(tab, sheetId));
  const map = parsed.map || Object.fromEntries(tab.columns.map((c, i) => [c.key, i]));

  const first = new Map();
  const drop = new Set();
  for (const r of parsed.rows) {
    const key = String(r[tab.key]).trim();
    if (key === '') { // anotação de alguém, a não ser que tenha a marca das nossas linhas
      if (state.delete_duplicates && tab.mark && tab.mark.pattern.test(String(r[tab.mark.key]).trim())) drop.add(r._row);
      continue;
    }
    if (state.delete_keys.includes(key)) drop.add(r._row);
    else if (!first.has(key)) first.set(key, r);
    else if (state.delete_duplicates) drop.add(r._row);
  }
  const insert = [];
  for (const row of state.rows) {
    const now = first.get(String(row[tab.key]));
    if (!now) { insert.push(row); continue; }
    let changed = false;
    for (const c of tab.columns) {
      const clear = c.owner === 'human' && Array.isArray(row._clear) && row._clear.includes(c.key);
      if (!clear && (c.owner === 'human' || row[c.key] === undefined || c.key === tab.key || state.insert_only.includes(c.key))) continue;
      const wanted = clear ? '' : row[c.key];
      if (sheetSame(now[c.key], wanted)) continue;
      changed = true;
      const range = { sheetId, startRowIndex: now._row, endRowIndex: now._row + 1, startColumnIndex: map[c.key], endColumnIndex: map[c.key] + 1 };
      // Sem linhas em rows, o Google limpa o intervalo (documentado).
      requests.push({ updateCells: { range, fields: 'userEnteredValue', rows: shEmpty(wanted) ? [] : [{ values: [sheetCell(wanted)] }] } });
    }
    if (changed) out.updated += 1;
  }
  // O Google recusa apagar todas as linhas abaixo do cabeçalho: garante sobra antes de excluir.
  if (drop.size && !(state.located.row_count - drop.size > 2)) requests.push({ appendDimension: { sheetId, dimension: 'ROWS', length: 100 } });
  for (const at of [...drop].sort((a, b) => b - a)) {
    requests.push({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: at, endIndex: at + 1 } } });
    out.deleted += 1;
  }
  if (insert.length) {
    const width = Math.max(...Object.values(map)) + 1;
    const rows = insert.map((row) => {
      const values = Array.from({ length: width }, () => ({}));
      for (const c of tab.columns) {
        const cell = c.owner === 'human' ? {} : sheetCell(row[c.key]);
        cell.userEnteredFormat = { wrapStrategy: 'WRAP', verticalAlignment: 'TOP' };
        if (c.options) cell.dataValidation = { condition: { type: 'ONE_OF_LIST', values: c.options.map((o) => ({ userEnteredValue: o })) }, strict: true, showCustomUi: true };
        values[map[c.key]] = cell;
      }
      return { values };
    });
    requests.push({ appendCells: { sheetId, rows, fields: 'userEnteredValue,dataValidation,userEnteredFormat.wrapStrategy,userEnteredFormat.verticalAlignment' } });
    out.appended = insert.length;
  }
  return Object.assign(out, requests.length ? { next: 'write', request: { path: `/v4/spreadsheets/${state.spreadsheet_id}:batchUpdate`, body: { requests } } } : { next: 'finish' });
}

function sheetWritten(state, item) {
  const r = googleResult(item);
  // Falha sem resposta pode ter gravado: quem chama repete o pedido e a releitura resolve, sem duplicar.
  return r.ok ? Object.assign({}, state, { next: 'finish' }) : sheetFail(state, r.error_class, r.error_code, r.error);
}

// Saída do subworkflow: nunca devolve o id da planilha nem o pedido ao Google.
function sheetResult(state) {
  const base = { ok: state.ok === true, workspace_id: state.workspace_id, tab: state.tab };
  if (!base.ok) return Object.assign(base, { error_class: state.error_class, error_code: state.error_code, error: state.error });
  return Object.assign(base, { created_tab: state.created_tab, appended: state.appended, updated: state.updated, deleted: state.deleted, rows: state.current });
}

// Falha de planilha → evento do GPTM | CORE | ERROS | TRATAMENTO. O id leva a hora: quem roda a cada 5 min
// registra a mesma falha no máximo uma vez por hora (sheet-failures-new.sql).
function sheetFailure(workflow, r, nowMs, fallback) {
  const x = shObj(r) ? r : {};
  const ws = x.workspace_id || (fallback && fallback.workspace_id) || null;
  const tab = x.tab || (fallback && fallback.tab) || '-';
  const text = shObj(x.error) ? x.error.message : x.error; // item de erro do subworkflow ou resultado dele
  return { workspace_id: ws, workflow: { name: workflow },
    execution: { id: `sheets:${ws}:${tab}:${x.error_code || 'no_result'}:${new Date(nowMs).toISOString().slice(0, 13)}`, lastNodeExecuted: 'Planilha',
      error: { message: sheetsMask(`SHEETS ${x.error_class || 'transient'} ${x.error_code || 'no_result'} - ws=${ws}: aba ${tab}: ${text || 'sem resultado'}`).slice(0, 500) } } };
}

if (typeof module !== 'undefined') {
  module.exports = { SHEET_TABS, SHEET_LIMITS, sheetPrepare, googleResult, sheetLocate, sheetParse, sheetPlan, sheetWritten, sheetResult, sheetFailure, sheetSame };
}
