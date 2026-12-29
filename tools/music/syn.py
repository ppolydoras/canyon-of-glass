"""Small synthesizer for the music of the game: strings, drums, pads, a room, and real instruments from the FluidR3
sound set (MIT licence) played by timidity. Used by ride.py."""
import numpy as np, struct, subprocess, os, tempfile
from scipy.signal import fftconvolve, butter, sosfilt, lfilter
from scipy.io import wavfile
SR=44100; rng=np.random.default_rng(7)
N={'C':0,'D':2,'E':4,'F':5,'G':7,'A':9,'B':11}
def m(n):
    if not isinstance(n,str): return n
    k=N[n[0]]; i=1
    while n[i] in '#b': k+=1 if n[i]=='#' else -1; i+=1
    return k+12*(int(n[i:])+1)
def hz(n): return 440*2**((m(n)-69)/12)
def lp(x,f,o=2): return sosfilt(butter(o,min(f,SR*.45),fs=SR,output='sos'),x,axis=0)
def hp(x,f,o=2): return sosfilt(butter(o,f,'high',fs=SR,output='sos'),x,axis=0)
def bp(x,a,b,o=2): return sosfilt(butter(o,[a,b],'band',fs=SR,output='sos'),x,axis=0)
def env(n,a,d,s,r):   # seconds; n samples in all, release included
    t=np.arange(n)/SR; L=n/SR
    e=np.minimum(1,t/max(a,1e-4))*np.where(t<a,1,s+(1-s)*np.exp(-(t-a)/max(d,1e-4)))
    return e*np.clip((L-t)/max(r,1e-4),0,1)
def saw(f,n,det=0,ph=None):
    t=np.arange(n)/SR; f=np.asarray(f)
    p=(np.cumsum(np.broadcast_to(f*2**(det/1200),(n,)))/SR+(rng.random() if ph is None else ph))%1
    dt=np.broadcast_to(f/SR,(n,)); y=2*p-1            # polyBLEP keeps it free of aliasing
    a=p<dt; u=p/dt; y=np.where(a,y-(u+u-u*u-1),y); b=p>1-dt; u=(p-1)/dt; y=np.where(b,y-(u*u+u+u+1),y)
    return y
def sweep(x,f0,f1,tau,res=.8):   # a low-pass that closes from f0 to f1: a stack of blended fixed filters
    fs=np.geomspace(f1,f0,7); n=len(x); t=np.arange(n)/SR
    pos=np.exp(-t/tau)*6; out=np.zeros(n)
    for i,f in enumerate(fs):
        w=np.clip(1-np.abs(pos-i),0,1)
        if w.max()>0: out+=lp(x,f,2)*w
    return out
class Mix:
    def __init__(s,sec): s.n=int(sec*SR); s.b={}
    def bus(s,k):
        if k not in s.b: s.b[k]=np.zeros((s.n,2))
        return s.b[k]
    def add(s,k,t,x,g=1,pan=0):
        i=int(t*SR); x=np.atleast_2d(x.T).T
        if x.shape[1]==1: x=np.hstack([x*np.cos((pan+1)*np.pi/4),x*np.sin((pan+1)*np.pi/4)])*1.0
        j=min(s.n,i+len(x)); 
        if i<s.n: s.bus(k)[i:j]+=x[:j-i]*g
def verb(x,sec,dark=3500,pre=.03):
    n=int(sec*2.2*SR); t=np.arange(n)/SR; o=[]
    for c in (0,1):
        h=np.random.default_rng(40+c).normal(size=n)*np.exp(-6.9*t/sec); h=lp(hp(h,140),dark); h[:int(pre*SR)]=0; h/=np.sqrt((h*h).sum())
        o.append(fftconvolve(x[:,c],h)[:len(x)])
    return np.stack(o,1)
def delay(x,t,fb=.45,cut=2200,times=6):
    o=np.zeros_like(x); y=x
    for i in range(times):
        y=lp(y,cut)*fb; d=int(t*SR)*(i+1); z=np.zeros_like(x); z[d:]=y[:-d]; o+=z[:,::-1] if i%2 else z
    return o
def duck(n,beats,depth=.6,rel=.22):
    g=np.ones(n); L=int(rel*2.5*SR); c=1-depth*np.exp(-np.arange(L)/SR/rel*2.2)
    for b in beats:
        i=int(b*SR)
        if i<n: g[i:i+L]=np.minimum(g[i:i+L],c[:max(0,min(L,n-i))])
    return g[:,None]
def pad(notes,sec,cut=900,a=1.5,r=2.0,sub=True):
    n=int((sec+r)*SR); o=np.zeros((n,2)); t=np.arange(n)/SR
    for q in notes:
        f=hz(q)*(1+.0022*np.sin(2*np.pi*(.17+.05*rng.random())*t+rng.random()*6))
        for d in (-11,-5,0,6,12):
            x=saw(f,n,d); p=rng.random(); o[:,0]+=x*p; o[:,1]+=x*(1-p)
    e=env(n,a,9,.8,r)[:,None]
    y=lp(o,cut,2)*.75+lp(o,cut*2.2,2)*.18*(np.minimum(1,t/(sec*.6))[:,None])
    return y*e/len(notes)**.5*.16
def pluck(q,sec,bright=2600,tau=.09,det=7):
    n=int(sec*SR); f=hz(q); x=saw(f,n,-det)+saw(f,n,det)+.5*saw(f/2,n,0)
    return sweep(x,bright,260,tau)*env(n,.002,sec*.5,.12,.04)*.3
def bass(q,sec,bright=900,tau=.12,drive=2.2):
    n=int(sec*SR); f=hz(q); x=saw(f,n,-6)+saw(f,n,6); x=sweep(x,bright,130,tau)+np.sin(2*np.pi*f*np.arange(n)/SR)*.9
    return np.tanh(x*drive*.6)*env(n,.003,.3,.65,.03)*.5
def moving(x,fc,res=.35):   # a low-pass whose corner follows fc: neighbouring fixed filters, blended
    fs=np.geomspace(110,9000,13); p=np.interp(np.log(np.clip(fc,111,8900)),np.log(fs),np.arange(13)); o=np.zeros(len(x))
    for i,f in enumerate(fs):
        w=np.clip(1-np.abs(p-i),0,1)
        if w.max()>0: o+=(lp(x,f,3)+bp(x,f*.8,min(f*1.2,20000),1)*res)*w
    return o
def cs(q,sec,peak=2600,a=.4,d=1.8,r=1.6,to=None,tau=.8,vib=9):   # synthesizer brass, both hands: every note opens its filter and closes it again; to: it slides there
    qs=q if isinstance(q,(list,tuple)) else [q]; n=int((sec+r)*SR); t=np.arange(n)/SR; o=np.zeros((n,2)); L=sec+r
    f=peak*np.where(t<a,(t/a)**1.4,.34+.66*np.exp(-(t-a)/d)); f=140+f*np.exp(-np.clip(t-sec,0,None)/(r*.35)); e=np.minimum(1,t/min(a,.12))*np.exp(-np.clip(t-sec,0,None)/(r*.33))*np.clip((L-t)/.05,0,1)
    for x in qs:
        c=-35*np.exp(-t/.05)+vib*np.sin(2*np.pi*5.1*t+rng.random()*6)*np.clip((t-.5)/1.2,0,1); k=0 if to is None else (m(to)-m(x if not isinstance(q,(list,tuple)) else qs[0]))*(1-np.exp(-np.clip(t-.25,0,None)/tau)); h=hz(x)*2**((c/100+k)/12)
        for s,dt in((0,-7),(1,7)): o[:,s]+=saw(h,n,dt)+.55*saw(h,n,dt*-1.7)+.35*np.sign(np.sin(2*np.pi*np.cumsum(h*2**(dt*.4/1200))/SR))
    return np.stack([moving(o[:,0],f),moving(o[:,1],f)],1)*e[:,None]/len(qs)**.6
def bell(q,sec=4):   # glass: two sine waves that bend each other
    n=int(sec*SR); t=np.arange(n)/SR; f=hz(q); return (np.sin(2*np.pi*f*t+2.6*np.exp(-t/.35)*np.sin(2*np.pi*f*3.53*t))+.35*np.sin(2*np.pi*f*2.76*t)*np.exp(-t/.5))*np.exp(-t/1.2)*np.minimum(1,t/.004)
def kick(v=1):
    n=int(.42*SR); t=np.arange(n)/SR; f=47+150*np.exp(-t/.028); x=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t/.15)
    x+=hp(rng.normal(size=n),1500)*np.exp(-t/.004)*.25; return np.tanh(x*1.9)*v
def snare(v=1):
    n=int(.5*SR); t=np.arange(n)/SR; x=bp(rng.normal(size=n),900,7500)*np.exp(-t/.11)+np.sin(2*np.pi*(178+60*np.exp(-t/.02))*t)*np.exp(-t/.09)*.8; return np.tanh(x*1.3)*v*.6
def hat(v=1,d=.03):
    n=int(max(.06,d*6)*SR); t=np.arange(n)/SR; return hp(rng.normal(size=n),7500,4)*np.exp(-t/d)*v*.25
def boomhit(v=1):
    n=int(3.2*SR); t=np.arange(n)/SR; x=np.sin(2*np.pi*np.cumsum(36+42*np.exp(-t/.09))/SR)*np.exp(-t/.9)+lp(rng.normal(size=n),420)*np.exp(-t/.35)*1.6; return np.tanh(x*1.4)*v
def wind(sec,g=.02):
    n=int(sec*SR); t=np.arange(n)/SR; x=np.stack([bp(rng.normal(size=n),180,900) for _ in 'ab'],1); return x*(.55+.45*np.sin(2*np.pi*t/7.3))[:,None]*g
# ---- real instruments: a MIDI file played by the FluidR3 sound set (MIT licence)
TMP=tempfile.mkdtemp()
def gm(prog,notes,sec):
    """notes: (start s, length s, note, velocity)"""
    if not notes: return np.zeros((int(sec*SR),2))
    ev=[]; t0=min(x[0] for x in notes)   # timidity cuts the silence before the first note, so it is put back here
    for a,l,q,v in notes: ev+=[(a-t0,1,m(q),v),(a-t0+l,0,m(q),0)]
    ev.sort(key=lambda e:(e[0],e[1])); T=960; b=bytearray(b'\x00\xff\x51\x03'+(1000000).to_bytes(3,'big')+b'\x00\xc0'+bytes([prog])); last=0
    def vl(x):
        o=[x&127]; x>>=7
        while x: o.append(x&127|128); x>>=7
        return bytes(o[::-1])
    for t,on,q,v in ev:
        k=int(round(t*T)); b+=vl(k-last)+bytes([0x90 if on else 0x80,q,v]); last=k
    b+=vl(T*3)+b'\xff\x2f\x00'
    name=os.path.join(TMP,'p'); open(name+'.mid','wb').write(b'MThd'+struct.pack('>IHHH',6,0,1,T)+b'MTrk'+struct.pack('>I',len(b))+bytes(b))
    subprocess.run(['timidity',name+'.mid','-Ow','-s','44100','-o',name+'.wav','--reverb=0','--chorus=0','-A60','--quiet=2'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    r,x=wavfile.read(name+'.wav'); x=x.astype(float)/32768; n=int(sec*SR); o=np.zeros((n,2)); i=int(t0*SR); k=min(n-i,len(x)); o[i:i+k]=x[:k]; return o
def loud(x):   # rough loudness of the louder half
    y=hp(x,100); w=SR//2; r=np.array([np.sqrt((y[i:i+w]**2).mean()) for i in range(0,max(1,len(y)-w),w)]); return 20*np.log10(np.sqrt((np.sort(r)[len(r)//2:]**2).mean())+1e-9)
def limit(x,lufs,peak=.89):
    x=np.tanh(x*10**((lufs-loud(x))/20)*1.05)/1.05; return x*min(1,peak/np.abs(x).max())
def save(x,name,rate):
    w=os.path.join(TMP,'o.wav'); wavfile.write(w,SR,(np.clip(x,-1,1)*32767).astype(np.int16)); subprocess.run(['ffmpeg','-y','-loglevel','error','-i',w,'-map_metadata','-1','-b:a',rate,name],check=True)
LEAD=.4   # seconds of music before the point where a loop starts, and after the point where it ends: see MUSIC in game.js
def loop(x,L,name,lufs,rate='128k'):
    """x holds one round and its echo; the echo is laid over the beginning, so the end runs into the start"""
    n=int(round(L*SR)); y=x[:n].copy(); r=x[n:]
    while len(r): k=min(n,len(r)); y[:k]+=r[:k]; r=r[k:]
    z=limit(hp(np.concatenate([y,y,y]),28),lufs); a=n-int(LEAD*SR); save(z[a:a+n+2*int(LEAD*SR)],name,rate); return z[n:2*n]
def once(x,name,lufs,fade=.05,rate='128k'):
    y=limit(hp(x,28),lufs); k=int(fade*SR); y[-k:]*=np.linspace(1,0,k)[:,None]; save(y,name,rate); return y
