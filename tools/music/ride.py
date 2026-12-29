#!/usr/bin/env python3
"""The music of the game: Richard Wagner, Ride of the Valkyries (1856, free of rights), arranged and played by this script.

usage: python3 tools/music/ride.py [name ...]      (all of them without a name; needs numpy, scipy, timidity with the
FluidR3 sound set, and ffmpeg). It writes music/<name>.mp3:
  far     the first screen and the menus: the tune is slow, quiet and far away (a loop)
  fly1    in flight, four steps: each one faster, louder and with more instruments than the one before (loops).
  fly2    The game starts a level low or high on these steps and climbs them towards the last gate; it changes from one
  fly3    to the next on a bar line, so every loop is a whole number of bars. fly4 is one tone higher
  fly4
  race1   against another pilot: heavy, with drums of war; race2 for the last gates of a race
  race2
  win     a level is done
  open    the scene before level 1, on the scene's own clock
  party   the scene after level 10, on the scene's own clock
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
            s=ks(q+side*.03+rng.normal()*.02,n/SR,.965 if mute else .9985,.25 if mute else .7); st=int((k*.003+(.004+rng.random()*.006 if side>0 else 0))*SR); s=s[:n-st]; x[st:st+len(s)]+=s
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
DQ=E=BAR=0
def tempo(bpm):   # big beats a minute; four of them, each of three short notes, make a bar
    global DQ,E,BAR
    DQ=60/bpm; E=DQ/3; BAR=4*DQ
tempo(128)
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
            elif kind=='soft':   # somebody drums with two fingers
                M.add('dr',tb,kick(.55 if q%2==0 else .3)); M.add('dr',tb+2*E,hat(.4,.03)); M.add('dr',tb,hat(.55,.04))
                if q==3: M.add('sn',tb,snare(.28))
            elif kind=='double':   # both feet
                for z in range(3): M.add('dr',tb+z*E,kick(1 if z==0 else .62)); M.add('dr',tb+z*E,hat(.9 if z==0 else .5,.05))
                s.kick.append(tb)
                if q%2: M.add('sn',tb,snare(1.15)); M.add('sn',tb+2*E,snare(.45))
            elif kind=='war':   # drums of war: all of them on the beat
                M.add('dr',tb,kick(1)); s.kick.append(tb); M.add('dr',tb,tom('B1',.95)); M.add('dr',tb+E,tom('E2',.5)); M.add('dr',tb+2*E,tom('A2' if q<3 else 'D3',.75))
                if q%2: M.add('sn',tb,snare(1.1))
                if q==3: M.add('sn',tb+E,snare(.6)); M.add('sn',tb+2*E,snare(.8))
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
def flight(name,bpm,plan,key=0,lufs=-14,rate='112k'):
    """One loop. plan: a word for every four bars, each letter an instrument:
    q bass and damped guitars, g guitars, o guitars wide open, h soft horns, t the tune on trumpets, u the same a fourth higher, x trombones low,
    s guitars sing the tune, r running strings, c choir holds, C choir sings, m timpani, w sirens; then the drums, and * for a crash"""
    tempo(bpm); n=4*len(plan); L=n*BAR; b=Band(L+6); M=b.M
    for k in range(n):
        w,dr=plan[k//4].split(':'); t0=k*BAR; r=k%4; up=5 if 'u' in w else 0; ch=[m(x)+key+up for x in CHORDS[r]]; tune=row_notes(RIDE[r],t0,E,key+up,116,5.6)
        if 'q' in w: b.gallop(t0,ch,gtrs='g' in w,quiet=True)
        elif 'o' in w or 'g' in w: b.gallop(t0,ch,openall='o' in w)
        else: b.gallop(t0,ch,gtrs=False)
        if dr!='-': b.drums(t0,dr.strip('*'),k)
        if '*' in dr and r==0: M.add('cy',t0,crash(1)); M.add('hit',t0,boomhit(.5))
        if 'h' in w: b.brs+=[(t,d,q,62) for t,d,q,v in tune]; b.tbn+=[(t,d,q-12,46) for t,d,q,v in tune]
        if 't' in w or 'u' in w:
            b.tpt+=tune; b.brs+=[(t,d,q+12,108 if up else 92) for t,d,q,v in tune]; b.tbn+=[(t,d,q-12,98) for t,d,q,v in tune]; lead(M,'lead',tune)
        if 'x' in w: b.tbn+=[(t,d,q-12,118) for t,d,q,v in tune]; b.brs+=[(t,d,q-12,104) for t,d,q,v in tune]; lead(M,'lead',[(t,d,q-12,v) for t,d,q,v in tune],1700,.11)
        if 's' in w:
            for t,d,q,v in tune: gtr(M,t,q-12,d,one=True); gtr(M,t,q,d,one=True,g=.7)
        if 'r' in w and r<3: b.str+=[(t0+3*DQ+z*E/2,E*.55,m(q)+key+up+o,96+3*z-o) for o in(0,12) for z,q in enumerate(UP[r])]
        if 'r' in w and r==3: b.str+=[(t0+2*DQ+z*E/2,E*.55,m('B3')+key+up+q,88+2*z) for z,q in enumerate([0,2,3,5,7,8,11,12,14,15,17,19])]
        if 'c' in w: b.cho+=[(t0+h*2*DQ,2*DQ*.98,ch[h]+o,84) for h in range(2) for o in(24,31,36)]
        if 'C' in w: b.cho+=[(t,d,q+o,98) for t,d,q,v in tune for o in(0,12)]
        if 'm' in w: b.timp+=[(t0,.5,ch[0]+12,112),(t0+2*DQ,.5,ch[1]+12,104),(t0+3*DQ+E,.2,ch[1]+12,84),(t0+3*DQ+2*E,.2,ch[1]+12,96)]
        if 'w' in w and r==0:
            x=np.arange(int(4*BAR*SR))/SR; f=520+170*np.sin(2*np.pi*x/(4*DQ)); M.add('fx',t0,lp(np.tanh(np.sin(2*np.pi*np.cumsum(f)/SR)*3),1600)*env(len(x),1.2,9,1,1.2)*.035,1,-.4)
        if r==3 and dr.strip('*') not in('-','soft'): b.fill(t0,3 if k%8==3 else 2)
    y=loop(b.mix(),L,OUT+name+'.mp3',lufs,rate); print(name+': loop',L,'bars',n,'key',key); return y
FLY={'fly1':(100,['q:soft*','qh:soft','qgh:soft','qghr:toms'],0,-17.5),
 'fly2':(116,['g:punk*','tg:punk*','tgr:punk','ugr:ride*'],0,-15),
 'fly3':(131,['sc:ride*','tgrm:punk*','scm:ride','ugrcm:ride*'],0,-13.5),
 'fly4':(146,['tgrCm:double*','ugrCm:double*','tgrCmw:double*','uorCm:double*'],2,-12),
 'race1':(136,['oxm:war*','gxcm:punk*','oxcm:war','ugrm:ride*'],0,-13.5),
 'race2':(152,['tgrCm:double*','oxCmw:war*','ugrCm:double*','uorCm:double*'],2,-12)}
def win():   # the last bar of the opera, and the hall stands up
    tempo(138); b=Band(9); M=b.M; k0=2
    for k,r in enumerate(MAJOR[:2]):
        t0=k*BAR; c=[['B1','B1'],['E2','F#1']][k]; b.gallop(t0,[m(x)+k0 for x in c]); b.drums(t0,'ride',k); a=row_notes(r,t0,E,k0,116,3); b.tpt+=a; b.brs+=[(t,d,q+12,112) for t,d,q,v in a]; b.tbn+=[(t,d,q-12,100) for t,d,q,v in a]; b.cho+=[(t,d,q,96) for t,d,q,v in a]; lead(M,'lead',a)
        b.str+=[(t0+3*DQ+z*E/2,E*.55,m(q)+k0+o,100) for o in(0,12) for z,q in enumerate([['F#4','G#4','A#4','B4','C#5','D#5'],['B4','C#5','D#5','E5','F#5','G#5']][k])]
    b.fill(BAR,2); t=2*BAR; b.tpt+=[(t,2.6,m(q)+k0,118) for q in('B3','D#4','F#4','B4')]; b.brs+=[(t,2.6,m(q)+k0,112) for q in('B2','F#3','D#4','F#4')]; b.tbn+=[(t,2.6,m(q)+k0,112) for q in('B1','F#2','B2')]; b.cho+=[(t,3,m(q)+k0,104) for q in('B3','D#4','F#4','B4')]; b.str+=[(t+i*.06,.4,m(q)+k0,104) for i,q in enumerate(['B4','D#5','F#5','B5','D#6','F#6'])]
    gtr(M,t,m('B1')+k0,2.6); M.add('bass',t,bass(m('B0')+k0,2.4,700,.6),.8); M.add('cy',0,crash(1)); M.add('cy',t,crash(1.2)); M.add('hit',t,boomhit(1)); b.timp+=[(t+i*.06,.07,m('B1')+k0,int(118-2*i)) for i in range(26)]; M.add('dr',t,kick(1))
    y=b.mix()[:int((t+4.6)*SR)]; print('win:',t+4.6); return once(y,OUT+'win.mp3',-13,2.0)
def far():
    dq=60/50; e=dq/3; bar=9*e; n=16; L=n*bar; T=L+14; M=Mix(T); horn=[];tbn=[];tpt=[];trem=[];cho=[];bells=[]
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
    M.add('fx',13*bar,howl(3*bar-.2)*.25)
    w=wind(T,.05); w[int(L*SR):]=0; f=int(3*SR); w[:f]*=np.linspace(0,1,f)[:,None]; i=int(L*SR); w[i-f:i]*=np.linspace(1,0,f)[:,None]
    y=w+F*.6+verb(F,6.5,2600)*1.25+delay(F,.42,.35,1500,4)*.35+C*.9+verb(C,6,2600)*1.6+ST*1.0+verb(ST,4)*.7+P*2.2+verb(P,5)*2+delay(P,dq,.5,1800)*1+B(M,'pad')*.55+verb(B(M,'pad'),4)*.4+B(M,'hit')*.5+verb(B(M,'hit'),4)*.35+B(M,'fx')*.5+verb(B(M,'fx'),5)*.5
    r=loop(y,L,OUT+'far.mp3',-20,'96k'); print('far: loop',L); return r
def tutti(b,t0,r,shift=0,major=True,choir=True,band=False,last=3,k=0):   # everybody at once
    a=row_notes((MAJOR if major else RIDE)[r],t0,E,shift,118,last); b.tpt+=a; b.brs+=[(t,d,q+12,114) for t,d,q,v in a]; b.tbn+=[(t,d,q-12,108) for t,d,q,v in a]
    if choir: b.cho+=[(t,d,q+o,100) for t,d,q,v in a for o in(0,12)]
    c=[[['B1','B1'],['B1','E2'],['F#1','B1']],CHORDS][0 if major else 1][r]; c=[m(x)+shift for x in c]
    b.timp+=[(t0,.6,c[0]+12,118),(t0+2*DQ,.5,c[1]+12,110)]+[(t0+3*DQ+z*E/2,.1,c[1]+12,90+4*z) for z in range(6)]
    b.str+=[(t0+z*E/2,E*.5,m(q)+shift+12,82+(10 if z%6==0 else 0)) for z,q in enumerate((['B3','D#4','F#4','B4','F#4','D#4'] if major else ['B3','D4','F#4','B4','F#4','D4'])*4)]
    if band: b.gallop(t0,c); b.drums(t0,'ride',k); lead(b.M,'lead',a)
    else:
        for h in range(2): b.M.add('bass',t0+h*2*DQ,bass(c[h]-(12 if c[h]>=35 else 0),2*DQ*.95,500,.7),.6)
def opening():   # the times are those of SCENES.open in game.js
    T=59.6; X=T+3; tempo(60/(3*.225)); b=Band(X); M=b.M; trem=[];horn=[];low=[];cho=[];st=[]
    # the forty: the opera as it was meant to sound
    b.timp+=[(i*.055,.06,'B1',int(26+88*i/30)) for i in range(31)]; trem+=[(i*.1,.1,q,int(30+60*i/17)) for i in range(17) for q in('B2','F#3','B3','D#4')]; M.add('fx',.1,riser(1.6,.3))
    for k,(r,sh) in enumerate([(0,0),(1,0),(2,0),(0,5),(1,5)]): tutti(b,1.7+k*BAR,r,sh)
    t=1.7+5*BAR; b.tbn+=[(t,2,q,110) for q in('F#1','F#2','C#3')]; b.brs+=[(t,2,q,104) for q in('A#2','C#3','F#3')]; b.tpt+=[(t+z*DQ,DQ*.9,q,100+4*z) for z,q in enumerate(['F#4','A#4','C#5'])]; b.timp+=[(t+i*.055,.06,'F#1',int(60+58*i/36)) for i in range(37)]; b.str+=[(t+z*E/2,E*.5,q,84+z) for z,q in enumerate([m('C#4')+x for x in(0,2,3,5,7,9,10,12,14,15,17,19,21,22,24,26,27,29)])]; b.cho+=[(t,2,q,96) for q in('F#3','A#3','C#4','F#4')]; M.add('fx',t,riser(2,.3))
    t=1.7+6*BAR   # the fan opens
    for q in('B3','D#4','F#4','B4','D#5'): b.tpt.append((t,3.3,q,116)); b.cho.append((t,3.5,m(q)-0,108))
    for q in('B1','F#2','B2','D#3','F#3'): b.tbn.append((t,3.3,q,114)); b.brs.append((t,3.3,m(q)+12,108))
    b.str+=[(t+z*.075,.1,q,104-z//3) for z,q in enumerate([m(x)+12*o for o in range(3) for x in('B3','D#4','F#4','G#4')]+[m('B6')-x for x in(0,3,5,8,12,15,17,20,24,27,29,32)])]; b.timp+=[(t+i*.06,.07,'B1',int(118-1.4*i)) for i in range(50)]
    for x in(1.7,1.7+3*BAR,t): M.add('cy',x,crash(1.3)); M.add('hit',x,boomhit(1))
    # one falls
    horn+=[(18.1,.7,'F#4',92),(18.8,.7,'D4',86),(19.5,.7,'C#4',80),(20.2,1.3,'B3',74)]; trem+=[(18+i*.1,.1,q,int(66-i*.6)) for i in range(37) for q in('B2','D3','F#3')]
    n=int(3.4*SR); x=np.arange(n)/SR; M.add('fx',18.3,lp(np.sin(2*np.pi*np.cumsum(900*2**(-x*.75))/SR)+.4*np.sin(2*np.pi*np.cumsum(1810*2**(-x*.75))/SR),2600)*np.minimum(1,x/1.5)*.05); M.add('hit',21.7,boomhit(1.4)); M.add('hit',21.75,lp(crash(1.5),2500))
    # the machines: five blows, a red row for each
    t=22.9+.6; step=.55
    for k,q in enumerate(['B0','C1','D1','E1','F1']):
        a=t+k*step; M.add('hit',a,boomhit(.9+.12*k)); low+=[(a,.5 if k<4 else 2.4,m(q)+o,112+2*k) for o in(12,24,31)]; b.timp.append((a,.9,m(q)+12,114)); cho+=[(a,28.6-a,m('B2')+o,66+6*k) for o in([0],[1],[3],[5],[6])[k]]
    M.add('fx',26.2,riser(2.3,.25))
    q5=7.6/40; t=28.65   # and they march, every note exactly as long as it should be
    for k in range(40):
        a=t+k*q5; M.add('bass',a,bass('B0' if k%12<9 else 'C1',q5*.75,420+14*k,.06),.8)
        if k%3==0: M.add('dr',a,kick(1)); M.add('dr',a,tom('B1',.7)); M.add('sn',a,snare(.3+.012*k))
        if k%3==2: M.add('sn',a,snare(.16+.01*k)); M.add('dr',a,hat(.5,.02))
    for r in range(4): z=row_notes(RIDE[r],t+r*9*q5+.02,q5,-12,104+5*r,3,.86); low+=z; low+=[(a,d,q-12,v) for a,d,q,v in z]; lead(M,'lead',z,900+260*r,.12); cho+=[(a,d,q+12,70+9*r) for a,d,q,v in z]
    trem+=[(28.65+i*.1,.1,q,int(34+i*.8)) for i in range(76) for q in('B2','F#3','C4')]
    # the counter: every number is a blow
    M.add('pad',36.3,pad(['B0','F#1','C2'],7.6,330,.2,.6),1.1)
    for i,a in enumerate((36.4,37.7,38.8,39.8,40.7)): M.add('hit',a,boomhit(.8+.12*i)); b.timp.append((a,1.4,'B1' if i<4 else 'F#1',int(96+5*i))); low+=[(a,.9,m('B1')-i,96),(a,.9,m('F#2')-i,90)]
    horn+=[(41.6,.9,'F#3',78),(42.5,1.7,'D3',66)]
    for a in(44.55,44.9,45.75,46.1): M.add('hb',a,lp(kick(.7),110)*1.7)   # a heart, and nothing else
    # one engine, and the sun
    M.add('fx',46.6,riser(4.0,.42)); M.add('hit',47,boomhit(.8)); b.timp+=[(48.6+i*.055,.06,'F#1',int(40+76*i/36)) for i in range(37)]
    M.add('pad',47.4,pad(['B1','F#2','B2','D#3'],3.1,1300,1.6,.3),1); trem+=[(47.4+i*.1,.1,q,int(30+2.4*i)) for i in range(32) for q in('F#3','B3','D#4','F#4')]; cho+=[(47.8,2.8,q,74) for q in('B2','F#3','B3','D#4')]
    horn+=[(48.0,.34,'B3',88),(48.34,.11,'F#3',82),(48.45,.22,'B3',92),(48.67,.9,'D#4',102),(49.57,1.0,'F#4',112)]; st+=[(48.9+z*.07,.09,q,70+z) for z,q in enumerate([m('F#4')+x for x in(0,2,4,5,7,9,10,12,14,16,17,19,21,22,24,26,28,29,31,33,34,36,38,40)])]
    # the name, with guitars
    for k,(r,sh) in enumerate([(0,0),(1,0),(2,0)]): tutti(b,50.6+k*BAR,r,sh,band=True,k=k)
    for a in(50.6,50.6+2*BAR): M.add('cy',a,crash(1.4)); M.add('hit',a,boomhit(1.1))
    # and down
    a=50.6+3*BAR; b.tpt+=[(a,1.5,q,112) for q in('B3','D#4','F#4','B4')]; b.tbn+=[(a,2.8,q,110) for q in('B1','F#2')]; b.cho+=[(a,2.8,q,100) for q in('B3','D#4','F#4')]; M.add('cy',a,crash(1.2)); gtr(M,a,'B1',2.8); M.add('bass',a,bass('B0',2.8,600,.8),.8)
    M.add('fx',T-2.8,riser(2.8,.4)); M.add('fx',T-2.8,howl(2.8)*1.3)
    for z in range(24): M.add('sn',T-2.4+z*.1,snare(.18+.036*z)); (z%4==0 and M.add('dr',T-2.4+z*.1,kick(.9)))
    y=b.mix(); lo=gm(57,low,X)+gm(58,low,X)*.8; s2=lp(gm(44,trem,X),3400); c=gm(52,cho,X); h=street(gm(60,horn,X)*2.0)+gm(60,horn,X)*.8; v=gm(48,st,X); w=wind(X,.04); w[:int(17.8*SR)]=0; w[int(47*SR):]=0
    y+=w+h*.9+verb(h,5,3000)*1.2+lo*1.7+verb(lo,3)*.7+s2*1.7+verb(s2,3)*.7+c*1.9+verb(c,5)*1.3+v*2+verb(v,3)*.8+B(M,'pad')*.8+verb(B(M,'pad'),4)*.4+B(M,'hb')*.9
    g=np.ones(len(y)); f=lambda a,d,p,q: g.__setitem__(slice(int(a*SR),int(d*SR)),np.linspace(p,q,int(d*SR)-int(a*SR)))   # cuts are cuts in the music too
    f(17.75,18.0,1,.25); g[int(18.0*SR):int(18.1*SR)]=.25; f(18.1,18.4,.25,1); f(22.7,22.9,1,0); g[int(22.9*SR):int(23.45*SR)]=0; f(36.15,36.38,1,.15); f(43.9,44.4,1,0.0); g[int(44.4*SR):int(44.5*SR)]=0
    y*=g[:,None]
    r=once(y[:int((T+.12)*SR)],OUT+'open.mp3',-14,.1); print('open:',T); return r
def party():   # the times are those of SCENES.s10 in game.js
    T=37.4; X=T+1; tempo(60/(11.6/6/4)); b=Band(X); M=b.M; low=[];cho=[];horn=[]
    for k,(r,sh) in enumerate([(0,0),(1,0),(2,0),(0,5),(1,5),(2,0)]): tutti(b,k*BAR,r,sh,band=True,k=k)
    for k in(0,3): M.add('cy',k*BAR,crash(1.3)); M.add('hit',k*BAR,boomhit(1))
    b.fill(5*BAR,1)
    for bar in(11.9,13.4):   # Pi-lot One: the whole city stamps its feet
        for d,g in((0,.8),(.3,.6),(.62,.8),(.82,1.2)): M.add('dr',bar+d,kick(g)); M.add('sn',bar+d,snare(g*.9)); M.add('hit',bar+d,boomhit(.35*g))
    b.tpt+=[(11.6,3.7,q,96) for q in('F#4','B4','D#5')]; b.tbn+=[(11.6,3.7,q,100) for q in('B1','F#2','B2')]; b.cho+=[(11.6,3.7,q,104) for q in('B3','D#4','F#4','B4')]; b.timp+=[(13.2+i*.055,.06,'B1',int(60+58*i/39)) for i in range(39)]; M.add('fx',13,riser(2.35,.35)); M.add('cy',11.6,crash(1.2))
    y0=b.mix(); i=int(15.36*SR); f=int(.06*SR); y0[i-f:i]*=np.linspace(1,0,f)[:,None]; y0[i:]=0   # somebody pulls the plug
    N=Mix(X); horn+=row_notes(RIDE[0],16.3,.34,0,78,3.4)+[(20.4,1.6,'C#3',60)]; ti=[(17.9,1.6,'F#1',104),(19.2,1.9,'B1',116)]
    N.add('pad',15.5,pad(['B0','B1','D3','F#3'],6.6,420,.5,.4),1); N.add('hit',17.9,boomhit(.9)); N.add('hit',19.2,boomhit(1.1))
    t=22.2; k=0; q5=.17; end=36.6   # the machines have it now: every note exactly as long as it should be
    while t<end:
        g=min(1,(t-22.2)/9); N.add('bass',t,bass('B0' if k%36<27 else 'C1',q5*.7,440+700*g,.06),.6+.25*g)
        if k%3==0: N.add('dr',t,kick(.75+.25*g)); N.add('dr',t,tom('B1',.75*g))
        if k%3==2: N.add('dr',t,hat(.5,.02)); N.add('sn',t,snare(.08+.24*g))
        k+=1; t+=q5
    for r in range(9):
        for tt,d,q,v in row_notes(RIDE[r%4],22.2+q5*9*r,q5,0,100,2.4,.8):
            if tt>end: continue
            N.add('arp',tt,pluck(q+12,d+.05,2600,.12),.9,-.25); N.add('arp',tt,pluck(q,d+.05,1800,.12),.7,.25)
            if r>=3: low+=[(tt,d,q-12,min(118,78+9*r)),(tt,d,q-24,min(112,70+9*r))]
            if r>=5: cho+=[(tt,d,q+o,60+8*r) for o in(0,12)]
    h=street(gm(60,horn,X)*2.2); z=gm(47,ti,X); A=B(N,'arp'); lo=gm(57,low,X)+gm(58,low,X)*.7; c=gm(52,cho,X); w=wind(X,.045); w[:i]=0
    y=y0*.85+w+h*.8+verb(h,6,2600)*1.5+z*1.9+verb(z,4)*.9+B(N,'pad')*.7+verb(B(N,'pad'),4)*.4+B(N,'hit')*.7+verb(B(N,'hit'),4)*.5+A*.8+delay(A,q5*3,.35)*.4+verb(A,2.5)*.3+B(N,'bass')*.85+B(N,'dr')*.65+B(N,'sn')*.9+verb(B(N,'sn'),1.4)*.3+lo*1.5+verb(lo,3)*.7+c*1.8+verb(c,5)*1.2
    r=once(y[:int(T*SR)],OUT+'party.mp3',-14,1.2); print('party:',T); return r
if __name__=='__main__':
    for n in sys.argv[1:] or ['far',*FLY,'win','open','party']:
        if n in FLY: a=FLY[n]; flight(n,a[0],a[1],a[2],a[3])
        else: {'far':far,'open':opening,'win':win,'party':party}[n]()
