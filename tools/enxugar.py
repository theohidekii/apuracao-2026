"""Compacta os resultados por município dos arquivos de tools/dados-2026.

Antes, cada município guardava a lista completa de objetos (nome, partido, foto, votos... repetidos 5.571 vezes).
Agora cada município guarda só pares [número, votos] e o arquivo traz uma tabela "tab" com nome, partido e foto de cada candidato:
  presidente:               tab = { "*": { "13": ["LULA", "PT", "<sq>"], ... } }
  governador/senador (UF):  tab = { "SP": { "10": [...] }, "MG": { ... } }
Candidatos com 0 voto no município não são gravados. O navegador (historico.js) reexpande no carregamento, então nada muda
para o resto do código. Idempotente: arquivo já compactado é ignorado.

Uso: python -I tools/enxugar.py            (todos os arquivos)
     python -I tools/enxugar.py <arquivo>  (um só)
Rode depois de tools/baixar_2026.py (e antes de npm run db:carregar).
"""
import glob, json, os, sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def compactar(caminho):
    d = json.load(open(caminho, encoding='utf-8'))
    if 'mun' not in d or 'tab' in d:
        return None
    antes = os.path.getsize(caminho)
    pres = d['cargo'].lower().startswith('presidente')
    tab = {}

    def registra(chave, c):
        tab.setdefault(chave, {}).setdefault(c['n'], [c['nm'], c['partido'], c.get('sq', '')])

    if pres:
        for c in d['brasil']: registra('*', c)
    else:
        for uf, lista in d['uf'].items():
            for c in lista: registra(uf, c)
    for uf, municipios in d['mun'].items():
        for cod, lista in municipios.items():
            chave = '*' if pres else uf
            for c in lista: registra(chave, c)                     # candidato que só aparece no município também entra
            municipios[cod] = [[c['n'], c['votos']] for c in lista if c['votos'] > 0]
    d['tab'] = tab
    json.dump(d, open(caminho, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    return antes, os.path.getsize(caminho)


if __name__ == '__main__':
    alvos = sys.argv[1:] or sorted(glob.glob(os.path.join(RAIZ, 'tools', 'dados-2026', '*-t[12].json')))
    for a in alvos:
        r = compactar(a)
        print(os.path.basename(os.path.dirname(a)) + '/' + os.path.basename(a), 'já compactado' if r is None else f'{r[0] // 1024} KB -> {r[1] // 1024} KB')
