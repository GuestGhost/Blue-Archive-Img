import csv,json,sys
from pathlib import Path
rows=[]
with open(sys.argv[1],encoding='utf-8-sig') as f:
 for row in csv.DictReader(f):
  drops=[dict(mission=d['m'],expected=d['expected'],label=d['label']) for d in json.loads(row['drops_json'])]
  rows.append(dict(category=row['category'],tier=int(row['tier']),name_ko=row['name_ko'],mission_drops=drops))
if len(rows)!=99 or len({(r['category'],r['tier']) for r in rows})!=99:
 raise ValueError('99개 분류·티어 조합을 확인하세요')
Path(__file__).with_name('farming.js').write_text('const FARMING_DATA = '+json.dumps(rows,ensure_ascii=False,indent=2)+';\n',encoding='utf8')
