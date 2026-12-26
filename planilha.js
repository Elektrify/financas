/* Planilhas do mês e do ano (.xlsx), feita no próprio aparelho, sem biblioteca de fora.
   1. VISUAL: cores e letra (é aqui que se muda a aparência)
   2. montarPlanilha (mês) e montarPlanilhaAno: o que entra em cada linha
   3. arquivoXlsx: escreve o arquivo (um .xlsx é um .zip com textos XML dentro) */

/* ========= 1. Aparência ========= */
const VISUAL = {
  letra: 'Arial',
  titulo: '1F5F99',     // faixa do topo
  secao: 'DCEBF7',      // faixa de cada parte (Entradas, Saídas...)
  textoSecao: '174A78',
  destaque: 'F2F8FD',   // fundo do entrou / saiu / sobrou
  linha: 'D5DEE6',      // risquinho entre as linhas
  texto: '22303C',
  apagado: '5B6B78',    // avisos e detalhes
};
const LARGURAS = { resumo: [34, 38, 18, 14], compras: [14, 34, 22, 18, 12, 18], ano: [30, 18, 18, 18, 18] };
const AVISO_PLANILHA = 'Não é comprovante oficial. São anotações pessoais e estimativas.';

// cada estilo: tamanho da letra, negrito, cor, fundo, lado, formato (dinheiro ou data) e risquinho embaixo
const ESTILOS = {
  padrao: {},
  titulo: { tam: 18, negrito: 1, cor: 'FFFFFF', fundo: VISUAL.titulo },
  aviso: { tam: 10, cor: VISUAL.apagado, quebra: 1 },
  rotulo: { tam: 10, cor: VISUAL.apagado, fundo: VISUAL.destaque, lado: 'center' },
  grande: { tam: 16, negrito: 1, cor: VISUAL.textoSecao, fundo: VISUAL.destaque, lado: 'center', formato: 'dinheiro' },
  secao: { tam: 12, negrito: 1, cor: VISUAL.textoSecao, fundo: VISUAL.secao },
  cab: { tam: 10, negrito: 1, cor: VISUAL.apagado, risco: 1 },
  cabDir: { tam: 10, negrito: 1, cor: VISUAL.apagado, risco: 1, lado: 'right' },
  texto: { risco: 1, quebra: 1 },
  detalhe: { tam: 10, cor: VISUAL.apagado, risco: 1, quebra: 1 },
  valor: { risco: 1, formato: 'dinheiro' },
  data: { risco: 1, formato: 'data', lado: 'left' },
  total: { negrito: 1, fundo: VISUAL.destaque },
  totalValor: { negrito: 1, fundo: VISUAL.destaque, formato: 'dinheiro' },
};

/* ========= 2. Conteúdo ========= */
// célula: { v: valor, s: estilo, f: fórmula (opcional) }
const cel = (v, s = 'texto', f) => ({ v, s, f });
const maiuscula = (s) => s[0].toUpperCase() + s.slice(1);

function montarPlanilha(a, m) {
  const chave = chaveMes(a, m), ant = mudarMes({ a, m }, -1);
  const linhas = [], juntar = [];
  const por = (...cs) => { linhas.push(cs); return linhas.length; }; // devolve o número da linha
  const faixa = (texto, s) => { const n = por(cel(texto, s), cel('', s), cel('', s), cel('', s)); juntar.push('A' + n + ':D' + n); return n; };
  const item = (nome, detalhe, valor, situacao = '') => por(cel(nome), cel(detalhe, 'detalhe'), cel(centavos(valor), 'valor'), cel(situacao, 'detalhe'));
  const total = (nome, valor, f) => por(cel(nome, 'total'), cel('', 'total'), cel(centavos(valor), 'totalValor', f), cel('', 'total'));
  const soma = (de, ate) => (ate >= de ? 'SUM(C' + de + ':C' + ate + ')' : '0');

  faixa('Resumo pessoal: ' + MESES[m] + ' de ' + a, 'titulo');
  faixa(AVISO_PLANILHA + ' Inclui o que ainda vai vencer no mês.', 'aviso');
  por();
  const topo = por(cel('Entrou', 'rotulo'), cel('Saiu', 'rotulo'), cel('Sobrou', 'rotulo'), cel('', 'rotulo'));
  por(cel(0, 'grande'), cel(0, 'grande'), cel(0, 'grande'), cel('', 'grande'));
  juntar.push('C' + topo + ':D' + topo, 'C' + (topo + 1) + ':D' + (topo + 1));
  por();

  // Entradas
  const r = emVigor(estado.renda, chave), sal = contaSalario(a, m), s = sobraDoMes(a, m);
  const folha = dividasNaFolha().map((f) => parcelaDivida(f, a, m)).filter(Boolean);
  faixa('Entradas', 'secao');
  por(cel('Item', 'cab'), cel('Detalhe', 'cab'), cel('Valor', 'cabDir'), cel('', 'cab'));
  const soLiquido = r.modoSalario === 'liquido'; // aí o app não sabe o bruto de verdade
  const partes = []; // linhas que somam no "Entrou"
  if (sal.bruto || sal.liquido) {
    const descontos = [
      ...r.descontos.map((x) => [x.nome, x.auto ? 'estimativa' : x.cat || 'desconto', x.valor]),
      ...folha.map((o) => [o.nome, 'dívida descontada do salário', o.valor]),
    ];
    const bruto = item(!descontos.length ? 'Salário' : soLiquido ? 'Salário antes destes descontos' : 'Salário bruto', '', sal.bruto || sal.liquido);
    if (descontos.length) {
      for (const [n, d, v] of descontos) item(n, d, -v);
      partes.push(item('Salário líquido', 'o que cai na conta', sal.liquido));
      linhas[partes[0] - 1][2].f = 'MAX(0,' + soma(bruto, partes[0] - 1) + ')';
    } else partes.push(bruto);
  }
  const recebidas = (ts) => somaTurmas(ts.filter((t) => jaExiste(t, chaveMes(ant.a, ant.m))), ant.a, ant.m);
  const deAulas = (nome, ts) => {
    const x = recebidas(ts);
    if (x.n) partes.push(item(nome, plural(x.n, 'aula', 'aulas') + ' de ' + MESES[ant.m] + ', contadas pelo calendário', x.valor));
  };
  for (const e of estado.renda.escolas) deAulas(e.nome, turmasDa(e.id));
  for (const t of turmasDa(undefined)) deAulas(t.nome, [t]);
  for (const e of estado.renda.entradas.filter((x) => x.data.startsWith(chave))) partes.push(item(e.nome || 'Outra entrada', dataBonita(e.data), e.valor));
  const entrou = total('Total que entrou', s.ent.total, partes.length ? partes.map((n) => 'C' + n).join('+') : '0');
  por();

  // Saídas: contas uma a uma; compras juntas por categoria (a lista fica na outra página)
  faixa('Saídas', 'secao');
  const ini = por(cel('Item', 'cab'), cel('Detalhe', 'cab'), cel('Valor', 'cabDir'), cel('Situação', 'cab')) + 1;
  const pago = (sim) => (sim ? 'paga' : 'a pagar');
  for (const f of estado.fixas) {
    const o = ocorrenciaFixa(f, a, m);
    if (!o || o.folha) continue;
    item(o.nome, (ehDivida(f) ? 'dívida' : f.tipo === 'variavel' ? 'conta variável' : 'conta fixa') + ', ' + dataBonita(o.data) + (o.estimado ? ' (estimativa)' : ''),
      o.valor, pago(estado.faturasPagas.includes(o.id)));
  }
  for (const c of estado.contas.filter((x) => x.data.startsWith(chave))) item(c.nome, 'conta avulsa, ' + dataBonita(c.data), c.valor, pago(c.pago));
  const minhas = comprasDoMes({ a, m }).filter((c) => c.quem === 'Eu').reverse();
  const somaDe = (l) => l.reduce((x, c) => x + c.valor, 0);
  const porCat = {};
  for (const c of minhas) (porCat[c.cat || 'Sem categoria'] ||= []).push(c);
  for (const [cat, l] of Object.entries(porCat).sort((x, y) => somaDe(y[1]) - somaDe(x[1]))) item('Compras: ' + cat, plural(l.length, 'compra', 'compras'), somaDe(l));
  (estado.economias.meses[chave] || []).forEach((v, i) => { if (v) item(estado.economias.nomes[i] || 'Economia', 'dinheiro guardado', v); });
  const saiu = total('Total que saiu', s.ent.total - s.sobra, soma(ini, linhas.length));
  faixa('Só entram as compras marcadas como "Eu".', 'aviso');
  por();

  // o topo aponta para os totais: mudou uma linha, tudo se refaz
  linhas[topo][0] = cel(centavos(s.ent.total), 'grande', 'C' + entrou);
  linhas[topo][1] = cel(centavos(s.ent.total - s.sobra), 'grande', 'C' + saiu);
  linhas[topo][2] = cel(centavos(s.sobra), 'grande', 'C' + entrou + '-C' + saiu);

  // Ajuda para o imposto de renda
  const nomeE = (re) => (x) => re.test((x.nome || '').trim());
  const descontos = sal.bruto || sal.liquido ? r.descontos : []; // sem salário no mês, nada foi descontado
  const descontado = (tipo, re) => somaDe(descontos.filter((x) => (x.imposto ? x.imposto === tipo : nomeE(re)(x))));
  const gastoEm = (cat) => somaDe(minhas.filter((c) => c.cat === cat)) + somaDe(descontos.filter((x) => x.cat === cat)) +
    somaDe(estado.fixas.filter((f) => !ehDivida(f) && f.cat === cat).map((f) => ocorrenciaFixa(f, a, m)).filter(Boolean));
  faixa('Ajuda para o imposto de renda', 'secao');
  if (soLiquido) item('Salário líquido', 'o bruto está no holerite', sal.liquido);
  else item('Salário bruto', 'confira no holerite', sal.bruto);
  item('Aulas recebidas', 'confira nos recibos', s.ent.aulas);
  item('INSS descontado', 'confira no holerite', descontado('inss', /^inss$/i));
  item('Imposto de renda descontado', 'confira no holerite', descontado('ir', /^(irrf|irpf|ir|imposto de renda)$/i));
  item('Gastos com saúde', 'só o que está na categoria Saúde', gastoEm('Saúde'));
  item('Gastos com educação', 'só o que está na categoria Educação', gastoEm('Educação'));
  faixa('Guarde os recibos. Nem todo gasto vale na declaração. Use os informes oficiais, não esta planilha.', 'aviso');

  // segunda página: só as minhas compras (as de outras pessoas não saem do app)
  const lc = [[cel('Minhas compras: ' + MESES[m] + ' de ' + a, 'titulo'), ...Array.from({ length: 5 }, () => cel('', 'titulo'))],
    [cel(AVISO_PLANILHA, 'aviso')], ['Data', 'Nome', 'Onde', 'Categoria', 'Parcela'].map((x) => cel(x, 'cab')).concat(cel('Valor', 'cabDir'))];
  for (const c of minhas) {
    lc.push([cel(c.data, 'data'), cel(c.nome || 'Sem nome'), cel(nomeCartao(c.cartao)), cel(c.cat || ''), cel(c.parcTot > 1 ? c.parc + ' de ' + c.parcTot : '', 'detalhe'), cel(centavos(c.valor), 'valor')]);
  }
  lc.push([cel('Total', 'total'), ...Array.from({ length: 4 }, () => cel('', 'total')), cel(centavos(somaDe(minhas)), 'totalValor', minhas.length ? 'SUM(F4:F' + (3 + minhas.length) + ')' : '0')]);

  return [
    { nome: maiuscula(MESES[m]) + ' ' + a, linhas, juntar, larguras: LARGURAS.resumo },
    { nome: 'Minhas compras', linhas: lc, juntar: ['A1:F1', 'A2:F2'], larguras: LARGURAS.compras },
  ];
}

// uma linha por mês; os meses antes de começar a usar e os que não chegaram ficam em branco
function montarPlanilhaAno(a) {
  const linhas = [], juntar = [], meses = mesesDoAno(a);
  const faixa = (texto, s) => { linhas.push([cel(texto, s), ...Array.from({ length: 4 }, () => cel('', s))]); juntar.push('A' + linhas.length + ':E' + linhas.length); };
  faixa('Resumo pessoal: ' + a, 'titulo');
  faixa(AVISO_PLANILHA + ' Só entram os meses anotados no app.', 'aviso');
  linhas.push([]);
  linhas.push(['Entrou', 'Gastou', '', 'Sobrou', ''].map((x) => cel(x, 'rotulo')), [], []); // a linha 5 é preenchida no fim
  juntar.push('B4:C4', 'D4:E4', 'B5:C5', 'D5:E5');
  faixa('Mês a mês', 'secao');
  linhas.push([cel('Mês', 'cab'), ...['Entrou', 'Gastou', 'Guardou', 'Sobrou'].map((x) => cel(x, 'cabDir'))]);
  const soma = [0, 0, 0, 0], ini = linhas.length + 1;
  for (let m = 0; m < 12; m++) {
    const x = meses.find((y) => y.m === m), n = linhas.length + 1, nome = maiuscula(MESES[m]);
    if (!x) { linhas.push([cel(nome, 'detalhe'), ...soma.map(() => cel('', 'valor'))]); continue; }
    const v = [x.entrou, x.gastou, x.guardou, x.sobrou];
    v.forEach((y, i) => { soma[i] += y; });
    linhas.push([cel(nome + (x.agora ? ' (em andamento)' : '')), ...v.map((y, i) => cel(y, 'valor', i === 3 ? 'B' + n + '-C' + n + '-D' + n : undefined))]);
  }
  const fim = linhas.length, t = fim + 1;
  linhas.push([cel('Total do ano', 'total'), ...soma.map((x, i) => cel(centavos(x), 'totalValor', 'SUM(' + 'BCDE'[i] + ini + ':' + 'BCDE'[i] + fim + ')'))]);
  faixa('Gastou = contas, dívidas e as minhas compras. Guardou = economias. Sobrou = o que entrou menos os dois.', 'aviso');
  linhas[4] = [cel(centavos(soma[0]), 'grande', 'B' + t), cel(centavos(soma[1]), 'grande', 'C' + t), cel('', 'grande'), cel(centavos(soma[3]), 'grande', 'E' + t), cel('', 'grande')];
  return [{ nome: 'Resumo ' + a, linhas, juntar, larguras: LARGURAS.ano }];
}

/* ========= 3. Arquivo ========= */
const paraXml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  .replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const diaExcel = (s) => { const [a, m, d] = s.split('-').map(Number); return Date.UTC(a, m - 1, d) / 864e5 + 25569; };

function estilosXml() {
  const nomes = Object.keys(ESTILOS), fontes = [], fundos = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], xfs = [];
  const cor = (c) => 'rgb="FF' + c + '"';
  nomes.forEach((n, i) => {
    const e = ESTILOS[n];
    fontes.push('<font>' + (e.negrito ? '<b/>' : '') + '<sz val="' + (e.tam || 11) + '"/><color ' + cor(e.cor || VISUAL.texto) + '/><name val="' + VISUAL.letra + '"/></font>');
    if (e.fundo) fundos.push('<fill><patternFill patternType="solid"><fgColor ' + cor(e.fundo) + '/></patternFill></fill>');
    xfs.push('<xf numFmtId="' + (e.formato === 'dinheiro' ? 164 : e.formato === 'data' ? 165 : 0) + '" fontId="' + i + '" fillId="' + (e.fundo ? fundos.length - 1 : 0) + '" borderId="' + (e.risco ? 1 : 0) +
      '" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"' + (e.lado ? ' horizontal="' + e.lado + '"' : '') + (e.quebra ? ' wrapText="1"' : '') + '/></xf>');
  });
  return '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;R$&quot;\\ #,##0.00;\\-&quot;R$&quot;\\ #,##0.00"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts>' +
    '<fonts count="' + fontes.length + '">' + fontes.join('') + '</fonts><fills count="' + fundos.length + '">' + fundos.join('') + '</fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color ' + cor(VISUAL.linha) + '/></bottom><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs></styleSheet>';
}
const ALTURAS = { titulo: 34, grande: 32, secao: 24 };
function paginaXml(p) {
  const nomes = Object.keys(ESTILOS);
  const linhas = p.linhas.map((cs, i) => {
    if (!cs.length) return '';
    return '<row r="' + (i + 1) + '"' + (ALTURAS[cs[0].s] ? ' ht="' + ALTURAS[cs[0].s] + '" customHeight="1"' : '') + '>' + cs.map((c, j) => {
      const ini = '<c r="' + 'ABCDEFGH'[j] + (i + 1) + '" s="' + nomes.indexOf(c.s) + '"';
      if (c.v === '') return ini + '/>';
      if (ESTILOS[c.s].formato === 'data') return ini + '><v>' + diaExcel(c.v) + '</v></c>';
      if (typeof c.v === 'number') return ini + '>' + (c.f ? '<f>' + c.f + '</f>' : '') + '<v>' + c.v + '</v></c>';
      return ini + ' t="inlineStr"><is><t xml:space="preserve">' + paraXml(c.v) + '</t></is></c>';
    }).join('') + '</row>';
  }).join('');
  return '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews><cols>' +
    p.larguras.map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>').join('') + '</cols><sheetData>' + linhas + '</sheetData>' +
    '<mergeCells count="' + p.juntar.length + '">' + p.juntar.map((x) => '<mergeCell ref="' + x + '"/>').join('') + '</mergeCells>' +
    '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.7" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>' +
    '<headerFooter><oddFooter>&amp;C' + paraXml('Resumo pessoal. ' + AVISO_PLANILHA) + '</oddFooter></headerFooter></worksheet>'; // o aviso sai em toda página impressa
}
function arquivoXlsx(paginas) {
  const cab = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const doc = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pac = 'http://schemas.openxmlformats.org/package/2006/';
  const tipo = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
  const rel = (id, t, alvo) => '<Relationship Id="' + id + '" Type="' + doc + '/' + t + '" Target="' + alvo + '"/>';
  const arqs = {
    '[Content_Types].xml': '<Types xmlns="' + pac + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="' + tipo + 'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + tipo + 'styles+xml"/>' +
      paginas.map((p, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="' + tipo + 'worksheet+xml"/>').join('') + '</Types>',
    '_rels/.rels': '<Relationships xmlns="' + pac + 'relationships">' + rel('rId1', 'officeDocument', 'xl/workbook.xml') + '</Relationships>',
    'xl/workbook.xml': '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="' + doc + '"><sheets>' +
      paginas.map((p, i) => '<sheet name="' + paraXml(p.nome) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets><calcPr calcId="0" fullCalcOnLoad="1"/></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships xmlns="' + pac + 'relationships">' + paginas.map((p, i) => rel('rId' + (i + 1), 'worksheet', 'worksheets/sheet' + (i + 1) + '.xml')).join('') +
      rel('rId' + (paginas.length + 1), 'styles', 'styles.xml') + '</Relationships>',
    'xl/styles.xml': estilosXml(),
  };
  paginas.forEach((p, i) => { arqs['xl/worksheets/sheet' + (i + 1) + '.xml'] = paginaXml(p); });
  return new Blob(zipar(Object.entries(arqs).map(([n, x]) => [n, cab + x])), { type: tipo + 'sheet' });
}
// .zip sem compressão: cada arquivo com seu cabeçalho e, no fim, a lista de todos
function zipar(arqs) {
  const te = new TextEncoder(), partes = [], indice = [];
  let onde = 0;
  const crc = (b) => { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0); } return ~c >>> 0; };
  const bytes = (...campos) => { // [tamanho, valor], do menor byte para o maior
    const b = new Uint8Array(campos.reduce((s, [n]) => s + n, 0)), v = new DataView(b.buffer);
    let p = 0;
    for (const [n, x] of campos) { if (n === 2) v.setUint16(p, x, true); else v.setUint32(p, x, true); p += n; }
    return b;
  };
  for (const [nome, txt] of arqs) {
    const n = te.encode(nome), d = te.encode(txt);
    const comum = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x21], [4, crc(d)], [4, d.length], [4, d.length], [2, n.length], [2, 0]];
    const local = bytes([4, 0x04034b50], ...comum);
    partes.push(local, n, d);
    indice.push(bytes([4, 0x02014b50], [2, 20], ...comum, [2, 0], [2, 0], [2, 0], [4, 0], [4, onde]), n);
    onde += local.length + n.length + d.length;
  }
  const tam = indice.reduce((s, b) => s + b.length, 0);
  return [...partes, ...indice, bytes([4, 0x06054b50], [2, 0], [2, 0], [2, arqs.length], [2, arqs.length], [4, tam], [4, onde], [2, 0])];
}

/* ========= Tela ========= */
function abrirPlanilha(doAno) {
  const { a, m } = mesVisto;
  abrirFolha('<h2>Planilha de ' + (doAno ? a : MESES[m]) + '</h2>' +
    '<p class="sub">Um resumo do ' + (doAno ? 'ano, com uma linha por mês,' : 'mês') + ' para abrir no Google Planilhas ou no Excel. Não é comprovante oficial.</p>' +
    '<button class="principal" id="xSalvar" style="margin-top:14px">1. Salvar no aparelho</button><p class="nota" id="xAviso" role="status"></p>' +
    '<button class="secundario largo" id="xDrive">2. Abrir o Google Drive</button>' +
    '<p class="sub" style="margin-top:12px">No Drive, toque em +, depois em Fazer upload, e escolha o arquivo na pasta Downloads. Essa parte precisa de internet.</p>' +
    '<p class="sub" style="margin-top:12px">O arquivo mostra seus valores e os nomes que você digitou, e não tem senha. No Drive, valem as regras do Google.</p>' +
    '<button class="apagar" id="xFechar">Fechar</button>');
  $('xSalvar').onclick = () => {
    baixar(arquivoXlsx(doAno ? montarPlanilhaAno(a) : montarPlanilha(a, m)), 'financas-' + (doAno ? a : chaveMes(a, m)) + '.xlsx');
    $('xAviso').textContent = 'Pronto. Confira se a planilha apareceu em Downloads.'; // aqui dentro: o aviso comum fica atrás da folha
  };
  $('xDrive').onclick = () => window.open('https://drive.google.com/drive/my-drive', '_blank', 'noopener,noreferrer');
  $('xFechar').onclick = fecharFolha;
}
