'use strict';

/* ========= Dados fixos ========= */
// o débito sempre existe (só o nome muda, em estado.nomeDebito); os cartões ficam em estado.onde
const DEBITO = { id: 'debito', cor: 'var(--c4)', debito: true };
const CORES_CARTAO = [1, 2, 3, 5, 6].map((n) => 'var(--c' + n + ')'); // a 4 é do Débito
const MAX_CARTOES = CORES_CARTAO.length;
// 'Eu' e 'A confirmar' são fixos (as contas dependem deles); os do meio eu edito
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
  'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const LIMITE = 5; // no máximo 5 itens por tela antes do "ver mais"

/* ========= Estado (salvo no IndexedDB) ========= */
const estadoPadrao = () => ({
  versao: 1,
  compras: [],      // {id, total (valor inteiro), valor (da parcela lançada), cartao, nome, quem, cat, parc, parcTot, data}
  // assinatura: compra com assina: true, dia (da cobrança), fim (último mês cobrado, se cancelei) e passado (o que valia antes)
  contas: [],       // {id, nome, valor, data, pago}
  cartoes: {},      // {idCartao: {fecha, vence}}
  faturasValor: {}, // {idFatura: quanto já paguei}, para avisar se entrar compra depois
  faturasPagas: [], // ids pagos: "cartao|AAAA-MM-DD" e "fixa|id|AAAA-MM-DD"
  // contas de todo mês: {id, nome, dia, cat, desde: "AAAA-MM", valor} (fixa) ou
  // com tipo: 'variavel' e valores: {"AAAA-MM": valor}, porque muda a cada mês
  fixas: [],
  catContas: ['Casa', 'Assinatura', 'Saúde', 'Educação', 'Pessoal', 'Outros'],
  economias: { nomes: ['Reserva'], meses: {} }, // meses: {"AAAA-MM": [valor1, valor2]}
  // turmas (as aulas que eu dou): {id, nome, valor (por aula), dias: {diaDaSemana(0-6): aulas naquele dia}, escola (id, opcional),
  // desde: "AAAA-MM" (primeiro mês que conta; as antigas não têm e contam sempre)}
  // escolas: {id, nome}. Só agrupam as turmas: valor e dias são de cada turma
  // entradas: {id, nome, valor, data}
  // modoSalario: 'bruto' (o app tira os descontos) ou 'liquido' (já é o que cai na conta)
  // descontos: {id, nome, valor, cat} + imposto: 'inss'|'ir' e auto (true = valor calculado pelo app); dívidas com folha: true também contam como desconto
  renda: { salario: 0, modoSalario: 'bruto', descontos: [], dependentes: 0, escolas: [], turmas: [], entradas: [] },
  catDescontos: ['Impostos', 'Saúde', 'Benefícios', 'Outros'],
  pessoas: ['Mãe', 'Pai'], // as outras pessoas do 'De quem'
  categorias: ['Mercado', 'Comida', 'Transporte', 'Casa', 'Saúde', 'Educação', 'Lazer', 'Roupas', 'Outros'],
  onde: [ // cartões do 'Onde?'; arquivado = some do Lançar, mas o histórico fica
    { id: 'itau-click', nome: 'Itaú Click', cor: 'var(--c1)' },
    { id: 'itau-mc', nome: 'Itaú MC', cor: 'var(--c2)' },
    { id: 'nubank', nome: 'Nubank', cor: 'var(--c3)' },
  ],
  nomeDebito: 'Débito / Pix', // tudo que sai na hora, sem fatura
  ultimoCartao: null, // para já vir escolhido no Lançar
  ultimoBackup: null, // "AAAA-MM-DD"
});
let estado = estadoPadrao();

/* Confere os dados que entram (salvos ou de um backup): cada campo com o tipo certo.
   O que não dá para aproveitar sai da lista e conta em `perdidos`. */
let perdidos = 0;
const ehObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const texto = (v, padrao = '') => (typeof v === 'string' ? v.slice(0, 200) : typeof v === 'number' ? String(v) : padrao);
const numero = (v, padrao = 0) => { const n = typeof v === 'string' && v.trim() ? Number(v) : v; return typeof n === 'number' && isFinite(n) ? n : padrao; };
const inteiro = (v, min, max, padrao) => { const n = Math.round(numero(v, NaN)); return n >= min && n <= max ? n : padrao; };
const ehData = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && iso(deIso(v)) === v;
const ehMes = (v) => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const idBom = (v) => (typeof v === 'string' && /^[\w-]{1,60}$/.test(v) ? v : novoId());
const listaTextos = (l, padrao) => { const r = [...new Set(l.map((x) => texto(x).trim()).filter(Boolean))]; return r.length || !l.length ? r : padrao; };
// passa por cada item da lista; fn devolve null quando o item não serve
function conferirLista(l, fn) {
  return l.map((x) => { const r = ehObj(x) ? fn(x) : null; if (!r) perdidos++; return r; }).filter(Boolean);
}
// objeto {"AAAA-MM": algo}
function porMes(o, fn) {
  const r = {};
  if (ehObj(o)) for (const k in o) if (ehMes(k)) { const v = fn(o[k]); if (v != null) r[k] = v; }
  return r;
}
// tira os campos com o tipo errado (ex.: null no lugar de uma lista), para o padrão valer
function soTiposCertos(salvo, padrao) {
  const r = Object.assign({}, salvo);
  for (const k in padrao) {
    if (r[k] === undefined || padrao[k] === null) continue;
    const certo = Array.isArray(padrao[k]) ? Array.isArray(r[k]) : ehObj(padrao[k]) ? ehObj(r[k]) : typeof r[k] === typeof padrao[k];
    if (!certo) { delete r[k]; perdidos++; }
  }
  return r;
}
const conferirDescontos = (l) => conferirLista(Array.isArray(l) ? l : [], (x) => ({
  ...x, id: idBom(x.id), nome: texto(x.nome), valor: numero(x.valor), cat: texto(x.cat) || null,
}));
function conferirDados(e) {
  const nomeOuNada = (v) => texto(v) || null;
  e.compras = conferirLista(e.compras, (c) => {
    const valor = numero(c.valor, null), parcTot = inteiro(c.parcTot, 1, 600, 1);
    if (!ehData(c.data) || valor === null) return null;
    const r = { ...c, id: idBom(c.id), valor, cartao: idBom(c.cartao), nome: texto(c.nome), quem: texto(c.quem) || 'A confirmar', cat: nomeOuNada(c.cat), parcTot, parc: inteiro(c.parc, 1, parcTot, 1) };
    if (c.total != null) r.total = numero(c.total);
    if (c.assina) {
      const diaBom = (x) => inteiro(x, 1, 31, Number(c.data.slice(8)));
      Object.assign(r, { assina: true, parc: 1, parcTot: 1, dia: diaBom(c.dia) });
      if (c.fim != null && !ehMes(c.fim)) delete r.fim;
      if (c.passado != null) r.passado = porMes(c.passado, (x) => (ehObj(x) ? { total: numero(x.total), valor: numero(x.valor), cartao: idBom(x.cartao), dia: diaBom(x.dia) } : null));
    }
    return r;
  });
  e.contas = conferirLista(e.contas, (c) => (ehData(c.data) ? { ...c, id: idBom(c.id), nome: texto(c.nome), valor: numero(c.valor), pago: !!c.pago } : null));
  const dias = (c) => ({ fecha: inteiro(c.fecha, 1, 31, null), vence: inteiro(c.vence, 1, 31, null) });
  for (const k in e.cartoes) {
    const c = e.cartoes[k];
    if (!ehObj(c)) { delete e.cartoes[k]; continue; }
    e.cartoes[k] = { ...dias(c), ...(ehObj(c.antes) ? { antes: dias(c.antes) } : {}) };
  }
  for (const k in e.faturasValor) e.faturasValor[k] = numero(e.faturasValor[k]);
  e.faturasPagas = e.faturasPagas.filter((x) => typeof x === 'string');
  e.fixas = conferirLista(e.fixas, (f) => {
    const r = { ...f, id: idBom(f.id), nome: texto(f.nome), valor: numero(f.valor), dia: inteiro(f.dia, 1, 31, null), cat: nomeOuNada(f.cat) };
    if (!r.dia) return null;
    if (f.desde != null && !ehMes(f.desde)) return null;
    if (f.ate != null && !ehMes(f.ate)) delete r.ate;
    if (f.valores != null) r.valores = porMes(f.valores, (v) => numero(v, null));
    if (f.passado != null) r.passado = porMes(f.passado, (x) => (ehObj(x) ? { ...x, valor: numero(x.valor) } : null));
    if (f.tipo !== 'divida') return r;
    r.parcTot = inteiro(f.parcTot, 1, 600, null);
    r.parcIni = inteiro(f.parcIni, 1, r.parcTot || 0, null);
    if (!r.desde || !r.parcTot || !r.parcIni) return null;
    r.juros = numero(f.juros);
    r.ultima = f.ultima == null ? null : numero(f.ultima, null);
    r.adiantadas = (Array.isArray(f.adiantadas) ? f.adiantadas : []).filter(ehMes);
    r.hist = porMes(f.hist, (h) => (ehObj(h) && ehData(h.data) ? { data: h.data, valor: numero(h.valor), n: numero(h.n), tot: numero(h.tot) } : null));
    if (f.quitada != null && !ehData(f.quitada)) delete r.quitada;
    return r;
  });
  e.economias.nomes = listaTextos(e.economias.nomes, ['Reserva']).slice(0, 2);
  if (!e.economias.nomes.length) e.economias.nomes = ['Reserva'];
  e.economias.meses = porMes(e.economias.meses, (l) => (Array.isArray(l) ? l.slice(0, 2).map((v) => numero(v)) : null));
  const conferirRenda = (r) => {
    if (r.salario !== undefined) r.salario = numero(r.salario);
    if (r.descontos !== undefined) r.descontos = conferirDescontos(r.descontos);
    if (r.dependentes !== undefined) r.dependentes = inteiro(r.dependentes, 0, 99, 0);
    return r;
  };
  const diasAula = (o) => { const r = {}; if (ehObj(o)) for (const k in o) if (/^[0-6]$/.test(k) && numero(o[k]) > 0) r[k] = numero(o[k]); return r; };
  const r = conferirRenda(e.renda);
  if (r.passado != null) r.passado = porMes(r.passado, (x) => (ehObj(x) ? conferirRenda({ ...x }) : null));
  r.escolas = conferirLista(r.escolas, (x) => ({ id: idBom(x.id), nome: texto(x.nome) || 'Escola' }));
  r.turmas = conferirLista(r.turmas, (t) => ({
    ...t, id: idBom(t.id), nome: texto(t.nome), valor: numero(t.valor), dias: diasAula(t.dias),
    ...(t.passado != null ? { passado: porMes(t.passado, (x) => (ehObj(x) ? { ...x, ...(x.valor !== undefined ? { valor: numero(x.valor) } : {}), ...(x.dias !== undefined ? { dias: diasAula(x.dias) } : {}) } : null)) } : {}),
  }));
  for (const t of r.turmas) if (!r.escolas.some((x) => x.id === t.escola)) delete t.escola; // escola que não existe: aula avulsa
  for (const t of r.turmas) if (t.desde != null && !ehMes(t.desde)) delete t.desde;
  r.entradas = conferirLista(r.entradas, (x) => (ehData(x.data) ? { ...x, id: idBom(x.id), nome: texto(x.nome), valor: numero(x.valor) } : null));
  const p = estadoPadrao();
  for (const k of ['pessoas', 'categorias', 'catContas', 'catDescontos']) e[k] = listaTextos(e[k], p[k]);
  e.pessoas = e.pessoas.filter((x) => x !== 'Eu' && x !== 'A confirmar');
  e.onde = conferirLista(e.onde, (c) => ({ ...c, id: idBom(c.id), nome: texto(c.nome) || 'Cartão', cor: CORES_CARTAO.includes(c.cor) ? c.cor : CORES_CARTAO[0] })).filter((c) => c.id !== DEBITO.id);
  e.nomeDebito = texto(e.nomeDebito) || p.nomeDebito;
  if (typeof e.ultimoCartao !== 'string') e.ultimoCartao = null;
  if (!ehData(e.ultimoBackup)) e.ultimoBackup = null;
}

// junta dados salvos (ou de um backup) com o padrão, completando campos de versões antigas
function aplicarSalvo(bruto) {
  perdidos = 0;
  const p = estadoPadrao();
  const salvo = soTiposCertos(copia(bruto), p);
  if (salvo.renda) salvo.renda = soTiposCertos(salvo.renda, p.renda);
  if (salvo.economias) salvo.economias = soTiposCertos(salvo.economias, p.economias);
  const e = Object.assign(p, salvo);
  e.renda = Object.assign(estadoPadrao().renda, salvo.renda);
  e.economias = Object.assign(estadoPadrao().economias, salvo.economias);
  // antes o salário digitado era sempre o que caía na conta
  if (salvo.renda && salvo.renda.salario && !salvo.renda.modoSalario) e.renda.modoSalario = 'liquido';
  delete e.renda.aulas;
  delete e.renda.ajusteAulas;
  // antes só existia a aula de RPG: vira a primeira aula da lista
  const { diasAula, valorAula } = e.renda;
  if (!e.renda.turmas.length && (valorAula || Object.keys(diasAula || {}).length)) {
    e.renda.turmas = [{ id: novoId(), nome: 'RPG', valor: valorAula || 0, dias: diasAula || {} }];
  }
  delete e.renda.diasAula;
  delete e.renda.valorAula;
  conferirDados(e);
  // a tabela do app mudou de ano: o que já passou fica com os valores antigos
  if (e.renda.tabela && e.renda.tabela < IMPOSTOS.ano) congelar(e.renda, IMPOSTOS.ano + '-01', CAMPOS_RENDA);
  recalcularImpostos(e.renda);
  e.renda.tabela = IMPOSTOS.ano;
  return e;
}

const $ = (id) => document.getElementById(id);
const novoId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ========= Banco de dados ========= */
let db = null;

function abrirDB() {
  return new Promise((ok, erro) => {
    // se o navegador não responder em 3 s, o app abre mesmo assim (sem salvar)
    setTimeout(() => erro(new Error('banco não respondeu')), 3000);
    const r = indexedDB.open('financas', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('app');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => erro(r.error);
  });
}

const lerBanco = (chave) => new Promise((ok, erro) => {
  const r = db.transaction('app').objectStore('app').get(chave);
  r.onsuccess = () => ok(r.result);
  r.onerror = () => erro(r.error);
});
let temCopia = false; // existe uma cópia de antes do último "Restaurar"?
function guardarCopia(dados) {
  if (!db) return;
  db.transaction('app', 'readwrite').objectStore('app').put(copia(dados), 'antesDeRestaurar');
  temCopia = true;
}

async function carregar() {
  try {
    db = await abrirDB();
    const salvo = await lerBanco('estado');
    if (salvo) {
      estado = aplicarSalvo(salvo);
      completarFaturasPagas();
      gravacao = salvo.gravacao;
      if (perdidos) guardarCopia(salvo); // algo estava estragado: guarda como estava, por garantia
    }
    temCopia = !!(await lerBanco('antesDeRestaurar'));
    // pede ao Chrome para não apagar os dados sozinho
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  } catch (e) {
    db = null;
    $('avisoSalvar').hidden = false;
  }
}

/* O app pode estar aberto em duas janelas (o ícone e uma aba do Chrome). Cada gravação tem um número:
   quem salva confere se ninguém gravou no meio, e avisa as outras janelas para lerem de novo. */
let gravacao;       // número da última gravação que esta janela conhece
let gravando = 0;
const canal = 'BroadcastChannel' in window ? new BroadcastChannel('financas') : null;
function salvar() {
  memoCompras = null;
  if (!db) return;
  const antes = gravacao;
  gravacao = estado.gravacao = novoId();
  const foto = copia(estado);
  const t = db.transaction('app', 'readwrite'), loja = t.objectStore('app');
  let conflito = null;
  gravando++;
  loja.get('estado').onsuccess = (e) => {
    const la = e.target.result;
    if (la && la.gravacao !== antes) conflito = la; // outra janela gravou: não passa por cima
    else loja.put(foto, 'estado');
  };
  t.oncomplete = () => {
    gravando--;
    if (conflito) usarOutraJanela(conflito, 'Outra janela mudou os dados. Confira e faça de novo.');
    else if (canal) canal.postMessage('salvou');
  };
  t.onabort = t.onerror = () => { gravando = Math.max(0, gravando - 1); $('avisoSalvar').hidden = false; }; // ex.: celular sem espaço
}
function usarOutraJanela(salvo, msg) {
  estado = aplicarSalvo(salvo);
  completarFaturasPagas();
  gravacao = salvo.gravacao;
  memoCompras = null;
  if ($('folha').open) fecharFolha(); // o que estava aberto era dos dados antigos
  refazerChipsLancar();
  toast(msg);
}
async function sincronizar() {
  if (!db || gravando) return;
  const salvo = await lerBanco('estado').catch(() => null);
  if (salvo && !gravando && salvo.gravacao !== gravacao) usarOutraJanela(salvo, 'Atualizado com o que mudou na outra janela');
}
if (canal) canal.onmessage = sincronizar;

/* ========= Datas e dinheiro ========= */
const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const hoje = () => iso(new Date());
function deIso(s) { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); }
function dataBonita(s) { const d = deIso(s); return DIAS[d.getDay()] + ', ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1); }
function diasAte(s) { return Math.round((deIso(s) - deIso(hoje())) / 864e5); }
function dataNoMes(a, m, dia) { // dia 31 em mês curto vira o último dia
  const ultimo = new Date(a, m + 1, 0).getDate();
  return new Date(a, m, Math.min(dia, ultimo));
}
function quando(s) {
  const n = diasAte(s);
  if (n < -1) return 'atrasada há ' + (-n) + ' dias';
  if (n === -1) return 'atrasada desde ontem';
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  return 'em ' + n + ' dias';
}

const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const brl = (v) => fmt.format(v || 0);
function lerValor(txt) {
  let t = String(txt).trim().replace(/[R$\s]/g, '');
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.'); // 1.234,56
  const v = parseFloat(t);
  return isFinite(v) ? Math.round(v * 100) / 100 : NaN;
}
const valorParaCampo = (v) => (v ? v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
/* Todo campo de dinheiro (inputmode="decimal") se formata sozinho, como nos apps de banco:
   os dois últimos números são os centavos. Digitar 1000000 mostra 10.000,00.
   Roda na captura, antes dos oninput de cada tela. Campo que não é dinheiro usa data-livre. */
document.addEventListener('input', (e) => {
  const c = e.target;
  if (!c.matches || !c.matches('input[inputmode="decimal"]:not([data-livre])')) return;
  c.value = valorParaCampo(Number(c.value.replace(/\D/g, '').slice(0, 11)) / 100);
  c.setSelectionRange(c.value.length, c.value.length);
}, true);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const todosCartoes = () => [...estado.onde, { ...DEBITO, nome: estado.nomeDebito }];          // com os arquivados
const cartoesAtivos = () => todosCartoes().filter((c) => !c.arquivado);
const nomeCartao = (id) => (todosCartoes().find((c) => c.id === id) || { nome: '?' }).nome;

/* ========= Faturas e contas ========= */
const cfgCartao = (id) => diasDe(estado.cartoes[id]);
function diasDe(c) {
  if (!c || !c.vence) return null;
  let fecha = c.fecha;
  if (!fecha) { fecha = c.vence - 7; if (fecha < 1) fecha += 30; } // sem fechamento: 7 dias antes
  return { fecha, vence: c.vence };
}

// Em que dia vence a fatura onde esta compra cai
function vencimentoDaCompra(cfg, dataCompra) {
  const d = deIso(dataCompra);
  const a = d.getFullYear();
  let m = d.getMonth();
  if (d.getDate() >= cfg.fecha) m++;   // comprou no fechamento ou depois: próxima fatura
  if (cfg.vence <= cfg.fecha) m++;     // vencimento cai no mês seguinte ao fechamento
  return iso(dataNoMes(a, m, cfg.vence));
}

/* Parcelas: uma compra 2/6 gera sozinha a 3/6, 4/6... nos meses seguintes */
function somaMeses(s, n) { // mesma data, n meses depois (dia 31 vira o último dia do mês)
  const d = deIso(s);
  return iso(dataNoMes(d.getFullYear(), d.getMonth() + n, d.getDate()));
}
// divide o valor inteiro em centavos; o que não divide certinho vai na 1ª parcela (como os cartões costumam fazer)
function valorParcela(total, parc, tot) {
  const cent = Math.round(total * 100);
  const base = Math.floor(cent / tot);
  return (parc === 1 ? cent - base * (tot - 1) : base) / 100;
}
// compras antigas não têm total: guardavam só o valor de cada parcela
const totalDaCompra = (c) => c.total || Math.round(c.valor * (c.parcTot || 1) * 100) / 100;
function textoParcelas(total, tot) {
  if (!(total > 0) || tot < 2) return '';
  const p1 = valorParcela(total, 1, tot), p2 = valorParcela(total, 2, tot);
  return p1 === p2 ? tot + 'x de ' + brl(p2) : '1ª de ' + brl(p1) + ' e ' + (tot - 1) + 'x de ' + brl(p2);
}
// todas as compras, com as parcelas futuras de cada uma (origem = a compra lançada)
// o resultado vale só durante o desenho atual (uma tela pede isto várias vezes)
let memoCompras = null;
function todasCompras() {
  if (!memoCompras) { memoCompras = gerarParcelas(); queueMicrotask(() => { memoCompras = null; }); }
  return memoCompras;
}
function gerarParcelas() {
  const out = [];
  for (const c of estado.compras) {
    if (c.assina) { out.push(...cobrancas(c)); continue; }
    const resto = Math.max(0, (c.parcTot || 1) - (c.parc || 1));
    for (let k = 0; k <= resto; k++) {
      out.push(k === 0 ? Object.assign({}, c, { origem: c })
        : Object.assign({}, c, { parc: c.parc + k, valor: c.total ? valorParcela(c.total, c.parc + k, c.parcTot) : c.valor, data: somaMeses(c.data, k), origem: c, futura: true }));
    }
  }
  return out;
}

/* Assinatura: uma compra que se repete todo mês, do mês de `data` até `fim` (ou até o mês seguinte ao de hoje
   ou ao da tela, o que for mais longe). Valor, cartão e dia podem mudar sem mexer nos meses antes (passado). */
const CAMPOS_ASSINA = ['total', 'valor', 'cartao', 'dia'];
function cobrancas(c) {
  const out = [], ate = Math.min(c.fim ? mesNum(c.fim) : Infinity, Math.max(mesNum(hoje().slice(0, 7)), mesNum(chaveVista())) + 1);
  for (let n = mesNum(c.data.slice(0, 7)); n <= ate; n++) {
    const a = Math.floor(n / 12), m = n % 12, v = emVigor(c, chaveMes(a, m));
    out.push({ ...c, total: v.total, valor: v.valor, cartao: v.cartao, data: iso(dataNoMes(a, m, v.dia)), origem: c });
  }
  return out;
}
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const mesmoNome = (x, y) => { // "Streaming" e "Assinatura streaming" são a mesma
  const [p, q] = [semAcento(x), semAcento(y)].sort((i, j) => i.length - j.length);
  return p === q ? !!p : p.length > 3 && (' ' + q + ' ').includes(' ' + p + ' ');
};
// a mesma assinatura na aba Contas contaria duas vezes
const contaRepetida = (c) => {
  const n = Math.max(mesNum(c.data.slice(0, 7)), mesNum(hoje().slice(0, 7)));
  return estado.fixas.find((f) => f.tipo !== 'divida' && mesmoNome(f.nome, c.nome) && ocorrenciaFixa(f, Math.floor(n / 12), n % 12));
};
function avisarRepetida(c) {
  const f = contaRepetida(c);
  if (!f) return;
  const ini = mesNum(c.data.slice(0, 7)), ate = chaveMes(Math.floor((ini - 1) / 12), (ini - 1) % 12);
  abrirFolha('<h2>Ela já está na aba Contas</h2><p class="confirma-texto">"' + esc(f.nome) + '" também está na aba Contas. Nos dois lugares, ela conta duas vezes.</p>' +
    '<p class="nota">Se tirar, ela sai de Contas de ' + mesAno(c.data) + ' em diante. Os meses antes ficam como estavam.</p>' +
    '<button class="principal" id="rTirar">Deixar só no Lançar</button><button class="apagar" id="rManter">Deixar nos dois</button>');
  $('rManter').onclick = fecharFolha;
  $('rTirar').onclick = () => {
    const antes = estado.fixas, tinha = f.ate;
    if (f.desde && f.desde > ate) estado.fixas = estado.fixas.filter((x) => x !== f); // não sobrou nenhum mês
    else f.ate = ate;
    salvar(); fecharFolha(); desenhar();
    toast('Atualizado: conta uma vez só', () => {
      estado.fixas = antes;
      if (tinha) f.ate = tinha; else delete f.ate;
      salvar(); desenhar();
    });
  };
}

function todasFaturas() {
  const mapa = {};
  for (const c of todasCompras()) {
    const cartao = todosCartoes().find((x) => x.id === c.cartao);
    if (!cartao || cartao.debito) continue;
    const cfg = cfgCartao(c.cartao);
    if (!cfg) continue;
    const venc = vencimentoDaCompra(cfg, c.data);
    const id = c.cartao + '|' + venc;
    if (!mapa[id]) mapa[id] = { tipo: 'fatura', id, nome: 'Fatura ' + cartao.nome, data: venc, valor: 0 };
    mapa[id].valor += c.valor;
  }
  return Object.values(mapa);
}
// as que falta pagar; se entrou compra depois do "Paguei", volta só com a diferença
function faturas() {
  return todasFaturas().map((f) => {
    if (!estado.faturasPagas.includes(f.id)) return f;
    const ja = estado.faturasValor[f.id], falta = ja == null ? 0 : centavos(f.valor - ja);
    return falta > 0 ? { ...f, nome: f.nome + ' (faltou)', valor: falta, total: f.valor, jaPago: ja } : null;
  }).filter(Boolean);
}
// faturas pagas em versões antigas não guardavam o valor
function completarFaturasPagas() {
  for (const f of todasFaturas()) {
    if (estado.faturasPagas.includes(f.id) && estado.faturasValor[f.id] == null) estado.faturasValor[f.id] = f.valor;
  }
}

/* Mudou o dia de fechar ou vencer: as compras podem trocar de fatura e o id leva a data.
   O que já foi pago vai junto com cada compra para a fatura nova. */
function mudarDiasCartao(id, novo) {
  const atual = estado.cartoes[id] || {};
  const velho = diasDe(atual) || diasDe(atual.antes), vai = diasDe(novo);
  estado.cartoes[id] = vai || !velho ? novo : { ...novo, antes: velho }; // sem vencimento: lembra o de antes
  if (!velho || !vai || (velho.fecha === vai.fecha && velho.vence === vai.vence)) return;
  const porFatura = {};
  for (const c of todasCompras()) if (c.cartao === id) (porFatura[id + '|' + vencimentoDaCompra(velho, c.data)] ||= []).push(c);
  const pago = {};
  for (const [f, lista] of Object.entries(porFatura)) {
    if (!estado.faturasPagas.includes(f)) continue;
    let resta = estado.faturasValor[f] ?? Infinity, nova;
    for (const c of lista) {
      nova = id + '|' + vencimentoDaCompra(vai, c.data);
      const parte = Math.min(c.valor, resta);
      resta -= parte;
      if (parte > 0) pago[nova] = (pago[nova] || 0) + parte;
    }
    if (isFinite(resta) && resta > 0) pago[nova] = (pago[nova] || 0) + resta;
  }
  estado.faturasPagas = estado.faturasPagas.filter((x) => !porFatura[x]);
  for (const f in porFatura) delete estado.faturasValor[f];
  for (const f in pago) { estado.faturasPagas.push(f); estado.faturasValor[f] = centavos(pago[f]); }
}

/* Contas fixas e variáveis: geram uma conta por mês no dia escolhido */
const chaveMes = (a, m) => a + '-' + pad(m + 1);
/* O que muda com o tempo (salário, descontos, aulas, contas fixas) guarda o que valia antes:
   obj.passado = {"AAAA-MM": campos que valeram até esse mês, inclusive}. O próprio obj tem o valor mais novo. */
const copia = (x) => JSON.parse(JSON.stringify(x));
function emVigor(obj, chave) {
  const k = Object.keys(obj.passado || {}).filter((x) => x >= chave).sort()[0];
  return k ? obj.passado[k] : obj;
}
function congelar(obj, chave, campos) { // guarda como estava até este mês
  if ((obj.passado || {})[chave]) return;
  const atual = emVigor(obj, chave), foto = {};
  for (const c of campos) if (atual[c] !== undefined) foto[c] = copia(atual[c]);
  obj.passado = Object.assign({}, obj.passado, { [chave]: foto });
}
// muda do mês `chave` em diante, sem mexer nos meses antes. correcao = ainda não tinha passado, só conserta
function mudarDesde(obj, chave, novos, campos, correcao = false) {
  const atual = emVigor(obj, chave);
  if (Object.keys(novos).every((k) => JSON.stringify(atual[k]) === JSON.stringify(novos[k]))) return;
  if (!correcao) {
    const [a, m] = chave.split('-').map(Number), ant = mudarMes({ a, m: m - 1 }, -1);
    congelar(obj, chaveMes(ant.a, ant.m), campos);
  }
  Object.assign(emVigor(obj, chave), novos);
}
const chaveVista = () => chaveMes(mesVisto.a, mesVisto.m);
function valeDesde(obj) { // aviso nas telas de editar
  const k = Object.keys(obj.passado || {}).filter((x) => x >= chaveVista()).sort()[0];
  return k ? 'A mudança vale só até ' + mesAno(k) + '. Depois disso já é outro valor.'
    : 'A mudança vale de ' + mesAno(chaveVista()) + ' em diante. Os meses antes não mudam.';
}
const CAMPOS_RENDA = ['salario', 'modoSalario', 'descontos', 'dependentes'];
const rendaVista = () => emVigor(estado.renda, chaveVista());
function mudarRenda(novos) {
  const r = estado.renda, agora = hoje().slice(0, 7);
  const primeira = !r.salario && !r.descontos.length && !Object.keys(r.passado || {}).length;
  mudarDesde(r, primeira && chaveVista() > agora ? agora : chaveVista(), novos, CAMPOS_RENDA);
}
// valor da conta no mês; a variável sem valor ainda usa o do mês anterior mais recente (estimado)
function valorNoMes(f, a, m) {
  const chave = chaveMes(a, m), vs = f.valores || {};
  if (vs[chave] != null) return { valor: vs[chave], estimado: false };
  if (f.tipo !== 'variavel') return { valor: emVigor(f, chave).valor || 0, estimado: false };
  const ant = Object.keys(vs).filter((k) => k < chave).sort().pop();
  return { valor: ant ? vs[ant] : f.valor || 0, estimado: true };
}
/* Dívidas: ficam em estado.fixas com tipo 'divida'.
   desde "AAAA-MM" = mês da parcela parcIni; vão até parcTot. ultima = valor da última, se for menor.
   folha = já vem descontada do salário (não soma nas contas e se marca sozinha).
   juros = % ao mês (opcional). adiantadas = ["AAAA-MM"] parcelas pagas antes, com desconto.
   hist {"AAAA-MM": {data, valor, n, tot}} = parcelas pagas antes de eu mudar o plano. quitada = paguei tudo antes. */
// tocar num campo de número já seleciona tudo: é só digitar o novo por cima
document.addEventListener('focusin', (e) => { if (e.target.matches('input[type="number"]')) e.target.select(); });
const mesNum = (chave) => { const [a, m] = chave.split('-').map(Number); return a * 12 + m - 1; };
const ocPaga = (o) => (o.folha ? o.data <= hoje() : estado.faturasPagas.includes(o.id));
function parcelaDivida(f, a, m) {
  const chave = chaveMes(a, m);
  if ((f.adiantadas || []).includes(chave)) return null;
  const h = (f.hist || {})[chave];
  let data, valor, n, tot;
  if (h) ({ data, valor, n, tot } = h);
  else {
    const k = a * 12 + m - mesNum(f.desde);
    n = f.parcIni + k; tot = f.parcTot;
    if (k < 0 || n > tot) return null;
    data = iso(dataNoMes(a, m, f.dia));
    valor = n === tot && f.ultima ? f.ultima : f.valor;
  }
  const o = { tipo: 'fixa', id: 'fixa|' + f.id + '|' + chave, fixaId: f.id, chave, nome: f.nome + ' (' + n + '/' + tot + ')', data, valor, estimado: false, n, tot, folha: !!f.folha };
  if (f.quitada && (f.folha ? data > f.quitada : !ocPaga(o))) return null;
  return o;
}
function parcelasDaDivida(f) {
  const ini = mesNum(f.desde), nums = Object.keys(f.hist || {}).map(mesNum);
  for (let i = 0; i <= f.parcTot - f.parcIni; i++) if (!nums.includes(ini + i)) nums.push(ini + i);
  return nums.sort((x, y) => x - y).map((x) => parcelaDivida(f, Math.floor(x / 12), x % 12)).filter(Boolean);
}
function situacaoDivida(f) {
  const abertas = parcelasDaDivida(f).filter((o) => !ocPaga(o));
  return { abertas, falta: abertas.reduce((s, o) => s + o.valor, 0), prox: abertas[0], fim: abertas[abertas.length - 1] };
}
// quanto custa hoje pagar uma parcela que só vence em `data`: tira os juros do tempo que falta
const valorHoje = (o, juros) => Math.round((o.valor / Math.pow(1 + juros / 100, Math.max(0, diasAte(o.data)) / 30)) * 100) / 100;
function simularAdianto(f, abertas, q) { // q últimas parcelas
  const lista = abertas.slice(-q);
  const cheio = lista.reduce((s, o) => s + o.valor, 0);
  const hojePaga = Math.round(lista.reduce((s, o) => s + valorHoje(o, f.juros || 0), 0) * 100) / 100;
  return { lista, cheio, hojePaga, economia: cheio - hojePaga };
}
// plano mês a mês, em centavos: o saldo cresce com os juros e diminui com o pagamento
function montarPlano(deve, juros, mes) {
  const i = juros / 100, cM = Math.round(mes * 100);
  let saldo = Math.round(deve * 100);
  const jurosMes = Math.round(saldo * i);
  if (cM <= jurosMes) return { erro: 'Só de juros são ' + brl(jurosMes / 100) + ' por mês. Com esse valor a dívida não diminui. Tente um pouco mais.' };
  for (let n = 1; n <= 600; n++) {
    saldo = Math.round(saldo * (1 + i));
    if (saldo <= cM + (i ? Math.max(5, n * 2) : 0)) return { n, valor: (n === 1 ? saldo : cM) / 100, ultima: saldo / 100 };
    saldo -= cM;
  }
  return { erro: 'Assim levaria mais de 50 anos. Tente um valor maior por mês.' };
}
function parcelaPara(deve, juros, n) { // valor por mês para acabar em n vezes
  const i = juros / 100, c = Math.round(deve * 100);
  return Math.ceil((i ? (c * i) / (1 - Math.pow(1 + i, -n)) : c / n) - 1e-6) / 100;
}
function lerJuros(txt) { // vazio = sem juros
  const t = txt.trim().replace('%', '').replace(',', '.');
  if (!t) return 0;
  const v = Number(t);
  return v >= 0 && v <= 50 ? v : NaN;
}
const mesAno = (data) => MESES[Number(data.slice(5, 7)) - 1] + ' de ' + data.slice(0, 4);

function ocorrenciaFixa(f, a, m) {
  if (f.tipo === 'divida') return parcelaDivida(f, a, m); // null fora do período
  if (f.desde && chaveMes(a, m) < f.desde) return null; // ainda não existia
  if (f.ate && chaveMes(a, m) > f.ate) return null; // virou assinatura no Lançar
  const data = iso(dataNoMes(a, m, f.dia));
  return { tipo: 'fixa', id: 'fixa|' + f.id + '|' + data, fixaId: f.id, chave: chaveMes(a, m), nome: f.nome, data, ...valorNoMes(f, a, m) };
}
const valorTexto = (o) => (o.valor ? '<div class="val">' + (o.estimado ? '<small class="cerca">cerca de</small>' : '') + brl(o.valor) + '</div>' : '');
function fixasPendentes() {
  const out = [];
  const h = new Date();
  for (const f of estado.fixas) {
    if (f.tipo === 'divida') { // parcela atrasada continua aparecendo até ser paga
      const ate = mesNum(chaveMes(h.getFullYear(), h.getMonth())) + 1;
      if (!f.folha) out.push(...situacaoDivida(f).abertas.filter((o) => mesNum(o.chave) <= ate));
      continue;
    }
    // desde que a conta existe até o próximo mês: atrasada só sai da lista quando for paga
    const agora = mesNum(chaveMes(h.getFullYear(), h.getMonth()));
    for (let n = f.desde ? mesNum(f.desde) : agora - 1; n <= agora + 1; n++) {
      const o = ocorrenciaFixa(f, Math.floor(n / 12), n % 12);
      if (o && !estado.faturasPagas.includes(o.id)) out.push(o);
    }
  }
  return out;
}
/* Feriados nacionais do Brasil */
const FERIADOS_FIXOS = {
  '01-01': 'Ano Novo', '04-21': 'Tiradentes', '05-01': 'Dia do Trabalho', '09-07': 'Independência',
  '10-12': 'Nossa Senhora Aparecida', '11-02': 'Finados', '11-15': 'Proclamação da República',
  '11-20': 'Consciência Negra', '12-25': 'Natal',
};
function pascoa(a) { // cálculo da Páscoa (algoritmo de Meeus)
  const f = Math.floor;
  const A = a % 19, b = f(a / 100), c = a % 100, d = f(b / 4), e = b % 4, g0 = f((b + 8) / 25);
  const g = f((b - g0 + 1) / 3), h = (19 * A + b - d - g + 15) % 30, i = f(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = f((A + 11 * h + 22 * l) / 451);
  const mes = f((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(a, mes - 1, dia);
}
function feriado(s) {
  if (FERIADOS_FIXOS[s.slice(5)]) return FERIADOS_FIXOS[s.slice(5)];
  const p = pascoa(Number(s.slice(0, 4)));
  p.setDate(p.getDate() - 2);
  return iso(p) === s ? 'Sexta-feira Santa' : '';
}
// Se a data não for dia útil, diz por quê: "sábado", "domingo" ou "feriado de Natal"
function naoUtil(s) {
  const d = deIso(s).getDay();
  if (d === 0 || d === 6) return DIAS[d];
  const f = feriado(s);
  return f ? 'feriado de ' + f : '';
}
// 5º dia útil do mês (sem fins de semana e feriados nacionais)
function quintoDiaUtil(a, m) {
  let n = 0;
  for (let d = 1; d <= 31; d++) {
    const s = iso(new Date(a, m, d));
    if (naoUtil(s)) continue;
    if (++n === 5) return s;
  }
}

// Tudo que está atrasado ou vence nos próximos 7 dias, em ordem de data
function pendencias() {
  const contas = estado.contas.filter((c) => !c.pago)
    .map((c) => ({ tipo: 'conta', id: c.id, nome: c.nome, data: c.data, valor: c.valor }));
  return [...faturas(), ...fixasPendentes(), ...contas]
    .filter((x) => diasAte(x.data) <= 7)
    .sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
}

const aConfirmar = () => estado.compras.filter((c) => c.quem === 'A confirmar');

// botão "Paguei": conta variável ainda sem o valor do mês pergunta quanto veio
function pagarItem(item, msg) {
  const marcar = () => {
    marcarPago(item, true);
    pedirSom('pago');
    desenhar();
    toast(msg, () => { marcarPago(item, false); desenhar(); });
  };
  if (!item.estimado) { marcar(); return; }
  abrirFolha(
    '<h2>' + esc(item.nome) + '</h2><p class="sub">Quanto veio este mês?</p>' +
    '<label class="rotulo" for="vValor">Valor</label><input id="vValor" class="campo" inputmode="decimal" placeholder="0,00">' +
    '<p class="erro" id="vErro"></p><button class="principal" id="vSalvar">Salvar e marcar paga</button>' +
    '<button class="apagar" id="vPular">Marcar paga sem o valor</button>'
  );
  $('vSalvar').onclick = () => {
    const v = lerValor($('vValor').value);
    if (!(v > 0)) { $('vErro').textContent = 'Falta o valor.'; return; }
    const f = estado.fixas.find((x) => x.id === item.fixaId);
    f.valores = Object.assign({}, f.valores, { [item.chave]: v });
    fecharFolha();
    marcar();
  };
  $('vPular').onclick = () => { fecharFolha(); marcar(); };
}

function marcarPago(item, pago) {
  if (item.tipo !== 'conta') { // fatura ou conta fixa
    estado.faturasPagas = estado.faturasPagas.filter((x) => x !== item.id);
    if (pago || item.jaPago != null) estado.faturasPagas.push(item.id); // desfazer o que faltou não desfaz o resto
    if (item.tipo === 'fatura') {
      if (pago) estado.faturasValor[item.id] = item.total || item.valor;
      else if (item.jaPago != null) estado.faturasValor[item.id] = item.jaPago;
      else delete estado.faturasValor[item.id];
    }
  } else {
    const c = estado.contas.find((x) => x.id === item.id);
    if (c) c.pago = pago;
  }
  salvar();
}

/* ========= Avisos rápidos (toast) ========= */
let toastTimer;
function toast(msg, desfazer) {
  if (/salv|atualizad|de novo|confirmado|economizou/i.test(msg)) pedirSom('salvou'); // avisos de erro e de apagar ficam só com o toque
  const t = $('toast');
  t.innerHTML = '<svg class="ic-p"><use href="#i-ok"/></svg><span>' + esc(msg) + '</span>' + (desfazer ? '<button>Desfazer</button>' : '');
  t.hidden = false;
  if (desfazer) t.querySelector('button').onclick = () => { desfazer(); t.hidden = true; };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 5000);
}

/* ========= Abas ========= */
const TITULOS = { lancar: 'Lançar', vence: 'Vence logo', resumo: 'Resumo', fixas: 'Contas', salario: 'Salário', compras: 'Compras' };
let telaAtual = 'lancar';

function irPara(tela) {
  telaAtual = tela;
  for (const s of document.querySelectorAll('.tela')) s.hidden = s.id !== 'tela-' + tela;
  for (const b of document.querySelectorAll('.abas button')) b.classList.toggle('ativa', b.dataset.tela === tela);
  $('titulo').textContent = TITULOS[tela];
  desenhar();
  window.scrollTo(0, 0);
}

function desenhar() {
  if (telaAtual === 'vence') desenharVence();
  if (telaAtual === 'compras') desenharCompras();
  if (telaAtual === 'fixas') desenharFixas();
  if (telaAtual === 'resumo') desenharResumo();
  if (telaAtual === 'salario') desenharSalario();
}

/* ========= Botões de escolha (chips) ========= */
function montarChips(caixa, opcoes, selecionado, aoEscolher) {
  caixa.innerHTML = '';
  for (const o of opcoes) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (o.id === selecionado ? ' sel' : '');
    b.textContent = o.nome;
    b.onclick = () => {
      for (const x of caixa.children) x.classList.remove('sel');
      b.classList.add('sel');
      aoEscolher(o.id);
    };
    caixa.appendChild(b);
  }
}
const listaPessoas = () => ['Eu', ...estado.pessoas, 'A confirmar'];
const opcoesPessoas = () => listaPessoas().map((p) => ({ id: p, nome: p }));

// categoria é opcional: tocar de novo na escolhida desmarca
function montarChipsCat(caixa, selecionado, aoEscolher, lista = estado.categorias) {
  let atual = selecionado;
  caixa.innerHTML = '';
  for (const n of lista) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (n === atual ? ' sel' : '');
    b.textContent = n;
    b.onclick = () => {
      atual = atual === n ? null : n;
      for (const x of caixa.children) x.classList.toggle('sel', x.textContent === atual);
      aoEscolher(atual);
    };
    caixa.appendChild(b);
  }
}

/* ========= Tela: Lançar ========= */
const form = { cartao: null, quem: null, cat: null, com: null, minhaMexida: false }; // com = com quem divido

function limparForm() {
  $('cValor').value = '';
  $('cNome').value = '';
  $('cParc').value = 1;
  $('cParcTot').value = 2;
  $('cParcelado').checked = false;
  $('cParcCaixa').hidden = true;
  $('cAssina').checked = false;
  verAssina();
  $('cData').value = hoje();
  $('cErro').textContent = '';
  $('cMais').open = false;
  form.cartao = estado.ultimoCartao; // o último cartão usado já vem escolhido
  form.quem = null;
  form.cat = null;
  montarChips($('cOnde'), cartoesAtivos(), form.cartao, (id) => { form.cartao = id; parcelaSoNoCartao(); });
  parcelaSoNoCartao();
  $('cDividir').checked = false;
  form.com = null;
  form.minhaMexida = false;
  chipsQuem();
  montarChipsCat($('cCat'), null, (id) => (form.cat = id));
  // nomes já usados viram sugestões ao digitar
  const nomes = [...new Set([...estado.compras].reverse().map((c) => c.nome).filter(Boolean))].slice(0, 40);
  $('nomesUsados').innerHTML = nomes.map((n) => '<option value="' + esc(n) + '">').join('');
  avisoBackup();
}

// escolheu um nome já usado: traz "de quem" e categoria da última vez (se ainda não escolheu)
$('cNome').addEventListener('change', () => {
  const nome = $('cNome').value.trim().toLowerCase();
  const ant = [...estado.compras].reverse().find((c) => (c.nome || '').toLowerCase() === nome);
  if (!ant) return;
  if (!form.quem && ant.quem !== 'A confirmar') {
    form.quem = ant.quem;
    chipsQuem();
  }
  if (!form.cat && ant.cat) {
    form.cat = ant.cat;
    montarChipsCat($('cCat'), form.cat, (id) => (form.cat = id));
  }
});

/* Dividir: a compra vira duas, a minha parte ("Eu") e a da outra pessoa. Assim faturas, Resumo e planilha
   já contam certo sozinhos. Começa na metade, e dá para mudar a minha parte. */
function chipsQuem() {
  const dividir = $('cDividir').checked;
  $('cQuemRotulo').textContent = dividir ? 'Dividir com quem?' : 'De quem?';
  $('cDivCaixa').hidden = !dividir;
  if (dividir) montarChips($('cQuem'), estado.pessoas.map((p) => ({ id: p, nome: p })), form.com, (id) => { form.com = id; contaDividir(); });
  else montarChips($('cQuem'), opcoesPessoas(), form.quem, (id) => (form.quem = id));
  contaDividir();
}
function contaDividir() {
  const total = lerValor($('cValor').value);
  if (!form.minhaMexida) $('cMinha').value = total > 0 ? valorParaCampo(centavos(total / 2)) : '';
  const minha = lerValor($('cMinha').value);
  $('cDivConta').textContent = !estado.pessoas.length ? 'Toque em Editar para colocar o nome da pessoa.'
    : !(total > 0) ? 'Coloque o valor inteiro lá em cima.'
    : !(minha > 0) ? 'Coloque a sua parte.'
      : minha > 0 && minha < total ? 'Eu ' + brl(minha) + ' · ' + (form.com || 'outra pessoa') + ' ' + brl(centavos(total - minha))
        : 'Sua parte precisa ser menor que ' + brl(total) + '.';
}
$('cDividir').addEventListener('change', () => {
  if (!form.com && estado.pessoas.includes(form.quem)) form.com = form.quem; // já tinha escolhido a pessoa
  chipsQuem();
});
$('cMinha').addEventListener('input', () => { form.minhaMexida = true; contaDividir(); }); // mexeu: não volta mais sozinho para a metade
$('cValor').addEventListener('input', contaDividir);

// no débito não existe parcela: a caixinha some e a compra vai como 1/1
const aceitaParcela = (idCartao) => idCartao !== DEBITO.id;
function parcelaSoNoCartao() {
  $('cParcArea').hidden = !aceitaParcela(form.cartao);
}
// caixinha "Parcelado": só mostra os campos de parcela quando marcada
$('cParcelado').addEventListener('change', () => {
  $('cParcCaixa').hidden = !$('cParcelado').checked;
  if ($('cParcelado').checked) { $('cAssina').checked = false; verAssina(); $('cParcTot').focus(); }
  contaParcelas();
});
// "Assinatura": repete todo mês, então não combina com parcelas
function verAssina() {
  const sim = $('cAssina').checked;
  $('cAssinaNota').hidden = !sim;
  $('cDataRotulo').textContent = sim ? 'Primeira cobrança' : 'Data da compra';
  if (sim) { $('cParcelado').checked = false; $('cParcCaixa').hidden = true; }
}
$('cAssina').addEventListener('change', verAssina);
// mostra a divisão enquanto eu digito (ex.: 6x de R$ 50,00)
function contaParcelas() {
  $('cParcConta').textContent = textoParcelas(lerValor($('cValor').value), lerParcelas($('cParc'), $('cParcTot')).parcTot)
    || 'Coloque o valor inteiro lá em cima.';
}
for (const id of ['cValor', 'cParcTot']) $(id).addEventListener('input', contaParcelas);

/* Editar listas ("De quem" e categorias) dentro de uma folha */
function editarLista(cfg) {
  const desenharFolha = () => {
    abrirFolha(
      '<h2>' + cfg.titulo + '</h2>' +
      (cfg.fixos ? '<p class="sub">' + cfg.fixos + '</p>' : '') +
      '<div style="margin-top:12px">' +
      cfg.lista().map((n, i) =>
        '<div class="item"><input class="campo campo-lista" data-i="' + i + '" value="' + esc(n) + '" aria-label="Nome">' +
        '<button class="icone remover" data-rem="' + i + '" aria-label="Apagar ' + esc(n) + '">×</button></div>').join('') +
      '</div>' +
      '<button class="secundario largo" id="lNovo">+ Adicionar</button>' +
      '<p class="erro" id="lErro"></p>' +
      '<button class="principal" id="lPronto">Pronto</button>'
    );
    const cx = $('folhaConteudo');
    for (const inp of cx.querySelectorAll('[data-i]')) {
      inp.onchange = () => {
        const i = Number(inp.dataset.i);
        const antigo = cfg.lista()[i];
        const novo = inp.value.trim();
        if (!novo || novo === antigo) { inp.value = antigo; return; }
        if (cfg.lista().includes(novo) || cfg.proibidos.includes(novo)) { $('lErro').textContent = 'Esse nome já existe.'; inp.value = antigo; return; }
        $('lErro').textContent = '';
        cfg.lista()[i] = novo;
        cfg.aoRenomear(antigo, novo); // as compras antigas acompanham o nome novo
        salvar();
      };
    }
    for (const b of cx.querySelectorAll('[data-rem]')) {
      b.onclick = async () => {
        const nome = cfg.lista()[Number(b.dataset.rem)];
        const usadas = (cfg.itens ? cfg.itens() : estado.compras).filter((c) => cfg.usa(c, nome)).length;
        const ok = await confirmar('Apagar "' + nome + '"?' + (usadas ? ' ' + (cfg.itens ? plural(usadas, 'conta passa', 'contas passam') : plural(usadas, 'compra passa', 'compras passam')) + ' para ' + cfg.destino + '.' : ''));
        if (ok) {
          cfg.lista().splice(cfg.lista().indexOf(nome), 1);
          cfg.aoApagar(nome);
          salvar();
        }
        desenharFolha();
      };
    }
    $('lNovo').onclick = () => {
      let n = 'Novo', k = 2;
      while (cfg.lista().includes(n)) n = 'Novo ' + k++;
      cfg.lista().push(n);
      salvar();
      desenharFolha();
      const campos = $('folhaConteudo').querySelectorAll('[data-i]');
      const ult = campos[campos.length - 1];
      ult.focus();
      ult.select();
    };
    $('lPronto').onclick = () => { fecharFolha(); cfg.depois(); };
  };
  desenharFolha();
}

/* Editar os cartões do "Onde?" */
function editarOnde() {
  refazerChipsLancar(); // o Lançar, atrás da folha, já acompanha
  const ativos = estado.onde.filter((c) => !c.arquivado);
  const arquivados = estado.onde.filter((c) => c.arquivado);
  const cheio = ativos.length >= MAX_CARTOES;
  abrirFolha(
    '<h2>Onde</h2><p class="sub">Toque num nome para mudar.</p><div style="margin-top:12px">' +
    ativos.map((c) => '<div class="item"><span class="bolinha" style="background:' + esc(c.cor) + '"></span>' +
      '<input class="campo campo-lista" data-id="' + esc(c.id) + '" value="' + esc(c.nome) + '" aria-label="Nome do cartão">' +
      '<button class="icone remover" data-rem="' + esc(c.id) + '" aria-label="Tirar ' + esc(c.nome) + '">×</button></div>').join('') +
    '<div class="item"><span class="bolinha" style="background:' + DEBITO.cor + '"></span>' +
      '<div class="info"><input class="campo campo-lista" style="width:100%" data-id="debito" value="' + esc(estado.nomeDebito) + '" aria-label="Nome do débito"></div></div>' +
    '</div>' +
    (cheio ? '<p class="sub">Cabem até ' + MAX_CARTOES + ' cartões.</p>' : '<button class="secundario largo" id="oNovo">+ Cartão</button>') +
    (arquivados.length ? '<p class="rotulo">Guardados</p>' + arquivados.map((c) =>
      '<div class="item"><div class="info"><div class="nome">' + esc(c.nome) + '</div></div>' +
      (cheio ? '' : '<button class="secundario" data-volta="' + esc(c.id) + '">Voltar</button>') + '</div>').join('') : '') +
    '<p class="erro" id="oErro"></p><button class="principal" id="oPronto">Pronto</button>'
  );
  const cx = $('folhaConteudo');
  const achar = (id) => estado.onde.find((c) => c.id === id);
  for (const inp of cx.querySelectorAll('[data-id]')) {
    inp.onchange = () => {
      const debito = inp.dataset.id === 'debito';
      const c = debito ? { id: 'debito', nome: estado.nomeDebito } : achar(inp.dataset.id);
      const novo = inp.value.trim();
      if (!novo || novo === c.nome) { inp.value = c.nome; return; }
      if (todosCartoes().some((x) => x.id !== c.id && x.nome.toLowerCase() === novo.toLowerCase())) {
        $('oErro').textContent = 'Esse nome já existe.';
        inp.value = c.nome;
        return;
      }
      $('oErro').textContent = '';
      if (debito) estado.nomeDebito = novo;
      else c.nome = novo; // as compras guardam o id, então acompanham sozinhas
      salvar();
      refazerChipsLancar();
    };
  }
  for (const b of cx.querySelectorAll('[data-rem]')) {
    b.onclick = async () => {
      const c = achar(b.dataset.rem);
      const usado = estado.compras.some((x) => x.cartao === c.id || Object.values(x.passado || {}).some((v) => v.cartao === c.id));
      const ok = await confirmar(usado
        ? 'Tirar "' + c.nome + '" do Lançar? As compras e faturas dele continuam guardadas.'
        : 'Apagar "' + c.nome + '"?', usado ? 'Tirar' : 'Apagar');
      if (ok) {
        if (usado) c.arquivado = true;
        else { estado.onde = estado.onde.filter((x) => x !== c); delete estado.cartoes[c.id]; }
        if (estado.ultimoCartao === c.id) estado.ultimoCartao = null;
        salvar();
      }
      editarOnde();
    };
  }
  for (const b of cx.querySelectorAll('[data-volta]')) {
    b.onclick = () => { delete achar(b.dataset.volta).arquivado; salvar(); editarOnde(); };
  }
  if (!cheio) $('oNovo').onclick = () => {
    let n = 'Novo cartão', k = 2;
    while (todosCartoes().some((x) => x.nome === n)) n = 'Novo cartão ' + k++;
    // cor que ninguém usa; se acabou, uma que só um cartão guardado usa
    const cor = CORES_CARTAO.find((x) => !estado.onde.some((c) => c.cor === x)) ||
      CORES_CARTAO.find((x) => !ativos.some((c) => c.cor === x)) || CORES_CARTAO[0];
    const novo = { id: novoId(), nome: n, cor };
    estado.onde.push(novo);
    salvar();
    editarOnde();
    const inp = $('folhaConteudo').querySelector('[data-id="' + novo.id + '"]');
    inp.focus();
    inp.select();
  };
  $('oPronto').onclick = fecharFolha;
}
$('cEditOnde').onclick = editarOnde;
// fechou a folha de qualquer jeito: os botões do Lançar pegam as listas novas
$('folha').addEventListener('close', () => refazerChipsLancar());

// ao fechar, refaz os botões do Lançar mantendo o que já estava escolhido
function refazerChipsLancar() {
  if (!cartoesAtivos().some((c) => c.id === form.cartao)) form.cartao = null;
  montarChips($('cOnde'), cartoesAtivos(), form.cartao, (id) => { form.cartao = id; parcelaSoNoCartao(); });
  parcelaSoNoCartao();
  if (!listaPessoas().includes(form.quem)) form.quem = null;
  if (!estado.categorias.includes(form.cat)) form.cat = null;
  if (!estado.pessoas.includes(form.com)) form.com = null;
  chipsQuem();
  montarChipsCat($('cCat'), form.cat, (id) => (form.cat = id));
  desenhar();
}

$('cEditQuem').onclick = () => editarLista({
  titulo: 'De quem',
  fixos: '"Eu" e "A confirmar" sempre ficam. Toque num nome para mudar.',
  lista: () => estado.pessoas,
  proibidos: ['Eu', 'A confirmar'],
  usa: (c, n) => c.quem === n,
  destino: '"A confirmar"',
  aoRenomear: (a, n) => estado.compras.forEach((c) => { if (c.quem === a) c.quem = n; }),
  aoApagar: (n) => estado.compras.forEach((c) => { if (c.quem === n) c.quem = 'A confirmar'; }),
  depois: refazerChipsLancar,
});

$('cEditCat').onclick = () => editarLista({
  titulo: 'Categorias',
  fixos: 'Toque num nome para mudar.',
  lista: () => estado.categorias,
  proibidos: ['Sem categoria'],
  usa: (c, n) => c.cat === n,
  destino: '"Sem categoria"',
  aoRenomear: (a, n) => estado.compras.forEach((c) => { if (c.cat === a) c.cat = n; }),
  aoApagar: (n) => estado.compras.forEach((c) => { if (c.cat === n) c.cat = null; }),
  depois: refazerChipsLancar,
});

const MAX_PARCELAS = 99;
const ERRO_PARCELAS = 'Cabem até ' + MAX_PARCELAS + ' parcelas.';
function lerParcelas(campoParc, campoTot) {
  const tot = Math.max(1, parseInt(campoTot.value, 10) || 1);
  const parc = Math.min(tot, Math.max(1, parseInt(campoParc.value, 10) || 1));
  return { parc, parcTot: tot };
}

$('formCompra').addEventListener('submit', (e) => {
  e.preventDefault();
  virouODia();
  const valor = lerValor($('cValor').value);
  if (!(valor > 0)) { $('cErro').textContent = 'Falta o valor.'; $('cValor').focus(); return; }
  if (!form.cartao) { $('cErro').textContent = 'Escolha onde foi a compra.'; return; }
  const pc = aceitaParcela(form.cartao) && $('cParcelado').checked ? lerParcelas($('cParc'), $('cParcTot')) : { parc: 1, parcTot: 1 };
  if (pc.parcTot > MAX_PARCELAS) { $('cErro').textContent = ERRO_PARCELAS; $('cParcTot').focus(); return; }
  const assina = $('cAssina').checked, data = $('cData').value || hoje();
  if (assina && !$('cNome').value.trim()) { $('cErro').textContent = 'Dê um nome para a assinatura.'; $('cNome').focus(); return; }
  let partes = [[form.quem || 'A confirmar', valor]];
  if ($('cDividir').checked) {
    const minha = lerValor($('cMinha').value);
    if (!form.com) { $('cErro').textContent = 'Escolha com quem dividir.'; return; }
    if (!(minha > 0 && minha < valor)) { $('cErro').textContent = minha > 0 ? 'Sua parte precisa ser menor que o valor da compra.' : 'Coloque a sua parte.'; $('cMinha').focus(); return; }
    partes = [[form.com, centavos(valor - minha)], ['Eu', minha]]; // a minha por último: é ela que o nome sugere da próxima vez
  }
  const novas = partes.map(([quem, total]) => ({
    id: novoId(),
    total,
    valor: valorParcela(total, pc.parc, pc.parcTot),
    cartao: form.cartao,
    nome: $('cNome').value.trim(),
    quem,
    cat: form.cat,
    ...pc,
    data,
    ...(assina ? { assina: true, dia: Number(data.slice(8)) } : {}),
  }));
  estado.compras.push(...novas);
  estado.ultimoCartao = form.cartao;
  salvar();
  limparForm();
  toast((assina ? 'Assinatura salva' : 'Compra salva') + (novas.length > 1 ? ' em duas partes' : ''), () => {
    estado.compras = estado.compras.filter((c) => !novas.some((n) => n.id === c.id));
    salvar();
    desenhar();
  });
  if (assina) avisarRepetida(novas[0]);
});

/* ========= Tela: Vence logo ========= */
let verTudoVence = false;

function desenharVence() {
  const lista = pendencias();
  const caixa = $('listaVence');
  caixa.innerHTML = '';

  if (!lista.length) {
    caixa.innerHTML = '<p class="vazio"><svg class="ic-g"><use href="#i-ok"/></svg><br>Nada vencendo nos próximos 7 dias</p>';
  }
  const mostrar = verTudoVence ? lista : lista.slice(0, LIMITE);
  for (const item of mostrar) {
    const atras = diasAte(item.data) < 0;
    const div = document.createElement('div');
    div.className = 'item';
    div.innerHTML =
      '<div class="info"><div class="nome">' + esc(item.nome) + '</div>' +
      '<div class="sub' + (atras ? ' atras' : '') + '">' + dataBonita(item.data) + ' · ' + quando(item.data) +
      (item.tipo === 'fixa' && naoUtil(item.data) && !atras ? '<br>cai no ' + naoUtil(item.data) + ', pode mudar de dia' : '') + '</div></div>' +
      valorTexto(item) +
      '<button class="pago">Paguei</button>';
    div.querySelector('.pago').onclick = () => {
      pagarItem(item, 'Marcado como pago');
    };
    if (item.tipo === 'conta') { // conta avulsa: tocar no nome edita ou apaga
      const info = div.querySelector('.info');
      info.classList.add('tocavel');
      info.onclick = () => abrirConta(estado.contas.find((c) => c.id === item.id));
    }
    caixa.appendChild(div);
  }

  // contas avulsas que vencem depois dos 7 dias (ficam guardadas aqui)
  const depois = estado.contas.filter((c) => !c.pago && diasAte(c.data) > 7);
  if (depois.length) {
    const b = document.createElement('button');
    b.className = 'vermais';
    b.textContent = plural(depois.length, 'conta', 'contas') + ' para depois';
    b.onclick = () => abrirContasDepois();
    caixa.appendChild(b);
  }
  if (lista.length > LIMITE) {
    const b = document.createElement('button');
    b.className = 'vermais';
    b.textContent = verTudoVence ? 'Ver menos' : 'Ver mais (' + (lista.length - LIMITE) + ')';
    b.onclick = () => { verTudoVence = !verTudoVence; desenharVence(); };
    caixa.appendChild(b);
  }

  const pagas = jaPagas().length;
  if (pagas) {
    const b = document.createElement('button');
    b.className = 'vermais';
    b.textContent = 'Já pagas (' + pagas + ')';
    b.onclick = () => abrirPagas();
    caixa.appendChild(b);
  }

  const faltaCartao = cartoesAtivos().some((c) => !c.debito && !cfgCartao(c.id));
  $('dicaCartoes').hidden = !faltaCartao;
}

$('btnNovaConta').onclick = () => abrirConta();
$('btnDicaCartoes').onclick = () => abrirCartoes();

// contas avulsas e faturas pagas (as contas do mês têm o ✓ na aba Contas)
function jaPagas() {
  return [
    ...estado.contas.filter((c) => c.pago).map((c) => ({ tipo: 'conta', id: c.id, nome: c.nome, data: c.data, valor: c.valor, adianto: c.nome.startsWith('Adiantei: ') })),
    ...todasFaturas().filter((f) => estado.faturasPagas.includes(f.id)).map((f) => ({ ...f, valor: estado.faturasValor[f.id] || f.valor })),
  ].sort((x, y) => (x.data < y.data ? 1 : -1));
}
function abrirPagas(tudo = false) {
  const lista = jaPagas();
  if (!lista.length) { fecharFolha(); return; }
  abrirFolha('<h2>Já pagas</h2><p class="sub">Tocou em "Paguei" sem querer? É só desfazer.</p><div style="margin-top:12px">' +
    (tudo ? lista : lista.slice(0, LIMITE)).map((x, i) => '<div class="item"><div class="info' + (x.tipo === 'conta' ? ' tocavel' : '') + '" data-ver="' + i + '"><div class="nome">' + esc(x.nome) +
      '</div><div class="sub">' + dataBonita(x.data) + (x.valor ? ' · ' + brl(x.valor) : '') + '</div></div>' +
      (x.adianto ? '' : '<button class="secundario" data-desfaz="' + i + '">Desfazer</button>') + '</div>').join('') + '</div>' +
    (lista.length > LIMITE ? '<button class="vermais" id="jTudo">' + (tudo ? 'Ver menos' : 'Ver mais (' + (lista.length - LIMITE) + ')') + '</button>' : '') +
    '<button class="apagar" id="jFechar">Fechar</button>');
  for (const b of $('folhaConteudo').querySelectorAll('[data-desfaz]')) {
    b.onclick = () => { marcarPago(lista[b.dataset.desfaz], false); desenhar(); abrirPagas(tudo); toast('Voltou para a lista'); };
  }
  for (const b of $('folhaConteudo').querySelectorAll('.tocavel')) {
    b.onclick = () => abrirConta(estado.contas.find((c) => c.id === lista[b.dataset.ver].id));
  }
  if ($('jTudo')) $('jTudo').onclick = () => abrirPagas(!tudo);
  $('jFechar').onclick = fecharFolha;
}

// compras sem dono: um toque diz de quem é
function abrirConfirmar(buscar) {
  const lista = buscar();
  if (!lista.length) { fecharFolha(); toast('Tudo confirmado'); return; }
  abrirFolha('<h2>De quem são?</h2><p class="sub">Só as marcadas como "Eu" entram na sua conta.</p><div style="margin-top:12px">' +
    lista.slice(0, LIMITE).map((c, i) => '<div class="confirma"><div class="item"><div class="info"><div class="nome">' + esc(c.nome || 'Sem nome') + '</div><div class="sub">' +
      esc(nomeCartao(c.cartao)) + ' · ' + dataBonita(c.data) + (c.assina ? ' · todo mês' : c.parcTot > 1 ? ' · ' + c.parcTot + 'x' : '') + '</div></div><div class="val">' + brl(totalDaCompra(c)) + '</div></div>' +
      '<div class="chips" data-quem="' + i + '"></div></div>').join('') + '</div>' +
    (lista.length > LIMITE ? '<p class="nota">Faltam mais ' + (lista.length - LIMITE) + '. Elas aparecem conforme você responde.</p>' : '') +
    '<button class="apagar" id="wFechar">Deixar para depois</button>');
  for (const cx of $('folhaConteudo').querySelectorAll('[data-quem]')) {
    montarChips(cx, opcoesPessoas().filter((p) => p.id !== 'A confirmar'), null, (id) => {
      lista[cx.dataset.quem].quem = id;
      salvar(); desenhar(); abrirConfirmar(buscar);
    });
  }
  $('wFechar').onclick = fecharFolha;
}

function abrirContasDepois() {
  const lista = estado.contas.filter((c) => !c.pago && diasAte(c.data) > 7)
    .sort((x, y) => (x.data < y.data ? -1 : 1));
  abrirFolha(
    '<h2>Contas para depois</h2><p class="sub">Toque numa conta para mudar ou apagar.</p><div style="margin-top:12px">' +
    lista.map((c) => '<button class="item clicavel" data-id="' + esc(c.id) + '"><div class="info"><div class="nome">' + esc(c.nome) +
      '</div><div class="sub">' + dataBonita(c.data) + ' · ' + quando(c.data) + '</div></div>' +
      (c.valor ? '<div class="val">' + brl(c.valor) + '</div>' : '') + '</button>').join('') +
    '</div><button class="apagar" id="dFechar">Fechar</button>'
  );
  for (const b of $('folhaConteudo').querySelectorAll('[data-id]')) {
    b.onclick = () => abrirConta(estado.contas.find((c) => c.id === b.dataset.id));
  }
  $('dFechar').onclick = fecharFolha;
}

function abrirConta(conta) {
  const nova = !conta;
  abrirFolha(
    '<h2>' + (nova ? 'Nova conta' : 'Conta') + '</h2>' +
    '<label class="rotulo" for="fNome">Nome</label><input id="fNome" class="campo" placeholder="ex.: luz" value="' + esc(nova ? '' : conta.nome) + '">' +
    '<label class="rotulo" for="fValor">Valor (opcional)</label><input id="fValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + (nova ? '' : valorParaCampo(conta.valor)) + '">' +
    '<label class="rotulo" for="fData">Vence em</label><input id="fData" class="campo" type="date" value="' + (nova ? hoje() : esc(conta.data)) + '">' +
    '<p class="erro" id="fErro"></p>' +
    '<div class="acoes"><button class="secundario" id="fCancelar">Cancelar</button><button class="principal" id="fSalvar">Salvar</button></div>' +
    (nova ? '' : '<button class="principal perigo" id="fApagar">Apagar conta</button>')
  );
  if (!nova) {
    $('fApagar').onclick = async () => {
      if (!(await confirmar('Apagar a conta "' + conta.nome + '"' + (conta.valor ? ' de ' + brl(conta.valor) : '') + '? Isso não pode ser desfeito.'))) return;
      estado.contas = estado.contas.filter((x) => x.id !== conta.id);
      salvar();
      fecharFolha();
      desenhar();
      toast('Conta apagada');
    };
  }
  $('fCancelar').onclick = fecharFolha;
  $('fSalvar').onclick = () => {
    const nome = $('fNome').value.trim();
    const data = $('fData').value;
    const valor = lerValor($('fValor').value);
    if (!nome) { $('fErro').textContent = 'Falta o nome.'; return; }
    if (!data) { $('fErro').textContent = 'Falta a data.'; return; }
    if (nova) estado.contas.push({ id: novoId(), nome, valor: valor > 0 ? valor : 0, data, pago: false });
    else Object.assign(conta, { nome, valor: valor > 0 ? valor : 0, data });
    salvar();
    fecharFolha();
    desenhar();
    toast('Conta salva');
  };
}

/* ========= Tela: Compras ========= */
let mesVisto = (() => { const d = new Date(); return { a: d.getFullYear(), m: d.getMonth() }; })();
let verTudoCompras = false;

function desenharCompras() {
  const { a, m } = mesVisto;
  $('mesNome').textContent = MESES[m] + ' ' + a;
  const doMes = comprasDoMes(mesVisto);

  const meu = doMes.filter((c) => c.quem === 'Eu').reduce((s, c) => s + c.valor, 0);
  const conf = doMes.filter((c) => c.quem === 'A confirmar').length;
  $('resumoCompras').innerHTML =
    '<div><small>Meu total</small><b>' + brl(meu) + '</b></div>' +
    '<div><small>A confirmar</small><b>' + conf + '</b></div>';

  // para onde foi o dinheiro (por categoria), fechado por padrão
  const porCat = {};
  for (const c of doMes) porCat[c.cat || 'Sem categoria'] = (porCat[c.cat || 'Sem categoria'] || 0) + c.valor;
  const cats = Object.entries(porCat).sort((x, y) => y[1] - x[1]);
  const totalMes = doMes.reduce((s, c) => s + c.valor, 0);
  $('porCategoria').hidden = !cats.length;
  $('listaCategorias').innerHTML = cats.map(([n, v]) =>
    '<div class="item"><div class="info"><div class="nome">' + esc(n) + '</div>' +
    '<div class="barra"><span style="width:' + Math.round((v / totalMes) * 100) + '%"></span></div></div>' +
    '<div class="val">' + brl(v) + '<div class="pct">' + Math.round((v / totalMes) * 100) + '%</div></div></div>').join('');

  const caixa = $('listaCompras');
  caixa.innerHTML = '';
  if (!doMes.length) caixa.innerHTML = '<p class="vazio">Nenhuma compra neste mês.</p>';

  const mostrar = verTudoCompras ? doMes : doMes.slice(0, LIMITE);
  for (const c of mostrar) {
    const b = document.createElement('button');
    b.className = 'item clicavel';
    const parc = c.parcTot > 1 ? ' · ' + c.parc + '/' + c.parcTot : '';
    b.innerHTML =
      '<div class="info"><div class="nome">' + esc(c.nome || 'Sem nome') + '</div>' +
      '<div class="sub">' + esc(nomeCartao(c.cartao)) + ' · ' + esc(c.quem) + parc + ' · ' + dataBonita(c.data) +
      (c.assina ? '<br>assinatura' : c.futura ? '<br>parcela automática' : '') + '</div></div>' +
      '<div class="val">' + brl(c.valor) + '</div>';
    b.onclick = () => abrirCompra(c.origem);
    caixa.appendChild(b);
  }
  if (doMes.length > LIMITE) {
    const b = document.createElement('button');
    b.className = 'vermais';
    b.textContent = verTudoCompras ? 'Ver menos' : 'Ver mais (' + (doMes.length - LIMITE) + ')';
    b.onclick = () => { verTudoCompras = !verTudoCompras; desenharCompras(); };
    caixa.appendChild(b);
  }
}

$('mesAnt').onclick = () => { mesVisto = mudarMes(mesVisto, -1); verTudoCompras = false; desenharCompras(); };
$('mesProx').onclick = () => { mesVisto = mudarMes(mesVisto, 1); verTudoCompras = false; desenharCompras(); };
function mudarMes({ a, m }, n) { const d = new Date(a, m + n, 1); return { a: d.getFullYear(), m: d.getMonth() }; }

// assinatura: mudar valor, cartão ou dia vale do mês da tela em diante; o resto vale para todos os meses
function abrirAssinatura(c) {
  const v = emVigor(c, chaveVista()), edit = { cartao: v.cartao, quem: c.quem, cat: c.cat || null };
  const inicio = c.data.slice(0, 7);
  abrirFolha(
    '<h2>Assinatura</h2><p class="sub">' + (c.fim ? 'Cancelada. A última cobrança foi em ' + mesAno(c.fim) + '. Se voltar a assinar, lance de novo.' : 'Entra sozinha todo mês, desde ' + mesAno(c.data) + '.') + '</p>' +
    '<label class="rotulo" for="gValor">Valor por mês</label><input id="gValor" class="campo" inputmode="decimal" value="' + valorParaCampo(v.total) + '">' +
    '<p class="rotulo">Onde?</p><div class="chips grade2" id="gOnde"></div>' +
    '<label class="rotulo" for="gDia">Cobra todo dia</label><input id="gDia" class="campo curto" type="number" inputmode="numeric" min="1" max="31" value="' + v.dia + '">' +
    '<p class="nota">' + valeDesde(c) + '</p>' +
    '<label class="rotulo" for="gNome">Nome</label><input id="gNome" class="campo" value="' + esc(c.nome) + '">' +
    '<p class="rotulo">De quem?</p><div class="chips grade2" id="gQuem"></div>' +
    '<p class="rotulo">Categoria (opcional)</p><div class="chips grade-cat" id="gCat"></div>' +
    '<p class="nota">Nome, de quem e categoria mudam em todos os meses.</p>' +
    '<p class="erro" id="gErro"></p>' +
    '<div class="acoes"><button class="secundario" id="gCancelar">Voltar</button><button class="principal" id="gSalvar">Salvar</button></div>' +
    (c.fim ? '' : '<button class="secundario largo" id="gParar">Cancelei esta assinatura</button>') +
    '<button class="principal perigo" id="gApagar">Apagar de todos os meses</button>'
  );
  montarChips($('gOnde'), todosCartoes().filter((x) => !x.arquivado || x.id === v.cartao), edit.cartao, (id) => (edit.cartao = id));
  montarChips($('gQuem'), opcoesPessoas(), edit.quem, (id) => (edit.quem = id));
  montarChipsCat($('gCat'), edit.cat, (id) => (edit.cat = id));
  const pronto = (msg, desfazer) => { salvar(); fecharFolha(); desenhar(); toast(msg, desfazer); };
  const tirar = () => { estado.compras = estado.compras.filter((x) => x.id !== c.id); };
  $('gCancelar').onclick = fecharFolha;
  $('gSalvar').onclick = () => {
    const valor = lerValor($('gValor').value), dia = parseInt($('gDia').value, 10), nome = $('gNome').value.trim();
    if (!(valor > 0)) { $('gErro').textContent = 'Falta o valor.'; return; }
    if (!(dia >= 1 && dia <= 31)) { $('gErro').textContent = 'Escolha um dia de 1 a 31.'; return; }
    if (!nome) { $('gErro').textContent = 'Falta o nome.'; return; }
    mudarDesde(c, chaveVista(), { total: valor, valor, cartao: edit.cartao, dia }, CAMPOS_ASSINA, inicio >= chaveVista());
    Object.assign(c, { nome, quem: edit.quem, cat: edit.cat });
    pronto('Assinatura atualizada');
  };
  if (!c.fim) $('gParar').onclick = async () => {
    // a última cobrança é a que já passou: a deste mês, se o dia já chegou, ou a do mês passado
    const n = mesNum(hoje().slice(0, 7)), a = Math.floor(n / 12), m = n % 12;
    const u = iso(dataNoMes(a, m, emVigor(c, chaveMes(a, m)).dia)) <= hoje() ? n : n - 1, fim = chaveMes(Math.floor(u / 12), u % 12);
    const nunca = fim < inicio;
    if (!(await confirmar(nunca ? '"' + c.nome + '" ainda não teve cobrança. Ela sai do app.'
      : '"' + c.nome + '" para de aparecer depois de ' + mesAno(fim) + '. O que já foi cobrado continua guardado. Isto só muda o app: cancele também com a empresa.', 'Parar'))) return;
    const antes = estado.compras;
    if (nunca) tirar(); else c.fim = fim;
    pronto('Assinatura encerrada no app', () => { estado.compras = antes; delete c.fim; salvar(); desenhar(); });
  };
  $('gApagar').onclick = async () => {
    if (!(await confirmar('Apagar "' + c.nome + '" de todos os meses, até os que já passaram? Isso não pode ser desfeito.'))) return;
    tirar();
    pronto('Assinatura apagada');
  };
}
// lista do mês, aberta pelo Resumo
function abrirAssinaturas(tudo = false) {
  const l = comprasDoMes(mesVisto).filter((c) => c.assina).sort((x, y) => (x.data < y.data ? -1 : 1));
  abrirFolha('<h2>Assinaturas</h2><p class="sub">' + MESES[mesVisto.m] + ' ' + mesVisto.a + ' · toque para mudar ou cancelar</p><div style="margin-top:12px">' +
    (tudo ? l : l.slice(0, LIMITE)).map((c, i) => '<button class="item clicavel" data-as="' + i + '"><div class="info"><div class="nome">' + esc(c.nome || 'Sem nome') + '</div><div class="sub">' +
      esc(nomeCartao(c.cartao)) + ' · ' + esc(c.quem) + ' · ' + dataBonita(c.data) + '</div></div><div class="val">' + brl(c.valor) + '</div></button>').join('') + '</div>' +
    (l.length > LIMITE ? '<button class="vermais" id="gTudo">' + (tudo ? 'Ver menos' : 'Ver mais (' + (l.length - LIMITE) + ')') + '</button>' : '') +
    '<button class="apagar" id="gFechar">Fechar</button>');
  for (const b of $('folhaConteudo').querySelectorAll('[data-as]')) b.onclick = () => abrirAssinatura(l[b.dataset.as].origem);
  if ($('gTudo')) $('gTudo').onclick = () => abrirAssinaturas(!tudo);
  $('gFechar').onclick = fecharFolha;
}

function abrirCompra(c) {
  if (c.assina) { abrirAssinatura(c); return; }
  const edit = { cartao: c.cartao, quem: c.quem, cat: c.cat || null };
  abrirFolha(
    '<h2>Compra</h2>' +
    (c.parcTot > 1 ? '<p class="sub">Parcelada: as próximas parcelas aparecem sozinhas nos meses seguintes.</p>' : '') +
    '<button class="secundario largo" id="eRepetir">Lançar de novo hoje</button>' +
    '<label class="rotulo" for="eValor">Valor inteiro</label><input id="eValor" class="campo" inputmode="decimal" value="' + valorParaCampo(totalDaCompra(c)) + '">' +
    '<p class="rotulo">Onde?</p><div class="chips grade2" id="eOnde"></div>' +
    '<label class="rotulo" for="eNome">Nome</label><input id="eNome" class="campo" value="' + esc(c.nome) + '">' +
    '<p class="rotulo">De quem?</p><div class="chips grade2" id="eQuem"></div>' +
    '<p class="rotulo">Categoria (opcional)</p><div class="chips grade-cat" id="eCat"></div>' +
    '<div id="eParcArea"><label class="caixa-sel"><input type="checkbox" id="eParcelado"' + (c.parcTot > 1 ? ' checked' : '') + '> <span>Parcelado</span></label>' +
    '<div id="eParcCaixa"><div class="linha">' +
    '<input id="eParc" class="campo curto" type="number" inputmode="numeric" min="1" value="' + c.parc + '"><span>de</span>' +
    '<input id="eParcTot" class="campo curto" type="number" inputmode="numeric" min="1" value="' + Math.max(2, c.parcTot || 1) + '"></div><p class="nota" id="eParcConta" style="margin-top:8px"></p></div></div>' +
    '<label class="caixa-sel"><input type="checkbox" id="eAssina"> <span>Assinatura (todo mês)</span></label><p class="nota" id="eAssinaNota" hidden style="margin-top:8px">Entra sozinha todo mês a partir da data abaixo. Se já lançou os meses seguintes, apague esses.</p>' +
    '<label class="rotulo" for="eData">Data</label><input id="eData" class="campo" type="date" value="' + c.data + '">' +
    '<p class="erro" id="eErro"></p>' +
    '<div class="acoes"><button class="secundario" id="eCancelar">Cancelar</button><button class="principal" id="eSalvar">Salvar</button></div>' +
    '<button class="principal perigo" id="eApagar">Apagar compra</button>'
  );
  montarChips($('eOnde'), todosCartoes().filter((x) => !x.arquivado || x.id === c.cartao), edit.cartao, (id) => { edit.cartao = id; verParcela(); });
  montarChips($('eQuem'), opcoesPessoas(), edit.quem, (id) => (edit.quem = id));
  montarChipsCat($('eCat'), edit.cat, (id) => (edit.cat = id));
  const conta = () => { $('eParcConta').textContent = textoParcelas(lerValor($('eValor').value), lerParcelas($('eParc'), $('eParcTot')).parcTot); };
  $('eValor').oninput = $('eParcTot').oninput = conta;
  conta();
  const parcelada = () => aceitaParcela(edit.cartao) && $('eParcelado').checked;
  function verParcela() {
    $('eParcArea').hidden = !aceitaParcela(edit.cartao);
    $('eParcCaixa').hidden = !parcelada();
  }
  $('eParcelado').onchange = () => { if ($('eParcelado').checked) { $('eAssina').checked = false; $('eAssinaNota').hidden = true; } verParcela(); };
  $('eAssina').onchange = () => { $('eAssinaNota').hidden = !$('eAssina').checked; if ($('eAssina').checked) $('eParcelado').checked = false; verParcela(); };
  verParcela();
  $('eRepetir').onclick = () => { // mesma compra, hoje, do começo (com as mesmas parcelas)
    const total = totalDaCompra(c), tot = c.parcTot || 1;
    const nova = { id: novoId(), total, valor: valorParcela(total, 1, tot), cartao: c.cartao, nome: c.nome, quem: c.quem, cat: c.cat, parc: 1, parcTot: tot, data: hoje() };
    estado.compras.push(nova);
    estado.ultimoCartao = c.cartao;
    salvar();
    fecharFolha();
    desenhar();
    toast('Lançada de novo', () => { estado.compras = estado.compras.filter((x) => x.id !== nova.id); salvar(); desenhar(); });
  };
  $('eCancelar').onclick = fecharFolha;
  $('eSalvar').onclick = () => {
    const valor = lerValor($('eValor').value);
    if (!(valor > 0)) { $('eErro').textContent = 'Falta o valor.'; return; }
    const pc = parcelada() ? lerParcelas($('eParc'), $('eParcTot')) : { parc: 1, parcTot: 1 };
    const assina = $('eAssina').checked, data = $('eData').value || c.data;
    if (assina && !$('eNome').value.trim()) { $('eErro').textContent = 'Dê um nome para a assinatura.'; return; }
    if (pc.parcTot > MAX_PARCELAS) { $('eErro').textContent = ERRO_PARCELAS; return; }
    Object.assign(c, {
      total: valor,
      valor: valorParcela(valor, pc.parc, pc.parcTot),
      cartao: edit.cartao,
      quem: edit.quem,
      cat: edit.cat,
      nome: $('eNome').value.trim(),
      ...pc,
      data,
      ...(assina ? { assina: true, dia: Number(data.slice(8)) } : {}),
    });
    salvar();
    fecharFolha();
    desenhar();
    toast(assina ? 'Assinatura salva' : 'Compra atualizada');
    if (assina) avisarRepetida(c);
  };
  $('eApagar').onclick = async () => {
    if (!(await confirmar('Apagar esta compra de ' + brl(totalDaCompra(c)) + (c.parcTot > 1 ? ', com todas as parcelas' : '') + '? Isso não pode ser desfeito.'))) return;
    estado.compras = estado.compras.filter((x) => x.id !== c.id);
    salvar();
    fecharFolha();
    desenhar();
    toast('Compra apagada');
  };
}

/* ========= Tela: Cartões (resumo do mês) ========= */
// compras do mês, já com as parcelas que caem nele
const comprasDoMes = ({ a, m }) => {
  const prefixo = a + '-' + pad(m + 1);
  return todasCompras().filter((c) => c.data.startsWith(prefixo))
    .sort((x, y) => (x.data < y.data ? 1 : x.data > y.data ? -1 : 0));
};

function desenharCartoes() {
  const { a, m } = mesVisto;
  const doMes = comprasDoMes(mesVisto);
  const total = doMes.reduce((s, c) => s + c.valor, 0);
  const porCartao = todosCartoes().map((k) => ({
    ...k,
    valor: doMes.filter((c) => c.cartao === k.id).reduce((s, c) => s + c.valor, 0),
  })).filter((k) => !k.arquivado || k.valor > 0);

  desenharRosca(porCartao, total);

  // legenda = lista dos cartões (cor, nome, valor e %); tocar abre o cartão
  const caixa = $('listaCartoes');
  caixa.innerHTML = '';
  for (const k of porCartao) {
    const b = document.createElement('button');
    b.className = 'item clicavel';
    b.dataset.cartao = k.id;
    const pct = total ? Math.round((k.valor / total) * 100) + '%' : '';
    b.innerHTML =
      '<span class="bolinha" style="background:' + esc(k.cor) + '"></span>' +
      '<div class="info"><div class="nome">' + esc(k.nome) + '</div></div>' +
      '<div class="val">' + brl(k.valor) + '<div class="pct">' + pct + '</div></div>';
    b.onclick = () => abrirCartao(k.id);
    caixa.appendChild(b);
  }
}

function desenharRosca(fatias, total) {
  const r = 80, esp = 26, C = 2 * Math.PI * r, GAP = 3;
  const com = fatias.filter((f) => f.valor > 0);
  let svg = '<svg viewBox="0 0 220 220" role="img" aria-label="Gastos do mês por cartão">' +
    '<circle cx="110" cy="110" r="' + r + '" fill="none" stroke="var(--linha)" stroke-width="' + esp + '"></circle>';
  let ini = 0;
  for (const f of com) {
    const len = (f.valor / total) * C;
    const vis = com.length > 1 ? Math.max(len - GAP, 0.5) : len; // espacinho entre as fatias
    svg += '<circle class="seg" data-cartao="' + f.id + '" cx="110" cy="110" r="' + r + '" fill="none" ' +
      'stroke="' + esc(f.cor) + '" stroke-width="' + esp + '" ' +
      'stroke-dasharray="' + vis + ' ' + (C - vis) + '" stroke-dashoffset="' + -ini + '" ' +
      'transform="rotate(-90 110 110)"><title>' + esc(f.nome) + ': ' + brl(f.valor) + '</title></circle>';
    ini += len;
  }
  svg += '<text class="rosca-total" x="110" y="112" text-anchor="middle">' + (total ? brl(total) : '—') + '</text>' +
    '<text class="rosca-rotulo" x="110" y="134" text-anchor="middle">' + (total ? 'gasto no mês' : 'nada neste mês') + '</text></svg>';
  const caixa = $('rosca');
  caixa.innerHTML = svg;
  caixa.classList.remove('foco');
  for (const s of caixa.querySelectorAll('.seg')) {
    s.onclick = () => abrirCartao(s.dataset.cartao);
    s.onpointerenter = () => { caixa.classList.add('foco'); s.classList.add('ativo'); };
    s.onpointerleave = () => { caixa.classList.remove('foco'); s.classList.remove('ativo'); };
  }
}

function abrirCartao(id) {
  const k = todosCartoes().find((x) => x.id === id);
  const doMes = comprasDoMes(mesVisto).filter((c) => c.cartao === id);
  const total = doMes.reduce((s, c) => s + c.valor, 0);
  const pessoas = listaPessoas().map((p) => ({ p, v: doMes.filter((c) => c.quem === p).reduce((s, c) => s + c.valor, 0) }))
    .filter((x) => x.v > 0);
  let verTudo = false;

  function lista() {
    const mostrar = verTudo ? doMes : doMes.slice(0, LIMITE);
    let h = mostrar.map((c) => {
      const parc = c.parcTot > 1 ? ' · ' + c.parc + '/' + c.parcTot : '';
      return '<div class="item"><div class="info"><div class="nome">' + esc(c.nome || 'Sem nome') + '</div>' +
        '<div class="sub">' + esc(c.quem) + parc + ' · ' + dataBonita(c.data) + '</div></div>' +
        '<div class="val">' + brl(c.valor) + '</div></div>';
    }).join('');
    if (doMes.length > LIMITE) h += '<button class="vermais" id="kVerMais">' + (verTudo ? 'Ver menos' : 'Ver mais (' + (doMes.length - LIMITE) + ')') + '</button>';
    return h;
  }

  abrirFolha(
    '<h2><span class="bolinha" style="display:inline-block;background:' + esc(k.cor) + ';margin-right:8px"></span>' + esc(k.nome) + '</h2>' +
    '<p class="sub">' + MESES[mesVisto.m] + ' ' + mesVisto.a + '</p>' +
    '<p class="total-grande">' + brl(total) + '</p>' +
    (pessoas.length ? '<ul class="porpessoa">' + pessoas.map((x) => '<li><span>' + esc(x.p) + '</span><b>' + brl(x.v) + '</b></li>').join('') + '</ul>' : '') +
    (doMes.length ? '<p class="rotulo">Compras</p><div id="kLista">' + lista() + '</div>' : '<p class="vazio">Nenhuma compra neste mês.</p>') +
    '<button class="apagar" id="kFechar">Fechar</button>'
  );
  const ligar = () => {
    const b = $('kVerMais');
    if (b) b.onclick = () => { verTudo = !verTudo; $('kLista').innerHTML = lista(); ligar(); };
  };
  ligar();
  $('kFechar').onclick = fecharFolha;
}

/* ========= Tela: Contas (fixas e variáveis) ========= */
const verTodasContas = { fixa: false, variavel: false };

// quais: deixa somar só um grupo (ex.: só dívidas)
const ehDivida = (f) => f.tipo === 'divida';
function totaisFixas(a, m, quais = () => true) {
  let total = 0, pagas = 0, pago = 0, estimado = false, n = 0;
  for (const f of estado.fixas.filter(quais)) {
    const o = ocorrenciaFixa(f, a, m);
    if (!o || o.folha) continue; // dívida fora do período ou já descontada do salário
    n++;
    total += o.valor;
    if (o.estimado && o.valor) estimado = true;
    if (estado.faturasPagas.includes(o.id)) { pagas++; pago += o.valor; }
  }
  return { total, pagas, pago, estimado, n };
}

function desenharFixas() {
  const { a, m } = mesVisto;
  $('fMesNome').textContent = MESES[m] + ' ' + a;
  const t = totaisFixas(a, m);
  let h = '<div class="destaque"><small>Contas em ' + MESES[m] + '</small><b>' + brl(t.total) + '</b>' +
    (t.n ? '<small>' + brl(t.pago) + ' pagos · falta ' + brl(t.total - t.pago) +
      (t.estimado ? '<br>com valores aproximados' : '') + '</small>' : '') + '</div>';
  h += blocoContas('fixa', 'Contas fixas', 'Mesmo valor todo mês.<br>Ex.: aluguel, internet, academia.', '+ Conta fixa') +
    blocoContas('variavel', 'Contas variáveis', 'O valor muda todo mês.<br>Ex.: água, luz, gás.', '+ Conta variável') +
    blocoDividas();
  $('conteudoFixas').innerHTML = h;
}

let verTodasDividas = false;
// atalho em Contas e no Resumo para as dívidas que já saem do salário
function linhaNaFolha(a, m) {
  const l = dividasNaFolha().map(situacaoDivida).filter((x) => x.abertas.length);
  if (!l.length) return '';
  const mes = dividasNaFolha().map((f) => parcelaDivida(f, a, m)).filter(Boolean).reduce((t, o) => t + o.valor, 0);
  return linhaResumo('irdescontos', '', '', 'Já saem do salário', 'falta ' + brl(l.reduce((t, x) => t + x.falta, 0)) + ' no total<br>termina em ' + mesAno(l.map((x) => x.fim.data).sort().pop()), mes ? brl(mes) : '');
}
const irDescontos = () => { irPara('salario'); $('tituloDescontos').scrollIntoView({ block: 'start' }); };
function blocoDividas() {
  const { a, m } = mesVisto;
  const todas = estado.fixas.filter((f) => f.tipo === 'divida').map((f) => ({ f, s: situacaoDivida(f), o: parcelaDivida(f, a, m) }));
  const naFolha = todas.filter((x) => x.f.folha && x.s.abertas.length);
  const ativas = todas.filter((x) => !x.f.folha && x.s.abertas.length).sort((x, y) => (x.s.prox.data < y.s.prox.data ? -1 : 1));
  const quitadas = todas.filter((x) => !x.s.abertas.length);
  let h = '<h3 class="bloco-titulo" id="tituloDividas">Dívidas</h3>';
  if (!ativas.length && naFolha.length) h += '';
  else if (!ativas.length) h += '<p class="vazio-mini">' + (quitadas.length ? 'Tudo quitado.' : 'Empréstimos e o que você deve a alguém.<br>O app mostra quanto falta e quando termina.') + '</p>';
  else {
    const fim = ativas.map((x) => x.s.fim.data).sort().pop();
    h += '<p class="nota">Falta pagar <b>' + brl(ativas.reduce((s, x) => s + x.s.falta, 0)) + '</b> no total. Termina em ' + mesAno(fim) + '.</p>';
  }
  for (const { f, s, o } of verTodasDividas ? ativas : ativas.slice(0, LIMITE)) {
    const paga = o && ocPaga(o);
    h += '<div class="item"><div class="info tocavel" data-acao="fixa" data-arg="' + esc(f.id) + '"><div class="nome">' + esc(f.nome) + '</div><div class="sub">' +
      (o ? o.n + ' de ' + o.tot + ' · ' + dataBonita(o.data) : 'próxima: ' + dataBonita(s.prox.data)) +
      '<br>falta ' + brl(s.falta) + ', até ' + mesAno(s.fim.data) + '</div></div>' +
      (o ? valorTexto(o) : '') +
      (!o ? '' : paga
        ? '<button class="feito" data-acao="despagar" data-arg="' + esc(f.id) + '" aria-label="Paga. Tocar desfaz"><svg class="ic-p"><use href="#i-ok"/></svg></button>'
        : '<button class="pago" data-acao="pagar" data-arg="' + esc(f.id) + '">Paguei</button>') + '</div>';
  }
  if (ativas.length > LIMITE) h += '<button class="vermais" data-acao="verdividas">' + (verTodasDividas ? 'Ver menos' : 'Ver mais (' + (ativas.length - LIMITE) + ')') + '</button>';
  h += linhaNaFolha(a, m);
  h += '<button class="secundario largo" data-acao="novadivida">+ Dívida</button>';
  if (quitadas.length) {
    h += '<details><summary>Quitadas (' + quitadas.length + ')</summary>' + quitadas.map(({ f }) =>
      '<div class="item"><div class="info tocavel" data-acao="fixa" data-arg="' + esc(f.id) + '"><div class="nome">' + esc(f.nome) + '</div></div><svg class="ic-p"><use href="#i-ok"/></svg></div>').join('') + '</details>';
  }
  return h;
}

function blocoContas(tipo, titulo, vazio, botao) {
  const { a, m } = mesVisto;
  const lista = estado.fixas.filter((f) => (f.tipo || 'fixa') === tipo && ocorrenciaFixa(f, a, m)).sort((x, y) => x.dia - y.dia);
  let h = '<h3 class="bloco-titulo">' + titulo + '</h3>';
  if (!lista.length) h += '<p class="vazio-mini">' + vazio + '</p>';
  for (const f of verTodasContas[tipo] ? lista : lista.slice(0, LIMITE)) {
    const o = ocorrenciaFixa(f, a, m);
    const paga = estado.faturasPagas.includes(o.id);
    const nu = naoUtil(o.data);
    h += '<div class="item"><div class="info tocavel" data-acao="fixa" data-arg="' + esc(f.id) + '">' +
      '<div class="nome">' + esc(f.nome) + '</div>' +
      '<div class="sub">' + (f.cat ? esc(f.cat) + ' · ' : '') + dataBonita(o.data) +
      (nu && !paga ? '<br>cai no ' + nu + ', pode mudar de dia' : '') + '</div></div>' +
      valorTexto(o) +
      (paga
        ? '<button class="feito" data-acao="despagar" data-arg="' + esc(f.id) + '" aria-label="Paga. Tocar desfaz"><svg class="ic-p"><use href="#i-ok"/></svg></button>'
        : '<button class="pago" data-acao="pagar" data-arg="' + esc(f.id) + '">Paguei</button>') +
      '</div>';
  }
  if (lista.length > LIMITE) {
    h += '<button class="vermais" data-acao="vercontas" data-arg="' + tipo + '">' + (verTodasContas[tipo] ? 'Ver menos' : 'Ver mais (' + (lista.length - LIMITE) + ')') + '</button>';
  }
  return h + '<button class="secundario largo" data-acao="novafixa" data-arg="' + tipo + '">' + botao + '</button>';
}
$('conteudoFixas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const { acao, arg } = b.dataset;
  const f = estado.fixas.find((x) => x.id === arg);
  if (acao === 'fixa') (f.tipo === 'divida' ? editarDivida : editarFixa)(f);
  if (acao === 'novadivida') editarDivida(null);
  if (acao === 'irdescontos') irDescontos();
  if (acao === 'verdividas') { verTodasDividas = !verTodasDividas; desenharFixas(); }
  if (acao === 'novafixa') editarFixa(null, { tipo: arg });
  if (acao === 'vercontas') { verTodasContas[arg] = !verTodasContas[arg]; desenharFixas(); }
  if (acao === 'pagar' || acao === 'despagar') {
    const o = ocorrenciaFixa(f, mesVisto.a, mesVisto.m);
    if (acao === 'pagar') pagarItem(o, 'Marcada como paga');
    else { marcarPago(o, false); desenharFixas(); }
  }
});
$('fMesAnt').onclick = () => { mesVisto = mudarMes(mesVisto, -1); desenharFixas(); };
$('fMesProx').onclick = () => { mesVisto = mudarMes(mesVisto, 1); desenharFixas(); };

/* ========= Tela: Resumo do mês ========= */

function linhaResumo(acao, arg, cor, nome, sub, valor) {
  return '<button class="item clicavel" data-acao="' + acao + '" data-arg="' + esc(arg) + '">' +
    (cor ? '<span class="bolinha" style="background:' + cor + '"></span>' : '') +
    '<div class="info"><div class="nome">' + esc(nome) + '</div>' + (sub ? '<div class="sub">' + sub + '</div>' : '') + '</div>' +
    '<div class="val">' + valor + '</div></button>';
}

/* "Quanto sobra": o que entra menos o que sai (só a minha parte) */
/* INSS e imposto de renda de quem tem carteira assinada (CLT). São federais.
   ATUALIZAR TODO JANEIRO (o INSS muda por portaria). Fontes:
   gov.br/inss > tabela de contribuição mensal; gov.br/receitafederal > tabelas */
const IMPOSTOS = {
  ano: 2026,
  inss: [[1621, 0.075], [2902.84, 0.09], [4354.27, 0.12], [8475.55, 0.14]], // [até, alíquota], cada uma só na sua faixa
  ir: [[2428.80, 0, 0], [2826.65, 0.075, 182.16], [3751.05, 0.15, 394.16], [4664.68, 0.225, 675.49], [Infinity, 0.275, 908.73]], // [até, alíquota, a deduzir]
  simplificado: 607.20, dependente: 189.59,
  reducao: { zeraAte: 5000, max: 312.89, ate: 7350, fixo: 978.62, fator: 0.133145 }, // Lei 15.270/2025, sobre o bruto
};
const centavos = (v) => Math.round((v + 1e-9) * 100) / 100;
function calcularINSS(bruto) {
  let total = 0, de = 0;
  for (const [ate, aliq] of IMPOSTOS.inss) { if (bruto > de) total += (Math.min(bruto, ate) - de) * aliq; de = ate; }
  return centavos(total);
}
function calcularIR(bruto, inss, dependentes) {
  const base = bruto - Math.max(IMPOSTOS.simplificado, inss + dependentes * IMPOSTOS.dependente);
  const [, aliq, deduz] = IMPOSTOS.ir.find(([ate]) => base <= ate);
  const imposto = Math.max(0, base * aliq - deduz), r = IMPOSTOS.reducao;
  const reducao = bruto <= r.zeraAte ? r.max : bruto <= r.ate ? r.fixo - r.fator * bruto : 0;
  return Math.max(0, centavos(imposto - reducao));
}
// refaz só os que o app calculou; valor corrigido à mão fica como está
function recalcularImpostos(r) {
  const inss = r.descontos.find((x) => x.imposto === 'inss'), ir = r.descontos.find((x) => x.imposto === 'ir');
  if (r.modoSalario !== 'bruto' || !r.salario || !(inss || ir)) return false;
  if (inss && inss.auto) inss.valor = calcularINSS(r.salario);
  if (ir && ir.auto) ir.valor = calcularIR(r.salario, inss ? inss.valor : calcularINSS(r.salario), r.dependentes || 0);
  return !!((inss && inss.auto) || (ir && ir.auto));
}
const dividasNaFolha = () => estado.fixas.filter((f) => ehDivida(f) && f.folha);
function contaSalario(a, m) {
  const r = emVigor(estado.renda, chaveMes(a, m));
  const parcelas = dividasNaFolha().map((f) => parcelaDivida(f, a, m)).filter(Boolean);
  const descontos = [...r.descontos, ...parcelas].reduce((s, x) => s + x.valor, 0);
  return r.modoSalario === 'liquido'
    ? { bruto: r.salario ? r.salario + descontos : 0, descontos, liquido: r.salario }
    : { bruto: r.salario, descontos, liquido: Math.max(0, r.salario - descontos) };
}
function entradaDoMes(a, m) {
  const r = estado.renda;
  const ant = mudarMes({ a, m }, -1);
  const aulas = valorAulasNoMes(ant.a, ant.m); // aulas do mês passado caem neste
  const chave = chaveMes(a, m);
  const outras = r.entradas.filter((e) => e.data.startsWith(chave)).reduce((s, e) => s + e.valor, 0);
  const salario = contaSalario(a, m).liquido;
  return { salario, aulas, outras, total: salario + aulas + outras };
}
function sobraDoMes(a, m) {
  const chave = chaveMes(a, m);
  const ent = entradaDoMes(a, m);
  const fixas = totaisFixas(a, m).total;
  const dividas = totaisFixas(a, m, ehDivida).total; // já está dentro de fixas
  const avulsas = estado.contas.filter((c) => c.data.startsWith(chave)).reduce((s, c) => s + (c.valor || 0), 0);
  const minhas = comprasDoMes({ a, m }).filter((c) => c.quem === 'Eu').reduce((s, c) => s + c.valor, 0);
  const eco = (estado.economias.meses[chave] || []).reduce((s, v) => s + (v || 0), 0);
  return { ent, fixas, dividas, avulsas, minhas, eco, sobra: ent.total - fixas - avulsas - minhas - eco };
}
// primeiro mês com alguma anotação: antes dele o app não sabe de nada
function primeiroMes() {
  const e = estado, r = e.renda, k = Object.keys(r.passado || {}).sort()[0];
  // salário 0 até o mês k: ele foi cadastrado no mês seguinte
  const doSalario = k && !r.passado[k].salario ? [mudarMes({ a: +k.slice(0, 4), m: k.slice(5) - 1 }, 1)].map((x) => chaveMes(x.a, x.m)) : [];
  return [...e.compras, ...e.contas, ...r.entradas].map((x) => x.data.slice(0, 7))
    .concat([...e.fixas, ...r.turmas].map((x) => x.desde).filter(Boolean), doSalario, e.fixas.flatMap((f) => Object.keys(f.hist || {})), Object.keys(e.economias.meses).filter((k) => e.economias.meses[k].some(Boolean)))
    .sort()[0] || hoje().slice(0, 7);
}
// os meses do ano que já têm anotação (usado na tela "O ano" e na planilha do ano)
function mesesDoAno(a) {
  const de = primeiroMes(), agora = hoje().slice(0, 7), r = [];
  for (let m = 0; m < 12; m++) {
    const chave = chaveMes(a, m);
    if (chave < de || chave > agora) continue;
    const s = sobraDoMes(a, m);
    r.push({ m, agora: chave === agora, entrou: centavos(s.ent.total), gastou: centavos(s.ent.total - s.sobra - s.eco), guardou: centavos(s.eco), sobrou: centavos(s.sobra) });
  }
  return r;
}
// "O ano": o total e uma linha por mês, do mais novo para o mais antigo; tocar num mês abre ele no Resumo
function abrirAno(todos = false) {
  const { a } = mesVisto, meses = mesesDoAno(a).reverse();
  const soma = (k) => meses.reduce((t, x) => t + x[k], 0), total = centavos(soma('sobrou'));
  const partes = (x) => 'entrou ' + brl(x.entrou) + '<br>gastou ' + brl(x.gastou) + (x.guardou ? '<br>guardou ' + brl(x.guardou) : '');
  abrirFolha('<h2>O ano de ' + a + '</h2>' + (meses.length
    ? '<div class="destaque' + (total < 0 ? ' falta' : '') + '" style="margin:14px 0"><small>' + (total < 0 ? 'Faltou até agora' : 'Sobrou até agora') + '</small><b>' + brl(Math.abs(total)) + '</b><small>' +
      partes({ entrou: soma('entrou'), gastou: soma('gastou'), guardou: soma('guardou') }) + '</small></div>' +
      (todos ? meses : meses.slice(0, LIMITE)).map((x) => linhaResumo('mes', x.m, '', MESES[x.m][0].toUpperCase() + MESES[x.m].slice(1),
        (x.agora ? 'em andamento<br>' : '') + partes(x), (x.sobrou < 0 ? 'faltou ' : 'sobrou ') + brl(Math.abs(x.sobrou)))).join('') +
      (!todos && meses.length > LIMITE ? '<button class="vermais" id="anMais">Ver mais (' + (meses.length - LIMITE) + ')</button>' : '')
    : '<p class="vazio-mini">Nenhum mês anotado em ' + a + ' ainda.</p>') +
    '<button class="apagar" id="anFechar">Fechar</button>');
  for (const b of $('folhaConteudo').querySelectorAll('[data-acao="mes"]')) {
    b.onclick = () => { mesVisto = { a, m: Number(b.dataset.arg) }; fecharFolha(); desenharResumo(); window.scrollTo(0, 0); };
  }
  if ($('anMais')) $('anMais').onclick = () => abrirAno(true);
  $('anFechar').onclick = fecharFolha;
}
function abrirSobra(s, m) {
  const linha = (n, v, sinal) => '<li><span>' + n + '</span><b>' + sinal + ' ' + brl(v) + '</b></li>';
  abrirFolha(
    '<h2>A conta de ' + MESES[m] + '</h2>' +
    '<ul class="porpessoa">' +
    linha('Entra (salário já sem os descontos, aulas e outras)', s.ent.total, '+') +
    linha('Contas do mês', s.fixas - s.dividas, '−') +
    (s.dividas ? linha('Dívidas', s.dividas, '−') : '') +
    (s.avulsas ? linha('Contas avulsas', s.avulsas, '−') : '') +
    linha('Minhas compras (com parcelas)', s.minhas, '−') +
    (s.eco ? linha('Economias guardadas', s.eco, '−') : '') +
    '<li class="total' + (s.sobra < 0 ? ' falta' : '') + '"><span>' + (s.sobra >= 0 ? 'Sobra' : 'Falta') + '</span><b>' + brl(Math.abs(s.sobra)) + '</b></li>' +
    '</ul><p class="sub">Compras "A confirmar" e de outras pessoas não entram na conta.</p>' +
    '<button class="apagar" id="sFechar">Fechar</button>'
  );
  $('sFechar').onclick = fecharFolha;
}

function desenharResumo() {
  const { a, m } = mesVisto;
  $('rMesNome').textContent = MESES[m] + ' ' + a;

  const s = sobraDoMes(a, m);
  $('sobra').innerHTML = '<button class="destaque destaque-botao' + (s.sobra < 0 ? ' falta' : '') + '" id="btnSobra"><small>' +
    (s.sobra >= 0 ? 'Sobra em ' : 'Falta em ') + MESES[m] + '</small><b>' + brl(Math.abs(s.sobra)) + '</b><small>' +
    (s.ent.total ? 'toque para ver a conta' : 'coloque seu salário na aba Salário') + '</small></button><button class="secundario largo" id="btnAno" style="margin:0 0 14px">Ver o ano de ' + a + '</button>';
  const semDono = comprasDoMes(mesVisto).filter((c) => c.quem === 'A confirmar');
  if (semDono.length) {
    $('sobra').insertAdjacentHTML('beforeend', linhaResumo('confirmar', '', '', plural(semDono.length, 'compra', 'compras') + ' a confirmar',
      'ainda não ' + (semDono.length === 1 ? 'entrou' : 'entraram') + ' na conta<br>toque para dizer de quem', brl(semDono.reduce((t, c) => t + c.valor, 0))));
    $('sobra').querySelector('[data-acao="confirmar"]').onclick = () => abrirConfirmar(() =>
      [...new Set(comprasDoMes({ a, m }).map((c) => c.origem))].filter((c) => c.quem === 'A confirmar'));
  }
  $('btnSobra').onclick = () => abrirSobra(s, m);
  $('btnAno').onclick = () => abrirAno();
  // gráfico de rosca + cada cartão (inclui o débito) separado
  desenharCartoes();
  let h = '';

  // Contas: só o total; o detalhe fica na aba Contas
  const tf = totaisFixas(a, m, (f) => !ehDivida(f));
  h += '<h3 class="bloco-titulo">Contas</h3>' +
    linhaResumo('irfixas', '', '', 'Fixas e variáveis', tf.n ? tf.pagas + ' de ' + tf.n + ' pagas' : 'nenhuma ainda', brl(tf.total));
  // Assinaturas: já estão somadas nos cartões, aqui é só para ver quanto dão juntas
  const assin = comprasDoMes(mesVisto).filter((c) => c.assina);
  if (assin.length) h += '<h3 class="bloco-titulo">Assinaturas</h3>' + linhaResumo('assinaturas', '', '', plural(assin.length, 'assinatura', 'assinaturas'),
    'sua parte ' + brl(assin.filter((c) => c.quem === 'Eu').reduce((t, c) => t + c.valor, 0)) + '<br>já contadas nas compras', brl(assin.reduce((t, c) => t + c.valor, 0)));
  // Dívidas abertas: a parcela do mês e quanto ainda falta no total
  const abertas = estado.fixas.filter((f) => ehDivida(f) && !f.folha).map(situacaoDivida).filter((x) => x.abertas.length);
  const daFolha = linhaNaFolha(a, m);
  if (abertas.length || daFolha) h += '<h3 class="bloco-titulo">Dívidas</h3>';
  if (abertas.length) {
    const td = totaisFixas(a, m, ehDivida);
    h += linhaResumo('irdividas', '', '', td.n ? (td.n === 1 ? 'Parcela do mês' : 'Parcelas do mês') : 'Nenhuma parcela a pagar no mês',
      'falta ' + brl(abertas.reduce((t, x) => t + x.falta, 0)) + ' no total<br>termina em ' + mesAno(abertas.map((x) => x.fim.data).sort().pop()), td.n ? brl(td.total) : '');
  }
  h += daFolha;

  // Economias do mês (até 2 divisões)
  const eco = estado.economias;
  const vals = eco.meses[chaveMes(a, m)] || [0, 0];
  h += '<h3 class="bloco-titulo">Economias do mês</h3>';
  eco.nomes.forEach((n, i) => { h += linhaResumo('eco', i, '', n, 'toque para mudar', brl(vals[i] || 0)); });
  if (eco.nomes.length < 2) h += '<button class="secundario largo" data-acao="novaeco">+ Divisão</button>';

  // parcelas já marcadas para os próximos meses
  const proximos = [1, 2, 3].map((n) => {
    const mm = mudarMes(mesVisto, n);
    const l = comprasDoMes(mm).filter((c) => c.futura);
    return { n, mm, total: l.reduce((x, c) => x + c.valor, 0), meu: l.filter((c) => c.quem === 'Eu').reduce((x, c) => x + c.valor, 0) };
  }).filter((x) => x.total > 0);
  if (proximos.length) {
    h += '<h3 class="bloco-titulo">Parcelas que vêm por aí</h3>';
    for (const p of proximos) {
      const nomeMes = MESES[p.mm.m][0].toUpperCase() + MESES[p.mm.m].slice(1);
      h += linhaResumo('mes', p.n, '', nomeMes, 'sua parte ' + brl(p.meu), brl(p.total));
    }
  }

  h += '<h3 class="bloco-titulo">Guardar ou mostrar</h3><button class="secundario largo" data-acao="planilha">Planilha do mês</button><button class="secundario largo" data-acao="planilhaano">Planilha do ano</button>';
  $('conteudoResumo').innerHTML = h;
}

const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);

$('conteudoResumo').addEventListener('click', (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const { acao, arg } = b.dataset;
  if (acao === 'irfixas') irPara('fixas');
  if (acao === 'assinaturas') abrirAssinaturas();
  if (acao === 'irdescontos') irDescontos();
  if (acao === 'planilha') abrirPlanilha(false); // planilha.js
  if (acao === 'planilhaano') abrirPlanilha(true);
  if (acao === 'irdividas') { irPara('fixas'); $('tituloDividas').scrollIntoView({ block: 'start' }); }
  if (acao === 'mes') { mesVisto = mudarMes(mesVisto, Number(arg)); desenharResumo(); window.scrollTo(0, 0); }
  if (acao === 'eco') editarEconomia(Number(arg));
  if (acao === 'novaeco') { estado.economias.nomes.push('Nova divisão'); salvar(); editarEconomia(1); }
});
$('rMesAnt').onclick = () => { mesVisto = mudarMes(mesVisto, -1); desenharResumo(); };
$('rMesProx').onclick = () => { mesVisto = mudarMes(mesVisto, 1); desenharResumo(); };

// r = rascunho: guarda o que já foi digitado quando vou editar as categorias e volto
function editarFixa(f, r = {}) {
  const nova = !f;
  const chave = chaveMes(mesVisto.a, mesVisto.m);
  const de = (k, padrao) => (r[k] !== undefined ? r[k] : padrao);
  let tipo = de('tipo', (f && f.tipo) || 'fixa');
  let cat = de('cat', (f && f.cat) || null), avisou = false;
  const valorAtual = () => {
    if (!f) return '';
    const v = valorNoMes(f, mesVisto.a, mesVisto.m);
    return v.estimado ? '' : valorParaCampo(v.valor);
  };
  abrirFolha(
    '<h2>' + (nova ? 'Nova conta' : 'Conta') + '</h2>' +
    '<div class="chips grade2" id="xTipo"></div><p class="nota" id="xDica" style="margin-top:8px"></p>' +
    '<label class="rotulo" for="xNome">Nome</label><input id="xNome" class="campo" placeholder="Nome da conta" value="' + esc(de('nome', f ? f.nome : '')) + '">' +
    '<label class="rotulo" for="xValor" id="xRotValor"></label><input id="xValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + esc(de('valor', valorAtual())) + '">' +
    '<label class="rotulo" for="xDia">Vence todo dia</label><input id="xDia" class="campo curto" type="number" inputmode="numeric" min="1" max="31" value="' + esc(de('dia', f ? f.dia : '')) + '">' +
    '<p class="rotulo rotulo-acao">Categoria (opcional) <button type="button" class="link" id="xEditCat">Editar</button></p><div class="chips grade2" id="xCat"></div>' +
    (f ? '<p class="nota" id="xVale"></p>' : '') + '<p class="erro" id="xErro"></p>' +
    '<div class="acoes"><button class="secundario" id="xCancelar">Cancelar</button><button class="principal" id="xSalvar">Salvar</button></div>' +
    (nova ? '' : '<button class="principal perigo" id="xApagar">Apagar conta</button>')
  );
  const textos = () => {
    const v = tipo === 'variavel';
    $('xDica').textContent = v ? 'O valor muda todo mês. Ex.: água, luz.' : 'Mesmo valor todo mês. Ex.: aluguel, internet.';
    if (f) $('xVale').textContent = v ? '' : valeDesde(f);
    $('xRotValor').textContent = v ? 'Valor de ' + MESES[mesVisto.m] + ' (se já souber)' : 'Valor (opcional)';
  };
  montarChips($('xTipo'), [{ id: 'fixa', nome: 'Fixa' }, { id: 'variavel', nome: 'Variável' }], tipo, (id) => { tipo = id; textos(); });
  montarChipsCat($('xCat'), cat, (n) => (cat = n), estado.catContas);
  textos();
  $('xEditCat').onclick = () => {
    const rasc = { tipo, cat, nome: $('xNome').value, valor: $('xValor').value, dia: $('xDia').value };
    editarLista({
      titulo: 'Categorias das contas',
      fixos: 'Toque num nome para mudar.',
      lista: () => estado.catContas,
      proibidos: [],
      itens: () => estado.fixas,
      usa: (c, n) => c.cat === n,
      destino: '"sem categoria"',
      aoRenomear: (a, n) => { estado.fixas.forEach((c) => { if (c.cat === a) c.cat = n; }); if (rasc.cat === a) rasc.cat = n; },
      aoApagar: (n) => { estado.fixas.forEach((c) => { if (c.cat === n) c.cat = null; }); if (rasc.cat === n) rasc.cat = null; },
      depois: () => editarFixa(f, rasc),
    });
  };
  $('xCancelar').onclick = fecharFolha;
  $('xSalvar').onclick = () => {
    const nome = $('xNome').value.trim();
    const dia = parseInt($('xDia').value, 10);
    const lido = lerValor($('xValor').value);
    const valor = lido > 0 ? lido : 0;
    if (!nome) { $('xErro').textContent = 'Falta o nome.'; return; }
    if (!(dia >= 1 && dia <= 31)) { $('xErro').textContent = 'Escolha um dia de 1 a 31.'; return; }
    const jaTem = nova && !avisou && estado.compras.find((x) => x.assina && !(x.fim && x.fim < chave) && mesmoNome(x.nome, nome));
    if (jaTem) { avisou = true; $('xErro').textContent = '"' + jaTem.nome + '" já é assinatura no Lançar. Aqui também, conta duas vezes. Para salvar mesmo assim, toque de novo.'; return; }
    const h = new Date();
    const c = nova ? { id: novoId(), valor: 0, desde: chave } : f; // começa no mês que está na tela
    const trocou = !nova && (f.tipo || 'fixa') !== tipo;
    if (trocou) { // fixa <-> variável: os meses antes ficam com o valor que tinham
      const antes = {};
      for (let n = mesNum(f.desde || chave); n < mesNum(chave); n++) {
        const v = valorNoMes(f, Math.floor(n / 12), n % 12).valor;
        if (v) antes[chaveMes(Math.floor(n / 12), n % 12)] = v;
      }
      c.valores = antes;
      delete c.passado;
    }
    if (!nova && f.dia !== dia) { // o id do pagamento leva a data: acompanha o dia novo
      const ini = 'fixa|' + f.id + '|';
      estado.faturasPagas = estado.faturasPagas.map((x) => {
        if (!x.startsWith(ini)) return x;
        const [a, m] = x.slice(ini.length).split('-').map(Number);
        return ini + iso(dataNoMes(a, m - 1, dia));
      });
    }
    Object.assign(c, { nome, dia, cat, tipo });
    if (tipo === 'variavel') { // guarda só o valor deste mês
      c.valores = Object.assign({}, c.valores);
      if (valor) c.valores[chave] = valor; else delete c.valores[chave];
    } else if (!trocou && (c.valores || {})[chave] != null) c.valores[chave] = valor; // mês de quando ainda era variável
    else mudarDesde(c, chave, { valor }, ['valor'], trocou || c.desde >= chave);
    if (nova) {
      estado.fixas.push(c);
      // o que já passou no dia de criar conta como pago
      for (let n = mesNum(chave); n <= mesNum(chaveMes(h.getFullYear(), h.getMonth())); n++) {
        const o = ocorrenciaFixa(c, Math.floor(n / 12), n % 12);
        if (diasAte(o.data) < 0) estado.faturasPagas.push(o.id);
      }
    }
    salvar();
    fecharFolha();
    desenhar();
    toast('Conta salva');
  };
  if (!nova) {
    $('xApagar').onclick = async () => {
      if (!(await confirmar('Apagar a conta "' + f.nome + '"? Isso não pode ser desfeito.'))) return;
      estado.fixas = estado.fixas.filter((x) => x.id !== f.id);
      salvar();
      fecharFolha();
      desenhar();
      toast('Conta apagada');
    };
  }
}
function editarDivida(f, ini = {}) {
  const nova = !f;
  const s = f ? situacaoDivida(f) : null;
  const fechar = (msg) => { salvar(); fecharFolha(); desenhar(); toast(msg); };
  const apagar = async () => {
    if (!(await confirmar('Apagar a dívida "' + f.nome + '"? Isso não pode ser desfeito.'))) return;
    estado.fixas = estado.fixas.filter((x) => x.id !== f.id);
    fechar('Dívida apagada');
  };
  if (f && !s.abertas.length) { // quitada
    abrirFolha('<h2>' + esc(f.nome) + '</h2><p class="sub">Quitada.</p>' +
      (f.quitada ? '<button class="secundario largo" id="dReabrir">Voltar para as dívidas abertas</button>' : '') +
      '<button class="principal perigo" id="dApagar">Apagar dívida</button><button class="apagar" id="dFechar">Fechar</button>');
    if (f.quitada) $('dReabrir').onclick = () => { delete f.quitada; fechar('Dívida reaberta'); };
    $('dApagar').onclick = apagar;
    $('dFechar').onclick = fecharFolha;
    return;
  }
  let modo = (f && f.modo) || 'parcelas';
  const p = s && s.prox;
  const campo = (id, rot, v) => '<label class="rotulo" for="' + id + '">' + rot + '</label><input id="' + id + '" class="campo" inputmode="decimal" placeholder="0,00" value="' + v + '">';
  const juros0 = (f && f.juros) || 0;
  // com juros, o que falta hoje é o saldo (sem os juros que ainda vão correr)
  const saldo0 = s ? s.abertas.reduce((t, o, k) => t + o.valor / Math.pow(1 + juros0 / 100, k + 1), 0) : 0;
  const num = (id, v) => '<input id="' + id + '" class="campo curto" type="number" inputmode="numeric" min="1" max="600" value="' + v + '">';
  abrirFolha(
    '<h2>' + (nova ? 'Nova dívida' : 'Dívida') + '</h2>' +
    '<div class="chips grade2" id="dModo"></div><p class="nota" id="dDica" style="margin-top:8px"></p>' +
    '<label class="rotulo" for="dNome">Nome</label><input id="dNome" class="campo" placeholder="Nome da dívida" value="' + esc(f ? f.nome : ini.nome || '') + '">' +
    '<div id="dParc">' + campo('dValor', 'Valor da parcela', p ? valorParaCampo(f.valor) : ini.valor || '') +
      '<p class="rotulo">Próxima parcela a pagar</p><div class="linha">' + num('dN', p ? p.n : 1) + '<span>de</span>' + num('dTot', p ? p.tot - (f.adiantadas || []).length : '') + '</div></div>' +
    '<div id="dPlano">' + campo('dDeve', 'Quanto você deve hoje', p ? valorParaCampo(saldo0) : '') + '</div>' +
    '<label class="rotulo" for="dJuros">Juros por mês, em % (se tiver)</label><input id="dJuros" class="campo" inputmode="decimal" data-livre placeholder="ex.: 2,5" value="' + (juros0 ? String(juros0).replace('.', ',') : '') + '">' +
    '<div id="dPlano2">' + campo('dMes', 'Quanto dá para pagar por mês', p ? valorParaCampo(f.valor) : '') +
      '<p class="rotulo">ou em quantas vezes</p><div class="linha">' + num('dVezes', '') + '<span>vezes</span></div></div>' +
    '<label class="rotulo" for="dData">Próximo pagamento</label><input id="dData" class="campo" type="date" value="' + (p ? p.data : hoje()) + '">' +
    '<div id="dFolhaArea"><label class="caixa-sel"><input type="checkbox" id="dFolha"' + ((f ? f.folha : ini.folha) ? ' checked' : '') + '> <span>Já vem descontada do salário</span></label><p class="nota">Se marcar, ela fica na aba Salário, em Descontos.</p></div>' +
    '<p class="nota" id="dConta"></p><p class="erro" id="dErro"></p>' +
    '<div class="acoes"><button class="secundario" id="dCancelar">Cancelar</button><button class="principal" id="dSalvar">Salvar</button></div>' +
    (nova ? '' : '<button class="secundario largo" id="dAdiantar">Quanto economizo adiantando?</button><button class="secundario largo" id="dQuitei">Quitei tudo</button><button class="principal perigo" id="dApagar">Apagar dívida</button>')
  );
  let base = 'dMes'; // qual dos dois a pessoa preencheu por último; o app calcula o outro
  // lê o formulário: devolve o plano ou { erro }
  const ler = () => {
    const data = $('dData').value, juros = lerJuros($('dJuros').value);
    if (Number.isNaN(juros)) return { erro: 'Confira os juros. É a porcentagem por mês, ex.: 2,5.' };
    if (modo === 'plano') {
      const deve = lerValor($('dDeve').value), vezes = parseInt($('dVezes').value, 10);
      if (!(deve > 0)) return { erro: 'Falta dizer quanto você deve.' };
      if (base === 'dVezes' && !(vezes >= 1 && vezes <= 600)) return { erro: 'Falta dizer em quantas vezes.' };
      const mes = base === 'dVezes' ? parcelaPara(deve, juros, vezes) : lerValor($('dMes').value);
      if (!(mes > 0)) return { erro: 'Falta dizer quanto dá para pagar por mês.' };
      const pl = montarPlano(deve, juros, mes);
      if (pl.erro) return pl;
      if (!data) return { erro: 'Falta a data do próximo pagamento.' };
      return { valor: pl.valor, parcIni: 1, parcTot: pl.n, ultima: pl.ultima, data, juros, deve, mes };
    }
    const valor = lerValor($('dValor').value), n = parseInt($('dN').value, 10), tot = parseInt($('dTot').value, 10);
    if (!(valor > 0)) return { erro: 'Falta o valor da parcela.' };
    if (!(n >= 1 && tot >= n && tot <= 600)) return { erro: 'Confira as parcelas. Ex.: 3 de 12.' };
    if (!data) return { erro: 'Falta a data do próximo pagamento.' };
    return { valor, parcIni: n, parcTot: tot, ultima: null, data, juros };
  };
  const mostrar = () => {
    const plano = modo === 'plano';
    $('dParc').hidden = plano; $('dPlano').hidden = $('dPlano2').hidden = !plano; $('dFolhaArea').hidden = plano;
    $('dDica').textContent = plano ? 'Diga quanto deve e preencha o valor por mês ou o número de vezes. O app calcula o resto.' : 'Empréstimo ou acordo que já tem parcelas.';
    const r = ler();
    $('dErro').textContent = r.erro && r.erro.startsWith('Só de juros') ? r.erro : '';
    if (plano) { // preenche o campo que a pessoa não digitou
      if (base === 'dMes') $('dVezes').value = r.erro ? '' : r.parcTot;
      else $('dMes').value = r.erro ? '' : valorParaCampo(r.mes);
    }
    if (r.erro) { $('dConta').textContent = ''; return; }
    const n = r.parcTot - r.parcIni + 1, ult = r.ultima || r.valor, total = r.valor * (n - 1) + ult;
    const d0 = deIso(r.data), fim = iso(new Date(d0.getFullYear(), d0.getMonth() + n - 1, 1));
    $('dConta').innerHTML = (n === 1 ? '1 pagamento de ' + brl(ult) : n + ' pagamentos de ' + brl(r.valor) + (ult !== r.valor ? ' (o último de ' + brl(ult) + ')' : '')) +
      '.<br>Total de ' + brl(total) + (plano && r.juros ? ', sendo <b>' + brl(total - r.deve) + ' de juros</b>' : '') + '. Termina em ' + mesAno(fim) + '.' +
      (r.juros ? '<br>' + String(r.juros).replace('.', ',') + '% ao mês dá ' + ((Math.pow(1 + r.juros / 100, 12) - 1) * 100).toFixed(1).replace('.', ',') + '% ao ano.' : '');
  };  montarChips($('dModo'), [{ id: 'parcelas', nome: 'Já tem parcelas' }, { id: 'plano', nome: 'Quero programar' }], modo, (id) => { modo = id; mostrar(); });
  const ids = ['dValor', 'dN', 'dTot', 'dDeve', 'dJuros', 'dMes', 'dVezes', 'dData'];
  for (const id of ids) $(id).oninput = () => { if (id === 'dMes' || id === 'dVezes') base = id; mostrar(); };
  mostrar();
  const foto = () => modo + ids.map((id) => $(id).value).join('|');
  const antes = foto();
  $('dCancelar').onclick = fecharFolha;
  $('dSalvar').onclick = () => {
    const nome = $('dNome').value.trim(), r = ler();
    if (!nome) { $('dErro').textContent = 'Falta o nome.'; return; }
    if (r.erro) { $('dErro').textContent = r.erro; return; }
    const c = nova ? { id: novoId(), tipo: 'divida' } : f;
    if (nova || foto() !== antes) { // plano novo: guarda o que já foi pago e recomeça da próxima parcela
      const desde = r.data.slice(0, 7), hist = {};
      if (!nova) for (const o of parcelasDaDivida(f)) if (ocPaga(o) && o.chave < desde) hist[o.chave] = { data: o.data, valor: o.valor, n: o.n, tot: o.tot };
      Object.assign(c, { modo, valor: r.valor, parcIni: r.parcIni, parcTot: r.parcTot, ultima: r.ultima, juros: r.juros, adiantadas: [], desde, dia: deIso(r.data).getDate(), hist });
    }
    c.nome = nome;
    c.folha = modo === 'parcelas' && $('dFolha').checked;
    if (nova) estado.fixas.push(c);
    fechar(c.folha ? 'Salva em Salário, nos descontos' : 'Dívida salva');
  };
  if (!nova) {
    $('dAdiantar').onclick = () => simularTela(f);
    $('dQuitei').onclick = async () => {
      if (!(await confirmar('Marcar "' + f.nome + '" como quitada? As próximas parcelas somem.', 'Quitei'))) return;
      f.quitada = hoje();
      pedirSom('pago');
      fechar('Dívida quitada');
    };
    $('dApagar').onclick = apagar;
  }
}

/* "Quanto economizo adiantando?": tira os juros das últimas parcelas (as que dão mais desconto) */
function simularTela(f, q = 1) {
  const abertas = situacaoDivida(f).abertas;
  if (!f.juros) {
    abrirFolha('<h2>Adiantar parcelas</h2><p class="confirma-texto">Para calcular, preciso saber os juros por mês desta dívida. Costuma estar no contrato ou no app do banco, como "taxa ao mês" ou "a.m.".</p>' +
      '<button class="principal" id="sJuros">Colocar os juros</button><button class="apagar" id="sFechar">Fechar</button>');
    $('sJuros').onclick = () => { editarDivida(f); $('dJuros').focus(); };
    $('sFechar').onclick = fecharFolha;
    return;
  }
  const max = abertas.length;
  abrirFolha('<h2>Adiantar parcelas</h2><p class="sub">' + esc(f.nome) + '</p>' +
    '<label class="rotulo" for="sQtd">Quantas parcelas pagar agora?</label><div class="linha"><input id="sQtd" class="campo curto" type="number" inputmode="numeric" min="1" max="' + max + '" value="' + q + '"><span>de ' + max + '</span>' +
    '<button class="secundario" id="sTudo">Todas</button></div><p class="erro" id="sErro"></p>' +
    '<div class="destaque"><small>Você economiza cerca de</small><b id="sEco"></b><small id="sDet"></small></div>' +
    '<div class="tabela-caixa"><table class="tabela"><thead><tr><th>Parcela</th><th>Valor</th><th>Pagando hoje</th><th>Juros que caem</th></tr></thead><tbody id="sLinhas"></tbody></table></div>' +
    '<p class="nota">Valores em reais. Começa pelas últimas, que têm mais juros para cair. É aproximado: o valor certo quem dá é o banco.</p>' +
    '<button class="principal" id="sFiz">Já adiantei</button><button class="apagar" id="sFechar">Fechar</button>');
  const mostrar = () => {
    const r = simularAdianto(f, abertas, q);
    [...$('sLinhas').children].forEach((tr, k) => tr.classList.toggle('vai', k < q));
        $('sEco').textContent = brl(r.economia);
    $('sDet').innerHTML = 'Paga ' + brl(r.hojePaga) + ' hoje em vez de ' + brl(r.cheio) + '<br>' +
      (q === max ? 'A dívida acaba agora' : 'A dívida termina em ' + mesAno(abertas[max - q - 1].data) + ', não em ' + mesAno(abertas[max - 1].data));
  };
  const din = (v) => v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  $('sLinhas').innerHTML = [...abertas].reverse().map((o) => {
    const h = valorHoje(o, f.juros);
    return '<tr><td>' + o.n + 'ª <small>' + o.data.slice(5, 7) + '/' + o.data.slice(2, 4) + '</small></td><td>' + din(o.valor) + '</td><td>' + din(h) + '</td><td class="cai">' + din(o.valor - h) + '</td></tr>';
  }).join('');
  $('sQtd').oninput = () => {
    const v = parseInt($('sQtd').value, 10);
    const ok = v >= 1 && v <= max;
    $('sErro').textContent = ok || !$('sQtd').value ? '' : 'Escolha de 1 a ' + max + '.';
    $('sFiz').disabled = !ok;
    if (ok) { q = v; mostrar(); }
  };
  $('sTudo').onclick = () => { $('sQtd').value = max; $('sQtd').oninput(); };
  $('sFechar').onclick = fecharFolha;
  $('sFiz').onclick = () => registrarAdianto(f, abertas, q);
  mostrar();
}
function registrarAdianto(f, abertas, q) {
  const r = simularAdianto(f, abertas, q);
  abrirFolha('<h2>Já adiantei</h2><p class="sub">' + q + (q === 1 ? ' parcela' : ' parcelas') + ' de ' + esc(f.nome) + '</p>' +
    '<label class="rotulo" for="gValor">Quanto você pagou</label><input id="gValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + valorParaCampo(r.hojePaga) + '">' +
    '<p class="erro" id="gErro"></p><div class="acoes"><button class="secundario" id="gVoltar">Voltar</button><button class="principal" id="gSalvar">Salvar</button></div>');
  $('gVoltar').onclick = () => simularTela(f, q);
  $('gSalvar').onclick = () => {
    const v = lerValor($('gValor').value);
    if (!(v > 0)) { $('gErro').textContent = 'Falta o valor.'; return; }
    const antes = f.adiantadas || [];
    // o pagamento entra como conta avulsa já paga, para contar no mês
    const conta = { id: novoId(), nome: 'Adiantei: ' + f.nome, valor: v, data: hoje(), pago: true };
    f.adiantadas = [...antes, ...r.lista.map((o) => o.chave)];
    estado.contas.push(conta);
    salvar(); fecharFolha(); desenhar();
    toast('Economizou ' + brl(Math.max(0, r.cheio - v)), () => {
      f.adiantadas = antes;
      estado.contas = estado.contas.filter((c) => c.id !== conta.id);
      salvar(); desenhar();
    });
  };
}

function editarEconomia(i) {
  const eco = estado.economias;
  const chave = chaveMes(mesVisto.a, mesVisto.m);
  const vals = eco.meses[chave] || [0, 0];
  abrirFolha(
    '<h2>Economia</h2><p class="sub">' + MESES[mesVisto.m] + ' ' + mesVisto.a + '</p>' +
    '<label class="rotulo" for="yNome">Nome da divisão</label><input id="yNome" class="campo" value="' + esc(eco.nomes[i]) + '">' +
    '<label class="rotulo" for="yValor">Quanto guardei neste mês</label><input id="yValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + valorParaCampo(vals[i] || 0) + '">' +
    '<p class="erro" id="yErro"></p>' +
    '<div class="acoes"><button class="secundario" id="yCancelar">Cancelar</button><button class="principal" id="ySalvar">Salvar</button></div>' +
    (i === 1 ? '<button class="principal perigo" id="yRemover">Remover esta divisão</button>' : '')
  );
  $('yCancelar').onclick = () => { fecharFolha(); desenhar(); };
  $('ySalvar').onclick = () => {
    const nome = $('yNome').value.trim();
    const t = $('yValor').value.trim();
    const valor = t ? lerValor(t) : 0;
    if (!nome) { $('yErro').textContent = 'Falta o nome.'; return; }
    if (!(valor >= 0)) { $('yErro').textContent = 'Valor não entendido.'; return; }
    eco.nomes[i] = nome;
    const novo = [...vals];
    novo[i] = valor;
    eco.meses[chave] = novo;
    salvar();
    fecharFolha();
    desenhar();
    toast('Economia salva');
  };
  if (i === 1) {
    $('yRemover').onclick = async () => {
      if (!(await confirmar('Remover a divisão "' + eco.nomes[1] + '"? Os valores guardados nela serão apagados.', 'Remover'))) return;
      eco.nomes.length = 1;
      for (const k in eco.meses) eco.meses[k][1] = 0;
      salvar();
      fecharFolha();
      desenhar();
      toast('Divisão removida');
    };
  }
}

/* ========= Tela: Salário (o que entra no mês) ========= */
let verTodasEntradas = false;
let verTodasTurmas = false;
const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const ORDEM_SEMANA = [1, 2, 3, 4, 5, 6, 0]; // começa na segunda

// quantas vezes um dia da semana aparece no mês (ex.: 5 sextas)
function vezesNoMes(a, m, dow) {
  let n = 0;
  const ult = new Date(a, m + 1, 0).getDate();
  for (let d = 1; d <= ult; d++) if (new Date(a, m, d).getDay() === dow) n++;
  return n;
}
const aulasPorSemana = (dias) => Object.values(dias).reduce((s, n) => s + n, 0);
// aulas do mês de uma turma, contadas pelos dias da semana
function aulasNoMes(dias, a, m) {
  let t = 0;
  for (const [dow, n] of Object.entries(dias)) t += vezesNoMes(a, m, Number(dow)) * n;
  return t;
}
const jaExiste = (t, chave) => !t.desde || chave >= t.desde; // antes do mês em que foi criada, a turma não conta
const valorAulasNoMes = (a, m) => estado.renda.turmas.filter((t) => jaExiste(t, chaveMes(a, m))).map((t) => emVigor(t, chaveMes(a, m))).reduce((s, t) => s + aulasNoMes(t.dias, a, m) * t.valor, 0);
const turmasDa = (escola) => estado.renda.turmas.filter((t) => t.escola === escola); // undefined = sem escola
const turmasVistas = (escola) => turmasDa(escola).filter((t) => jaExiste(t, chaveVista())); // só as que valem no mês da tela
// quantas aulas e quanto dá um grupo de turmas no mês
function somaTurmas(turmas, a, m) {
  let n = 0, valor = 0;
  for (const t of turmas) {
    const v = emVigor(t, chaveMes(a, m)), q = aulasNoMes(v.dias, a, m);
    n += q; valor += q * v.valor;
  }
  return { n, valor };
}
function linhaTurma(t) {
  const { a, m } = mesVisto, v = emVigor(t, chaveMes(a, m)), n = aulasNoMes(v.dias, a, m);
  const dias = ORDEM_SEMANA.filter((d) => v.dias[d]).map((d) => DIAS_CURTOS[d]).join(', ');
  return linhaResumo('turma', t.id, '', t.nome,
    (dias || 'sem dias') + '<br>' + plural(n, 'aula', 'aulas') + ' × ' + brl(v.valor), brl(n * v.valor));
}
function linhaEscola(x) {
  const turmas = turmasVistas(x.id), s = somaTurmas(turmas, mesVisto.a, mesVisto.m);
  return linhaResumo('escola', x.id, '', x.nome,
    turmas.length ? plural(turmas.length, 'turma', 'turmas') + ' · ' + plural(s.n, 'aula', 'aulas') : turmasDa(x.id).length ? 'nenhuma turma neste mês' : 'nenhuma turma ainda', brl(s.valor));
}
let verTodosDescontos = false;
function desenharSalario() {
  const { a, m } = mesVisto;
  const r = estado.renda, rv = rendaVista(); // rv = salário e descontos que valem neste mês
  $('sMesNome').textContent = MESES[m] + ' ' + a;
  const chave = chaveMes(a, m);
  const ant = mudarMes(mesVisto, -1);
  const prox = mudarMes(mesVisto, 1);
  const recebeAulas = valorAulasNoMes(ant.a, ant.m);        // aulas do mês passado caem neste mês
  const entradas = r.entradas.filter((e) => e.data.startsWith(chave))
    .sort((x, y) => (x.data < y.data ? -1 : 1));
  const outras = entradas.reduce((s, e) => s + e.valor, 0);
  const sal = contaSalario(a, m);
  const total = sal.liquido + recebeAulas + outras;
  const dia5 = quintoDiaUtil(a, m);

  let h = '<div class="destaque"><small>Entra em ' + MESES[m] + '</small><b>' + brl(total) + '</b></div>';

  h += '<h3 class="bloco-titulo">Salário</h3>' +
    linhaResumo('salario', '', '', rv.salario ? 'Cai na conta' : 'Salário', '5º dia útil · ' + dataBonita(dia5) +
      (rv.salario && sal.descontos ? '<br>bruto ' + brl(sal.bruto) + ' − descontos ' + brl(sal.descontos) : ''), rv.salario ? brl(sal.liquido) : 'definir');

  // descontos fixos + dívidas que já saem do salário
  const naFolha = dividasNaFolha().map((f) => ({ f, s: situacaoDivida(f), o: parcelaDivida(f, a, m) })).filter((x) => x.o || x.s.abertas.length);
  const linhas = [
    ...rv.descontos.map((x) => linhaResumo('desconto', x.id, '', x.nome, x.auto ? (x.valor ? 'calculado, tabela de ' + IMPOSTOS.ano : 'isento, tabela de ' + IMPOSTOS.ano) : esc(x.cat || ''), '− ' + brl(x.valor))),
    ...naFolha.map(({ f, s, o }) => linhaResumo('dividafolha', f.id, '', f.nome,
      (o ? 'parcela ' + o.n + ' de ' + o.tot : 'próxima: ' + dataBonita(s.prox.data)) + (s.abertas.length ? '<br>falta ' + brl(s.falta) + ', até ' + mesAno(s.fim.data) : ''), o ? '− ' + brl(o.valor) : '')),
  ];
  h += '<h3 class="bloco-titulo" id="tituloDescontos">Descontos do salário</h3>';
  if (!linhas.length) h += '<p class="vazio-mini">Nenhum desconto ainda.<br>Ex.: INSS, plano de saúde, empréstimo.</p>';
  h += (verTodosDescontos ? linhas : linhas.slice(0, LIMITE)).join('');
  if (linhas.length > LIMITE) h += '<button class="vermais" data-acao="verdescontos">' + (verTodosDescontos ? 'Ver menos' : 'Ver mais (' + (linhas.length - LIMITE) + ')') + '</button>';
  h += '<button class="secundario largo" data-acao="novodesconto">+ Desconto</button>';
  if (!rv.descontos.some((x) => x.imposto)) h += '<button class="secundario largo" data-acao="impostos">Calcular INSS e imposto de renda</button>';

  // cada escola numa linha (tocar mostra as turmas) e, depois, as aulas sem escola
  h += '<h3 class="bloco-titulo">Escolas e aulas</h3>';
  const aulas = [...r.escolas.map(linhaEscola), ...turmasVistas(undefined).map(linhaTurma)];
  if (!aulas.length) h += '<p class="vazio-mini">Nenhuma aula ainda.</p>';
  h += (verTodasTurmas ? aulas : aulas.slice(0, LIMITE)).join('');
  if (aulas.length > LIMITE) {
    h += '<button class="vermais" data-acao="verturmas">' + (verTodasTurmas ? 'Ver menos' : 'Ver mais (' + (aulas.length - LIMITE) + ')') + '</button>';
  }
  h += '<button class="secundario largo" data-acao="novaescola">+ Escola</button>' +
    '<button class="secundario largo" data-acao="novaturma">+ Aula sem escola</button>';
  if (r.turmas.length) {
    h += '<p class="nota">Aulas de ' + MESES[m] + ': ' + brl(valorAulasNoMes(a, m)) + ', recebe em ' + MESES[prox.m] + '.' +
      '<br>Neste mês entram as de ' + MESES[ant.m] + ': ' + brl(recebeAulas) + '.</p>';
  }
  h += '<h3 class="bloco-titulo">Outras entradas</h3>';
  if (!entradas.length) h += '<p class="vazio-mini">Nenhuma neste mês.</p>';
  for (const e of verTodasEntradas ? entradas : entradas.slice(0, LIMITE)) {
    h += linhaResumo('entrada', e.id, '', e.nome, dataBonita(e.data), brl(e.valor));
  }
  if (entradas.length > LIMITE) {
    h += '<button class="vermais" data-acao="verentradas">' + (verTodasEntradas ? 'Ver menos' : 'Ver mais (' + (entradas.length - LIMITE) + ')') + '</button>';
  }
  h += '<button class="secundario largo" data-acao="novaentrada">+ Entrada</button>';

  $('conteudoSalario').innerHTML = h;
}

$('conteudoSalario').addEventListener('click', (e) => {
  const b = e.target.closest('[data-acao]');
  if (!b) return;
  const r = estado.renda, rv = rendaVista();
  const { acao, arg } = b.dataset;
  if (acao === 'turma') editarTurma(r.turmas.find((x) => x.id === arg));
  if (acao === 'novaturma') editarTurma(null);
  if (acao === 'escola') abrirEscola(arg);
  if (acao === 'novaescola') nomearEscola(null);
  if (acao === 'verturmas') { verTodasTurmas = !verTodasTurmas; desenharSalario(); }
  if (acao === 'salario') editarSalario();
  if (acao === 'desconto') {
    const x = rv.descontos.find((y) => y.id === arg);
    if (x.imposto && rv.modoSalario === 'bruto') editarImpostos(); else editarDesconto(x);
  }
  // o cálculo precisa do bruto: se não tem, pergunta antes
  if (acao === 'impostos') { if (rv.modoSalario === 'bruto' && rv.salario) editarImpostos(); else editarSalario(true); }
  if (acao === 'novodesconto') editarDesconto(null);
  if (acao === 'dividafolha') editarDivida(estado.fixas.find((x) => x.id === arg));
  if (acao === 'verdescontos') { verTodosDescontos = !verTodosDescontos; desenharSalario(); }
  if (acao === 'entrada') editarEntrada(r.entradas.find((x) => x.id === arg));
  if (acao === 'novaentrada') editarEntrada(null);
  if (acao === 'verentradas') { verTodasEntradas = !verTodasEntradas; desenharSalario(); }
});
$('sMesAnt').onclick = () => { mesVisto = mudarMes(mesVisto, -1); verTodasEntradas = false; desenharSalario(); };
$('sMesProx').onclick = () => { mesVisto = mudarMes(mesVisto, 1); verTodasEntradas = false; desenharSalario(); };

function editarSalario(paraCalcular = false) {
  const r = rendaVista();
  let modo = r.salario && !paraCalcular ? r.modoSalario : 'bruto';
  abrirFolha('<h2>' + (paraCalcular ? 'Qual é o salário bruto?' : 'Salário') + '</h2><div class="chips grade2" id="lModo"></div><p class="nota" id="lDica" style="margin-top:8px"></p>' +
    '<label class="rotulo" for="lValor">Valor por mês</label><input id="lValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + (paraCalcular ? '' : valorParaCampo(r.salario)) + '">' +
    (r.salario ? '<p class="nota">' + valeDesde(estado.renda) + '</p>' : '') + '<p class="erro" id="lErro"></p><div class="acoes"><button class="secundario" id="lCancelar">Cancelar</button><button class="principal" id="lSalvar">Salvar</button></div>');
  const dica = () => {
    $('lDica').textContent = modo === 'bruto'
      ? 'O valor antes dos descontos, como no contrato. O app tira os descontos que você colocar.'
      : 'O valor que cai na conta, já com tudo descontado. Os descontos só aparecem para você acompanhar.';
  };
  montarChips($('lModo'), [{ id: 'bruto', nome: 'Bruto' }, { id: 'liquido', nome: 'Líquido' }], modo, (id) => { modo = id; dica(); });
  dica();
  $('lCancelar').onclick = fecharFolha;
  $('lSalvar').onclick = () => {
    const v = lerValor($('lValor').value) || 0;
    if (paraCalcular && !v) { $('lErro').textContent = 'Falta o valor.'; return; }
    const n = { salario: v, modoSalario: modo, descontos: copia(r.descontos), dependentes: r.dependentes || 0 };
    const refez = recalcularImpostos(n);
    mudarRenda(n);
    salvar(); desenhar();
    if (paraCalcular && modo === 'bruto') { editarImpostos(); return; }
    fecharFolha(); toast(refez ? 'Salvo, descontos recalculados' : 'Salário salvo');
  };
}
/* INSS e imposto de renda: o app sugere, eu confirmo ou corrijo pelo holerite */
function editarImpostos() {
  const r = rendaVista();
  const achar = (tipo, re) => r.descontos.find((x) => x.imposto === tipo) || r.descontos.find((x) => !x.imposto && re.test(x.nome.trim()));
  const inss = achar('inss', /^inss$/i), ir = achar('ir', /^(irrf|irpf|ir|imposto de renda)$/i);
  const tem = r.descontos.some((x) => x.imposto);
  const passou = Number(hoje().slice(0, 4)) > IMPOSTOS.ano;
  abrirFolha('<h2>INSS e imposto de renda</h2>' +
    '<p class="nota">Calculado sobre o bruto de <b>' + brl(r.salario) + '</b>, com a tabela de ' + IMPOSTOS.ano + (passou ? '. O INSS muda em janeiro, então pode ter diferença' : '') + '.</p>' +
    '<label class="rotulo" for="mInss">INSS</label><input id="mInss" class="campo" inputmode="decimal" placeholder="0,00">' +
    '<label class="rotulo" for="mIr">Imposto de renda</label><input id="mIr" class="campo" inputmode="decimal" placeholder="0,00"><p class="nota" id="mDica"></p>' +
    '<label class="rotulo" for="mDep">Dependentes no imposto de renda</label><input id="mDep" class="campo" type="number" inputmode="numeric" min="0" max="20" value="' + (r.dependentes || 0) + '">' +
    '<p class="nota">Vale para carteira assinada. Se o holerite mostrar outro valor, escreva o dele.</p>' +
    '<p class="nota">' + valeDesde(estado.renda) + '</p><p class="erro" id="mErro"></p><button class="secundario largo" id="mVoltar" hidden>Voltar ao calculado</button>' +
    '<div class="acoes"><button class="secundario" id="mCancelar">Cancelar</button><button class="principal" id="mSalvar">Salvar</button></div>' +
    (tem ? '<button class="principal perigo" id="mApagar">Tirar os dois</button>' : ''));
  // auto = segue o cálculo; vira false quando eu escrevo por cima
  const auto = { inss: !(inss && inss.imposto && !inss.auto), ir: !(ir && ir.imposto && !ir.auto) };
  if (!auto.inss) $('mInss').value = valorParaCampo(inss.valor);
  if (!auto.ir) $('mIr').value = valorParaCampo(ir.valor);
  const dep = () => Number($('mDep').value || 0);
  const depOk = () => Number.isInteger(dep()) && dep() >= 0 && dep() <= 20;
  const refazer = () => {
    if (auto.inss) $('mInss').value = valorParaCampo(calcularINSS(r.salario));
    if (auto.ir && depOk()) $('mIr').value = valorParaCampo(calcularIR(r.salario, lerValor($('mInss').value) || 0, dep()));
    $('mDica').textContent = auto.ir && !lerValor($('mIr').value) ? 'Isento: com esse salário não tem imposto a descontar.' : '';
    $('mVoltar').hidden = auto.inss && auto.ir;
    if (depOk()) $('mErro').textContent = '';
  };
  refazer();
  $('mInss').oninput = () => { auto.inss = false; refazer(); };
  $('mIr').oninput = () => { auto.ir = false; refazer(); };
  $('mDep').oninput = refazer;
  $('mVoltar').onclick = () => { auto.inss = auto.ir = true; refazer(); };
  $('mCancelar').onclick = fecharFolha;
  $('mSalvar').onclick = () => {
    if (!depOk()) { $('mErro').textContent = 'Dependentes: escolha de 0 a 20.'; return; }
    const lista = copia(r.descontos);
    const por = (ant, imposto, nome, campo) => {
      const x = ant && lista.find((y) => y.id === ant.id);
      const novo = { nome, valor: lerValor($(campo).value) || 0, imposto, auto: auto[imposto] };
      if (x) Object.assign(x, novo);
      else lista.push(Object.assign({ id: novoId(), cat: estado.catDescontos.includes('Impostos') ? 'Impostos' : null }, novo));
    };
    por(inss, 'inss', 'INSS', 'mInss');
    por(ir, 'ir', 'Imposto de renda', 'mIr');
    mudarRenda({ descontos: lista, dependentes: dep() });
    estado.renda.tabela = IMPOSTOS.ano;
    salvar(); fecharFolha(); desenhar(); toast('Descontos salvos');
  };
  if (tem) $('mApagar').onclick = async () => {
    if (!(await confirmar('Tirar o INSS e o imposto de renda dos descontos?', 'Tirar'))) return;
    mudarRenda({ descontos: r.descontos.filter((x) => !x.imposto) });
    salvar(); fecharFolha(); desenhar(); toast('Descontos tirados');
  };
}
// rasc = o que já foi digitado, para voltar depois de editar as categorias
function editarDesconto(x, rasc = {}) {
  const novo = !x, r = rendaVista();
  const todos = () => [estado.renda, ...Object.values(estado.renda.passado || {})].flatMap((y) => y.descontos || []);
  const de = (k, v) => (rasc[k] !== undefined ? rasc[k] : v);
  let cat = de('cat', x ? x.cat : null);
  abrirFolha('<h2>' + (novo ? 'Novo desconto' : 'Desconto') + '</h2>' +
    '<label class="rotulo" for="oNome">Nome</label><input id="oNome" class="campo" placeholder="Nome do desconto" value="' + esc(de('nome', x ? x.nome : '')) + '">' +
    '<label class="rotulo" for="oValor">Valor por mês</label><input id="oValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + esc(de('valor', x ? valorParaCampo(x.valor) : '')) + '">' +
    '<p class="rotulo rotulo-acao">Categoria (opcional) <button type="button" class="link" id="oEditCat">Editar</button></p><div class="chips grade2" id="oCat"></div>' +
    (novo ? '' : '<p class="nota">' + valeDesde(estado.renda) + '</p>') + '<p class="erro" id="oErro"></p><div class="acoes"><button class="secundario" id="oCancelar">Cancelar</button><button class="principal" id="oSalvar">Salvar</button></div>' +
    (novo ? '<button class="secundario largo" id="oEmprestimo">É um empréstimo com parcelas</button>' : '<button class="principal perigo" id="oApagar">Apagar desconto</button>'));
  montarChipsCat($('oCat'), cat, (n) => (cat = n), estado.catDescontos);
  $('oEditCat').onclick = () => {
    const g = { cat, nome: $('oNome').value, valor: $('oValor').value };
    const troca = (a, n) => { todos().forEach((c) => { if (c.cat === a) c.cat = n; }); if (g.cat === a) g.cat = n; };
    editarLista({
      titulo: 'Categorias dos descontos', fixos: 'Toque num nome para mudar.', lista: () => estado.catDescontos, proibidos: [],
      itens: () => r.descontos, usa: (c, n) => c.cat === n, destino: '"sem categoria"',
      aoRenomear: troca, aoApagar: (n) => troca(n, null), depois: () => editarDesconto(x, g),
    });
  };
  $('oCancelar').onclick = fecharFolha;
  $('oSalvar').onclick = () => {
    const nome = $('oNome').value.trim(), valor = lerValor($('oValor').value);
    if (!nome) { $('oErro').textContent = 'Falta o nome.'; return; }
    if (!(valor > 0) && !(x && x.imposto)) { $('oErro').textContent = 'Falta o valor.'; return; }
    const lista = copia(r.descontos);
    if (novo) lista.push({ id: novoId(), nome, valor, cat });
    else Object.assign(lista.find((y) => y.id === x.id), { nome, cat }, (valor || 0) !== x.valor ? { valor: valor || 0, auto: false } : {});
    mudarRenda({ descontos: lista });
    salvar(); fecharFolha(); desenhar(); toast('Desconto salvo');
  };
  if (novo) $('oEmprestimo').onclick = () => editarDivida(null, { folha: true, nome: $('oNome').value, valor: $('oValor').value });
  else $('oApagar').onclick = async () => {
    if (!(await confirmar('Apagar o desconto "' + x.nome + '" de ' + mesAno(chaveVista()) + ' em diante? Os meses antes não mudam.'))) return;
    mudarRenda({ descontos: r.descontos.filter((y) => y.id !== x.id) });
    salvar(); fecharFolha(); desenhar(); toast('Desconto apagado');
  };
}

/* Uma escola: só o nome e as turmas dela */
function abrirEscola(id, verTudo = false) {
  const x = estado.renda.escolas.find((y) => y.id === id);
  if (!x) { fecharFolha(); return; }
  const turmas = turmasVistas(id), s = somaTurmas(turmas, mesVisto.a, mesVisto.m);
  abrirFolha('<h2>' + esc(x.nome) + '</h2>' +
    '<p class="nota">' + (turmas.length ? 'Aulas de ' + MESES[mesVisto.m] + ': ' + plural(s.n, 'aula', 'aulas') + ', <b>' + brl(s.valor) + '</b>'
      : turmasDa(id).length ? 'Nenhuma turma em ' + mesAno(chaveVista()) + '. As que você criou começam depois.'
      : 'Agora adicione as turmas. Cada uma tem o próprio valor e os próprios dias.') + '</p>' +
    '<div id="eTurmas">' + (verTudo ? turmas : turmas.slice(0, LIMITE)).map(linhaTurma).join('') + '</div>' +
    (turmas.length > LIMITE ? '<button class="vermais" id="eMais">' + (verTudo ? 'Ver menos' : 'Ver mais (' + (turmas.length - LIMITE) + ')') + '</button>' : '') +
    '<button class="principal" id="eNova">+ Turma</button>' +
    '<button class="secundario largo" id="eNome">Mudar nome ou apagar</button>' +
    '<button class="apagar" id="eFechar">Fechar</button>');
  for (const b of $('eTurmas').children) b.onclick = () => editarTurma(turmas.find((t) => t.id === b.dataset.arg), id);
  if ($('eMais')) $('eMais').onclick = () => abrirEscola(id, !verTudo);
  $('eNova').onclick = () => editarTurma(null, id);
  $('eNome').onclick = () => nomearEscola(x);
  $('eFechar').onclick = fecharFolha;
}
function nomearEscola(x) {
  abrirFolha('<h2>' + (x ? 'Escola' : 'Nova escola') + '</h2>' +
    '<label class="rotulo" for="eCampo">Nome</label><input id="eCampo" class="campo" maxlength="60" placeholder="Nome da escola" value="' + esc(x ? x.nome : '') + '">' +
    '<p class="erro" id="eErro"></p><div class="acoes"><button class="secundario" id="eCancelar">Cancelar</button><button class="principal" id="eSalvar">Salvar</button></div>' +
    (x ? '<button class="principal perigo" id="eApagar">Apagar escola</button>' : ''));
  $('eCancelar').onclick = () => (x ? abrirEscola(x.id) : fecharFolha());
  $('eSalvar').onclick = () => {
    const nome = $('eCampo').value.trim();
    if (!nome) { $('eErro').textContent = 'Falta o nome.'; return; }
    if (estado.renda.escolas.some((y) => y !== x && y.nome.toLowerCase() === nome.toLowerCase())) { $('eErro').textContent = 'Já existe uma escola com esse nome.'; return; }
    const alvo = x || { id: novoId() };
    alvo.nome = nome;
    if (!x) estado.renda.escolas.push(alvo);
    salvar(); desenhar(); abrirEscola(alvo.id); toast('Escola salva');
  };
  // apagar a escola não apaga as turmas: elas continuam na conta, sem escola
  if (x) $('eApagar').onclick = async () => {
    const n = turmasDa(x.id).length;
    if (!(await confirmar('Apagar a escola "' + x.nome + '"?' + (n ? ' As turmas continuam na conta, como aulas sem escola.' : '')))) return;
    for (const t of turmasDa(x.id)) delete t.escola;
    estado.renda.escolas = estado.renda.escolas.filter((y) => y.id !== x.id);
    salvar(); fecharFolha(); desenhar(); toast('Escola apagada');
  };
}

/* Uma aula ou turma: nome, valor por aula e em que dias da semana.
   daEscola = id da escola de onde vim; ao terminar, volta para ela */
function editarTurma(t, daEscola) {
  const nova = !t, voltar = () => (daEscola ? abrirEscola(daEscola) : fecharFolha());
  const oQue = daEscola ? 'turma' : 'aula', escolas = estado.renda.escolas;
  let escola = nova ? daEscola : t.escola;
  const base = nova ? null : emVigor(t, chaveVista());
  const dias = nova ? {} : Object.assign({}, base.dias); // só vale depois de Salvar
  const correcao = !nova && (t.desde || t.criada) >= chaveVista(); // criada neste mês: ainda é acerto, não mudança
  abrirFolha(
    '<h2>' + (nova ? 'Nova ' + oQue : oQue[0].toUpperCase() + oQue.slice(1)) + '</h2>' +
    '<label class="rotulo" for="tNome">Nome</label><input id="tNome" class="campo" placeholder="Nome da ' + oQue + '" value="' + esc(nova ? '' : t.nome) + '">' +
    '<label class="rotulo" for="tValor">Valor por aula</label><input id="tValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + (nova ? '' : valorParaCampo(base.valor)) + '">' +
    '<p class="rotulo">Em que dias?</p><div class="dias-semana" id="tDias"></div><div id="tQtd"></div>' +
    (!nova && escolas.length ? '<p class="rotulo">Escola</p><div class="chips grade2" id="tEscola"></div>' : '') +
    (nova ? '<p class="nota">Conta de ' + mesAno(chaveVista()) + ' em diante. O dinheiro entra no mês seguinte.</p>' : correcao ? '' : '<p class="nota">' + valeDesde(t) + '</p>') + '<p class="erro" id="tErro"></p>' +
    '<div class="acoes"><button class="secundario" id="tCancelar">Cancelar</button><button class="principal" id="tSalvar">Salvar</button></div>' +
    (nova ? '' : '<button class="principal perigo" id="tApagar">Apagar ' + oQue + '</button>')
  );
  if ($('tEscola')) montarChips($('tEscola'), [...escolas, { id: undefined, nome: 'Sem escola' }], escola, (id) => (escola = id));
  const desenharDias = () => {
    $('tDias').innerHTML = ORDEM_SEMANA.map((d) => '<button type="button" class="chip' + (d in dias ? ' sel' : '') + '" data-dia="' + d + '">' + DIAS_CURTOS[d] + '</button>').join('');
    $('tQtd').innerHTML = ORDEM_SEMANA.filter((d) => d in dias).map((d) =>
      '<div class="item"><div class="info"><div class="nome">' + DIAS[d][0].toUpperCase() + DIAS[d].slice(1) + '</div><div class="sub">aulas nesse dia</div></div>' +
      '<input class="campo curto" type="number" inputmode="numeric" min="1" max="24" data-qtd="' + d + '" aria-label="Aulas de ' + DIAS[d] + '" value="' + (dias[d] || '') + '"></div>').join('');
    for (const b of $('tDias').children) {
      b.onclick = () => { const d = b.dataset.dia; if (d in dias) delete dias[d]; else dias[d] = 1; desenharDias(); };
    }
    for (const c of $('tQtd').querySelectorAll('input')) {
      c.oninput = () => { dias[c.dataset.qtd] = parseInt(c.value, 10) || NaN; }; // NaN = vazio, o Salvar avisa
    }
  };
  desenharDias();
  $('tCancelar').onclick = voltar;
  $('tSalvar').onclick = () => {
    const nome = $('tNome').value.trim();
    const valor = lerValor($('tValor').value);
    if (!nome) { $('tErro').textContent = 'Falta o nome.'; return; }
    if (!(valor > 0)) { $('tErro').textContent = 'Falta o valor por aula.'; return; }
    const ruim = ORDEM_SEMANA.find((d) => d in dias && !(dias[d] >= 1 && dias[d] <= 24));
    if (ruim !== undefined) { $('tErro').textContent = 'Quantas aulas na ' + DIAS[ruim] + '? Coloque de 1 a 24.'; return; }
    if (!aulasPorSemana(dias)) { $('tErro').textContent = 'Escolha pelo menos um dia.'; return; }
    const alvo = nova ? { id: novoId(), nome, valor, dias, desde: chaveVista() } : t;
    if (nova) estado.renda.turmas.push(alvo);
    else { t.nome = nome; mudarDesde(t, chaveVista(), { valor, dias }, ['valor', 'dias'], correcao); }
    if (escola) alvo.escola = escola; else delete alvo.escola;
    salvar();
    desenhar();
    voltar();
    toast(daEscola ? 'Turma salva' : 'Aula salva');
  };
  if (!nova) $('tApagar').onclick = async () => {
    if (!(await confirmar('Apagar a ' + oQue + ' "' + t.nome + '"? Ela sai da conta de todos os meses.'))) return;
    estado.renda.turmas = estado.renda.turmas.filter((x) => x.id !== t.id);
    salvar();
    desenhar();
    voltar();
    toast(daEscola ? 'Turma apagada' : 'Aula apagada');
  };
}


function editarEntrada(e) {
  const nova = !e;
  const hojeNoMes = (() => { // data padrão: hoje, ou dia 1 do mês que está aberto
    const h = hoje();
    return h.startsWith(chaveMes(mesVisto.a, mesVisto.m)) ? h : chaveMes(mesVisto.a, mesVisto.m) + '-01';
  })();
  abrirFolha(
    '<h2>' + (nova ? 'Nova entrada' : 'Entrada') + '</h2>' +
    '<label class="rotulo" for="eeNome">Nome</label><input id="eeNome" class="campo" placeholder="ex.: venda, presente" value="' + esc(e ? e.nome : '') + '">' +
    '<label class="rotulo" for="eeValor">Valor</label><input id="eeValor" class="campo" inputmode="decimal" placeholder="0,00" value="' + (e ? valorParaCampo(e.valor) : '') + '">' +
    '<label class="rotulo" for="eeData">Data</label><input id="eeData" class="campo" type="date" value="' + (e ? e.data : hojeNoMes) + '">' +
    '<p class="erro" id="eeErro"></p>' +
    '<div class="acoes"><button class="secundario" id="eeCancelar">Cancelar</button><button class="principal" id="eeSalvar">Salvar</button></div>' +
    (nova ? '' : '<button class="principal perigo" id="eeApagar">Apagar entrada</button>')
  );
  $('eeCancelar').onclick = fecharFolha;
  $('eeSalvar').onclick = () => {
    const nome = $('eeNome').value.trim();
    const valor = lerValor($('eeValor').value);
    const data = $('eeData').value;
    if (!nome) { $('eeErro').textContent = 'Falta o nome.'; return; }
    if (!(valor > 0)) { $('eeErro').textContent = 'Falta o valor.'; return; }
    if (!data) { $('eeErro').textContent = 'Falta a data.'; return; }
    if (nova) estado.renda.entradas.push({ id: novoId(), nome, valor, data });
    else Object.assign(e, { nome, valor, data });
    salvar();
    fecharFolha();
    desenhar();
    toast('Entrada salva');
  };
  if (!nova) {
    $('eeApagar').onclick = async () => {
      if (!(await confirmar('Apagar a entrada "' + e.nome + '" de ' + brl(e.valor) + '? Isso não pode ser desfeito.'))) return;
      estado.renda.entradas = estado.renda.entradas.filter((x) => x.id !== e.id);
      salvar();
      fecharFolha();
      desenhar();
      toast('Entrada apagada');
    };
  }
}

/* ========= Cartões (dia de fechamento e vencimento) ========= */
function abrirCartoes() {
  let html = '<h2>Cartões</h2><p class="sub">Em que dia cada fatura fecha e vence. Se não souber o fechamento, deixe em branco.</p>';
  for (const c of cartoesAtivos().filter((x) => !x.debito)) {
    const cfg = estado.cartoes[c.id] || {};
    html += '<div class="cartao-cfg"><strong>' + esc(c.nome) + '</strong><div class="par">' +
      '<div><label class="rotulo" for="fe-' + c.id + '">Fecha dia</label>' +
      '<input id="fe-' + c.id + '" class="campo" type="number" inputmode="numeric" min="1" max="31" value="' + esc(cfg.fecha || '') + '"></div>' +
      '<div><label class="rotulo" for="ve-' + c.id + '">Vence dia</label>' +
      '<input id="ve-' + c.id + '" class="campo" type="number" inputmode="numeric" min="1" max="31" value="' + esc(cfg.vence || '') + '"></div>' +
      '</div></div>';
  }
  html += '<div class="acoes"><button class="secundario" id="kCancelar">Cancelar</button><button class="principal" id="kSalvar">Salvar</button></div>';
  abrirFolha(html);
  $('kCancelar').onclick = fecharFolha;
  $('kSalvar').onclick = () => {
    const dia = (id) => { const n = parseInt($(id).value, 10); return n >= 1 && n <= 31 ? n : null; };
    for (const c of cartoesAtivos().filter((x) => !x.debito)) {
      mudarDiasCartao(c.id, { fecha: dia('fe-' + c.id), vence: dia('ve-' + c.id) });
    }
    salvar();
    fecharFolha();
    desenhar();
    toast('Cartões salvos');
  };
}
/* ========= Ajustes (tema e cartões) ========= */
const TEMAS = [
  { id: '', nome: 'Automático' },
  { id: 'claro', nome: 'Aero' },
  { id: 'escuro', nome: 'Dark Aero' },
  { id: 'eco', nome: 'Eco' },
  { id: 'aurora', nome: 'Aurora' },
];

function aplicarTema(tema) { // vestirTema fica no tema.js
  document.documentElement.dataset.tema = tema;
  try { localStorage.setItem('tema', tema); } catch (e) {}
  vestirTema();
}
function aplicarMovimento(sim) {
  document.documentElement.dataset.movimento = sim ? 'sim' : 'nao';
  try { localStorage.setItem('movimento', sim ? 'sim' : 'nao'); } catch (e) {}
}

function abrirAjustes() {
  abrirFolha(
    '<h2>Ajustes</h2>' +
    '<p class="rotulo">Tema</p><div class="amostras" id="aTema"></div>' +
    '<p class="sub" style="margin-top:8px">Automático segue o celular: Aero no modo claro, Dark Aero no escuro.</p>' +
    '<label class="caixa-sel" style="margin:8px 0 14px"><input type="checkbox" id="aMov"' + (document.documentElement.dataset.movimento === 'nao' ? '' : ' checked') + '> <span>Fundo com movimento</span></label>' +
    '<label class="caixa-sel" style="margin:0 0 14px"><input type="checkbox" id="aSom"' + (somLigado ? ' checked' : '') + '> <span>Sons nos toques e na abertura</span></label>' +
    '<button class="secundario largo" id="aCartoes">Dias dos cartões</button>' +
    '<p class="rotulo">Backup</p>' +
    '<p class="sub">' + (estado.ultimoBackup ? 'Último backup: ' + dataBonita(estado.ultimoBackup) + '.' : 'Você ainda não fez nenhum backup.') +
    ' O arquivo vai para a pasta Downloads. Guarde no Google Drive, por exemplo.</p>' +
    '<div class="acoes"><button class="secundario" id="aRestaurar">Restaurar</button><button class="principal" id="aBackup">Fazer backup</button></div>' +
    (temCopia ? '<button class="apagar" id="aVoltar">Desfazer a última restauração</button>' : '') +
    '<p class="rotulo">Ajuda</p><button class="secundario largo" id="aDuvidas" style="margin-top:0">Dúvidas</button>' +
    '<p class="sub" id="aVersao" style="margin-top:14px;text-align:center"></p><button class="apagar" id="aFechar">Fechar</button>'
  );
  // a versão que está guardada no aparelho (número do CACHE em sw.js): ajuda a saber se já atualizou
  if (window.caches) caches.keys().then((l) => { const n = l.filter((k) => k.startsWith('financas-v')).sort().pop(); if (n && $('aVersao')) $('aVersao').textContent = 'Versão ' + n.slice(10); }).catch(() => {});
  montarChips($('aTema'), TEMAS, document.documentElement.dataset.tema || '', aplicarTema);
  $('aMov').onchange = () => aplicarMovimento($('aMov').checked);
  $('aSom').onchange = () => aplicarSom($('aSom').checked);
  $('aCartoes').onclick = abrirCartoes;
  $('aDuvidas').onclick = abrirTodasDuvidas;
  $('aBackup').onclick = () => { fazerBackup(); fecharFolha(); };
  $('aRestaurar').onclick = () => $('arquivoBackup').click();
  if (temCopia) $('aVoltar').onclick = voltarAntes;
  $('aFechar').onclick = fecharFolha;
}
$('btnAjustes').onclick = abrirAjustes;

/* ========= Dúvidas ("?" de cada aba e Ajustes > Dúvidas) =========
   Um texto só para os dois lugares. No máximo 5 por aba, resposta curta e com exemplo. */
const duvidas = () => ({
  lancar: [
    ['Pix e dinheiro entram onde?',
      'Em "' + esc(estado.nomeDebito) + '". Ele vale para tudo que sai na hora, sem fatura.'],
    ['O que é "A confirmar"?',
      'É uma compra que ainda não tem dono. Ela fica guardada, mas não entra no seu total até você dizer de quem é. O Resumo avisa quando tem alguma: um toque resolve.'],
    ['Coloco o valor inteiro ou o da parcela?',
      'O inteiro. O app divide sozinho.<br>Ex.: R$ 500,00 em 5 vezes vira 5x de R$ 100,00.'],
    ['Como divido uma compra com alguém?',
      'Em Mais detalhes, marque "Dividir com alguém". O app guarda duas compras: a sua parte e a da outra pessoa.<br>Ex.: R$ 200,00 vira R$ 100,00 seus e R$ 100,00 dela. Para mudar depois, mexa em cada uma.'],
    ['E se eu já paguei algumas parcelas?',
      'Coloque o valor inteiro e diga em qual parcela está.<br>Ex.: "3 de 10" conta da 3ª em diante. As que já passaram não entram.'],
  ],
  vence: [
    ['O que aparece aqui?',
      'O que vence nos próximos 7 dias e o que está atrasado: faturas, contas do mês, dívidas e contas avulsas, criadas em "+ Conta".'],
    ['Por que a fatura do meu cartão não aparece?',
      'O app precisa saber o dia em que ela vence. Coloque em Ajustes > Dias dos cartões. Ela também só aparece se tiver compras e se faltar 7 dias ou menos.'],
    ['O botão "Paguei" paga a conta?',
      'Não. O app não mexe no seu banco. Ele só anota que você já pagou e tira a conta da lista.'],
    ['Toquei em "Paguei" sem querer. E agora?',
      'Toque em "Já pagas", no fim da lista, e em "Desfazer". As contas do mês também voltam tocando no ✓, na aba Contas.'],
    ['Por que a fatura voltou com "faltou"?',
      'Porque entrou uma compra nela depois do "Paguei". Aparece só a diferença.<br>Ex.: pagou R$ 100,00 e lançou mais R$ 30,00, faltam R$ 30,00.'],
  ],
  resumo: [
    ['Como o app calcula quanto sobra?',
      'Tudo que entra no mês, menos as contas, suas compras e o que você guardou. Toque no valor para ver a conta.'],
    ['As compras de outras pessoas entram?',
      'No gráfico e nos cartões, sim, porque estão na fatura. No "Sobra", não: ali conta só o que é seu.'],
    ['Por que o total do cartão é diferente da fatura?',
      'Aqui vale o dia da compra. Uma compra de 28/12 conta em dezembro, mesmo que a fatura seja paga em janeiro.'],
    ['Onde vejo o ano inteiro?',
      'No Resumo, em "Ver o ano". Aparece quanto entrou, gastou, guardou e sobrou em cada mês. Toque num mês para abrir. Meses antes de você usar o app não aparecem.'],
    ['Como guardo a planilha no Google Drive?',
      'No fim do Resumo, toque em "Planilha do mês" ou "Planilha do ano" e salve. Depois, no Drive, toque em + e em Fazer upload. O app não envia nada sozinho, e a planilha guardada lá não muda quando você mexe no app.'],
  ],
  fixas: [
    ['Qual a diferença entre fixa e variável?',
      'Fixa tem o mesmo valor todo mês, como aluguel e internet. Variável muda, como água e luz. As duas voltam sozinhas todo mês. Se a fixa mudar de preço, o novo valor vale do mês que está na tela em diante.'],
    ['O que é "cerca de"?',
      'A conta variável deste mês ainda não tem valor, então o app usa o do mês anterior para ter uma ideia. Toque na conta para colocar o certo, ou ele pergunta quando você tocar em "Paguei".'],
    ['Assinatura no cartão: coloco aqui ou no Lançar?',
      'No Lançar: em Mais detalhes, marque "Assinatura (todo mês)". Ela entra sozinha no cartão. Coloque em um lugar só, para não contar duas vezes. Se o nome for parecido, o app avisa.'],
    ['E uma conta que não se repete?',
      'Coloque em Vence logo, no botão "+ Conta".'],
    ['E se cair no fim de semana ou feriado?',
      'O app avisa que o dia pode mudar, mas mantém a data. Em caso de dúvida, confira no boleto.'],
  ],
  dividas: [
    ['Como entram os juros?',
      'Coloque a porcentagem por mês, que está no contrato ou no app do banco. Em "Quero programar", o app já calcula as parcelas com os juros.<br>Ex.: R$ 1.000,00 a 3% ao mês em 10 vezes dá R$ 117,24 por mês.'],
    ['Adiantar parcela vale a pena?',
      'Ao pagar antes, você não paga os juros do tempo que faltava. Toque na dívida e em "Quanto economizo adiantando?" para ver. O valor é aproximado: o certo quem dá é o banco.'],    ['E uma dívida que está no cartão?',
      'Lance como compra parcelada no cartão, para ela entrar na fatura. Se colocar aqui também, conta duas vezes.'],
    ['E se já desconta do salário?',
      'Marque "Já vem descontada do salário". Ela vai para a aba Salário, junto com os descontos, e mostra quanto falta. Não aparece em Vence logo, porque você não precisa pagar nada.'],
    ['Não consegui pagar este mês. E agora?',
      'Tudo bem. Toque na dívida, mude a data ou o valor por mês, e o app refaz o plano. O que você já pagou continua guardado.'],
  ],
  salario: [
    ['O que é o 5º dia útil?',
      'É o quinto dia do mês sem contar sábados, domingos e feriados nacionais.<br>Ex.: em janeiro de 2027 ele cai na sexta, dia 8. Algumas empresas contam o sábado e pagam antes.'],
    ['Coloco o salário bruto ou o líquido?',
      'Bruto é o valor antes dos descontos: o app tira os que você colocar. Líquido é o que cai na conta: aí os descontos só aparecem, sem mudar o valor.<br>Ex.: bruto de R$ 3.000,00 com R$ 500,00 de descontos dá R$ 2.500,00 líquido.'],
    ['Onde vejo os valores dos descontos?',
      'No holerite (contracheque), na coluna de descontos. Coloque cada um em "+ Desconto". Se for empréstimo, use "É um empréstimo com parcelas", e o app mostra quando termina.'],
    ['O INSS e o imposto de renda calculados estão certos?',
      'São uma boa estimativa para quem tem carteira assinada, com a tabela de ' + IMPOSTOS.ano + '. Vale o que está no holerite: se for diferente, escreva o valor de lá. As regras são iguais em todo o Brasil.<br>Ex.: bruto de R$ 3.000,00 dá R$ ' + valorParaCampo(calcularINSS(3000)) + ' de INSS e nada de imposto de renda.'],
    ['Como o app conta as aulas?',
      'Cadastre a escola e, dentro dela, cada turma com seu valor e seus dias. O app conta no calendário: se o mês tem 5 terças, são 5 aulas. O dinheiro entra no mês seguinte: as aulas de dezembro entram em janeiro. Feriados e aulas canceladas não são descontados.'],
  ],
  compras: [
    ['Por que a primeira parcela é diferente?',
      'Porque nem toda divisão é exata. Os centavos que sobram vão na primeira, para a soma fechar certinho.<br>Ex.: R$ 100,00 em 3 vezes vira 33,34 + 33,33 + 33,33. A fatura do seu cartão pode arredondar um pouco diferente.'],
    ['Vale a data da compra ou a da fatura?',
      'A da compra. Uma compra de 28/12 aparece em dezembro, mesmo que você pague em janeiro.'],
    ['O que é "parcela automática"?',
      'É a continuação de uma compra parcelada. O app cria sozinho nos meses seguintes. Mudar ou apagar uma delas muda a compra inteira.'],
    ['Como mudo ou cancelo uma assinatura?',
      'Toque nela aqui ou no Resumo, em Assinaturas. O preço novo vale do mês que está na tela em diante. Em "Cancelei esta assinatura", ela para de aparecer e o que já foi cobrado fica guardado.'],
    ['Por que "Meu total" é menor que a soma da lista?',
      'Porque ele soma só as compras marcadas como "Eu". A lista mostra as de todo mundo.'],
  ],
  dados: [
    ['Onde ficam meus dados?',
      'No seu aparelho. O app não envia nada sozinho. O backup e as planilhas são arquivos sem senha: cuide de onde você guarda.'],
    ['Como não perder tudo?',
      'Faça um backup de vez em quando em Ajustes e guarde o arquivo fora do celular. Limpar os dados do navegador ou trocar de aparelho apaga o que está no app.'],
    ['Como passo para outro celular?',
      'Faça o backup no aparelho antigo, leve o arquivo para o novo e toque em Ajustes > Restaurar.'],
  ],
});
const listaDuvidas = (l) => l.map(([p, r]) => '<details class="duvida"><summary>' + p + '</summary><p>' + r + '</p></details>').join('');

function abrirDuvidasDaAba() {
  abrirFolha('<h2>Dúvidas: ' + TITULOS[telaAtual] + '</h2>' + listaDuvidas(duvidas()[telaAtual]) +
    (telaAtual === 'fixas' ? '<details class="assunto"><summary>Sobre dívidas</summary>' + listaDuvidas(duvidas().dividas) + '</details>' : '') +
    '<button class="secundario largo" id="dvTodas">Ver todas</button><button class="apagar" id="dvFechar">Fechar</button>');
  $('dvTodas').onclick = abrirTodasDuvidas;
  $('dvFechar').onclick = fecharFolha;
}
function abrirTodasDuvidas() {
  const nomes = { ...TITULOS, dividas: 'Dívidas', dados: 'Meus dados' };
  const d = duvidas();
  abrirFolha('<h2>Dúvidas</h2><p class="sub">Toque num assunto.</p>' +
    Object.keys(d).map((k) => '<details class="assunto"><summary>' + nomes[k] + '</summary>' + listaDuvidas(d[k]) + '</details>').join('') +
    '<button class="apagar" id="dvFechar">Fechar</button>');
  $('folha').scrollTop = 0;
  $('dvFechar').onclick = fecharFolha;
}
$('btnDuvidas').onclick = abrirDuvidasDaAba;

/* ========= Backup ========= */
function baixar(blob, nome) { // o arquivo vai para a pasta Downloads
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
function fazerBackup() {
  estado.ultimoBackup = hoje();
  salvar();
  baixar(new Blob([JSON.stringify(estado, null, 1)], { type: 'application/json' }), 'financas-backup-' + hoje() + '.json');
  avisoBackup();
  toast('Backup salvo em Downloads');
}

function avisoBackup() {
  const temDados = estado.compras.length || estado.fixas.length || estado.contas.length || estado.renda.salario || estado.renda.turmas.length;
  const dias = estado.ultimoBackup ? -diasAte(estado.ultimoBackup) : null;
  const mostrar = !!temDados && (dias === null || dias > 7);
  $('avisoBackup').hidden = !mostrar;
  if (mostrar) {
    $('avisoBackupTexto').textContent = dias === null
      ? 'Seus dados só existem neste celular. Que tal guardar um backup?'
      : 'Faz ' + dias + ' dias desde o último backup.';
  }
}
$('btnBackupAgora').onclick = fazerBackup;

$('arquivoBackup').addEventListener('change', async () => {
  const arq = $('arquivoBackup').files[0];
  $('arquivoBackup').value = '';
  if (!arq) return;
  let dados = null, novo = null;
  try { dados = JSON.parse(await arq.text()); } catch (e) { dados = null; }
  if (!ehObj(dados) || !Array.isArray(dados.compras)) { toast('Esse arquivo não é um backup do app'); return; }
  if (dados.versao > estadoPadrao().versao) { toast('Esse backup é de uma versão mais nova do app. Atualize o app antes.'); return; }
  try { novo = aplicarSalvo(dados); } catch (e) { toast('Esse backup está estragado. Nada foi mudado.'); return; }
  const fora = perdidos;
  const ok = await confirmar('Trocar os dados de agora pelos do backup' +
    (novo.ultimoBackup ? ' de ' + dataBonita(novo.ultimoBackup) : '') + ' (' + plural(novo.compras.length, 'compra', 'compras') +
    ')?' + (fora ? ' Atenção: ' + plural(fora, 'item está estragado e fica', 'itens estão estragados e ficam') + ' de fora.' : '') +
    ' Dá para voltar atrás em Ajustes.', 'Restaurar');
  if (!ok) return;
  guardarCopia(estado);
  trocarTudo(novo, 'Backup restaurado');
});
function trocarTudo(novo, msg) {
  estado = novo;
  completarFaturasPagas();
  salvar();
  fecharFolha();
  limparForm();
  desenhar();
  toast(msg);
}
// volta ao que estava no app antes do último "Restaurar" (e guarda o de agora no lugar)
async function voltarAntes() {
  const antes = await lerBanco('antesDeRestaurar');
  if (!antes) return;
  const novo = aplicarSalvo(antes);
  if (!(await confirmar('Voltar aos dados de antes da última restauração (' + plural(novo.compras.length, 'compra', 'compras') + ')? Os de agora ficam guardados no lugar.', 'Voltar'))) return;
  guardarCopia(estado);
  trocarTudo(novo, 'Dados de antes de volta');
}

/* ========= Pendências ========= */
function abrirPerdi() {
  const lista = pendencias();
  const atras = lista.filter((x) => diasAte(x.data) < 0);
  const prox = lista.filter((x) => diasAte(x.data) >= 0);
  const conf = aConfirmar().length;
  const soma = (l) => l.reduce((s, x) => s + (x.valor || 0), 0);
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);

  const linhas = [];
  linhas.push(atras.length ? 'Atrasado: ' + plural(atras.length, 'conta', 'contas') + ' (' + brl(soma(atras)) + ')' : 'Nada atrasado');
  linhas.push(prox.length ? 'Próximos 7 dias: ' + plural(prox.length, 'conta', 'contas') + ' (' + brl(soma(prox)) + ')' : 'Nada vence nos próximos 7 dias');
  if (conf) linhas.push(plural(conf, 'compra', 'compras') + ' "A confirmar"');

  let acao, botao = '', destino = null;
  if (lista.length) {
    acao = 'Primeiro: pagar ' + lista[0].nome + ' (' + dataBonita(lista[0].data) + ')';
    botao = 'Ver o que vence'; destino = 'vence';
  } else if (conf) {
    acao = 'Primeiro: dizer de quem são as compras "A confirmar"';
    botao = 'Dizer de quem são'; destino = 'confirmar';
  } else {
    acao = 'Nada para fazer agora. Pode descansar';
  }
  linhas.push(acao);

  abrirFolha(
    '<h2>Pendências</h2>' +
    '<ul class="linhas-perdi">' + linhas.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul>' +
    (destino ? '<button class="principal" id="pIr">' + botao + '</button>' : '') +
    '<button class="apagar" id="pFechar">Fechar</button>'
  );
  if (destino) $('pIr').onclick = () => { if (destino === 'confirmar') { abrirConfirmar(aConfirmar); return; } fecharFolha(); irPara(destino); };
  $('pFechar').onclick = fecharFolha;
}
$('btnPerdi').onclick = abrirPerdi;

/* ========= Folha (janela que sobe de baixo) ========= */
function abrirFolha(html) {
  $('folhaConteudo').innerHTML = html;
  const d = $('folha');
  if (!d.open) d.showModal();
}
function fecharFolha() { $('folha').close(); }

// Pergunta "Tem certeza?" dentro do app (a janelinha do navegador nem sempre aparece)
function confirmar(msg, botao = 'Apagar') {
  return new Promise((ok) => {
    abrirFolha(
      '<h2>Tem certeza?</h2><p class="confirma-texto">' + esc(msg) + '</p>' +
      '<div class="acoes"><button class="secundario" id="cNao">Cancelar</button>' +
      '<button class="principal" id="cSim">' + esc(botao) + '</button></div>'
    );
    $('cNao').onclick = () => { fecharFolha(); ok(false); };
    $('cSim').onclick = () => ok(true);
  });
}
// tocar fora da folha fecha
$('folha').addEventListener('click', (e) => { if (e.target === $('folha')) fecharFolha(); });

/* ========= Início ========= */
for (const b of document.querySelectorAll('.abas button')) b.onclick = () => irPara(b.dataset.tela);

/* Arrastar para os lados troca de aba (para a esquerda vai para a próxima; nas pontas não dá a volta).
   Tolerante com dedo inclinado ou devagar. Não vale com a folha aberta, no campo em que estou digitando, se a tela rolou
   nem começando bem na beirada, que é o "voltar" do Android. */
let arrasto = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  arrasto = e.touches.length === 1 && !$('folha').open && !(e.target === document.activeElement && e.target.matches('input, textarea')) &&
    t.clientX > 12 && t.clientX < innerWidth - 12 ? { x: t.clientX, y: t.clientY, rolagem: scrollY } : null;
}, { passive: true });
document.addEventListener('touchcancel', () => { arrasto = null; });
document.addEventListener('touchend', (e) => {
  const a = arrasto, t = e.changedTouches[0];
  arrasto = null;
  if (!a || $('folha').open) return;
  const dx = t.clientX - a.x, dy = t.clientY - a.y;
  if (Math.abs(dx) < 50 || Math.abs(dx) < 1.2 * Math.abs(dy) || Math.abs(scrollY - a.rolagem) > 10) return; // rolando a tela ou só encostando
  const abas = Object.keys(TITULOS), nova = abas[abas.indexOf(telaAtual) + (dx < 0 ? 1 : -1)];
  if (!nova) return;
  irPara(nova);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  $('tela-' + nova).animate([{ transform: 'translateX(' + (dx < 0 ? 40 : -40) + 'px)', opacity: .3 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
}, { passive: true });
// virou o dia com o app aberto: atualiza "hoje", "amanhã"...
let diaAberto = hoje();
function virouODia() {
  if (hoje() === diaAberto) return;
  const d = deIso(diaAberto), h = new Date();
  if ($('cData').value === diaAberto) $('cData').value = hoje(); // só se eu não escolhi outra data
  if (mesVisto.a === d.getFullYear() && mesVisto.m === d.getMonth()) mesVisto = { a: h.getFullYear(), m: h.getMonth() };
  diaAberto = hoje();
  avisoBackup();
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  virouODia();
  desenhar();
  sincronizar(); // o celular pode ter pausado o app enquanto outra janela salvava
});

// Abertura: o CSS faz tudo e some sozinho; aqui só o toque que pula e a limpeza no fim
function fecharAbertura() {
  $('abertura').remove();
  delete document.documentElement.dataset.abertura;
  vestirTema(); // devolve a cor da barra do celular
}
if (document.documentElement.dataset.abertura) {
  tocarSom('abertura-' + document.documentElement.dataset.visual);
  $('abertura').addEventListener('click', () => { calarSom(); fecharAbertura(); }, { once: true });
  $('abertura').addEventListener('animationend', (e) => { if (e.target === $('abertura')) fecharAbertura(); });
} else $('abertura').remove();

(async () => {
  await carregar();
  limparForm();
  irPara('lancar');
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js');
  }
})();
