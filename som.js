/* Sons do app, criados na hora (sem arquivos de áudio): 'toque' (batidinha macia), 'salvou' (duas notas)
   e 'pago' (quatro notas com eco). A escolha fica no localStorage ('sons'). Volume = o de mídia do celular. */
let somLigado = true;
try { somLigado = localStorage.getItem('sons') !== 'nao'; } catch (e) {}

function aplicarSom(sim) {
  somLigado = sim;
  try { localStorage.setItem('sons', sim ? 'sim' : 'nao'); } catch (e) {}
}

// saída com eco suave e sem agudos, para dar o clima de computador dos anos 2000
function saidaComEco(ctx, eco, corte = 1900) {
  const filtro = ctx.createBiquadFilter(), atraso = ctx.createDelay(1), volta = ctx.createGain(), nivel = ctx.createGain();
  filtro.type = 'lowpass'; filtro.frequency.value = corte; filtro.Q.value = 0.3;
  atraso.delayTime.value = 0.13; volta.gain.value = 0.38; nivel.gain.value = eco;
  filtro.connect(ctx.destination);
  filtro.connect(atraso);
  atraso.connect(volta).connect(atraso);
  atraso.connect(nivel).connect(ctx.destination);
  return filtro;
}
// uma nota: ataque em 'sobe' segundos, vai de f a f2 e some em dur
function nota(ctx, saida, t, f, f2, vol, dur, sobe = 0.006, tipo = 'sine') {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = tipo;
  o.frequency.setValueAtTime(f, t);
  if (f2 !== f) o.frequency.exponentialRampToValueAtTime(f2, t + dur * 0.6);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + sobe);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(saida);
  o.start(t);
  o.stop(t + dur + 0.02);
}
// tecla macia: a nota, uma cópia levemente desafinada (encorpa) e a oitava de cima bem fraca
function tecla(ctx, saida, t, f, vol, dur) {
  nota(ctx, saida, t, f, f, vol, dur, 0.012);
  nota(ctx, saida, t, f * 1.004, f * 1.004, vol * 0.5, dur, 0.012, 'triangle');
  nota(ctx, saida, t, f * 2, f * 2, vol * 0.18, dur * 0.5, 0.008);
}
// toque de vidro: os agudos não são múltiplos exatos da nota, e os mais altos somem primeiro
function vidro(ctx, saida, t, f, vol, dur) {
  [[1, 1, 1], [2.76, 0.4, 0.5], [5.4, 0.15, 0.25]].forEach(([m, v, d]) => nota(ctx, saida, t, f * m, f * m, vol * v, dur * d, 0.003));
}
// tecla de madeira (tipo marimba): corpo curto e uma batidinha aguda no começo
function madeira(ctx, saida, t, f, vol) {
  nota(ctx, saida, t, f, f, vol, 0.75, 0.004);
  nota(ctx, saida, t, f * 3.9, f * 3.9, vol * 0.22, 0.12, 0.002);
}
// vento: chiado filtrado que vai e volta
function vento(ctx, saida, t, dur, vol) {
  const b = ctx.createBuffer(1, ctx.sampleRate * dur, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const o = ctx.createBufferSource(), filtro = ctx.createBiquadFilter(), g = ctx.createGain();
  o.buffer = b; filtro.type = 'bandpass'; filtro.Q.value = 1.2;
  filtro.frequency.setValueAtTime(350, t);
  filtro.frequency.exponentialRampToValueAtTime(1400, t + dur * 0.4);
  filtro.frequency.exponentialRampToValueAtTime(500, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + dur * 0.3);
  g.gain.linearRampToValueAtTime(0, t + dur);
  o.connect(filtro).connect(g).connect(saida);
  o.start(t);
}
const SONS = {
  toque: (ctx, t) => nota(ctx, saidaComEco(ctx, 0.12), t, 345, 495, 0.13, 0.09),
  salvou: (ctx, t) => {
    const s = saidaComEco(ctx, 0.4);
    tecla(ctx, s, t, 329.6, 0.1, 0.5);
    tecla(ctx, s, t + 0.12, 493.9, 0.1, 0.7);
  },
  pago: (ctx, t) => {
    const s = saidaComEco(ctx, 0.45);
    [220, 330].forEach((f) => nota(ctx, s, t, f, f, 0.04, 1.3, 0.18, 'triangle')); // almofada por baixo
    [293.7, 440, 370, 587.3].forEach((f, i) => tecla(ctx, s, t + i * 0.12, f, 0.085, i === 3 ? 0.95 : 0.55));
  },
  /* Aberturas, uma por tema ('abertura-' + data-visual), com melodias próprias. Tocam quando o app abre do zero (fim do app.js) */
  // Aero: acorde claro, sininhos subindo e bolhas
  'abertura-claro': (ctx, t) => {
    const s = saidaComEco(ctx, 0.5), claro = saidaComEco(ctx, 0.5, 5000);
    [98, 146.8, 246.9].forEach((f) => nota(ctx, s, t, f, f, 0.05, 2, 0.25, 'triangle'));
    [73.4, 146.8, 220, 370].forEach((f) => nota(ctx, s, t + 1.1, f, f, 0.045, 2.6, 0.3, 'triangle'));
    [196, 293.7, 246.9, 370, 440].forEach((f, i) => tecla(ctx, s, t + 0.15 + i * 0.2, f, 0.075, 1));
    tecla(ctx, s, t + 1.4, 587.3, 0.07, 1.8);
    [[0.05, 420], [0.5, 560], [0.72, 700], [1.3, 500], [1.75, 820], [1.92, 980]].forEach(([q, f]) => nota(ctx, claro, t + q, f, f * 2.1, 0.035, 0.13)); // bolha: sobe rápido
  },
  // Eco: teclas de madeira, gotas e um fundo morno
  'abertura-eco': (ctx, t) => {
    const s = saidaComEco(ctx, 0.45), claro = saidaComEco(ctx, 0.65, 5000);
    [87.3, 130.8, 220].forEach((f) => nota(ctx, s, t, f, f, 0.05, 3.4, 0.4, 'triangle'));
    [[0.05, 174.6], [0.3, 261.6], [0.55, 220], [0.95, 392], [1.2, 349.2], [1.7, 523.3]].forEach(([q, f]) => madeira(ctx, claro, t + q, f, 0.12));
    [[0.42, 1250], [1.05, 1600], [1.5, 1050], [2.1, 1850], [2.32, 1400]].forEach(([q, f]) => nota(ctx, claro, t + q, f, f * 0.62, 0.025, 0.16)); // gota: desce rápido
  },
  // Aurora: vento, vozes altas que se abrem e estrelas
  'abertura-aurora': (ctx, t) => {
    const s = saidaComEco(ctx, 0.6, 3200), claro = saidaComEco(ctx, 0.7, 7000);
    vento(ctx, s, t, 4, 0.05);
    [[0, 123.5], [0.1, 185], [0.35, 277.2], [0.8, 370], [1.25, 466.2]].forEach(([q, f]) => {
      for (const d of [0.997, 1.003]) nota(ctx, s, t + q, f * d, f * d, 0.032, 4 - q, 0.5, 'triangle');
    });
    [[0.4, 1864.7], [0.9, 2217.5], [1.3, 1480], [1.7, 2793.8], [2.2, 2217.5]].forEach(([q, f]) => vidro(ctx, claro, t + q, f, 0.018, 1.6));
  },
  // abertura do tema escuro: cordas graves que crescem e toques de vidro por cima
  'abertura-escuro': (ctx, t) => {
    const s = saidaComEco(ctx, 0.5), claro = saidaComEco(ctx, 0.6, 6500); // a segunda saída deixa passar os agudos do vidro
    nota(ctx, s, t, 73.4, 73.4, 0.1, 4, 0.35);
    [110, 146.8, 220, 261.6, 329.6].forEach((f, i) => {
      const quando = t + i * 0.09, dura = 4 - i * 0.12;
      // cada corda são duas quase iguais: a diferença faz o som ondular
      for (const d of [0.996, 1.004]) nota(ctx, s, quando, f * d * 0.985, f * d, 0.034, dura, 0.45, 'sawtooth');
    });
    [[0.25, 1318.5], [0.6, 1760], [0.95, 1568], [1.35, 2093], [1.8, 2637]].forEach(([q, f]) => vidro(ctx, claro, t + q, f, 0.03, 1.8));
  },
};
let ctxSom, descanso;
async function tocarSom(nome) {
  if (!somLigado) return;
  try {
    const ctx = ctxSom = ctxSom || new AudioContext();
    clearTimeout(descanso);
    // o navegador pode segurar o som até o primeiro toque: se demorar, desiste, para não tocar atrasado
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((ok) => setTimeout(ok, 800))]);
    if (ctx.state !== 'running') return;
    SONS[nome](ctx, ctx.currentTime + 0.01);
    descanso = setTimeout(() => ctx.suspend(), 6000); // parado não gasta bateria
  } catch (e) {} // sem som, o app segue igual
}
function calarSom() { // corta o que estiver tocando
  clearTimeout(descanso);
  if (ctxSom) ctxSom.close();
  ctxSom = null;
}

// O mesmo toque pode pedir mais de um som (tocar + salvar + pagar): toca só o mais importante
const PESO = { toque: 1, salvou: 2, pago: 3 };
let somPedido = '';
function pedirSom(nome) {
  if (!somPedido) setTimeout(() => { const s = somPedido; somPedido = ''; tocarSom(s); }, 0);
  if (!somPedido || PESO[nome] > PESO[somPedido]) somPedido = nome;
}
document.addEventListener('click', (e) => {
  if (e.target.closest('button, summary, input[type="checkbox"]')) pedirSom('toque');
}, true);
