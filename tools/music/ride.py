#!/usr/bin/env python3
"""The music of the game: Richard Wagner, Ride of the Valkyries (1856, free of rights), arranged and played by this script.

usage: python3 tools/music/ride.py [far] [open] [punk] [party]      (all of them without a name; needs numpy, scipy, timidity
with the FluidR3 sound set, and ffmpeg). It writes music/<name>.mp3:
  far    the first screen: the tune is slow and far away (a loop)
  open   the scene before level 1, on the scene's own clock; it runs into the first bar of punk
  punk   in flight, levels 1 to 20 (a loop)
  party  the scene after level 10, on the scene's own clock
"""
import sys
from syn import *
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../music/')
# the tune: each row is a bar of three short notes (dotted 8th, 16th, 8th) and two long ones
RIDE=[['B3','F#3','B3','D4','B3'],['D4','B3','D4','F#4','D4'],['F#4','D4','F#4','A4','A3'],['D4','A3','D4','F#4',None]]
MAJOR=[['B3','F#3','B3','D#4','B3'],['D#4','B3','D#4','F#4','D#4'],['F#4','D#4','F#4','B4',None]]
LEN=[1.5,.5,1,3,3]
CHORDS=[['B1','B1'],['B1','G1'],['D2','D2'],['D2','F#1']]
def tr(x,k): return None if x is None else m(x)+k
def row_notes(row,t,e,shift=0,vel=100,last=3,gap=.96):
    o=[];x=0
    for i,(q,l) in enumerate(zip(row,LEN)):
        if q is not None:
            d=l
            if i==4 or (i==3 and row[4] is None): d=last if i==4 else last+3
            o.append((t+x*e,d*e*gap,m(q)+shift,vel))
        x+=l
    return o
# ---- instruments
def ks(q,sec,damp=.996,bright=.5):   # a plucked string
    f=hz(q); n=int(sec*SR); P=SR/f-.5; d=int(P); fr=P-d; ex=lp(rng.uniform(-1,1,d+2),2500+6000*bright,1); x=np.zeros(n); x[:d+2]=ex[:min(n,d+2)]
    a=np.zeros(d+3); a[0]=1; a[d]=-damp*.5*(1-fr); a[d+1]=-damp*.5; a[d+2]=-damp*.5*fr
    return lfilter([1],a,x)
def amp(x,drive=9):   # valve amplifier and loudspeaker box
    x=hp(x,110); x=np.tanh(x*drive); x=np.tanh((x+.12)*2.2)-np.tanh(.12*2.2); x=hp(x,85); y=lp(x,4300,4); return y+bp(y,1700,3300,1)*.7-bp(y,350,600,1)*.25
def gtr(M,t,root,sec,mute=False,g=1,oct=True,one=False):   # a power chord, played twice, once for each side
    for side in(-1,1):
        n=int((sec+.05)*SR); x=np.zeros(n)
        for k,q in enumerate([m(root)] if one else [m(root),m(root)+7]+([m(root)+12] if oct else [])):
            s=ks(q+side*.03+rng.normal()*.02,n/SR,.965 if mute else .9985,.25 if mute else .7); st=int((k*.003+(.004+rng.random()*.006 if side>0 else 0))*SR); x[st:]+=s[:n-st]
        e=np.exp(-np.arange(n)/SR/.055) if mute else 1
        M.add('gL' if side<0 else 'gR',t,x*e*env(n,.001,9,1,.02)*g*(1.5 if one else 1),1,side*.85)
def guitars(M):
    if 'gL' not in M.b: return np.zeros((M.n,2))
    g=np.stack([amp(M.b['gL'].sum(1)),amp(M.b['gR'].sum(1))],1); return g+g[:,::-1]*.12
def crash(v=1):
    n=int(2.2*SR); t=np.arange(n)/SR; return (hp(rng.normal(size=n),3200)*np.exp(-t/.55)+bp(rng.normal(size=n),500,1500)*np.exp(-t/.07))*v*.22
def tom(q,v=1):
    n=int(.5*SR); t=np.arange(n)/SR; f=hz(q); return np.tanh((np.sin(2*np.pi*np.cumsum(f*(1+.7*np.exp(-t/.03)))/SR)*np.exp(-t/.14)+lp(rng.normal(size=n),900)*np.exp(-t/.02)*.5)*1.6)*v
def howl(sec,a='F#5',b='B4'):   # a guitar too close to its loudspeaker
    n=int(sec*SR); t=np.arange(n)/SR; x=np.sin(2*np.pi*hz(a)*t+1.2*np.sin(2*np.pi*5.2*t)*np.clip(t/sec,0,1))+.6*np.sin(2*np.pi*hz(b)*t)*np.clip(1-t/(sec*.8),0,1); return lp(np.tanh(x*(.2+3*(t/sec)**2)),3800)*(t/sec)**2.2*.16
def riser(sec,v=.12):
    n=int(sec*SR); return hp(lp(rng.normal(size=n),6000),700)*np.linspace(0,1,n)**3*v
def lead(M,bus,notes,cut=2300,g=.09):
    for t,d,q,v in notes:
        n=int((d+.06)*SR); y=sum(saw(hz(q),n,dd) for dd in(-9,-3,4,10)); M.add(bus,t,lp(y,cut)*env(n,.008,2,.8,.06)*g)
def B(M,k): return M.b.get(k,np.zeros((M.n,2)))
def street(x): return bp(x,170,2600,1)   # old loudspeakers, a few streets away
# ---- the punk band
DQ=60/128; E=DQ/3; BAR=4*DQ
UP=[['F#4','G4','A4','B4','C#5','D5'],['A4','B4','C#5','D5','E5','F#5'],['F#4','G4','A4','B4','C#5','D5']]
class Band:
    def __init__(s,sec): s.M=Mix(sec); s.tpt=[];s.brs=[];s.tbn=[];s.cho=[];s.str=[];s.timp=[];s.kick=[]
    def drums(s,t0,kind,k=0):
        M=s.M
        for q in range(4):
            tb=t0+q*DQ
            if kind=='half':
                if q==0: M.add('dr',tb,kick(1)); s.kick.append(tb)
                if q==2: M.add('sn',tb,snare(1.1))
                if q==3: M.add('dr',tb+2*E,kick(.8))
                M.add('dr',tb,hat(.5,.06))
            elif kind=='toms':
                for z in range(3): M.add('dr',tb+z*E,tom(['A2','A2','E2','B1'][q],.55+.15*(z==0)))
                if q%2==0: M.add('dr',tb,kick(1)); s.kick.append(tb)
                else: M.add('sn',tb,snare(.8))
            else:
                if q%2==0: M.add('dr',tb,kick(1)); s.kick.append(tb); M.add('dr',tb+2*E,kick(.8))
                else:
                    M.add('sn',tb,snare(1.05)); 
                    if k%2: M.add('dr',tb+2*E,kick(.75))
                M.add('dr',tb,hat(1.0,.07)); M.add('dr',tb+2*E,hat(.6,.04))
                if kind=='ride': M.add('dr',tb+E,hat(.35,.02))
    def fill(s,t0,q0=2):
        for q in range(q0,4):
            for z in range(6): s.M.add('sn',t0+q*DQ+z*E/2,snare(.42+.05*z+.1*(q-q0)))
    def gallop(s,t0,ch,gtrs=True,openall=False,quiet=False):   # the horses: three hits to a beat, the first one rings
        for h in range(2):
            r=ch[h]; tb=t0+h*2*DQ
            for z in range(6):
                o=(z in(0,3) and not quiet) or openall
                if gtrs: gtr(s.M,tb+z*E,r,E*(1.0 if o else .9),mute=not o,g=1 if o else .9,oct=o)
                s.M.add('bass',tb+z*E,bass(m(r)-12 if m(r)>=35 else m(r),E*.92,1100 if z%3==0 else 700,.08),.5)
    def ring(s,t0,ch):
        for h in range(2): gtr(s.M,t0+h*2*DQ,ch[h],2*DQ*.98); s.M.add('bass',t0+h*2*DQ,bass(m(ch[h])-(12 if m(ch[h])>=35 else 0),2*DQ*.95,600,.6),.7)
    def mix(s,extra=0):
        M=s.M; T=M.n/SR; R=lambda p,n:gm(p,n,T)
        gt=guitars(M); D=duck(M.n,s.kick,.3,.12); br=R(56,s.tpt)*2.5+R(61,s.brs)*2.1+R(57,s.tbn)*2.1; co=R(52,s.cho); st=R(48,s.str); ti=R(47,s.timp)
        y=gt*.235*D+verb(gt,1.1)*.03+B(M,'bass')*1.1*D+B(M,'dr')*.62+B(M,'sn')*1.25+verb(B(M,'sn'),1.3)*.35+B(M,'cy')*1.5
        y+=br+verb(br,2.6)*.35+B(M,'lead')+verb(B(M,'lead'),2)*.2+co*2.4+verb(co,3.5)+st*2.4+verb(st,2.5)*.6+ti*2+verb(ti,3)*.6+B(M,'hit')*.6+verb(B(M,'hit'),4)*.35+B(M,'fx')+verb(B(M,'fx'),3)*.4
        return y+extra
def punk():
    n=44; b=Band(n*BAR+6); M=b.M; L=n*BAR
    def tune(t0,r,shift=0,high=False,strong=100,last=5.6):
        a=row_notes(RIDE[r],t0,E,shift,116,last); b.tpt+=a; b.brs+=[(t,d,q+12,112 if high else 90) for t,d,q,v in a]; b.tbn+=[(t,d,q-12,96) for t,d,q,v in a]; lead(M,'lead',a)
    def runs(t0,r,shift=0):
        if r<3: b.str+=[(t0+3*DQ+z*E/2,E*.55,m(q)+shift+o,96+3*z-o) for o in(0,12) for z,q in enumerate(UP[r])]
    for k in range(n):
        t0=k*BAR; r=k%4; ch=CHORDS[r]
        if k<4: b.gallop(t0,ch); b.drums(t0,'punk',k)                                            # the band alone
        elif k<12: b.gallop(t0,ch); b.drums(t0,'punk',k); tune(t0,r); runs(t0,r)                    # the tune
        elif k<16: c=[m(x)+5 for x in ch]; b.gallop(t0,c); b.drums(t0,'ride',k); tune(t0,r,5,True); runs(t0,r,5)   # higher
        elif k<20:                                                                               # bass and drums, sirens in the streets
            b.gallop(t0,ch,gtrs=k>=18,quiet=True); b.drums(t0,'toms' if k<18 else 'punk',k)
            if r==0:
                x=np.arange(int(4*BAR*SR))/SR; f=520+170*np.sin(2*np.pi*x/(2*DQ*2)); s=lp(np.tanh(np.sin(2*np.pi*np.cumsum(f)/SR)*3),1600); M.add('fx',t0,s*env(len(x),1.5,9,1,1.5)*.035,1,-.4)
        elif k<28:                                                                               # the guitars sing it, with a choir behind
            b.gallop(t0,ch,gtrs=False); b.drums(t0,'punk',k)
            for t,d,q,v in row_notes(RIDE[r],t0,E,-12,100,5.6): gtr(M,t,q,d,one=True); gtr(M,t,q+12,d,one=True,g=.7)
            for q in ((m(ch[0])+24,m(ch[0])+31),(m(ch[1])+24,m(ch[1])+31)) if k>=24 else (): pass
            if k>=24:
                for h in range(2): b.cho+=[(t0+h*2*DQ,2*DQ*.98,m(ch[h])+o,84) for o in(24,31,36)]
        elif k<32:                                                                               # half as fast, and heavy
            b.ring(t0,ch); b.drums(t0,'half',k); b.tbn+=[(t,d,q-12,116) for t,d,q,v in row_notes(RIDE[r],t0,E,0,116,5.6)]; lead(M,'lead',row_notes(RIDE[r],t0,E,-12,100,5.6),1500,.12)
            b.timp+=[(t0,.5,m(ch[0])+12,110),(t0+2*DQ,.5,m(ch[1])+12,104)]
        elif k<40: b.gallop(t0,ch); b.drums(t0,'ride',k); tune(t0,r,0,True); runs(t0,r); b.cho+=[(t,d,q+o,92) for t,d,q,v in row_notes(RIDE[r],t0,E,0,1,5.6) for o in(0,12)]   # everybody
        else:                                                                                    # and round again
            c=[['B1','B1'],['G1','G1'],['E2','E2'],['F#1','F#1']][r]; b.gallop(t0,c,openall=r==3); b.drums(t0,'punk',k)
            if r==0: b.tpt.append((t0,4*DQ,'B4',110)); b.brs.append((t0,4*DQ,'F#4',110))
        if k in(3,11,15,19,27,39,43): b.fill(t0,1 if k in(19,43) else 2)
        if k%4==0 and k not in(16,): M.add('cy',t0,crash(1))
        if k in(28,32): M.add('hit',t0,boomhit(.8))
    M.add('fx',27*BAR-1.0,riser(BAR+1.0,.2)); M.add('fx',31*BAR,riser(BAR,.2))
    y=loop(b.mix(),L,OUT+'punk.mp3',-13); print('punk: loop',L); return y
def far():
    dq=60/66; e=dq/3; bar=9*e; n=16; L=n*bar; T=L+14; M=Mix(T); horn=[];tbn=[];tpt=[];trem=[];cho=[];bells=[]
    for r in range(4):
        horn+=row_notes(RIDE[r],r*bar,e,0,88,3.6); tbn+=row_notes(RIDE[r],r*bar,e,-12,74,3.6)
        tpt+=row_notes(RIDE[r],(8+r)*bar,e,0,84,3.6); cho+=[(t,d,q-12,60) for t,d,q,v in row_notes(RIDE[r],(8+r)*bar,e,0,82,3.6)]
    H=[['B2','F#3'],['B2','F#3'],['B2','F#3','D4'],['B2','F#3','C#4']]+[['B2','F#3','D4'],['G2','D3','B3'],['D3','A3','F#4'],['F#2','C#3','A#3']]*2+[['B2','F#3','D4'],['G2','D3','B3'],['E3','G3','B3'],['F#2','C#3','F#3']]
    for k,h in enumerate(H):
        for i in range(int(round(bar/.1136))): trem+=[(k*bar+i*bar/24,bar/24*.95,q,40 if k<4 else 64) for q in h] if i<24 else []
        M.add('pad',k*bar,pad([m(h[0])-12,m(h[0]),m(h[1])],bar,430 if k<4 else 620,1.2,1.6),.8 if k<4 else 1.9)
    for k,q in ((4,'F#5'),(5,'D5'),(6,'A5'),(7,'F#5'),(12,'F#5'),(13,'D5'),(14,'B4'),(15,'C#5')): bells+=[(k*bar+3*e,3,q,80),(k*bar+6*e,3,m(q)-5,66)]
    F=street(gm(60,horn,T)*1.7+gm(57,tbn,T)*1.0+gm(56,tpt,T)*2.0); C=gm(52,cho,T)*1.8; ST=lp(gm(44,trem,T),2200); P=lp(gm(0,bells,T),3000)
    for t in (0,8*bar): M.add('hit',t,boomhit(.55))
    M.add('fx',13*bar,howl(3*bar-.2)*.5)
    w=wind(T,.05); w[int(L*SR):]=0; f=int(3*SR); w[:f]*=np.linspace(0,1,f)[:,None]; i=int(L*SR); w[i-f:i]*=np.linspace(1,0,f)[:,None]
    y=w+F*.6+verb(F,6.5,2600)*1.25+delay(F,.42,.35,1500,4)*.35+C*.9+verb(C,6,2600)*1.6+ST*1.0+verb(ST,4)*.7+P*2.2+verb(P,5)*2+delay(P,dq,.5,1800)*1+B(M,'pad')*.55+verb(B(M,'pad'),4)*.4+B(M,'hit')*.5+verb(B(M,'hit'),4)*.35+B(M,'fx')*.5+verb(B(M,'fx'),5)*.5
    r=loop(y,L,OUT+'far.mp3',-18,'112k'); print('far: loop',L); return r
def opening():   # the times are those of SCENES.open in game.js
    T=35.0; X=T+2; M=Mix(X); horn=[];tbn=[];trem=[];timp=[];cho=[];st=[]
    for r,t in enumerate((1.0,4.4,7.8)): horn+=row_notes(RIDE[r],t,.36,0,84-3*r,2.8)
    M.add('pad',0,pad(['B0','B1','F#2'],10.4,380,1.8,1),.9); M.add('hit',.1,boomhit(.6))
    t=11.2; k=0   # the robots: the same tune, low and exact, over an engine that never changes
    M.add('hit',t,boomhit(.8))
    for r in range(4): a=row_notes(RIDE[r],t+.15+r*9*.26,.26,-12,96+4*r,3); tbn+=a; lead(M,'lead',a,700+150*r,.1+.01*r)
    while t<20.55: M.add('bass',t,bass('B0' if k%6<4 else 'F#1',E*.8,380+12*k,.07),.6); (k%3==0 and M.add('dr',t,kick(.7))); (k%6==3 and k>24 and M.add('dr',t,hat(.4,.05))); k+=1; t+=E
    trem+=[(11.2+i*.1,.1,q,int(24+i*.7)) for i in range(94) for q in('B2','F#3','B3')]; M.add('fx',17.6,riser(3,.18))
    M.add('pad',20.6,pad(['B0','F#1','C2'],7.4,330,.2,.4),.9)   # the counter: every number is a blow
    for i,t in enumerate((20.6,22.0,23.0,23.9,24.7)): M.add('hit',t,boomhit(.55+.1*i)); timp.append((t,1.2,'B1' if i<4 else 'F#1',int(84+8*i)))
    horn+=[(25.6,1.0,'F#3',72),(26.6,1.4,'D3',62)]
    for t in(28.5,28.85,29.75,30.1): M.add('hb',t,lp(kick(.6),110)*1.6)   # a heart, and nothing else
    M.add('fx',29.6,riser(1.2,.16)); t=30.8   # daylight
    cho+=[(t,4.2,q,70) for q in('D3','A3','D4','F#4')]; M.add('pad',t,pad(['D2','A2','F#3','A3'],4,1500,.5,.3),.9); M.add('hit',t,boomhit(.7)); M.add('cy',t,crash(.7))
    st+=[(t+.4+i*.15,.15*.95,q,60+3*i) for i,q in enumerate(['D3','F#3','A3','D4','F#4','A4','D5','F#4','A4','D5','F#5','A5','D6'])]; horn+=[(t+1.0,.39,'D3',90),(t+1.39,.13,'A2',84),(t+1.52,.26,'D3',94),(t+1.78,1.0,'F#3',104),(t+2.78,1.3,'A3',110)]
    M.add('fx',T-3,howl(3)*1.5); M.add('fx',T-2.7,riser(2.7,.22)); timp+=[(T-1.9+i*.07,.08,'F#2',int(40+70*i/27)) for i in range(27)]
    b0=T-BAR
    for q in range(4):
        M.add('dr',b0+q*DQ,kick(.8))
        for z in range(6 if q>1 else 3): M.add('sn',b0+q*DQ+z*(E/2 if q>1 else E),snare(.35+.12*q+.04*z))
    f=street(gm(60,horn,X)*2.2); lo=gm(57,tbn,X); s2=lp(gm(44,trem,X),2600); ti=gm(47,timp,X); c=gm(52,cho,X); v=gm(48,st,X); w=wind(X,.045); a,b=int(28.1*SR),int(30.8*SR); w[a:b]*=.35
    dry=B(M,'pad')*.8+B(M,'hit')*.7+B(M,'lead')*.8+B(M,'bass')*.7
    y=w+f*.6+verb(f,6,2600)*1.2+lo*1.7+verb(lo,3)*.7+s2*1.6+verb(s2,3)*.7+ti*1.8+verb(ti,4)*.8+c*1.6+verb(c,5)*1.3+v*1.8+verb(v,3)*.9
    y+=dry+verb(B(M,'pad'),4)*.4+verb(B(M,'hit'),4.5)*.5+verb(B(M,'lead'),2)*.3+B(M,'dr')*.6+B(M,'cy')*.8+B(M,'sn')*.9+verb(B(M,'sn'),1.6)*.3+B(M,'fx')*.8+verb(B(M,'fx'),3)*.4+B(M,'hb')*.8
    r=once(y[:int((T+.12)*SR)],OUT+'open.mp3',-15,.1); print('open:',T); return r
def party():   # the times are those of SCENES.s10 in game.js
    T=21.8; b=Band(7.2); M=b.M; X=T+.6
    for k,r in enumerate(MAJOR):
        t0=.25+k*BAR; c=[['B1','B1'],['B1','E2'],['F#1','B1']][k]; b.gallop(t0,c); b.drums(t0,'ride',k); a=row_notes(r,t0,E,0,116,5.6); b.tpt+=a; b.brs+=[(t,d,q+12,112) for t,d,q,v in a]; b.tbn+=[(t,d,q-12,96) for t,d,q,v in a]; lead(M,'lead',a); b.cho+=[(t,d,q,92) for t,d,q,v in a]
        if k<2: b.str+=[(t0+3*DQ+z*E/2,E*.55,m(q)+o,100) for o in(0,12) for z,q in enumerate([['F#4','G#4','A#4','B4','C#5','D#5'],['B4','C#5','D#5','E5','F#5','G#5']][k])]
    M.add('cy',.25,crash(1)); M.add('cy',.25+2*BAR,crash(1)); y0=b.mix(); i=int(6.2*SR); y0=y0[:i]; f=int(.12*SR); y0[-f:]*=np.linspace(1,0,f)[:,None]
    N=Mix(X); e=.3; horn=row_notes(RIDE[0],7.3,e,0,74,3.4)+[(10.1,1.6,'C#3',60)]; timp=[(8.2,1.4,'F#1',96),(9.4,1.6,'B1',108)]
    N.add('pad',6.2,pad(['B0','B1','D3','F#3'],6,420,.5,.4),1); N.add('hit',6.2,boomhit(.5)); N.add('hit',8.2,boomhit(.8)); N.add('hit',9.4,boomhit(1))
    t=12.3; k=0; q5=.17   # the machines have it now: every note exactly as long as it should be
    while t<21.2: N.add('bass',t,bass('B0',q5*.7,480,.06),.55); (k%3==0 and N.add('dr',t,kick(.75))); (k%3==2 and N.add('dr',t,hat(.4,.02))); k+=1; t+=q5
    for r in range(5):
        for tt,d,q,v in row_notes(RIDE[r%4],12.3+q5*(3+9*r),q5,0,100,2.4,.8): N.add('arp',tt,pluck(q+12,d+.05,2600,.12),.9,-.25); N.add('arp',tt,pluck(q,d+.05,1800,.12),.7,.25)
    h=street(gm(60,horn,X)*2.2); ti=gm(47,timp,X); A=B(N,'arp')
    y=np.zeros((N.n,2)); y[:i]+=y0*.8
    w=wind(X,.045); w[:i]=0
    y+=w+h*.7+verb(h,6,2600)*1.4+ti*1.8+verb(ti,4)*.9+B(N,'pad')*.7+verb(B(N,'pad'),4)*.4+B(N,'hit')*.7+verb(B(N,'hit'),4)*.5+A*.8+delay(A,q5*3,.35)*.4+verb(A,2.5)*.3+B(N,'bass')*.8+B(N,'dr')*.6
    r=once(y[:int(T*SR)],OUT+'party.mp3',-14.5,.9); print('party:',T); return r
if __name__=='__main__':
    for n in sys.argv[1:] or ['far','open','punk','party']: {'far':far,'open':opening,'punk':punk,'party':party}[n]()
