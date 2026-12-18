// Mascaramento de dados pessoais em textos de erro e log (LGPD).
// Embutido nos Code nodes antes dos demais arquivos de src/ pelo workflows/tools/build.py.

function maskPersonalData(text) {
  return String(text ?? '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/\+?\d[\d\s().-]{7,}\d/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[telefone]' : m));
}

if (typeof module !== 'undefined') module.exports = { maskPersonalData };
