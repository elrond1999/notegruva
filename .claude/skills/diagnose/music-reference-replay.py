"""Which pages should stand for a note set when a stray page is compared by music?

Treats every part page as a stray and scores it against every set, with other
choices of reference pages. Needs numpy. <dir> holds pages.json and matrix.f32
(music-matrix.mts) and meta.json (music-pages-meta.mts):

  python3 music-reference-replay.py <dir>

Prints counts and set titles only. No staff width and no arranger check, which
the real pass has. The truth is the set a page is in today.
"""
import json,collections,re,sys
import numpy as np
S=sys.argv[1]
pg=json.load(open(S+'/pages.json')); pg=pg if isinstance(pg,list) else pg['pages']
M=np.fromfile(S+'/matrix.f32',dtype=np.float32).reshape(len(pg),len(pg))
meta={p['id']:p for p in json.load(open(S+'/meta.json'))}
idx={p['id']:i for i,p in enumerate(pg)}
play=[p.get('playing',p.get('bars',0)) for p in pg]
PERC=re.compile('drum|perc|cymbal|timpani|mallet|bell|tambour|triangle|snare|toms|glock|xylo|vibra|marimba|chime',re.I)
sets=collections.defaultdict(list)
for p in pg:
    m=meta.get(p['id'])
    if m and not m['holder']: sets[m['sid']].append(p['id'])
def voice(m):
    i=m['ins']
    return None if not i or m['cat']!='instrument' else (i['name'],i.get('key'),i.get('voice'),i.get('clef'))
def today(ids):
    n=[i for i in ids if meta[i]['named']]
    return sorted(n,key=lambda i:(meta[i]['printedPage'] or 99,i))[:3]
def pick(pid,ids,cap):
    a=[i for i in ids if i!=pid]
    pp=meta[pid]['printedPage']
    a.sort(key=lambda i:(0 if pp is not None and meta[i]['printedPage']==pp else 1,abs(play[idx[i]]-play[idx[pid]]),i))
    return a[:cap]
def score(pid,ids,cap,best1):
    r=pick(pid,ids,cap)
    if not r: return None
    x=np.sort(M[idx[pid],[idx[i] for i in r]])[::-1]
    return float(x[0]) if best1 or len(x)==1 else float(x[:2].mean())
big={s for s,v in sets.items() if len(v)>=10}
tests={}
allp=[i for s in big for i in sets[s] if meta[i]['cat']=='instrument']
tests['all part pages']=allp
tests['not named (hard)']=[i for s in big for i in sets[s] if not meta[i]['named'] and meta[i]['cat'] in('instrument',None)]
tests['printed page 2+']=[i for i in allp if (meta[i]['printedPage'] or 0)>=2]
def run(name,refs,cap,best1,place,lead):
    print(f'\n{name} | pages to read {sum(len(v) for v in refs.values())} | bar {place}/{lead}')
    for t,ps in tests.items():
        ok=bad=ghost=0;own=[]
        for p in ps:
            o=meta[p]['sid']
            sc=sorted(((score(p,r,cap,best1) or 0,s) for s,r in refs.items()),reverse=True)
            own.append(next(a for a,s in sc if s==o))
            def clear(l): return l[0][0]>=place and l[0][0]-l[1][0]>=lead
            if clear(sc):
                if sc[0][1]==o: ok+=1
                else: bad+=1
            g=[x for x in sc if x[1]!=o]
            if clear(g): ghost+=1
        n=len(ps)
        print(f'  {t:20} n={n:5} right {ok:5} ({100*ok/n:.0f}%) wrong {bad:3} wrong-if-no-set {ghost:3} median own {np.median(own):.1f}')
PRI=['flute','clarinet','alto sax','trumpet','cornet','oboe','tenor sax','trombone','euphonium','baritone','horn','baritone sax','bassoon','tuba']
def order(ids):
    v=collections.defaultdict(list)
    for i in ids:
        if voice(meta[i]): v[voice(meta[i])].append(i)
    c=[(n,x) for n,x in v.items() if any(meta[i]['named'] for i in x) and not PERC.search(n[0])]
    if not c: return []
    med=sorted(len(x) for _,x in c)[len(c)//2]
    c=[t for t in c if med*.5<=len(t[1])<=med*1.5] or c
    c.sort(key=lambda t:(PRI.index(t[0][0]) if t[0][0] in PRI else 50,t[0][2] or 1,str(t[0])))
    out=[];fam=set()
    for n,x in c:
        g=meta[x[0]]['ins']['group']
        if g in fam: continue
        fam.add(g);out.append(x)
    return out
def vouch(a,b): return [i for i in a if max(M[idx[i],idx[j]] for j in b)>=25]
reads={};ref={};one={}
for s,v in sets.items():
    c=order(v)[:3]; one[s]=c[0] if c else today(v)
    got=[];done=None
    for k,x in enumerate(c):
        got.append(x)
        for y in got[:-1]:
            a,b=vouch(x,y),vouch(y,x)
            sh,ls=(a,x) if len(x)<=len(y) else (b,y)
            if len(sh)==len(ls): done=a+b;break
        if done: break
    ref[s]=done
    reads[s]=set(i for x in got for i in x)|set(today(v))
print('strong sets',sum(1 for s in sets if ref[s]),'of',len(sets),'; with 10+ pages',sum(1 for s in big if ref[s]),'of',len(big))
print('pages read: today',sum(len(today(v)) for v in sets.values()),'new',sum(map(len,reads.values())), 'median per strong set',np.median([len(reads[s]) for s in sets if ref[s]]),'max',max(map(len,reads.values())))
T3={s:today(v) for s,v in sets.items()}
ALL={s:[i for i in v if meta[i]['named']] for s,v in sets.items()}
new={s:list(dict.fromkeys((ref[s] or [])+[i for i in reads[s] if meta[i]['named']])) for s in sets}
newall={s:list(dict.fromkeys((ref[s] or [])+ALL[s])) for s in sets}
used=set(i for d in (T3,one,new) for v in d.values() for i in v)|set(i for v in reads.values() for i in v)
for t in list(tests): tests[t]=[i for i in tests[t] if i not in used]
for n,r in (('today (3 named)',T3),('one voice alone',one),('NEW fresh library',new),('today, all read (pilot)',ALL),('NEW, all read (pilot)',newall)):
    run(n,r,6,False,25,15)
title={s:meta[v[0]]['title'] for s,v in sets.items()}
def wrong(refs):
    c=collections.Counter()
    for p in set(tests['not named (hard)']+tests['all part pages']):
        o=meta[p]['sid']; sc=sorted(((score(p,r,6,False) or 0,s) for s,r in refs.items()),reverse=True)
        if sc[0][0]>=25 and sc[0][0]-sc[1][0]>=15 and sc[0][1]!=o: c[(title[o],title[sc[0][1]])]+=1
    return c.most_common()
for n,r in (('today',T3),('new',new),('pilot today',ALL),('pilot new',newall)): print(n,wrong(r))
