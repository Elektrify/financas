/* Sons do app, criados na hora (sem arquivos de áudio): 'toque' (batidinha macia), 'salvou' (duas notas)
   e 'pago' (quatro notas com eco). A escolha fica no localStorage ('sons'). Volume = o de mídia do celular. */
let somLigado = true;
try { somLigado = localStorage.getItem('sons') !== 'nao'; } catch (e) {}

function aplicarSom(sim) {
  somLigado = sim;
  try { localStorage.setItem('sons', sim ? 'sim' : 'nao'); } catch (e) {}
}

// saída com eco suave e sem agudos, para dar o clima de computador dos anos 2000
function saidaComEco(ctx, eco) {
  const filtro = ctx.createBiquadFilter(), atraso = ctx.createDelay(1), volta = ctx.createGain(), nivel = ctx.createGain();
  filtro.type = 'lowpass'; filtro.frequency.value = 1900; filtro.Q.value = 0.3;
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
};
let ctxSom, descanso;
async function tocarSom(nome) {
  if (!somLigado) return;
  try {
    ctxSom = ctxSom || new AudioContext();
    clearTimeout(descanso);
    if (ctxSom.state !== 'running') await ctxSom.resume();
    SONS[nome](ctxSom, ctxSom.currentTime + 0.01);
    descanso = setTimeout(() => ctxSom.suspend(), 3500); // parado não gasta bateria
  } catch (e) {} // sem som, o app segue igual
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
