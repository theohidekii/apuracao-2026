"""Monta tools/dados-2026/exterior.json: as ~186 localidades de votação no exterior com país, coordenadas e votos de 2026.

Uso: python -I tools/exterior.py <etapa>
  geo      localiza cada cidade (Nominatim/OpenStreetMap, 1 requisição por segundo) -> tools/_cache2026/geo.json
  votos    baixa o resultado de Presidente de cada cidade em 2026 (TSE)           -> tools/_cache2026/ext/<cod>.json
  montar   junta tudo em tools/dados-2026/exterior.json (depois: npm run db:carregar)
"""
import json, os, sys, time, urllib.parse, urllib.request, urllib.error

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(RAIZ, 'tools', '_cache2026')
os.makedirs(os.path.join(CACHE, 'ext'), exist_ok=True)
BASE = 'https://resultados.tse.jus.br/oficial/ele2026'
UA = {'User-Agent': 'apuracao-dev/1.0 (projeto pessoal de visualizacao eleitoral)'}

def get(url, headers=UA, tent=5):
    espera = 30
    for _ in range(tent):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=40) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            if e.code in (429, 503): print('pausa', espera, flush=True); time.sleep(espera); espera = min(espera * 2, 300); continue
            raise
        except Exception: time.sleep(3)
    raise RuntimeError(url)

def cidades():
    d = json.loads(get(BASE + '/6257/config/mun-e006257-cm.json').decode('utf-8'))
    z = [a for a in d['abr'] if a['cd'] == 'zz'][0]
    return [{'cod': m['cd'], 'nome': m['nm']} for m in z['mu']]

# nomes do TSE que o OpenStreetMap não acha de primeira (nome em português -> consulta melhor)
AJUSTE = {'ASSUNÇÃO': 'Asunción, Paraguai', 'ANCARA': 'Ankara', 'ARGEL': 'Argel, Argélia', 'ADIS ABEBA': 'Adis Abeba', 'AMÃ': 'Amã, Jordânia',
          'ARTIGAS': 'Artigas, Uruguai', 'ASTANA': 'Astana', 'ABIDJÃ': 'Abidjan',
          'HELSINQUE': 'Helsinque, Finlândia', 'MADRI': 'Madrid, Espanha', 'RIO BRANCO': 'Rio Branco, Cerro Largo, Uruguai', 'SÃO JOSÉ': 'San José, Costa Rica',
          'SANTIAGO': 'Santiago, Chile', 'SAINT JOHNS': "St. John's, Antígua e Barbuda", 'CASTRIES': 'Castries, Santa Lúcia', 'RAMALLAH': 'Ramallah, Palestina',
          'ST GEORGES DE LOYAPOCK': 'Saint-Georges, Guiana Francesa'}

def geo():
    f = os.path.join(CACHE, 'geo.json'); g = json.load(open(f, encoding='utf-8')) if os.path.exists(f) else {}
    for c in cidades():
        if c['cod'] in g and g[c['cod']]: continue
        q = AJUSTE.get(c['nome'], c['nome'].title())
        url = 'https://nominatim.openstreetmap.org/search?' + urllib.parse.urlencode({'q': q, 'format': 'jsonv2', 'limit': 1, 'addressdetails': 1, 'accept-language': 'pt-BR', 'featureType': 'city'})
        r = json.loads(get(url).decode('utf-8'))
        if not r:   # sem filtro de tipo
            time.sleep(1.1)
            r = json.loads(get(url.replace('&featureType=city', '')).decode('utf-8'))
        if r:
            a = r[0]['address']
            g[c['cod']] = {'lat': float(r[0]['lat']), 'lon': float(r[0]['lon']), 'pais': a.get('country', ''), 'cc': a.get('country_code', '').upper(), 'achou': r[0].get('name', '')}
        else: g[c['cod']] = None
        json.dump(g, open(f, 'w', encoding='utf-8'), ensure_ascii=False)
        time.sleep(1.1)
    print('localizadas:', sum(1 for v in g.values() if v), 'de', len(g), '| sem resultado:', [c['nome'] for c in cidades() if not g.get(c['cod'])])

def votos():
    for c in cidades():
        f = os.path.join(CACHE, 'ext', c['cod'] + '.json')
        if os.path.exists(f): continue
        b = get(f"{BASE}/6257/dados/zz/zz{c['cod']}-c0001-e006257-u.json", headers={'User-Agent': 'Mozilla/5.0'})
        if b:
            d = json.loads(b.decode('utf-8')); lista = []
            for a in d['carg'][0]['agr']:
                for p in a['par']:
                    for x in p['cand']: lista.append({'sq': x['sqcand'], 'n': x['n'], 'nm': x['nmu'], 'partido': p['sg'], 'votos': int(x['vap'])})
            lista.sort(key=lambda x: -x['votos'])
            json.dump({'lista': lista, 'eleitores': int(d['e']['te']), 'secoes': int(d['s']['ts']), 'comparecimento': int(d['e']['c'])}, open(f, 'w', encoding='utf-8'), ensure_ascii=False)
        else: open(f, 'w').write('null')
        time.sleep(0.35)
    print('votos baixados')

NOMES = {'PS': 'Palestina', 'MM': 'Mianmar', 'PL': 'Polônia', 'GF': 'Guiana Francesa'}

def montar():
    g = json.load(open(os.path.join(CACHE, 'geo.json'), encoding='utf-8'))
    out = []
    for c in cidades():
        v = os.path.join(CACHE, 'ext', c['cod'] + '.json')
        d = json.load(open(v, encoding='utf-8')) if os.path.exists(v) else None
        loc = g.get(c['cod'])
        if not d or not loc: continue
        out.append({'cod': c['cod'], 'nome': c['nome'].title(), 'pais': NOMES.get(loc['cc'], loc['pais']), 'cc': loc['cc'], 'lat': round(loc['lat'], 3), 'lon': round(loc['lon'], 3),
                    'eleitores': d['eleitores'], 'secoes': d['secoes'], 'tot26': sum(x['votos'] for x in d['lista']),
                    'lista': d['lista'][:6]})
    f = os.path.join(RAIZ, 'tools', 'dados-2026', 'exterior.json')
    json.dump(out, open(f, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    print(f, os.path.getsize(f) // 1024, 'KB |', len(out), 'cidades |', len({c['cc'] for c in out}), 'países')

{'geo': geo, 'votos': votos, 'montar': montar}.get(sys.argv[1] if len(sys.argv) > 1 else '', lambda: print(__doc__))()
