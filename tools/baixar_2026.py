"""Baixa do TSE os dados do 1º turno de 2026, com limite de taxa e recuo em 429.

Uso: python -I tools/baixar_2026.py <etapa> [cache_dir]
  cand    lista oficial de candidaturas (dados abertos)      -> tools/dados-2026/candidatos.json
  fotos   fotos de presidente, governador e senador           -> assets/fotos/<sq>.jpeg
  uf      resultados por UF/Brasil/exterior (todos os cargos) -> tools/dados-2026/<cargo>-t1.json
  mun     resultados por município (presidente, gov., senado) -> acrescenta "mun" aos mesmos arquivos
  fotos-dep   fotos de deputados (milhares de arquivos, bem mais lento)
Etapas são retomáveis: o que já foi baixado em <cache_dir> não é pedido de novo.
"""
import csv, io, json, os, sys, time, threading, urllib.request, urllib.error, zipfile
from concurrent.futures import ThreadPoolExecutor

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = 'https://resultados.tse.jus.br/oficial/ele2026'
UA = {'User-Agent': 'Mozilla/5.0'}
RPS = float(os.environ.get('RPS', 6))                        # o Akamai do TSE devolve 429 acima disso por muito tempo
UFS = 'ac al ap am ba ce df es go ma mt ms mg pa pb pr pe pi rj rn rs ro rr sc sp se to'.split()
CARGOS = {  # nome: (eleição, cód. cargo)
    'presidente': ('6257', '0001'), 'governador': ('6259', '0003'), 'senador': ('6259', '0005'),
    'deputado-federal': ('6259', '0006'), 'deputado-estadual': ('6259', '0007'), 'deputado-distrital': ('6259', '0008')}

etapa = sys.argv[1] if len(sys.argv) > 1 else ''
cache_dir = sys.argv[2] if len(sys.argv) > 2 and sys.argv[2] else os.path.join(RAIZ, 'tools', '_cache2026')
os.makedirs(cache_dir, exist_ok=True)

# ---------- requisições educadas ----------
_lock, _prox, _pausa = threading.Lock(), [0.0], [0.0]
def get(url, tent=6):
    espera = 30
    for i in range(tent):
        with _lock:
            t = max(time.time(), _prox[0], _pausa[0]); _prox[0] = t + 1 / RPS
        time.sleep(max(0, t - time.time()))
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            if e.code == 429:
                with _lock: _pausa[0] = time.time() + espera
                print(f'429 em {url[-50:]}: pausa {espera}s', flush=True); espera = min(espera * 2, 300); continue
            print('HTTP', e.code, url[-50:], flush=True)
        except Exception as e:
            print('erro', type(e).__name__, url[-50:], flush=True); time.sleep(3)
    raise RuntimeError('desisti de ' + url)

def pool(itens, fn, n=4):
    feitos = [0]
    def w(x):
        fn(x); feitos[0] += 1
        if feitos[0] % 500 == 0: print(f'  {feitos[0]}/{len(itens)}', flush=True)
    with ThreadPoolExecutor(n) as ex: list(ex.map(w, itens))

# ---------- candidaturas ----------
def candidaturas():
    z = zipfile.ZipFile(io.BytesIO(get('https://cdn.tse.jus.br/estatistica/sead/odsele/consulta_cand/consulta_cand_2026.zip')))
    saida = {}
    with z.open('consulta_cand_2026_BRASIL.csv') as f:
        for r in csv.DictReader(io.TextIOWrapper(f, encoding='latin1', newline=''), delimiter=';'):
            cargo = r['DS_CARGO'].strip().lower().replace(' ', '-')
            if cargo.startswith(('vice', '1', '2')): continue
            saida.setdefault(cargo, []).append({'sq': r['SQ_CANDIDATO'], 'n': r['NR_CANDIDATO'], 'nm': r['NM_URNA_CANDIDATO'],
                'nome': r['NM_CANDIDATO'], 'partido': r['SG_PARTIDO'], 'uf': r['SG_UF'], 'situacao': r['DS_SITUACAO_CANDIDATURA'],
                'genero': r['DS_GENERO']})
    os.makedirs(os.path.join(RAIZ, 'tools', 'dados-2026'), exist_ok=True)
    with open(os.path.join(RAIZ, 'tools', 'dados-2026', 'candidatos.json'), 'w', encoding='utf-8') as f:
        json.dump(saida, f, ensure_ascii=False, separators=(',', ':'))
    print({k: len(v) for k, v in saida.items()})
    return saida

# ---------- fotos ----------
def fotos(cargos):
    cands = json.load(open(os.path.join(RAIZ, 'tools', 'dados-2026', 'candidatos.json'), encoding='utf-8'))
    pasta = os.path.join(RAIZ, 'assets', 'fotos'); os.makedirs(pasta, exist_ok=True)
    itens = []
    for cg in cargos:
        for c in cands.get(cg, []):
            if not os.path.exists(os.path.join(pasta, c['sq'] + '.jpeg')): itens.append((cg, c))
    print('fotos a baixar:', len(itens), flush=True)
    falta = []
    def um(x):
        cg, c = x
        url = f"{BASE}/6257/fotos/br/{c['sq']}.jpeg" if cg == 'presidente' else f"{BASE}/6259/fotos/{c['uf'].lower()}/{c['sq']}.jpeg"
        b = get(url)
        if b: open(os.path.join(pasta, c['sq'] + '.jpeg'), 'wb').write(b)
        else: falta.append(c['sq'])
    pool(itens, um)
    print('sem foto no TSE:', len(falta))

# ---------- resultados ----------
def resumir(b):
    d = json.loads(b.decode('utf-8')); out = []   # os JSON de 2026 vêm em UTF-8 (os CSVs de dados abertos é que são Latin-1)
    for a in d['carg'][0]['agr']:
        for p in a['par']:
            for c in p['cand']:
                out.append({'sq': c['sqcand'], 'n': c['n'], 'nm': c['nmu'], 'partido': p['sg'], 'votos': int(c['vap']), 'st': c['st']})
    out.sort(key=lambda c: -c['votos'])
    return {'lista': out, 'idg': d['idg'], 'gerado': d['dg'] + ' ' + d['hg'], 'secoes': float(d['s']['pstn'].replace(',', '.')), 'eleitorado': int(d['e']['te'])}

def arq_cache(cargo, esc):
    p = os.path.join(cache_dir, cargo); os.makedirs(p, exist_ok=True); return os.path.join(p, esc + '.json')

def baixar_escopo(cargo, uf, cod=None):
    ele, cg = CARGOS[cargo]
    esc = (uf + cod) if cod else uf
    f = arq_cache(cargo, esc)
    if os.path.exists(f): return
    b = get(f'{BASE}/{ele}/dados/{uf}/{esc}-c{cg}-e00{ele}-u.json')
    if b: json.dump(resumir(b), open(f, 'w', encoding='utf-8'), ensure_ascii=False)
    else: open(f, 'w').write('null')

def ler(cargo, esc):
    f = arq_cache(cargo, esc)
    if not os.path.exists(f): return None
    return json.load(open(f, encoding='utf-8'))

def montar(cargo):
    """junta o cache em tools/dados-2026/<cargo>-t1.json (depois: enxugar.py e supabase-carregar.js)"""
    mapa = json.load(open(os.path.join(RAIZ, 'assets', 'mapa-mun.json')))
    res = {'cargo': cargo.title(), 'turno': 1, 'ano': 2026, 'brasil': [], 'uf': {}, 'secoes': {}}
    if cargo == 'presidente':
        b = ler(cargo, 'br'); res['brasil'] = b['lista'] if b else []
        if b: res['gerado'] = b['gerado']
        z = ler(cargo, 'zz')
        if z: res['uf']['ZZ'] = z['lista']
    mun = {}
    for u in UFS:
        r = ler(cargo, u)
        if r: res['uf'][u.upper()] = r['lista']; res['secoes'][u.upper()] = r['secoes']
        for cod in mapa.get(u.upper(), {}):
            m = ler(cargo, u + cod)
            if m: mun.setdefault(u.upper(), {})[str(int(cod))] = m['lista']
    if mun: res['mun'] = mun
    saida = os.path.join(RAIZ, 'tools', 'dados-2026', f'{cargo}-t1.json')
    json.dump(res, open(saida, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(saida, os.path.getsize(saida) // 1024, 'KB', '| UFs', len(res['uf']), '| municípios', sum(len(v) for v in mun.values()))

def resultados_uf():
    itens = [('presidente', 'br'), ('presidente', 'zz')] + [('presidente', u) for u in UFS] + [(c, u) for c in ('governador', 'senador') for u in UFS]
    pool(itens, lambda x: baixar_escopo(*x))
    for c in CARGOS: montar(c)

def resultados_dep():
    itens = [(c, u) for c in ('deputado-federal', 'deputado-estadual') for u in UFS] + [('deputado-distrital', 'df')]
    pool(itens, lambda x: baixar_escopo(*x))
    for c in ('deputado-federal', 'deputado-estadual', 'deputado-distrital'): montar(c)

def fotos_eleitos():
    """fotos só de quem foi eleito (deputados): ~1.600 arquivos, em vez de ~19.500"""
    pasta = os.path.join(RAIZ, 'assets', 'fotos'); os.makedirs(pasta, exist_ok=True)
    itens = []
    for c in ('deputado-federal', 'deputado-estadual', 'deputado-distrital'):
        d = json.load(open(os.path.join(RAIZ, 'tools', 'dados-2026', c + '-t1.json'), encoding='utf-8'))
        for uf, lista in d['uf'].items():
            for x in lista:
                if x['st'].lower().startswith('eleito') and not os.path.exists(os.path.join(pasta, x['sq'] + '.jpeg')): itens.append((uf, x['sq']))
    print('fotos de eleitos a baixar:', len(itens), flush=True)
    sem = []
    def um(x):
        b = get(f'{BASE}/6259/fotos/{x[0].lower()}/{x[1]}.jpeg')
        if b: open(os.path.join(pasta, x[1] + '.jpeg'), 'wb').write(b)
        else: sem.append(x[1])
    pool(itens, um)
    print('sem foto no TSE:', len(sem))

def resultados_mun(cargos):
    mapa = json.load(open(os.path.join(RAIZ, 'assets', 'mapa-mun.json')))
    for c in cargos:
        itens = [(c, u, cod) for u in UFS for cod in mapa[u.upper()]]
        itens = [i for i in itens if not os.path.exists(arq_cache(c, i[1] + i[2]))]
        print(c, 'municípios a baixar:', len(itens), flush=True)
        pool(itens, lambda x: baixar_escopo(*x))
        montar(c)

if etapa == 'cand': candidaturas()
elif etapa == 'fotos': fotos(['presidente', 'governador', 'senador'])
elif etapa == 'fotos-dep': fotos(['deputado-federal', 'deputado-estadual', 'deputado-distrital'])
elif etapa == 'uf': resultados_uf()
elif etapa == 'dep': resultados_dep()
elif etapa == 'fotos-eleitos': fotos_eleitos()
elif etapa == 'mun': resultados_mun(sys.argv[3].split(',') if len(sys.argv) > 3 else ['presidente', 'governador', 'senador'])
else: print(__doc__)
