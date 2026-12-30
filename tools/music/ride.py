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
  gold1   the same steps for the golden hour, levels 11 to 20: a guitar with a lot of echo, a synthesizer that never stops,
  gold2   and more toms than snare. gold4 is again one tone higher
  gold3
  gold4
  race3   against a pilot that copies: somebody plays every note again, one beat later. race4 for the last gates
  race4
  night1  the same steps for the night, levels 21 to 30: slower, lower and heavier, with a deep synthesizer under everything,
  night2  a great bell, and darker chords
  night3
  night4
  race5   against a pilot at night; race6 for the last gates, one tone higher
  race6
  gale1   the same steps for the storm, levels 31 to 40: thunder that rolls, strings that shake, and a guitar full of echo that
  gale2   comes nearer: somebody is on the old radio
  gale3
  gale4
  race7   against a pilot in the storm; race8 for the last gates, one tone higher
  race8
  sun1    the same steps for the first light, levels 41 to 50: now the tune is in major, with horns, a piano that is not sad any more,
  sun2    and small bells. sun4 is one tone higher
  sun3
  sun4
  race9   the last race; race10 for its last gates, one tone higher
  race10
  win     a level is done
  open    the scene before level 1, on the scene's own clock: synthesizers, slow, in a very large room
  party   the scene after level 10, on the scene's own clock: a feast, and then the machines
  dusk    the scene after level 20, on the scene's own clock: a goodbye, a lesson, a piano in the rain, and the night
  storm   the scene after level 30, on the scene's own clock: the lights go out, an empty room, a machine that learns a voice, and the storm
  dawn    the scene after level 40, on the scene's own clock: a piano, a radio, and the whole orchestra with the sun
  alone   the scene after level 50, on the scene's own clock: everybody at once, and later one piano
"""
import sys
from syn import *
OUT=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../music/')
# the tune: each row is a bar of three short notes (dotted 8th, 16th, 8th) and two long ones
RIDE=[['B3','F#3','B3','D4','B3'],['D4','B3','D4','F#4','D4'],['F#4','D4','F#4','A4','A3'],['D4','A3','D4','F#4',None]]
MAJOR=[['B3','F#3','B3','D#4','B3'],['D#4','B3','D#4','F#4','D#4'],['F#4','D#4','F#4','B4',None]]
LEN=[1.5,.5,1,3,3]
CHORDS=[['B1','B1'],['B1','G1'],['D2','D2'],['D2','F#1']]
DARK=[['B1','B1'],['B1','C2'],['D2','B1'],['G1','F#1']]
# the tune in major, for four bars: the third one opens, the fourth one leads home
LIGHT=[['B3','F#3','B3','D#4','B3'],['D#4','B3','D#4','F#4','D#4'],['F#4','D#4','F#4','B4','F#4'],['C#4','A#3','C#4','F#4',None]]
HOPE=[['B1','B1'],['B1','G#1'],['E2','B1'],['F#1','F#1']]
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
RISE=[['F#4','G#4','A#4','B4','C#5','D#5'],['A#4','B4','C#5','D#5','E5','F#5'],['B4','C#5','D#5','E5','F#5','G#5']]
class Band:
    def __init__(s,sec): s.M=Mix(sec); s.pno=[];s.glo=[]; s.tpt=[];s.brs=[];s.tbn=[];s.cho=[];s.str=[];s.timp=[];s.kick=[];s.bel=[]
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
        M=s.M; T=(M.n+.5)/SR; R=lambda p,n:gm(p,n,T)
        gt=guitars(M); D=duck(M.n,s.kick,.3,.12); br=R(56,s.tpt)*2.5+R(61,s.brs)*2.1+R(57,s.tbn)*2.1; co=R(52,s.cho); st=R(48,s.str); ti=R(47,s.timp)
        y=gt*.235*D+verb(gt,1.1)*.03+B(M,'bass')*1.1*D+B(M,'dr')*.62+B(M,'sn')*1.25+verb(B(M,'sn'),1.3)*.35+B(M,'cy')*1.5
        y+=br+verb(br,2.6)*.35+B(M,'lead')+verb(B(M,'lead'),2)*.2+co*2.4+verb(co,3.5)+st*2.4+verb(st,2.5)*.6+ti*2+verb(ti,3)*.6+B(M,'hit')*.6+verb(B(M,'hit'),4)*.35+B(M,'fx')+verb(B(M,'fx'),3)*.4
        if 'tw' in M.b: t=B(M,'tw'); y+=t*1.0+delay(t,DQ,.42,2600)*.5+verb(t,3.2,3600)*.5
        if 'arp' in M.b: a=B(M,'arp'); y+=a*.62*D+verb(a,2,4000)*.18
        if 'deep' in M.b: a=B(M,'deep'); y+=a*.75*D+verb(a,3,1400)*.18
        if s.pno: a=hp(R(1,s.pno),150); y+=a*3.4+verb(a,1.8,5000)*.7
        if s.glo: a=R(9,s.glo); y+=a*1.5+verb(a,3.2,7000)*.8
        if s.bel: a=R(14,s.bel); y+=a*1.5+verb(a,5.5,3000)*1.3
        return y+extra
def twang(M,notes,g=.34):   # an electric guitar with little drive, a lot of spring and a slow shake
    for t,d,q,v in notes:
        y=ks(q,d+1.1,.9988,1.0)+.6*ks(q+.06,d+1.1,.9985,.9); n=len(y); x=np.arange(n)/SR; y=np.tanh(hp(y,140)*2.2); y=bp(y,220,5200,1)*(1-.28*(.5+.5*np.sin(2*np.pi*x/(E*1.0)))*np.minimum(1,x/.25))
        M.add('tw',t,y*env(n,.001,9,1,.5)*np.exp(-np.clip(x-d,0,None)/.18)*g,1,-.25)
def flight(name,bpm,plan,key=0,lufs=-14,rate='112k'):
    """One loop. plan: a word for every four bars, each letter an instrument:
    q bass and damped guitars, g guitars, o guitars wide open, h soft horns, t the tune on trumpets, u the same a fourth higher, x trombones low,
    s guitars sing the tune, r running strings, c choir holds, C choir sings, m timpani, w sirens, n the tune on a guitar full of echo, a a synthesizer that
    walks through the chord, p a copy of the tune, one beat later, d a deep synthesizer and the dark chords, b a great bell, v strings that shake, l thunder, j everything in major, y a piano that hammers, k small bells play the tune, i the horns answer; then the drums, and * for a crash"""
    tempo(bpm); n=4*len(plan); L=n*BAR; b=Band(L+6); M=b.M
    for k in range(n):
        w,dr=plan[k//4].split(':'); t0=k*BAR; r=k%4; up=5 if 'u' in w else 0; J='j' in w; ch=[m(x)+key+up for x in (HOPE if J else DARK if 'd' in w else CHORDS)[r]]; tune=row_notes((LIGHT if J else RIDE)[r],t0,E,key+up,116,5.6)
        if 'd' in w:
            for h in range(2): c=ch[h]; M.add('deep',t0+h*2*DQ,cs([c,c+7,c+12,c+(15 if r<3 else 16)],2*DQ*.97,peak=700+130*(k%8),a=.10,d=1.1,r=.35,vib=5),.34)
        if 'b' in w and r%2==0: b.bel+=[(t0,2*BAR,ch[0]+24,112),(t0,2*BAR,ch[0]+12,96)]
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
        if 'r' in w and r<3: b.str+=[(t0+3*DQ+z*E/2,E*.55,m(q)+key+up+o,96+3*z-o) for o in(0,12) for z,q in enumerate([x.replace('C#','C') if 'd' in w and r==1 else x for x in (RISE if J else UP)[r]])]
        if 'r' in w and r==3: b.str+=[(t0+2*DQ+z*E/2,E*.55,m('B3')+key+up+q,88+2*z) for z,q in enumerate([0,2,4,5,7,9,11,12,14,16,17,19] if J else [0,2,3,5,7,8,11,12,14,15,17,19])]
        if 'c' in w: b.cho+=[(t0+h*2*DQ,2*DQ*.98,ch[h]+o,84) for h in range(2) for o in(24,31,36)]
        if 'C' in w: b.cho+=[(t,d,q+o,98) for t,d,q,v in tune for o in(0,12)]
        if 'm' in w: b.timp+=[(t0,.5,ch[0]+12,112),(t0+2*DQ,.5,ch[1]+12,104),(t0+3*DQ+E,.2,ch[1]+12,84),(t0+3*DQ+2*E,.2,ch[1]+12,96)]
        if 'n' in w: twang(M,[(t,d,q-(0 if 't' in w or 'u' in w else 12),v) for t,d,q,v in tune])
        if 'a' in w:
            st=2 if bpm<125 else 1
            for z in range(12*st):
                c=ch[z//(6*st)]; q=c+[24,31,36,(39 if r==1 and z>=6*st else 40) if J else 39 if r<2 and z<6*st else 40,36,31][z%6]; M.add('arp',t0+z*E/st,pluck(q,E/st*1.7,700+2100*(k%8)/7,.07,8),.5,.5 if z%2 else -.5)
        if 'y' in w:   # rock and roll: both hands, on every note
            for z in range(12):
                c=ch[z//6]; T3=3 if r==1 and z>5 else 4; a=t0+z*E; v=int(88+22*(z%3==0)+rng.uniform(-6,6)); b.pno+=[(a,E*.8,c+o,v-8*(o>40)) for o in(24+T3,31,36,36+(T3 if z%6<3 else 7))]
                if z%3==0: b.pno+=[(a,E*1.6,c,104),(a,E*1.6,c+12,98)]
                elif z%3==2: b.pno+=[(a,E*.8,c+7,84)]
        if 'k' in w: b.glo+=[(t,d,q+12,int(v*.86)) for t,d,q,v in tune]
        if 'i' in w: b.brs+=[(t0+x*E,d*E*.95,ch[h]+o,94) for h in(0,1) for x,d,o in((6*h+1.5,.5,24),(6*h+2,1,24),(6*h+3,2.8,31)) ]
        if 'p' in w:
            for t,d,q,v in tune:
                N=int((d+.08)*SR); x=np.arange(N)/SR; f=hz(q+12)*(1+.004*np.sin(2*np.pi*6*x)); y=lp(np.sign(np.sin(2*np.pi*np.cumsum(f)/SR)+.35)+np.sign(np.sin(2*np.pi*np.cumsum(f*1.006)/SR)),2900)*env(N,.004,1,.7,.06); M.add('arp',t+DQ,y*.085,1,.55)
        if 'v' in w: b.str+=[(t0+z*E/4,E*.24,q+o,int(58+22*(z%24)/24+(16 if r==3 else 0))) for z in range(48) for q in(ch[z//24]+24,ch[z//24]+31) for o in(0,12)]
        if 'l' in w and r%4==1:
            nn=int(2.6*BAR*SR); x=np.arange(nn)/SR; z=np.stack([lp(rng.normal(size=nn),150,2)+.35*lp(rng.normal(size=nn),420) for _ in 'ab'],1); sh=np.interp(x,[0,.05,.5,.9,1.3,2.1,2.6*BAR],[0,1,.45,.8,.35,.3,0])*(1+.4*np.sin(2*np.pi*3.1*x+k)); M.add('fx',t0+(k%3)*DQ,z*sh[:,None]*.5)
        if 'w' in w and r==0:
            x=np.arange(int(4*BAR*SR))/SR; f=520+170*np.sin(2*np.pi*x/(4*DQ)); M.add('fx',t0,lp(np.tanh(np.sin(2*np.pi*np.cumsum(f)/SR)*3),1600)*env(len(x),1.2,9,1,1.2)*.035,1,-.4)
        if r==3 and dr.strip('*') not in('-','soft'): b.fill(t0,3 if k%8==3 else 2)
    y=loop(b.mix(),L,OUT+name+'.mp3',lufs,rate); print(name+': loop',L,'bars',n,'key',key); return y
FLY={'fly1':(100,['q:soft*','qh:soft','qgh:soft','qghr:toms'],0,-17.5),
 'fly2':(116,['g:punk*','tg:punk*','tgr:punk','ugr:ride*'],0,-15),
 'fly3':(131,['sc:ride*','tgrm:punk*','scm:ride','ugrcm:ride*'],0,-13.5),
 'fly4':(146,['tgrCm:double*','ugrCm:double*','tgrCmw:double*','uorCm:double*'],2,-12),
 'race1':(136,['oxm:war*','gxcm:punk*','oxcm:war','ugrm:ride*'],0,-13.5),
 'race2':(152,['tgrCm:double*','oxCmw:war*','ugrCm:double*','uorCm:double*'],2,-12),
 'gold1':(104,['an:soft*','anh:soft','qan:soft','qanrc:toms'],-2,-17.5),
 'gold2':(120,['qan:toms*','gna:punk*','tgan:toms','tgran:ride*'],-2,-15),
 'gold3':(135,['sac:toms*','tgran:punk*','snacm:toms','ugrcam:ride*'],-2,-13.5),
 'gold4':(150,['tgrCam:double*','ugrCma:double*','tonCam:toms*','uorCam:double*'],0,-12),
 'race3':(142,['oxmp:war*','gtpa:punk*','oxcmp:war','ugrmp:ride*'],-2,-13.5),
 'race4':(160,['tgrCmp:double*','oxCmwp:war*','ugrCmp:double*','uorCmp:double*'],0,-12),
 'night1':(96,['dqb:half*','dqh:half','dqhb:half','dqhr:toms'],-4,-17.5),
 'night2':(108,['dgb:half*','dgx:half*','dgnb:toms','dgxr:half*'],-4,-15),
 'night3':(120,['dscb:war*','dgxcm:half*','dgtmb:toms*','dgxrcm:war*'],-4,-13.5),
 'night4':(132,['dgxCmb:war*','dogtm:double*','dgxCmwb:war*','dgtrCm:double*'],-4,-12),
 'race5':(138,['doxmb:war*','dgxcp:toms*','doxcmb:war','dgtrmp:double*'],-4,-13.5),
 'race6':(152,['dgtrCm:double*','doxCmwb:war*','dgtrCmp:double*','duorCmb:double*'],-2,-12),
 'sun1':(108,['jqa:soft*','jqak:soft','jqaih:soft','jqayk:toms*'],-1,-17.5),
 'sun2':(124,['jgy:punk*','jtgyk:punk*','jgyia:toms*','jtgyr:ride*'],-1,-15),
 'sun3':(140,['jscy:punk*','jtgyrk:ride*','jscmiy:toms*','jugryc:ride*'],-1,-13.5),
 'sun4':(156,['jtgyrC:double*','jugryCm:double*','jtoykCi:punk*','juoryCm:double*'],1,-12),
 'race9':(150,['oxcm:war*','gtrpm:double*','jtgyrcm:ride*','oxcmw:war*'],-1,-13.5),
 'race10':(168,['jtgyrCm:double*','jugryCmk:double*','jtoyrCmi:double*','juoryCmk:double*'],1,-12),
 'gale1':(92,['dqvl:half*','dqnl:half','dqnvl:toms','dqnhr:half*'],-5,-17.5),
 'gale2':(104,['dgnl:toms*','dgxvl:half*','dgnhv:toms','dgxrl:war*'],-5,-15),
 'gale3':(116,['dgxml:war*','dgtnv:toms*','dsxcml:war*','dgtrmv:double*'],-5,-13.5),
 'gale4':(128,['dgtrCml:double*','dgxsCmb:war*','dotrCmv:double*','dgtrCmbl:war*'],-5,-12),
 'race7':(140,['doxmvl:war*','dgtcp:double*','doxcml:war*','dgtrmpv:double*'],-5,-13.5),
 'race8':(156,['dgtrCmv:double*','doxCmwl:war*','dgtrCmp:double*','duorCmbv:double*'],-3,-12)}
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
def night(M,X,low,cho,org,keys,horn,trem,q4):   # synthesizers in a very large room, and the few instruments between them
    C=B(M,'cs'); S=B(M,'seq'); H=B(M,'hit'); L=B(M,'bell'); P=B(M,'pad'); K=lp(gm(4,keys,X),2400); o=gm(19,org,X); c=gm(52,cho,X); lo=gm(57,low,X)+gm(58,low,X)*.8; s2=lp(gm(44,trem,X),3000); h=street(gm(60,horn,X)*2)+gm(60,horn,X)*.7
    y=C*.62+verb(C,7.5,4200,.05)*.95+delay(C,.62,.38,2600,4)*.22+P*.75+verb(P,6)*.5+H*.75+verb(H,6.5,1800)*.95+S*.75+delay(S,q4*3,.42,2600)*.4+verb(S,3)*.3+L*.8+delay(L,.47,.5,5000)*.5+verb(L,8,7000)*1.4+B(M,'hb')*.8+B(M,'fx')*.8+verb(B(M,'fx'),4)*.4+B(M,'cy')*.6+verb(B(M,'cy'),5,6000)*.4
    y+=K*1.5+verb(K,4,2600)*1.0+o*.9+verb(o,6,2600)*.8+c*1.5+verb(c,7,3600)*1.4+lo*1.0+verb(lo,5,2200)*.9+s2*1.2+verb(s2,4)*.6+h*.38+verb(h,6.5,2800)*.75
    return y
def rain(n,x,at,how,a,b):   # rain on glass, and single drops from a to b
    ra=np.stack([bp(rng.normal(size=n),900,7000,1)*.6+lp(rng.normal(size=n),500)*.5 for _ in 'ab'],1)*np.interp(x,at,how)[:,None]*.06; dr=np.zeros((n,2))
    for a in rng.uniform(a,b,60): i=int(a*SR); d=int(.05*SR); z=np.arange(d)/SR; dr[i:i+d,rng.integers(2)]+=np.sin(2*np.pi*rng.uniform(1400,4200)*z)*np.exp(-z/.008)*rng.uniform(.01,.05)
    return ra+dr+verb(dr,1.5,6000)*.5
def opening():   # the times are those of SCENES.open in game.js: a night of synthesizers, and the orchestra only with the morning
    T=75.4; X=T+3; M=Mix(X); low=[];cho=[];org=[];keys=[];horn=[];trem=[]
    def line(L,g=.1,**k):
        for a in L: M.add('cs',a[0],cs(a[1],a[2],**{**k,**(a[3] if len(a)>3 else {})}),g)
    def drum(a,v=1): M.add('hit',a,boomhit(v)); M.add('hit',a,lp(kick(v),160)*.8)
    for a,d,q in((0,21.4,['B0','B1']),(27,12.6,['B0','B1','F#1']),(48.6,7.8,['B0','F#1']),(56.6,8.4,['F#0','F#1'])): M.add('pad',a,pad(q,d,260,2.2 if a else .8,1.2),.9)
    drum(.9,1.2); drum(3.3,.6); drum(5.2,1.1)
    # the city. the tune is the Ride, so slow that it is a song about something lost
    for a,d,q in((5.2,4.6,['B1','F#2','D3','A3','C#4']),(9.6,3.3,['G1','D2','B2','F#3','A3']),(12.6,4.6,['D2','A2','F#3','C#4','E4']),(17,4.3,['A1','E2','B2','C#3','G#3'])): line([(a,q,d)],.10,peak=1500,a=1.3,d=2.4,r=2.6); M.add('pad',a,pad(q,d,700,1.6,2.2),.55)
    line([(5.3,'B3',.95),(6.2,'F#3',.35),(6.5,'B3',.65),(7.1,'D4',2.5),(9.6,'B3',2.7),(12.7,'D4',.95),(13.6,'B3',.35),(13.9,'D4',.65),(14.5,'F#4',2.5),(17,'D4',1.3),(18.3,'E4',.6),(18.9,'F#4',.5),(19.4,'A4',2.0,dict(peak=5200))],.21,peak=3600,a=.16,d=1.3,r=1.7)
    drum(12.6,.8); drum(17,.7)
    # the eye: glass, a heart, and something that falls
    for a,q,v in((21.5,'F#5',1),(21.9,'C#6',.6),(22.6,'B5',.8),(23.5,'F#6',.5),(24.1,'E6',.4),(25.9,'C#6',.5),(26.4,'B5',.5)): M.add('bell',a,bell(q,4.5),.16*v,rng.uniform(-.7,.7))
    for a in(21.9,22.2,23.1,23.4,25.5,25.8,26.7): M.add('hb',a,lp(kick(.7),110)*1.3)
    M.add('pad',21.4,pad(['F#1','C#2','G2'],5.2,420,.8,1.0),.7); M.add('cs',24.5,cs('F#4',2.9,peak=2600,a=.05,d=1.1,r=1.2,to='B1',tau=1.7),.24); drum(24.5,1.1)
    # the tower: two chords that do not belong together
    for a,d,q in((27,3.3,['B1','F#2','B2','D3','F#3']),(30.2,3.3,['B1','G2','C3','E3','G3'])): line([(a,q,d)],.17,peak=2900,a=.5,d=2.2,r=1.2); org+=[(a,d,x,92) for x in q]; cho+=[(a,d,m(x)+12,84) for x in q[1:]]
    for a,q in((27,'B1'),(28.6,'D2'),(30.2,'C2'),(31.8,'E2')): drum(a,1.1); low+=[(a,1.5,q,108),(a,1.5,m(q)+12,96)]
    M.add('fx',31.6,riser(1.8,.16))
    # the machines: a row of notes that never gets tired
    q4=6.2/40
    for k in range(40):
        a=33.4+k*q4; g=k/39; q=m('B1')+[0,0,12,0,1,0,12,7,0,0,13,0,1,12,0,6][k%16]; M.add('seq',a,pluck(q,q4*1.6,500+3000*g**1.5,.07,9),.62+.25*g,.35 if k%2 else -.35)
        if k%8==0: drum(a,.75+.3*g)
        if k%4==2: M.add('seq',a,hat(.5+.4*g,.018),.5)
    line([(33.4,['B2','F#3'],2.4),(35.9,['C3','G3'],1.7),(37.6,['F3','B3'],1.9)],.16,peak=3000,a=.3,d=1.3,r=.4); trem+=[(35.5+i*.1,.1,q,int(26+i)) for i in range(41) for q in('C4','B4','F5')]
    # the street: a radio behind a steamed window
    for a,d,q in((39.7,2.2,['G2','D3','F#3','A3','B3']),(41.8,2.1,['F#2','C#3','E3','A3','B3']),(43.9,2.4,['E2','B2','D3','F#3','G3']),(46.2,2.4,['F#2','C#3','E3','G#3','B3'])): keys+=[(a+.03*i,d,x,62-4*(i>2)) for i,x in enumerate(q)]; M.add('pad',a,pad(q,d,520,.7,1.4),.42)
    line([(40.2,'F#4',.5),(40.7,'A4',.9),(41.6,'E4',1.4),(43.9,'D4',.5),(44.4,'F#4',1.0),(45.4,'B3',2.4)],.085,peak=1400,a=.09,d=1.0,r=1.2,vib=16)
    drum(43.8,.7)
    # the counter: every number is a step down
    for i,(a,q) in enumerate(((48.7,'F#4'),(49.8,'E4'),(50.8,'D4'),(51.8,'C4'),(52.7,'B3'))): line([(a,[q,m(q)-12],1.1,dict(to=m(q)-(1 if i<4 else 5)))],.15,peak=2300-300*i,a=.05,d=.7,r=1.0,tau=.5); drum(a,.6+.12*i)
    M.add('pad',48.6,pad(['B1','F#2','D3'],4.6,520,.5,1.0),.6); M.add('bell',54.1,bell('B5',5),.13,.2); M.add('bell',55.2,bell('F#5',5),.10,-.3)
    # a hangar, a fan, one engine
    n=int(8.4*SR); x=np.arange(n)/SR; fan=lp(rng.normal(size=n),520)*(.25+.75*np.clip(np.sin(2*np.pi*.44*x),0,1)**2)*np.minimum(1,x/1.2)*np.clip((8.4-x)/1.0,0,1); M.add('fx',56.5,fan*.16)
    horn+=[(57.0,.62,'B3',84),(57.6,.24,'F#3',76),(57.85,.42,'B3',86),(58.3,1.7,'D4',90)]
    drum(60,1.4); M.add('fx',60.2,riser(4.8,.30))
    for k in range(32):
        a=60.05+k*q4; g=k/31; M.add('seq',a,pluck(m('B1')+[0,12,7,12,0,12,4,12][k%8]+(12 if k>15 else 0),q4*1.7,420+3600*g**1.4,.08,9),.25+.55*g,.4 if k%2 else -.4)
    line([(61.0,['F#2','C#3','E3'],2.0),(63.0,['F#2','B2','E3','G#3'],2.0)],.15,peak=3400,a=1.2,d=2,r=.3); cho+=[(62.6,2.35,q,int(74)) for q in('F#3','B3','C#4','E4')]; trem+=[(62+i*.1,.1,q,int(30+1.7*i)) for i in range(30) for q in('F#3','C#4','F#4')]
    # the sun
    e=3.1/9; drum(65,1.5); M.add('cy',65,crash(1.2)); M.add('cy',68.1,crash(1)); drum(68.1,1.1)
    for a,q in((65,['B1','F#2','B2','D#3','F#3','B3']),(68.1,['G#1','D#2','B2','D#3','F#3','B3'])): line([(a,q,3.1)],.17,peak=5200,a=.35,d=2.6,r=.9); org+=[(a,3.1,x,96) for x in q]; cho+=[(a,3.1,m(x)+12,104) for x in q[1:]]; low+=[(a,3.0,x,100) for x in q[:3]]; M.add('pad',a,pad(q,3.1,2200,.3,.8),.7)
    line([(a,q,d,dict(peak=6400 if d>.6 else 4200)) for a,d,q,v in row_notes(MAJOR[0],65,e,12)+row_notes(MAJOR[1],68.1,e,12)],.27,a=.06,d=1.6,r=1.0)
    for k in range(40): M.add('seq',65+k*q4,pluck(m('B2')+[0,7,12,16,19,16,12,7][k%8]+(0 if k<20 else -3 if k%8==0 else 0),q4*1.8,3400,.09,8),.42,.45 if k%2 else -.45)
    M.add('fx',69.6,riser(1.6,.3))
    # the morning: now it is the orchestra, with guitars, and it is not slow any more
    tempo(60/(3*.225)); b=Band(X)
    for k in(0,1): tutti(b,71.2+k*BAR,k,0,band=True,k=k)
    b.M.add('cy',71.2,crash(1.4)); b.M.add('hit',71.2,boomhit(1.2)); b.M.add('fx',T-1.6,riser(1.6,.35)); b.M.add('fx',T-2,howl(2)*1.1)
    y0=b.mix(); w=wind(X,.035); w[:int(.5*SR)]=0; w[int(71.2*SR):]=0
    y=w+night(M,X,low,cho,org,keys,horn,trem,q4)
    # rain on glass from the machines to the counter, and a siren that somebody else is waiting for
    n=len(y); x=np.arange(n)/SR; y+=rain(n,x,[33.2,33.6,39.4,39.8,43.6,44.2,48.4,56.2,56.8],[0,1,1,1.5,1.5,.8,.7,.7,0],39.7,43.6)
    sf=560+190*np.sin(2*np.pi*.27*(x-39.7)-1.2); si=lp(np.sign(np.sin(2*np.pi*np.cumsum(sf)/SR)),1100)*np.interp(x,[39.5,40.6,43,45.5],[0,1,.7,0])*.012; si=np.stack([si*.4,si],1); y+=si*.4+verb(si,7,1500)*2.2
    g=np.ones(len(y)); f=lambda a,d,p,q: g.__setitem__(slice(int(a*SR),int(d*SR)),np.linspace(p,q,int(d*SR)-int(a*SR)))
    f(39.35,39.65,1,.3); f(39.65,40.3,.3,.8); g[int(40.3*SR):int(43.5*SR)]=.8; f(43.5,43.9,.8,1); f(70.9,71.2,1,.8); f(71.2,73.6,.8,.12); f(73.6,T,.12,0)
    y=np.tanh(y*g[:,None]*.9)*1.05+y0
    r=once(y[:int((T+.12)*SR)],OUT+'open.mp3',-14,.1); print('open:',T); return r
def party():   # the times are those of SCENES.s10 in game.js: a feast, a street in the rain, a hall, and the machines
    T=70.6; X=T+3; M=Mix(X); low=[];cho=[];org=[];keys=[];horn=[];trem=[]
    def line(L,g=.1,**k):
        for a in L: M.add('cs',a[0],cs(a[1],a[2],**{**k,**(a[3] if len(a)>3 else {})}),g)
    def drum(a,v=1): M.add('hit',a,boomhit(v)); M.add('hit',a,lp(kick(v),160)*.8)
    # the feast: bars of 1.85 seconds. it stops for the moment when the jet is over the roof, and then everybody plays
    tempo(60/(1.85/4)); b=Band(X); F=b.M
    for t0,r,sh,band in((1.8,0,0,False),(3.65,1,0,False),(5.5,0,5,False),(7.35,1,5,False),(11.6,0,0,True),(13.45,1,0,True)): tutti(b,t0,r,sh,band=band,k=r,last=1.9 if t0==7.35 else 3)
    b.tpt+=[(15.3,2.3,q,112) for q in('B3','D#4','F#4','B4')]; b.brs+=[(15.3,2.6,q,112) for q in('B2','F#3','D#4','F#4')]; b.tbn+=[(15.3,6.6,q,104) for q in('B1','F#2','B2')]; b.cho+=[(15.3,6.6,q,100) for q in('B3','D#4','F#4','B4')]
    gtr(F,15.3,'B1',2.2); F.add('bass',15.3,bass('B0',2.2,700,.6),.8); F.add('sn',.6,riser(1.2,.5)); b.timp+=[(.7+i*.055,.06,'F#2',int(50+66*i/19)) for i in range(20)]+[(21+i*.05,.06,'B1',int(60+58*i/19)) for i in range(20)]
    for a in(1.8,3.65,5.5,11.6,13.45,15.3): F.add('cy',a,crash(1.3 if a in(1.8,11.6,15.3) else .8)); F.add('hit',a,boomhit(1.2 if a in(11.6,15.3) else .9))
    for bar in(17.2,18.7,20.2):   # Pi-lot One: the whole city stamps its feet
        for d,g in((0,.8),(.3,.6),(.62,.8),(.82,1.2)): F.add('dr',bar+d,kick(g)); F.add('sn',bar+d,snare(g*.8)); F.add('hit',bar+d,boomhit(.35*g))
        b.str+=[(bar+z*.125,.11,m(q),70+3*z) for z in range(12) for q in(['B3','D#4','F#4','B4'][z%4],)]
    F.add('fx',20.4,riser(1.6,.4))
    y0=b.mix(); fade=lambda a,z,p,q: y0.__setitem__(slice(int(a*SR),int(z*SR)),y0[int(a*SR):int(z*SR)]*np.linspace(p,q,int(z*SR)-int(a*SR))[:,None])
    fade(9.16,9.30,1,.05); fade(9.30,11.0,.05,0); y0[int(11.0*SR):int(11.58*SR)]=0; i=int(21.97*SR); f=int(.05*SR); y0[i-f:i]*=np.linspace(1,0,f)[:,None]; y0[i:]=0   # somebody pulls the plug
    line([(a,q,d,dict(peak=6200 if d>.5 else 4200)) for t0,r,sh in((1.8,0,0),(3.65,1,0),(5.5,0,5),(7.35,1,5),(11.6,0,0),(13.45,1,0)) for a,d,q,v in row_notes(MAJOR[r],t0,E,12+sh,100,1.9 if t0==7.35 else 3)],.17,a=.05,d=1.4,r=.7)
    # above the roof: one high note, the blood in the ears, a machine of nine tons that passes
    n=int(3.2*SR); x=np.arange(n)/SR; p=np.exp(-((x-2.0)/.55)**2); j=moving(rng.normal(size=n),260+1500*p*np.where(x<2,1,.55))*(.10+.9*p)*np.clip(x/.3,0,1)*np.clip((3.2-x)/.4,0,1); M.add('fx',9.15,np.stack([j*np.linspace(1,.3,n),j*np.linspace(.3,1,n)],1)*.20)
    M.add('hb',9.2,np.sin(2*np.pi*31*np.arange(int(2.5*SR))/SR)*np.clip(np.arange(int(2.5*SR))/SR/.4,0,1)*.7)
    for a in(9.35,9.65,10.45,10.75): M.add('hb',a,lp(kick(.9),110)*1.5)
    trem+=[(9.0+i*.1,.1,q,int(44+.7*i)) for i in range(26) for q in('B5','F#6')]; M.add('fx',10.5,riser(1.1,.35))
    # nobody left: every number is a step down
    for a,q in((22.1,'F#4'),(24.3,'E4'),(25.9,'D4')): line([(a,[q,m(q)-12],1.2,dict(to=m(q)-(1 if a<25 else 3)))],.14,peak=1900,a=.05,d=.7,r=1.2,tau=.5); drum(a,.8)
    M.add('pad',22.3,pad(['B0','B1','F#2','D3'],5.4,420,1.2,1.2),.75)
    # two kings: the same tune, as a song from a window
    for a,d,q in((27.9,2.1,['G2','D3','F#3','A3','B3']),(30.0,2.1,['E2','B2','D3','F#3','G3']),(32.1,2.3,['F#2','C#3','E3','G#3','B3'])): keys+=[(a+.03*i,d,k,64-4*(i>2)) for i,k in enumerate(q)]; M.add('pad',a,pad(q,d,520,.7,1.4),.42)
    line([(28.3,'B3',.62),(28.92,'F#3',.22),(29.14,'B3',.5),(29.68,'D4',1.7),(31.4,'C#4',.36),(31.76,'B3',.36),(32.12,'A3',.5),(32.62,'B3',1.6)],.10,peak=1500,a=.09,d=1.0,r=1.3,vib=17)
    # the hall: two chords that do not belong together, and the light that goes past
    for a,d,q in((34.2,3.0,['B1','F#2','B2','D3','F#3']),(37.1,3.0,['C2','G2','C3','E3','B3'])): line([(a,q,d)],.14,peak=2300 if a<35 else 4200,a=.9 if a<35 else .5,d=1.8,r=1.2); org+=[(a,d,k,78 if a<35 else 92) for k in q]; cho+=[(a,d,m(k)+12,66 if a<35 else 88) for k in q[1:]]; drum(a,.8 if a<35 else 1.1)
    for a,q,v in((34.9,'F#5',.8),(35.7,'C#6',.5),(36.6,'B5',.7),(37.2,'E6',.9),(38.1,'B5',.5),(39.0,'F#6',.5)): M.add('bell',a,bell(q,4.5),.13*v,rng.uniform(-.7,.7))
    # the picture machine: closer
    P=[40,41.7,43.4,45,46.5,48.2]
    for k,a in enumerate(P):
        drum(a,.6+.09*k); M.add('bell',a+.02,bell(m('B4')+[0,1,3,5,6,12][k],4.5),.13,(-.4,.4)[k%2])
        if k<5: line([(a,[m('B1')+[0,1,3,5,6][k],m('F#2')+[0,1,3,5,6][k]],P[k+1]-a-.1)],.13,peak=900+420*k,a=.12,d=.9,r=.3)
    k=0; a=40.0
    while a<48.15:
        g=(a-40)/8.2; M.add('seq',a,pluck(m('B1')+[0,12,0,1,12,0,13,0][k%8],.26,500+2600*g**1.5,.06,9),.40+.35*g,.4 if k%2 else -.4)
        if k%4==0: M.add('hb',a,lp(kick(.6),110)*1.1)
        a+=.17; k+=1
    trem+=[(44+i*.1,.1,q,int(22+1.5*i)) for i in range(41) for q in('C5','B5','F6')]
    M.add('pad',48.3,pad(['F#0','F#1','C2'],3.0,300,.4,1.0),.9)
    # the machines at home
    n=int(8.2*SR); x=np.arange(n)/SR; fan=lp(rng.normal(size=n),520)*(.25+.75*np.clip(np.sin(2*np.pi*.44*x),0,1)**2)*np.minimum(1,x/.8)*np.clip((8.2-x)/1.2,0,1); M.add('fx',50.4,fan*.17); M.add('pad',50.5,pad(['B0','B1','F#1'],7.4,300,1.0,1.0),.9)
    M.add('bell',52.1,bell('B5',5),.15); drum(52.1,1.0)
    for i in range(10): M.add('bell',54.7+i*.15,bell(m('B5')+[0,1,0,3,1,5,3,6,5,8][i],3),.06+.008*i,rng.uniform(-.9,.9))
    drum(54.7,1.2); drum(56.3,1.2); low+=[(54.7,1.5,q,100) for q in('B1','F#2','B2')]+[(56.3,1.6,q,112) for q in('C2','G2','C3')]; org+=[(54.7,1.55,q,88) for q in('B1','F#2','B2','D3')]+[(56.3,1.7,q,100) for q in('C2','G2','C3','E3')]
    line([(54.7,['B2','D3','F#3'],1.5),(56.3,['C3','E3','G3'],1.6)],.16,peak=3000,a=.2,d=1.2,r=.4); trem+=[(55.2+i*.1,.1,q,int(30+2.6*i)) for i in range(28) for q in('B4','C5','F#5')]; M.add('fx',56.2,riser(1.8,.35))
    # the morning is theirs: the Ride as a march, every note exactly as long as it should be
    e=.32; bar=9*e
    for r in range(4):
        t0=58.05+r*bar; a=row_notes(RIDE[r],t0,e,0,112,2.9,.88); c=[['B1','B1'],['B1','G1'],['D2','D2'],['D2','F#1']][r]; g=.75+.09*r
        low+=[(t,d,q-12,int(v*g)+14) for t,d,q,v in a]+[(t,d,q-24,int(v*g)) for t,d,q,v in a]; line([(t,q,d,dict(peak=(3600+700*r) if d>.6 else 2800)) for t,d,q,v in a],.24,a=.06,d=1.4,r=.5)
        line([(t0+h*4.5*e,[m(c[h])+12,m(c[h])+19,m(c[h])+24],4.4*e) for h in(0,1)],.12,peak=2200+500*r,a=.15,d=1.6,r=.3)
        for h in(0,1): org+=[(t0+h*4.5*e,4.4*e,m(c[h])+o,88+6*r) for o in(0,7,12,24)]
        if r>0: cho+=[(t,d,q+o,72+13*r) for t,d,q,v in a for o in(0,12)]
        if r>1: horn+=[(t,d,q+12,90+8*r) for t,d,q,v in a]
        for z in range(9):
            t=t0+z*e
            if z%3==0: drum(t,(1.15 if z==0 else .8)*g*1.1); M.add('seq',t,snare(.5*g)*.9)
            if r>1 and z%3==2: M.add('seq',t,tom('A2',.5*g))
        for z in range(18): M.add('seq',t0+z*e/2,pluck(m(c[z//9])+[0,12,24][z%3],e*.42,900+900*r,.06,9),.55,.4 if z%2 else -.4)
    for a in(58.05,63.81,66.69): M.add('cy',a,crash(1.1))
    for a in(59.3,62.75,64.65,66.3): n=int(2.4*SR); x=np.arange(n)/SR; p=np.exp(-((x-.55)/.35)**2)+.25*np.exp(-np.clip(x-.55,0,None)*1.6)*(x>.55); M.add('fx',a-.5,moving(rng.normal(size=n),180+1500*p)*p*.16)
    drum(69.57,1.6); M.add('cy',69.57,crash(1.4)); low+=[(69.57,.5,q,122) for q in('B0','B1','F#2','B2')]; line([(69.57,['B1','F#2','B2'],.4)],.2,peak=4200,a=.02,d=.5,r=1.2)
    y=night(M,X,low,cho,org,keys,horn,trem,.17); w=wind(X,.035); w[:int(21.9*SR)]=0; y+=w
    x=np.arange(len(y))/SR; y+=rain(len(y),x,[21.95,22.3,27.6,28.2,33.8,34.6,39.6,40.2],[0,1.1,1.1,1.5,1.5,.35,.3,0],22.2,33.8)
    y[int(1.0*SR):int(22*SR)]*=.80; r=once((np.tanh(y*.9)*1.05+y0)[:int((T+.12)*SR)],OUT+'party.mp3',-14,.3); print('party:',T); return r
def dusk():   # the times are those of SCENES.s20 in game.js: a goodbye, a wall, a lesson for machines, a piano in the rain, and the night
    T=81.2; X=T+3; M=Mix(X); low=[];cho=[];org=[];keys=[];horn=[];trem=[];pno=[]
    def line(L,g=.1,**k):
        for a in L: M.add('cs',a[0],cs(a[1],a[2],**{**k,**(a[3] if len(a)>3 else {})}),g)
    def drum(a,v=1): M.add('hit',a,boomhit(v)); M.add('hit',a,lp(kick(v),160)*.8)
    # the last warm evening: the tune as a goodbye, in major, one horn over a wide chord
    for a,d,q in((1.7,3.3,['D2','A2','F#3','A3','D4']),(4.9,2.9,['B1','F#2','D3','A3','C#4']),(7.7,2.9,['G1','D2','B2','F#3','A3']),(10.5,3.2,['E1','B1','G2','D3','F#3','A3'])): line([(a,q,d)],.115,peak=2100,a=1.2,d=2.6,r=2.4); M.add('pad',a,pad(q[:4],d,900,1.3,2.0),.6); org+=[(a,d,x,58) for x in q]
    horn+=[(2.2,.92,'F#4',88),(3.1,.34,'D4',78),(3.43,.62,'F#4',90),(4.05,2.5,'A4',98),(7.8,.62,'F#4',88),(8.4,.26,'D4',76),(8.66,.62,'F#4',88),(9.3,1.3,'B4',98),(10.6,.8,'A4',92),(11.4,2.0,'E4',84)]
    cho+=[(4.9,2.7,q,64) for q in('D4','F#4')]+[(7.7,2.7,q,74) for q in('D4','F#4','B4')]+[(10.5,2.9,q,70) for q in('D4','E4','G4')]
    line([(7.8,'F#4',.62),(8.4,'D4',.26),(8.66,'F#4',.62),(9.3,'B4',1.3),(10.6,'A4',.8),(11.4,'E4',2.0)],.13,peak=3400,a=.12,d=1.4,r=1.6); drum(4.9,.55); drum(7.7,.7); drum(10.5,.6)
    # the wall: a clock, a low chord, and one small bell for each row of hooks
    M.add('pad',13.4,pad(['B0','B1','F#2','C#3'],7.6,420,1.6,1.4),.85); M.add('pad',21.1,pad(['A#0','A#1','F2','B2'],3.4,360,.5,1.0),.9)
    for i in range(18): M.add('seq',14.0+i*.6,hat(.55 if i%2 else .8,.012),.5,.25 if i%2 else -.25)
    for a,q,v in((14.5,'F#5',.8),(15.1,'D5',.5),(15.7,'B4',.6),(16.9,'C#5',.5),(18.05,'E5',.9),(18.65,'C#5',.45),(19.8,'A4',.5),(21.35,'F5',.9),(22.6,'B5',.4)): M.add('bell',a,bell(q,4.5),.12*v,rng.uniform(-.6,.6))
    line([(18.1,'E4',1.1),(19.3,'C#4',1.5)],.085,peak=1500,a=.25,d=1.1,r=1.4); drum(21.35,.8)
    # the machines practise: one plays the Ride, dry and exact. then two more, then all. what the first one does, everybody does
    e=.2; M.add('fx',24.3,riser(.7,.12)); drum(24.85,1.0)
    def voice(t0,row,sh,g,pan,br,wrong=None):
        x=0
        for i,(q,l) in enumerate(zip(row,LEN)):
            if q is not None:
                p=m(q)+sh+(1 if i==wrong else 0); M.add('seq',t0+x*e,pluck(p,l*e*.9,br,.07,9),g,pan); M.add('seq',t0+x*e,pluck(p-12,l*e*.9,br*.6,.07,9),g*.6,pan)
            x+=l
    for r in range(5):
        t0=25.0+r*9*e; n=(1,3,6,6,6)[r]; row=RIDE[r%4]
        for v in range(n): voice(t0+(v*e*1.5 if 0<v<3 else v*e*.75),row,(0,12,0,12,7,24)[v],(1.7,1.1,1.05,.9,.7,.5)[v],(0,-.6,.6,-.9,.9,0)[v],2300+650*r)
        for z in range(9): M.add('seq',t0+z*e,hat(.7 if z%3 else 1.3,.014),.45,.5 if z%2 else -.5)
    # the mistake: one wrong note, and then a hundred times the same wrong note
    voice(35.0,RIDE[2],0,1.9,0,5200,3)
    for i in range(7): M.add('seq',35.95+i*.13,pluck(m('A#4')+(12 if i%3==1 else 0),.30,4600-300*i,.09,9),1.1-.08*i,(-.8,.8,-.4,.4,-.9,.9,0)[i])
    for i in range(20): M.add('hb',25.0+i*.6,lp(kick(.55+.015*i),110)*1.1)
    for a,v in((26.9,.7),(29.3,1.1),(31.5,1.1),(35.6,1.2)): drum(a,v)
    for a,d,q in((26.9,2.3,['B1','F#2','D3']),(29.3,2.1,['G1','D2','B2','F#3']),(31.5,2.3,['E2','B2','G3']),(33.9,1.7,['F#1','C#2','A#2','E3']),(35.6,2.4,['G1','C#2','A#2','E3'])): line([(a,q,d)],.13,peak=1500+900*(a>29)+500*(a>35),a=.3,d=1.8,r=.7); M.add('pad',a,pad(q[:3],d,520,.4,.8),.6)
    trem+=[(33.9+i*.1,.1,q,int(24+1.1*i)) for i in range(42) for q in('E5','A#5')]; M.add('fx',37.0,riser(1.2,.2))
    # the picture machine: you and it. two notes that come nearer to each other until they are one
    P=[38.2,39.4,40.35,41.1,41.7,42.2,42.6,42.95,43.25,43.5,43.72,43.94,44.16]
    for i,a in enumerate(P):
        g=i/12; q=m('B3')+(0 if i%2==0 else max(0,6-(i-1)*.6)); drum(a,.55+.5*g); d=(P[i+1]-a if i<12 else .25)
        line([(a,[q,q-12],d*.9)],.15,peak=1500+2600*g,a=.02,d=.6,r=.15); M.add('bell',a,bell(q+12,3),.09,(-.5,.5)[i%2])
    M.add('pad',38.2,pad(['F#0','F#1','C2'],6.0,320,.3,.25),.8); trem+=[(41+i*.1,.1,q,int(24+2.0*i)) for i in range(33) for q in('B4','F5')]
    # the rain: Jun's one song, on a piano that nobody has tuned
    w=.74; t0=45.0
    for b,(c,mel) in enumerate(((['G2','D3','B3'],[(0,'F#4',2,64),(2,'D4',1,52)]),(['F#2','C#3','A3'],[(0,'E4',1,58),(1,'C#4',2,54)]),(['E2','B2','G3'],[(0,'D4',2,60),(2,'B3',1,50)]),(['F#2','C#3','A#3'],[(0,'C#4',3,56)]),(['B1','F#2','D3'],[(0,'B3',1,54),(1,'D4',1,58),(2,'F#4',1,64)]),(['G2','D3','B3'],[(0,'A4',2,68),(2,'F#4',1,56)]),(['E2','B2','G3'],[(.15,'E4',2.6,54)]))):
        a=t0+b*3*w*.92+(.10*b if b>4 else 0)
        pno+=[(a,2.6*w,c[0],50),(a+w*.95,1.7*w,c[1],38),(a+w*1.9,.9*w,c[2],36)]+[(a+x*w*.95+rng.uniform(-.012,.02),d*w,q,v) for x,q,d,v in mel]
    M.add('pad',51.2,pad(['E1','B1','F#2'],4.4,330,1.8,1.6),.5); pno+=[(59.4,4,'B1',40),(59.46,4,'F#2',34),(60.9,4,'F#4',46),(61.5,3,'D4',36)]
    # she knocks. nothing answers
    M.add('pad',62.6,pad(['B0','B1'],8.2,230,1.6,1.0),.75); M.add('bell',65.05,bell('F#5',5),.05,.3); pno+=[(68.15,4,'C4',44),(68.15,4,'B1',46),(69.6,3,'B3',30)]
    # the night: the two chords of the tower, lower each time. at the end only the machine is awake
    drum(71.45,1.3); M.add('fx',70.6,riser(.85,.16))
    for a,d,q,p in((71.45,2.6,['B1','F#2','B2','D3','F#3'],3300),(74.05,2.4,['G1','D2','B2','C3','F#3'],2600),(76.45,3.6,['F#1','C#2','G2','A#2','C3'],1900)): line([(a,q,d)],.18,peak=p,a=.35,d=2.0,r=1.0); org+=[(a,d,x,int(p/40)+14) for x in q]; cho+=[(a,d,m(x)+12,int(p/42)+8) for x in q[1:]]; low+=[(a,min(d,2.2),x,int(p/36)+16) for x in q[:2]]; M.add('pad',a,pad([m(q[0])-12,q[0],q[1]],d,420,.4,1.0),.9)
    drum(74.05,1.0); drum(76.45,1.1); trem+=[(72+i*.1,.1,q,int(44-.45*i)) for i in range(66) for q in('F#5','C6')]
    for i,a in enumerate((77.0,77.3,78.4,78.7,79.8,80.1)): M.add('hb',a,lp(kick(.9-.09*i),110)*1.3)
    y=night(M,X,low,cho,org,keys,horn,trem,.2); K=lp(gm(0,pno,X),3300,1); K=K+np.roll(K,int(.021*SR),0)*.22; y+=K*5.2+verb(K,5.5,2600)*3.6
    x=np.arange(len(y))/SR; y+=rain(len(y),x,[44.2,45.2,51.1,51.4,54.8,55.4,62.4,62.9,67.9,68.3,71.2,72.6],[0,1.0,1.0,.8,.8,.55,.55,.85,.85,.6,.6,0],46,70)+wind(X,.035)*np.interp(x,[0,1.6,3,12.6,14,24.6,25.5,38,38.4,44,71,74,81],[0,0,1,1,.1,.1,1.2,1.2,.2,.2,.3,1.3,1.5])[:,None]
    g=np.interp(x,[0,13.2,14.4,24.7,25,44.0,44.9,71.2,71.5,79.4,81.2],[.74,.74,1,1,.85,.85,1,1,.95,.95,0]); y=np.tanh(y*g[:,None]*.9)*1.05
    r=once(y[:int((T+.12)*SR)],OUT+'dusk.mp3',-15,.3,'112k'); print('dusk:',T); return r
def storm():   # the times are those of SCENES.s30 in game.js: the lights go out, an empty room, a machine that learns a voice, the storm, and a radio
    T=90.8; X=T+3; M=Mix(X); low=[];cho=[];org=[];keys=[];horn=[];trem=[];pno=[]
    def line(L,g=.1,**k):
        for a in L: M.add('cs',a[0],cs(a[1],a[2],**{**k,**(a[3] if len(a)>3 else {})}),g)
    def drum(a,v=1): M.add('hit',a,boomhit(v)); M.add('hit',a,lp(kick(v),160)*.8)
    # the city goes dark: every switch takes the chord down, and takes one voice out of it
    SW=[3.5,4.8,5.9,6.9,7.8,8.6,9.3,9.9,10.45,10.95]
    M.add('pad',0,pad(['B0','B1','F#2'],3.6,420,1.4,.5),.9); line([(.9,['B1','F#2','B2','D3','F#3','A3'],2.6)],.13,peak=1900,a=.9,d=2.2,r=.5)
    line([(1.9,'B3',.42),(2.32,'F#3',.18),(2.5,'B3',.32),(2.82,'D4',.7)],.15,peak=2600,a=.08,d=.8,r=.8)
    for i,a in enumerate(SW):
        d=(SW[i+1] if i<9 else 11.2)-a; q=[m(x)-i for x in('B1','F#2','B2','D3','F#3','C4')][:max(2,6-i//2)]; drum(a,.55+.075*i); line([(a,q,d*.96)],.13,peak=1900-130*i,a=.03,d=1.0,r=.12); M.add('pad',a,pad(q[:2],d,360,.05,.12),.8)
        for z in range(max(1,int(d/.15))): M.add('seq',a+z*.15,pluck(q[-1]+12,.12,2400-170*i,.05,8),.8*(1-.06*i),.6 if z%2 else -.6)
    # the room: almost nothing. steps that go away, and four notes of her song
    M.add('pad',13.2,pad(['G#0','G#1','D#2'],8.2,250,1.6,1.8),.75); M.add('pad',21,pad(['G0','G1','D2','A#2'],8.2,280,1.8,.5),.8)
    for i,a in enumerate((15.95,16.55,17.12,17.66,18.2,18.75)): M.add('hb',a,lp(kick(.8-.12*i),140)*1.1)
    pno+=[(19.55,4,'F#4',50),(20.45,3,'D4',42),(20.95,4,'B3',48),(20.97,4,'G2',40),(23.3,4,'A4',44),(24.3,3,'F#4',38),(24.32,4,'E2',38),(26.4,4,'C4',46),(26.42,4,'F#2',40)]
    trem+=[(24.6+i*.1,.1,q,int(16+.75*i)) for i in range(41) for q in('F#5','G5')]; M.add('fx',28.0,riser(.72,.10)); drum(28.75,.75)
    # the machine learns a voice: it counts. it is quiet when somebody speaks, and it comes closer every time
    talk=[(31.55,33.8),(34.45,36.7),(37.45,39.8)]
    for i in range(int((42.6-29.5)/.15)):
        a=29.5+i*.15; q=['B2','B2','F#3','B2','C4','B2','F#3','A#2'][i%8]; v=.35 if any(p<a<r for p,r in talk) else 1; M.add('seq',a,pluck(q,.14,700+70*(a-29.5),.06,7),.95*v,.5 if i%2 else -.5)
        if i%4==0: M.add('hb',a,lp(kick(.55*v+.1),110)*1.1)
    for a,d,q,p in((29.4,2.2,['B0','F#1','B1'],420),(33.75,.75,['B1','F2','C3','F#3'],1500),(36.65,.85,['B1','F2','B2','C3','F#3'],2200),(39.7,3.2,['B0','B1','B2','B3'],2600)): line([(a,q,d)],.14,peak=p,a=.05,d=1.2,r=.35)
    M.add('pad',29.4,pad(['B0','B1'],13.4,300,.8,.6),.7); M.add('bell',33.6,bell('B5',3),.10,-.5); M.add('bell',36.5,bell('C6',3),.10,.5); M.add('bell',39.5,bell('B5',4),.13); M.add('bell',39.62,bell('B5',4),.13); drum(39.7,.9)
    M.add('fx',41.9,riser(1.2,.24)); trem+=[(41+i*.1,.1,q,int(22+2.4*i)) for i in range(21) for q in('B4','F5','B5')]
    # the storm: the Ride in the deep, as slow as a wall of water
    e=.40
    for a,v in((43.15,1.4),(46.95,1.3),(49.05,1.35),(50.4,1.0),(52.75,.9),(54.9,1.4),(56.7,1.0)): drum(a,v); M.add('cy',a,crash(.5*v))
    P=[(43.15,2.0,['B1','F#2','B2','D3','F#3']),(45.15,1.8,['G1','D2','B2','D3','G3']),(46.95,2.1,['C1','C2','G2','E3','F#3']),(49.05,1.35,['F#1','C#2','A#2','E3','F#3']),
       (50.4,2.35,['B1','F#2','D3','B3']),(52.75,2.15,['A#1','F2','D3','A#3']),(54.9,1.8,['A1','E2','C3','A3','D#4']),(56.7,1.75,['G#1','D2','B2','F3','G#3'])]
    for a,d,q in P: line([(a,q,d)],.17,peak=3200,a=.10,d=1.6,r=.5); org+=[(a,d,x,84) for x in q]; low+=[(a,d*.97,x,104) for x in q[:3]]; cho+=[(a,d,m(x)+12,92) for x in q[1:]]; M.add('pad',a,pad([m(q[0])-12,q[0],q[1]],d,480,.05,.4),1.0)
    for a,d,q in((43.2,.62,'B3'),(43.85,.22,'F#3'),(44.07,.42,'B3'),(44.5,1.1,'D4'),(45.6,1.3,'B3'),(46.95,.62,'D4'),(47.6,.22,'B3'),(47.82,.42,'D4'),(48.25,.8,'F#4'),(49.05,1.35,'F#4')): low+=[(a,d*.97,m(q)-12,122),(a,d*.97,m(q)-24,112)]; horn+=[(a,d*.97,q,112)]; line([(a,[q,m(q)-12],d)],.12,peak=3600,a=.03,d=.9,r=.3)
    for i in range(int((58.1-43.15)/(e/2))):
        a=43.15+i*e/2; M.add('hit',a,tom(['B1','A2','E2','A2'][i%4],(.62 if i%4==0 else .34)*(1 if a<56.5 else .6)),.8)
    # they fall, one row after the other: the strings fall with them
    for r in range(6):
        t0=52.7+r*.85; q0=m('F#6')-3*r
        for i in range(12): trem.append((t0+i*.085,.09,q0-i,max(30,92-3*i-4*r)))
        M.add('cs',t0,cs(q0-12,1.1,peak=2600,a=.03,d=.8,r=.5,to=q0-36,tau=.55),.075,(-.6,.6)[r%2])
    # and they close their eyes: one note for each row, one step lower and one step softer
    M.add('pad',58.3,pad(['E0','E1','B1','F#2'],8.6,330,.6,.5),.95); cho+=[(58.4,3.4,q,58) for q in('B3','E4','F#4')]+[(61.7,4.0,q,42) for q in('A3','D4','E4')]
    SC=['F#5','E5','D5','C#5','B4','A4','G4','F#4','E4','D4','C#4','B3','A3','G3']
    for i in range(14):
        a=61.6+i*.27; M.add('seq',a,pluck(SC[i],.5,2300-130*i,.16,7),1.25-.055*i,.8-1.6*(i%2)); M.add('bell',a,bell(m(SC[i])+12,2.4),.065*(1-.055*i),.5-(i%2)); M.add('hb',a,lp(kick(.6-.02*i),120)*.9)
    drum(66.35,1.5); M.add('pad',66.35,pad(['B0','F#1'],1.3,300,.05,.6),.9)
    # the empty sky. then one small light
    trem+=[(68.6+i*.1,.1,'F#6',int(12+.42*i)) for i in range(76)]; M.add('pad',67.6,pad(['B0','B1'],9.6,170,2.4,.3),.55); M.add('bell',73.4,bell('F#6',5),.10,-.4); line([(73.5,'F#5',2.6)],.045,peak=1800,a=.9,d=2.2,r=.9)
    horn+=[(75.25,.42,'B3',70),(75.67,.16,'F#3',60),(75.83,.32,'B3',72),(76.15,1.1,'D4',86)]; drum(76.35,.8); M.add('fx',76.5,riser(.9,.22))
    # you: the tune comes up out of the deep
    for a,d,q in((77.4,2.15,['B1','F#2','B2','D3','F#3']),(79.55,1.8,['G1','D2','B2','D3','A3'])): drum(a,1.25); M.add('cy',a,crash(.6)); line([(a,q,d)],.17,peak=3800,a=.06,d=1.7,r=.35); org+=[(a,d,x,82) for x in q]; low+=[(a,d*.97,x,108) for x in q[:3]]; cho+=[(a,d,m(x)+12,94) for x in q[1:]]; M.add('pad',a,pad([m(q[0])-12,q[0]],d,480,.05,.3),1.0)
    for a,d,q in((77.4,.60,'D4'),(78.0,.21,'B3'),(78.21,.40,'D4'),(78.61,.92,'F#4'),(79.55,.60,'F#4'),(80.15,.21,'D4'),(80.36,.40,'F#4'),(80.76,.62,'A4')): horn+=[(a,d*.98,q,122),(a,d*.98,m(q)-12,108)]; low+=[(a,d*.98,m(q)-12,112)]; line([(a,[q,m(q)-12],d)],.13,peak=4200,a=.02,d=.9,r=.25)
    for i in range(int(3.95/(e/2))): M.add('hit',77.4+i*e/2,tom(['B1','A2','E2','A2'][i%4],.62 if i%4==0 else .36),.8)
    # the room again. somebody is still there
    M.add('pad',81.5,pad(['B0','B1','F#2'],8.6,240,1.6,1.0),.6); pno+=[(88.0,4,'B2',36),(88.05,4,'F#3',34),(88.5,3,'A3',34),(88.95,3,'D4',42)]; line([(87.9,['D3','F#3','A3'],2.4)],.06,peak=1100,a=1.0,d=1.6,r=.6)
    y=night(M,X,low,cho,org,keys,horn,trem,.15); K=lp(gm(0,pno,X),3300,1); K=K+np.roll(K,int(.021*SR),0)*.22; y+=K*5.2+verb(K,5.5,2600)*3.6
    x=np.arange(len(y))/SR; y+=rain(len(y),x,[12.6,13.4,29.0,29.6,42.8,43.6,66.8,67.6,81.0,81.6,90,91],[0,.45,.45,.12,.12,1.1,1.1,.8,1.1,.45,.45,0],44,80)+wind(X,.035)*np.interp(x,[0,1.6,10.9,11.2,13,14,42.6,43.4,58,66,68,77,81.3,81.8,91],[0,.4,.8,1.6,1.3,.25,.2,2.0,2.0,1.3,1.8,1.8,1.6,.3,.3])[:,None]
    g=np.interp(x,[0,11.15,11.3,13,13.3,29.3,29.5,42.9,43.1,58.2,59,66.3,66.4,67.3,67.9,77.3,77.4,81.25,82.0,83.2,85,89.6,90.8],[.9,.95,.8,.9,1,1,.8,.95,.9,.9,.95,1,1,.9,1,1,.92,.92,.42,.42,1,1,0]); y=np.tanh(y*g[:,None]*.9)*1.05
    r=once(y[:int((T+.12)*SR)],OUT+'storm.mp3',-15,.3,'112k'); print('storm:',T); return r
def dawn():   # the times are those of SCENES.s40 in game.js: above the storm, a field with birds, an old radio, the lights, and one morning
    T=111.0; X=T+3; M=Mix(X); low=[];cho=[];org=[];keys=[];horn=[];trem=[];pno=[]
    def line(L,g=.1,**k):
        for a in L: M.add('cs',a[0],cs(a[1],a[2],**{**k,**(a[3] if len(a)>3 else {})}),g)
    def drum(a,v=1): M.add('hit',a,boomhit(v)); M.add('hit',a,lp(kick(v),160)*.8)
    # above the clouds: Jun's song again, but now somebody plays it slowly and is not sad
    M.add('pad',.6,pad(['B0','F#1','B1','D2'],7.2,360,2.4,2.0),.8); M.add('pad',7.2,pad(['G0','D1','B1','F#2'],6.6,480,1.4,1.2),.85)
    for a,q,v in((2.3,'F#4',50),(3.75,'D4',42),(4.5,'E4',46),(5.25,'C#4',42),(6.7,'D4',48),(8.15,'B3',44)): pno.append((a,3.2,q,v))
    for a,q in((2.32,'B1'),(4.52,'A1'),(6.72,'G1'),(8.95,'G1'),(11.2,'A1')): pno+=[(a,3.6,q,40),(a+.72,2.8,m(q)+19,34)]
    line([(7.4,['G2','D3','F#3'],3.6),(10.9,['A2','E3','G3','C#4'],2.6)],.10,peak=2300,a=1.3,d=2.4,r=1.4); M.add('bell',7.7,bell('F#5',5),.08,.5); M.add('bell',9.0,bell('A5',5),.08,-.5)
    horn+=[(8.95,.92,'D4',78),(9.9,.34,'B3',70),(10.22,.62,'D4',80),(10.84,2.2,'F#4',90)]; drum(8.95,.5)
    # she waves
    line([(13.4,['D2','A2','F#3','A3','D4'],3.6),(17.0,['G2','D3','B3','D4'],3.5)],.115,peak=2500,a=.7,d=2.6,r=1.6); M.add('pad',13.4,pad(['D1','A1','D2'],7.4,420,.8,1.4),.8)
    pno+=[(13.5,3,'D2',46),(14.2,3,'A3',40),(15.2,1.4,'F#4',62),(15.55,1.2,'A4',58),(15.9,1.2,'F#4',54),(16.25,2.2,'D5',64),(17.05,3,'G2',46),(17.75,3,'D4',40),(18.4,1.2,'B4',56),(19.1,2.4,'A4',52)]
    for i,q in enumerate(('A5','D6','F#6','D6','A5','D6')): M.add('bell',15.2+i*.34,bell(q,2.6),.055,.6-1.2*(i%2))
    # you do not
    M.add('pad',20.5,pad(['A#0','F1','A1'],4.2,300,.4,1.0),.95); line([(20.6,['A#1','F2','E3'],3.0)],.095,peak=1000,a=.3,d=1.6,r=1.2); drum(20.6,.7); pno.append((21.0,3.4,'E4',36)); M.add('hb',21.4,lp(kick(.7),110)); M.add('hb',22.3,lp(kick(.7),110)); M.add('hb',23.2,lp(kick(.7),110))
    # but you stay: the tune, in major, two horns side by side
    line([(24.2,['D2','A2','D3','F#3','A3'],3.4)],.14,peak=3000,a=.4,d=2.4,r=1.4); M.add('pad',24.2,pad(['D1','A1','D2'],3.6,600,.4,1.2),.9); drum(24.2,.7); cho+=[(24.4,3.0,q,66) for q in('D4','F#4','A4')]
    horn+=[(a,d,q+o,v) for a,d,q,v in((24.4,.60,m('F#4'),92),(25.0,.24,m('D4'),82),(25.24,.44,m('F#4'),94),(25.68,1.9,m('A4'),102)) for o in(0,-5)]
    # the field, cold and still. then birds
    M.add('pad',27.3,pad(['E1','B1','F#2'],7.2,300,1.2,1.4),.75); M.add('pad',34.0,pad(['C1','G1','D2','B2'],6.8,380,1.0,1.4),.7); trem+=[(27.8+i*.1,.1,q,int(16+.2*i)) for i in range(60) for q in('F#5','B5')]
    for i in range(26): a=29.2+i*.17+rng.uniform(-.03,.03); M.add('seq',a,pluck(['B4','D5','F#5','A5','B5','D6','F#6','E6'][(i*5)%8],.14,3200,.03,6),.34*np.sin(np.pi*min(1,(i+1)/26))+.05,-.9+1.8*i/26)
    pno+=[(30.4,4,'G4',38),(31.6,3,'F#4',36),(32.8,3,'B3',36),(34.9,3.2,'C2',38),(35.4,3,'G3',34),(36.0,3,'E4',46),(36.8,3,'D4',42),(37.5,2.4,'B4',44)]; M.add('bell',35.25,bell('B5',3),.05,.4)
    # the radio: one heart. nobody answers. and then, one after the other, four more
    M.add('pad',40.2,pad(['B0','B1'],6.2,190,1.0,.4),.6); AN=[41.9,46.2,49.9,52.3,54.7]
    for i in range(3): M.add('hb',41.9+i*.93,lp(kick(.75-.12*i),110)*1.2)
    V=[['B1','F#2'],['B1','F#2','D3','A3'],['G1','D2','B2','F#3','A3'],['A1','E2','C#3','E3','B3','C#4']]
    for i,a in enumerate(AN[1:]):
        d=(AN[i+2] if i<3 else 57.7)-a; line([(a,V[i],d+.2)],.085+.016*i,peak=1300+650*i,a=.25,d=2.4,r=.8); M.add('pad',a,pad(V[i][:2],d+.3,300+110*i,.2,.6),.8); drum(a,.45+.13*i)
        M.add('bell',a,bell(['B4','D5','F#5','A5'][i],4),.07,(-.5,.5,-.3,.3)[i]); pno.append((a+.02,3,['B2','D3','G2','A2'][i],44+4*i))
        if i: cho+=[(a,d+.1,q,48+9*i) for q in V[i][-(1+i):]]
        n=int(d/.31)
        for z in range(n): M.add('seq',a+z*.31,pluck(m(['B2','F#3','B3','F#3','D4','B3','F#3','D3'][z%8]),.22,900+350*i,.05,8),.22+.16*i,.5 if z%2 else -.5)
        for z in range(max(1,int(d/.62))): M.add('hb',a+z*.62,lp(kick(.55+.12*i),110)*1.15)
    # one window, one street, and the whole city
    M.add('pad',57.5,pad(['B0','F#1'],5.0,260,.3,.6),.8); M.add('bell',58.6,bell('F#5',5),.15); pno+=[(58.6,3,'F#4',60),(58.62,3,'B2',46)]; line([(58.6,['B2','F#3'],2.0)],.08,peak=1700,a=.05,d=1.6,r=.8)
    M.add('bell',60.4,bell('A#5',5),.14,-.4); M.add('bell',60.5,bell('B5',5),.12,.4); drum(60.4,.8); line([(60.4,['E2','B2','F#3','G#3'],2.1)],.13,peak=2600,a=.15,d=1.8,r=.6); cho+=[(60.4,2.0,q,70) for q in('G#3','B3','E4')]; M.add('fx',60.9,riser(1.5,.24))
    for a,d,q in((62.4,2.9,['B1','F#2','B2','D#3','F#3','B3']),(65.3,2.8,['G#1','D#2','B2','D#3','F#3','C#4'])):
        drum(a,1.25); M.add('cy',a,crash(.8)); line([(a,q,d)],.165,peak=4400,a=.2,d=2.4,r=.9); org+=[(a,d,x,84) for x in q]; cho+=[(a,d,m(x)+12,86) for x in q[2:]]; M.add('pad',a,pad(q[:3],d,900,.2,.7),.8); low+=[(a,d*.95,x,84) for x in q[:2]]
    for z in range(36): M.add('seq',62.4+z*.155,pluck(m('B2' if z<19 else 'G#2')+[0,7,12,16,19,24,19,16][z%8],.3,3000+40*z,.08,8),.46,.5 if z%2 else -.5)
    horn+=[(62.5,.60,'D#4',94),(63.1,.22,'B3',84),(63.32,.44,'D#4',96),(63.76,1.4,'F#4',104),(65.3,.60,'F#4',98),(65.9,.22,'D#4',88),(66.12,.44,'F#4',100),(66.56,1.4,'B4',108)]
    # the empty hooks, and steps: twenty of them, louder and louder, until the doors are open
    w=.62; M.add('pad',68,pad(['F#0','F#1','C#2'],7.2,330,.4,.6),.85)
    for i in range(20):
        a=68+i*w; v=.32+.042*i; drum(a,v*.75); M.add('hit',a,tom('E2' if i%2 else 'B1',v*.75),.7); M.add('seq',a,snare(.30*v+.012*i)*.8); M.add('seq',a+w*2/3,snare(.16*v+.012*i)*.8)
        for z in range(3): M.add('seq',a+z*w/3,pluck(['F#2','F#2','C#3','F#2'][i%4],.17,700+75*i,.05,8),.5+.02*i,.4 if z%2 else -.4)
    pno+=[(68.8,3,'C#5',46),(69.7,3,'A#4',42),(70.9,3,'B4',44),(72.1,3,'F#4',42)]; trem+=[(71+i*.1,.1,q,int(16+.72*i)) for i in range(94) for q in(('F#4','A#4','C#5') if i<42 else ('F#4','C#5','E5'))]
    drum(75.0,1.1); line([(75.1,['F#1','C#2','F#2','A#2','C#3'],2.7),(77.8,['F#1','C#2','F#2','B2','E3'],2.5)],.15,peak=2900,a=.5,d=2.2,r=.4); low+=[(t,d,q+o,82+3*i) for i,(t,d,q,v) in enumerate(row_notes(MAJOR[0],75.25,.56,7)) for o in(-12,-24)]; M.add('fx',78.9,riser(1.45,.34))
    org+=[(77.8,2.5,q,74) for q in('F#1','F#2','C#3')]
    # they fly: the whole orchestra, wide and slow
    tempo(60/(3.1/4)); b=Band(X); F=b.M
    for k in(0,1): tutti(b,80.4+k*BAR,k); F.add('cy',80.4+k*BAR,crash(1.3-.3*k)); F.add('hit',80.4+k*BAR,boomhit(1.2))
    F.add('fx',85.1,riser(1.5,.4)); b.timp+=[(85.2+i*.07,.08,'F#2',int(60+58*i/20)) for i in range(20)]
    # the roofs, the six, and the city: now with drums and guitars. eight bars, up to the moment when they part
    tempo(60/(13.9/32))
    for k,(r,sh) in enumerate(((0,0),(1,0),(0,5),(1,5),(0,0),(1,0),(1,5),(2,0))): tutti(b,86.6+k*BAR,r,sh,band=True,k=k); F.add('cy',86.6+k*BAR,crash(1.2 if k%2==0 else .6)); F.add('hit',86.6+k*BAR,boomhit(.8 if k%4 else 1.3))
    b.fill(86.6+3*BAR); b.fill(86.6+7*BAR,1); F.add('fx',99.0,riser(1.5,.45))
    b.tpt+=[(100.5,3.0,q,116) for q in('B3','D#4','F#4','B4')]; b.brs+=[(100.5,3.2,q,114) for q in('B2','F#3','D#4','F#4','B4')]; b.tbn+=[(100.5,3.4,q,110) for q in('B1','F#2','B2')]; b.cho+=[(100.5,3.5,q,108) for q in('B3','D#4','F#4','B4','D#5')]; b.timp+=[(100.5,.6,'B1',120)]+[(101+i*.06,.07,'B1',int(100-1.5*i)) for i in range(44)]
    for i in range(24): b.str.append((100.5+i*.13,.12,m(['B4','D#5','F#5','B5','F#5','D#5'][i%6]),int(104-2*i)))
    gtr(F,100.5,'B1',3.2); F.add('bass',100.5,bass('B0',3.2,700,.6),.8); F.add('cy',100.5,crash(1.7)); F.add('hit',100.5,boomhit(1.6)); b.bel+=[(100.5+i*.45,2.6,q,100-8*i) for i,q in enumerate(('B4','F#5','D#5','B5','F#5','D#5'))]
    y0=b.mix(); t0=np.arange(len(y0))/SR; y0*=np.interp(t0,[0,80.3,80.4,86.5,86.6,100.4,100.5,102.6,104.6,106.4,X],[0,0,1.16,1.08,.94,1.0,1.05,.75,.20,0,0])[:,None]
    # the same machine, the same bird. and an eye
    M.add('pad',104.0,pad(['B0','F#1','B1'],3.8,240,1.0,.12),.7); pno+=[(105.0,3,'F#4',42),(105.8,2.4,'D#4',38),(106.6,2.2,'B3',36)]; M.add('bell',105.05,bell('B5',4),.06,.4)
    drum(107.7,1.5); M.add('pad',107.7,pad(['B0','C1','F#1'],3.6,330,.02,.8),1.1); line([(107.7,['B0','C2','F2','B2'],3.0)],.15,peak=1500,a=.02,d=2.4,r=.6); trem+=[(107.7+i*.1,.1,q,int(46-1.0*i)) for i in range(30) for q in('B5','C6')]
    for i in range(4): M.add('hb',108.6+i*.6,lp(kick(.95),110)*1.4)
    y=night(M,X,low,cho,org,keys,horn,trem,.155); K=lp(gm(0,pno,X),3300,1); K=K+np.roll(K,int(.021*SR),0)*.22; K*=np.interp(np.arange(len(K))/SR,[0,40,41,X],[1.7,1.7,1,1])[:,None]; y+=K*5.2+verb(K,5.5,2600)*3.6
    x=np.arange(len(y))/SR; y+=rain(len(y),x,[40.2,41.0,56.8,58.2,60],[0,.42,.34,.10,0],41,56)+wind(X,.035)*np.interp(x,[0,1.6,7.2,8.8,12.9,13.6,23.8,24.4,26.9,27.6,33.5,40,41,68,75,76.5,80.4,104,105,111],[0,1.0,1.1,1.6,1.3,.5,.5,1.2,1.2,.8,.6,.5,0,0,0,.7,0,0,.5,.3])[:,None]
    g=np.interp(x,[0,13.2,40.2,40.8,57.4,58,68,75,80.2,80.45,104,104.6,107.55,107.7,110.2,111],[.9,.95,.95,.85,.95,.95,.95,1,1.05,.6,.6,.9,.9,1,.95,0]); y=np.tanh(y*g[:,None]*.9)*1.05
    r=once((y+y0)[:int((T+.12)*SR)],OUT+'dawn.mp3',-14.5,.3,'112k'); print('dawn:',T); return r
def alone():   # the times are those of SCENES.s50 in game.js: a line of light, the roofs, a wall of glass, nothing, and one piano
    T=138.6; X=T+3; M=Mix(X); low=[];cho=[];org=[];keys=[];horn=[];trem=[];pno=[];one=[]
    def line(L,g=.1,**k):
        for a in L: M.add('cs',a[0],cs(a[1],a[2],**{**k,**(a[3] if len(a)>3 else {})}),g)
    def drum(a,v=1): M.add('hit',a,boomhit(v)); M.add('hit',a,lp(kick(v),160)*.8)
    # a line of light: everybody holds their breath
    M.add('pad',1.2,pad(['B0','F#1','B1'],7.9,330,1.6,.35),.85); drum(1.8,.6); line([(1.9,['B1','F#2','C#3','F#3'],3.2),(4.9,['G#1','D#2','B2','F#3'],2.3),(7.0,['E2','B2','F#3','G#3','C#4'],1.9)],.115,peak=2300,a=1.1,d=2.2,r=.8)
    horn+=[(2.6,1.35,'B3',74),(4.0,.42,'F#3',64),(4.45,.9,'B3',76),(5.4,2.5,'D#4',88)]
    for i in range(43): M.add('seq',2.0+i*.16,pluck(m('B2')+[0,7,12,14,16,14,12,7][i%8],.2,700+62*i,.06,8),.16+.007*i,.5 if i%2 else -.5)
    trem+=[(5.4+i*.1,.1,q,int(20+1.5*i)) for i in range(34) for q in('F#5','C#6')]; M.add('fx',7.25,riser(1.6,.42))
    drum(8.86,1.5); M.add('cy',8.86,crash(1.1)); line([(8.86,['B1','F#2','B2','D#3','F#3'],2.4)],.15,peak=3600,a=.02,d=1.9,r=.6); low+=[(8.86,2.4,q,98) for q in('B1','F#2','B2')]; org+=[(8.86,2.45,q,80) for q in('B1','B2','D#3','F#3')]
    b0=[(10.2+i*.06,.07,'F#2',int(56+58*i/20)) for i in range(20)]
    # the roofs: everybody at once, as fast and as happy as it gets
    tempo(160); b=Band(X); F=b.M; b.timp+=b0; F.add('fx',10.0,riser(1.35,.5))
    for k,(r,sh) in enumerate(((0,0),(1,0),(0,5),(2,0))): tutti(b,11.4+k*BAR,r,sh,band=True,k=k); F.add('cy',11.4+k*BAR,crash(1.3 if k%2==0 else .7)); F.add('hit',11.4+k*BAR,boomhit(1.3 if k%2==0 else .7))
    b.fill(11.4+3*BAR)
    # a number: with every step one more voice. five. and then they wait
    tempo(60/(12.2/32)); a0=17.4
    F.add('hit',a0,boomhit(1)); F.add('cy',a0,crash(.7))
    for k,c in enumerate((['B1','B1'],['G#1','G#1'],['E2','E2'],['F#1','F#1'])): b.gallop(a0+k*BAR,c,quiet=True); b.drums(a0+k*BAR,'soft' if k<2 else 'toms',k)
    for i,q in enumerate(('B3','C#4','D#4','E4','F#4')):
        a=19.6+.6*i; drum(a,.55+.12*i); b.bel.append((a,2.4,m(q)+12,84+6*i)); b.cho+=[(a,23.4-a,m(x)+12,58+9*i) for x in ('B2','D#3','F#3','B3','D#4')[:i+1]]; b.brs.append((a,.5,q,88+6*i)); b.tpt.append((a,.5,m(q)+(12 if i>2 else 0),82+6*i))
    F.add('fx',22.1,riser(1.35,.4)); b.fill(a0+3*BAR,2)
    for k,r in((4,0),(5,1)): tutti(b,a0+k*BAR,r,0,band=True,k=k); F.add('cy',a0+k*BAR,crash(1.3)); F.add('hit',a0+k*BAR,boomhit(1.2))
    a=a0+6*BAR   # the chord that wants to go home, and nobody plays the last one
    b.tpt+=[(a,1.5,q,108) for q in('A#3','C#4','F#4')]; b.brs+=[(a,2.2,q,104) for q in('F#3','A#3','C#4')]; b.tbn+=[(a,2.4,q,104) for q in('F#1','C#2','F#2')]; b.cho+=[(a,2.9,q,92-9*i) for i,q in enumerate(('F#3','A#3','C#4','E4','F#4'))]; b.timp+=[(a+i*.07,.08,'F#2',int(98-2.0*i)) for i in range(38)]; F.add('hit',a,boomhit(1.3)); F.add('cy',a,crash(1.2)); gtr(F,a,'F#1',1.9)
    b.str+=[(a+i*.12,.12,q,int(88-2.4*i)) for i in range(25) for q in('E5','F#5')]
    y0=b.mix(); t0=np.arange(len(y0))/SR; y0*=np.interp(t0,[0,9.9,10.0,17.3,17.5,19.4,23.4,23.5,26.5,28.2,30.6,32.5,X],[0,0,.80,.80,.54,.54,.76,.80,.80,.62,.13,0,0])[:,None]
    # on the way home: the same tune, nobody hurries. it becomes less and less
    M.add('pad',29.0,pad(['B0','F#1','B1'],6.4,380,1.2,2.2),.62); line([(29.8,['B1','F#2','C#3','D#3','F#3'],3.4),(33.2,['G#1','D#2','B2','F#3'],3.0)],.095,peak=1900,a=1.2,d=2.4,r=1.6); M.add('pad',35.0,pad(['E1','B1'],3.6,240,1.0,1.4),.45)
    for a,d,q,v in((30.6,2.2,'B3',58),(31.55,1.0,'F#3',48),(31.9,1.4,'B3',56),(32.6,2.6,'D#4',64),(34.2,2.6,'B3',52),(36.0,2.0,'D#4',50),(36.95,1.0,'B3',42),(37.35,1.4,'D#4',44),(38.2,2.3,'F#4',46)): one.append((a,d,q,v))
    for a,q,v in((30.6,'B1',44),(33.3,'G#1',40),(36.0,'E2',34)): one+=[(a+.03,3.0,q,v),(a+.8,2.2,m(q)+7,v-8)]
    M.add('bell',32.7,bell('F#5',5),.06,.4); M.add('bell',36.1,bell('B5',4),.04,-.4); trem+=[(36.6+i*.1,.1,'F#6',int(24-.5*i)) for i in range(32)]
    # nothing. a hum, and later only one piano
    M.add('pad',40.4,pad(['G0','G1'],11.2,120,2.5,.05),.20)
    V=lambda L:one.extend((a+rng.uniform(-.025,.025),d,q,v) for a,d,q,v in L)
    V([(57.6,4,'B1',46),(59.5,1.5,'B3',54),(60.35,.7,'F#3',44),(60.7,1.2,'B3',50),(61.35,3.2,'D4',58)])                                              # the roofs were empty
    V([(63.3,4,'B1',42),(63.35,1.6,'D4',54),(64.3,.8,'B3',44),(64.7,1.3,'D4',50),(65.5,2.6,'F#4',58),(67.2,1.6,'D4',44)])                             # the cups
    V([(69.0,4,'G1',42),(69.05,1.6,'F#4',54),(70.0,.8,'D4',44),(70.4,1.3,'F#4',50),(71.2,2.4,'A4',58),(72.9,1.4,'A3',42)])                            # the hook
    V([(74.2,4,'D2',42),(75.3,1.6,'F#4',52),(75.75,1.2,'A4',50),(76.2,1.4,'F#4',46),(76.7,2.2,'D5',56),(77.5,3,'G2',40),(78.6,1.6,'B4',48),(79.5,1.8,'A4',42)])   # her song, and it stops in the middle
    V([(81.0,5,'F#1',50),(86.7,3,'B1',44)])                                                                                                            # you
    V([(91.0,2.2,'F#4',56),(91.9,2.2,'D4',54),(92.8,2.2,'B3',52),(93.7,2.4,'F#3',50),(95.05,3.4,'B0',58),(95.07,3.4,'B1',50)])                         # five, four, three, two, one
    for i in range(19):   # the others: your tune, on the lowest keys, and exactly on time
        a=97.9+i*.36
        if a<104.3: one.append((a,.20,('B1','F#1','B1','D2','B1','B1','D2','B1','D2','F#2','D2','D2','F#2','D2','F#2','A2','F#2','F#2','A#2')[i],int(38+2.5*i))); one.append((a,.20,m(('B1','F#1','B1','D2','B1','B1','D2','B1','D2','F#2','D2','D2','F#2','D2','F#2','A2','F#2','F#2','A#2')[i])-12,int(34+2.8*i)))
    V([(106.35,2.6,'D3',42),(107.15,2.6,'B2',40),(108.35,5,'F#2',40),(112.6,.1,'F#2',1)])                                                              # three lamps
    # the tune of the winner, with one finger. the last note asks for one more
    V([(120.5,1.8,'B3',50),(122.0,.8,'F#3',42),(122.65,1.3,'B3',48),(123.7,2.6,'D#4',58),(125.6,2.2,'B3',46),(127.2,1.6,'D#4',52),(128.6,.8,'B3',42),(129.2,1.3,'D#4',50),(130.3,2.8,'F#4',60),(132.3,1.6,'D#4',44),(134.0,4.4,'C#4',46)])
    V([(123.72,4,'B2',30),(130.32,4,'B2',30)])
    y=night(M,X,low,cho,org,keys,horn,trem,.16); K=lp(gm(0,one,X),3000,1); K=K+np.roll(K,int(.021*SR),0)*.12; x=np.arange(len(K))/SR; K*=np.interp(x,[0,40,57,96.6,97.6,104.5,106,118,X],[1.5,1.5,2.5,2.6,1.9,1.9,2.6,2.9,2.9])[:,None]
    y+=K*5.2+verb(K,3.6,2400)*2.0+wind(X,.03)*np.interp(x,[0,1.6,8,8.9,11,29,31,38,40.4,52,53,61,62.6,63.4,73.8,75,80.2,81,88.2,89.2,96,97,104.4,104.7,111,136,138.6],[0,.8,1.2,2.0,0,0,.6,.7,.22,.22,.9,.9,.1,.05,.05,.35,.35,.06,.5,.6,.6,.8,.9,.12,.10,.10,0])[:,None]
    g=np.interp(x,[0,8.7,8.86,11.3,11.45,29.4,30.2,40,57,138.0,138.6],[.82,.95,1.0,.9,.6,.6,.85,.85,1,1,.6]); y=np.tanh(y*g[:,None]*.9)*1.05
    r=once((y+y0)[:int((T+.12)*SR)],OUT+'alone.mp3',-17.3,.5,'112k'); print('alone:',T); return r
if __name__=='__main__':
    for n in sys.argv[1:] or ['far',*FLY,'win','open','party','dusk','storm','dawn','alone']:
        if n in FLY: a=FLY[n]; flight(n,a[0],a[1],a[2],a[3])
        else: {'far':far,'open':opening,'win':win,'party':party,'dusk':dusk,'storm':storm,'dawn':dawn,'alone':alone}[n]()
