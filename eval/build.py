"""Rebuild the historical v2 answer-key draft from the author's row definitions."""
import argparse
import csv
import json
import re
import subprocess
from pathlib import Path

from keys_data import SPECS
from reviews import REVIEWS


def pages(spec, pdf_dir, page_dir):
    if pdf_dir is None:
        text = (page_dir / f"page_{spec[-3:]}.txt").read_text(encoding="utf-8")
    else:
        text = subprocess.run(
            ["pdftotext", "-layout", str(pdf_dir / f"{spec}.pdf"), "-"],
            check=True, capture_output=True, text=True, encoding="utf-8",
        ).stdout
    return [re.sub(r"\s+", " ", page) for page in text.split("\f")]


def has(text,tok):
    t=text.replace('−','-').replace('–','-')
    return re.search(r'(?<![\d.])'+re.escape(tok)+r'(?![\d])',t) is not None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--pages", type=Path, default=Path(__file__).resolve().parent / "pages",
                         help="Directory of page_NNN.txt files (defaults to the bundled pages)")
    sources.add_argument("--pdfs", type=Path, help="Read PDFs instead using pdftotext -layout")
    parser.add_argument("--out", type=Path, required=True, help="Output directory for the v2 draft")
    args = parser.parse_args()
    out = args.out
    out.mkdir(parents=True, exist_ok=True)
    doc={'schema_version':'extraction_answer_key_v2','status':'DRAFT v2 - round 1 corrections applied; 3 rows to recheck, 14 rows not yet reviewed','source':'Written by hand from the CSP-EN-301..310 PDFs; numbers auto-checked against the cited page text','specs':[]}
    rows_req=[];rows_fact=[];miss=[]
    for spec,reqs in SPECS.items():
        pg=pages(spec, args.pdfs, args.pages); sp={'spec_id':spec,'pdf':f'{spec}.pdf','pages':len([p for p in pg if p.strip()]),'requirements':[]}
        for r in reqs:
            rid=f"{spec}-{r['id']}"; facts=[]
            for i,tup in enumerate(r['facts'],1):
                kind,param,op,val,unit,page=tup[:6]
                f=dict(fact_id=f"{rid}-F{i:02d}",kind=kind,parameter=param,operator=op,value=val,unit=unit,page=page)
                if len(tup)>6: f['note']=tup[6]
                nums=[]
                if isinstance(val,list): nums=val
                elif isinstance(val,(int,float)) and not isinstance(val,bool): nums=[val]
                for n in nums:
                    cands={str(abs(n)),f"{abs(n):,}".replace(',',',')}
                    if isinstance(n,float) and n==int(n): cands.add(str(int(abs(n))))
                    if not any(has(pg[page-1],c) for c in cands): miss.append((f['fact_id'],param,n,page))
                facts.append(f)
            req=dict(req_id=rid,test_item=r['item'],bank_id=r['bank'],requested_method=r['method'],alternative_methods=r['alts'],pages=r['pages'],source_sections=r['section'],facts=facts,review_flags=r['flags'],review=(dict(ok=REVIEWS[rid][0],reviewer=REVIEWS[rid][1],comment=REVIEWS[rid][2],resolution=REVIEWS[rid][3],needs_recheck=REVIEWS[rid][4]) if rid in REVIEWS else None),review_status=('revised - recheck' if rid in REVIEWS and REVIEWS[rid][4] else 'reviewed' if rid in REVIEWS else 'pending'))
            sp['requirements'].append(req)
            rv=REVIEWS.get(rid); rows_req.append([rid,r['item'],r['bank'] or '',r['method'],' | '.join(r['alts']),','.join(map(str,r['pages'])),r['section'],len(facts),' | '.join(r['flags']),rv[0] if rv else '',rv[2] if rv else '',rv[1] if rv else '',rv[3] if rv else '','recheck' if rv and rv[4] else ''])
            for f in facts: rows_fact.append([rid,f['fact_id'],r['item'],f['kind'],f['parameter'],f['operator'],json.dumps(f['value'],ensure_ascii=False) if isinstance(f['value'],list) else f['value'],f['unit'] or '',f['page'],'','',''])
        doc['specs'].append(sp)
    (out/'answer_key_extraction_v2.json').write_text(json.dumps(doc,indent=1,ensure_ascii=False), encoding="utf-8")
    H1=['req_id','test_item','bank_id','requested_method','alternative_methods','pdf_pages','sections','n_facts','author_flags','reviewer_ok (Y/N)','reviewer_comment','reviewer_initials','author_resolution','status']
    H2=['req_id','fact_id','test_item','kind','parameter','operator','value','unit','pdf_page','reviewer_ok (Y/N)','reviewer_comment','reviewer_initials']
    for name,h,rows in (('requirements',H1,rows_req),('facts',H2,rows_fact)):
        with open(out/f'answer_key_{name}.csv','w',newline='',encoding='utf-8-sig') as fh:
            w=csv.writer(fh); w.writerow(h); w.writerows(rows)
    print(len(rows_req),'requirements',len(rows_fact),'facts'); print('numbers not found on cited page:',len(miss))
    for m in miss: print('  ',m)



if __name__ == "__main__":
    main()
