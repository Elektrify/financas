/* Temas. A escolha fica no localStorage: '' (automático), 'claro' (Aero), 'escuro' (Dark Aero), 'eco' ou 'aurora'.
   data-tema = o que eu escolhi; data-visual = o que está na tela (o CSS só olha este).
   Roda antes de desenhar, para não piscar. */
const COR_BARRA = { claro: '#8fd8ff', escuro: '#0a0b0d', eco: '#eefbe2', aurora: '#0b0920' };
const celularEscuro = matchMedia('(prefers-color-scheme: dark)');
function vestirTema() {
  const r = document.documentElement.dataset;
  r.visual = COR_BARRA[r.tema] ? r.tema : celularEscuro.matches ? 'escuro' : 'claro';
  document.querySelector('meta[name="theme-color"]').content = r.abertura && r.visual === 'escuro' ? '#000000' : COR_BARRA[r.visual];
}
try {
  document.documentElement.dataset.tema = localStorage.getItem('tema') || '';
  document.documentElement.dataset.movimento = localStorage.getItem('movimento') || 'sim';
  // abertura: uma vez por vez que o app abre do zero, e nunca com "reduzir movimento" ligado no celular
  if (!sessionStorage.getItem('abriu') && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.documentElement.dataset.abertura = 'sim';
  }
  sessionStorage.setItem('abriu', '1');
} catch (e) {}
vestirTema();
celularEscuro.addEventListener('change', vestirTema);
