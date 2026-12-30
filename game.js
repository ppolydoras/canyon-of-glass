(function(){
'use strict';
const BOOT=performance.now();
/* address switches: ?debug overlay, ?menu skips the opening dive, ?fps=N frame cap */
const QS=new URLSearchParams(location.search);
/* a film is drawn slower than real time, so in film mode the page's own timers and CSS animations (pop-ups, banners)
   run on the film's clock instead (see filmStep) */
const FILM_Q=QS.has('film')?{ui:0,jobs:[]}:null;
function later(sec,fn){if(!FILM_Q)return setTimeout(fn,sec*1000);const j={at:FILM_Q.ui+sec,fn,off:false};FILM_Q.jobs.push(j);return j;}
function unlater(h){if(h&&typeof h==='object')h.off=true;else clearTimeout(h);}
const DBG=QS.has('debug')?{ticks:[],ft:[],first:0,next:0,el:null,txt:'',tag:'',tagT:-1e9,longs:[],rc:0}:null;
function dbgTag(t){if(DBG){DBG.tag=t;DBG.tagT=performance.now();}}
if(!window.THREE){document.documentElement.classList.remove('first');document.getElementById('err').textContent='The 3D library could not load. Check your connection and reload.';return;}
const $=id=>document.getElementById(id);

/* ---------- constants ---------- */
const N=56, CELL=200, HALF=N*CELL/2;
function mulberry(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
const R=mulberry(20261110);
/* seeded runs: every gameplay draw comes from a per-run stream, so one seed rebuilds the same run on any device.
   The route, gates, layout and events share one stream, drawn once per gate in a fixed order; loot, upgrade picks
   and missions get their own, because players reach those at different moments. Effects stay on Math.random. */
const RNG={seed:0,course:Math.random,loot:Math.random,perk:Math.random,mission:Math.random};
function seedRun(seed){const s=seed>>>0;RNG.seed=s;RNG.course=mulberry(s^0x9E3779B9);RNG.loot=mulberry(s^0x85EBCA6B);RNG.perk=mulberry(s^0xC2B2AE35);RNG.mission=mulberry(s^0x27D4EB2F);}
let LEG=Math.random;
function shuffled(a,rnd){a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1)),t=a[i];a[i]=a[j];a[j]=t;}return a;}
const COARSE=window.matchMedia&&window.matchMedia('(pointer:coarse)').matches;

/* ---------- renderer ---------- */
const canvas=$('view');
let renderer;
try{renderer=new THREE.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});}
catch(e){$('err').textContent='WebGL is not available in this browser.';return;}
const PRMAX=Math.min(window.devicePixelRatio||1,COARSE?1.25:1.5);let PR=PRMAX;
renderer.setPixelRatio(PR);
renderer.outputEncoding=THREE.sRGBEncoding;
const GL2=renderer.capabilities.isWebGL2;
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(62,1,1.5,24000);
function fovFor(v){const a=camera.aspect;return a>=1?v:Math.min(90,2*Math.atan(Math.tan(v*Math.PI/360)/Math.sqrt(a))*180/Math.PI);}
function resize(){const w=window.innerWidth,h=window.innerHeight;renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();}
window.addEventListener('resize',resize);resize();

/* ---------- environment uniforms, shared by every material ---------- */
const V3=THREE.Vector3;
const U={sunDir:{value:new V3(0,1,0)},sunCol:{value:new V3()},ambCol:{value:new V3()},skyHor:{value:new V3()},skyMid:{value:new V3()},skyZen:{value:new V3()},
  camPos:{value:new V3()},time:{value:0},night:{value:0},lamp:{value:0},fogK:{value:.0002},cloud:{value:.5},shadowK:{value:1},flash:{value:0},wet:{value:0},
  stars:{value:0},disc:{value:new THREE.Vector2(.99988,40)},hmap:{value:null},topY:{value:700},camCell:{value:new THREE.Vector2()},density:{value:1},blockTex:{value:null},grid:{value:1},cut:{value:new THREE.Vector4(0,0,0,0)},torch:{value:0}};   // grid: the city's power. cut: the dark spreads from x, z, so many metres. torch: the light of your own jet

/* ---------- shared GLSL ---------- */
const COMMON=`
precision highp float;
#define SHN ${COARSE?8:14}
#define SHG ${COARSE?'1.99':'1.45'}
#define RFS ${COARSE?5:10}
#define RFSTEP ${COARSE?'30.':'17.'}
#define RFD ${COARSE?'600.':'1000.'}
#define RFN ${COARSE?4:7}
#define RFG ${COARSE?'2.6':'1.75'}
${GL2?'':'#define textureLod(s,uv,l) texture2D(s,uv)\n#define textureGrad(s,uv,a,b) texture2D(s,uv)'}
uniform vec3 sunDir,sunCol,ambCol,skyHor,skyMid,skyZen,camPos;
uniform float time,night,lamp,fogK,cloud,shadowK,flash,wet,grid,torch;uniform vec4 cut;
float gridAt(vec2 p){return cut.w<.5?grid:cut.w<1.5?grid*smoothstep(0.,150.,length(p-cut.xy)-cut.z):grid*smoothstep(12.+cut.z*.06,0.,length((p-cut.xy)*vec2(1.+(3.-cut.w)*9.*min(1.,cut.z*.02),1.))-cut.z);}
uniform sampler2D hmap;uniform float topY;
const float CELL=${CELL}.0;const float HALF=${HALF}.0;const float NB=${N}.0;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*vnoise(p);p=p*2.03+17.;a*=.5;}return s;}
vec3 sunHue(){return sunCol/max(max(sunCol.r,sunCol.g),max(sunCol.b,.001));}
vec3 skyBase(vec3 d){
  d=normalize(d);
  float t=pow(max(d.y,0.),.45);
  vec3 c=mix(skyHor,skyMid,smoothstep(0.,.38,t));
  c=mix(c,skyZen,smoothstep(.3,1.,t));
  float sd=max(dot(d,sunDir),0.),lum=dot(sunCol,vec3(.3333));
  c*=mix(vec3(.70,.77,.95),vec3(1.),.35+.65*pow(sd,1.5));
  c+=sunHue()*lum*(pow(sd,6.)*.16+pow(sd,64.)*.4);
  c+=flash*vec3(.55,.6,.8)*(.25+.75*smoothstep(0.,.5,d.y));
  return c;
}
vec3 aces(vec3 x){return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.);}
vec3 grade(vec3 x){float l=dot(x,vec3(.299,.587,.114));x=mix(vec3(l),x,1.12);x=mix(x,x*x*(3.-2.*x),.42);
  return x+mix(vec3(-.012,.0,.022),vec3(.022,.006,-.02),smoothstep(.15,.85,l))*(1.-night);}
vec3 finish(vec3 col,vec3 V,float dist){
  float f=1.-exp(-dist*fogK);
  col=mix(col,skyBase(vec3(V.x,.035,V.z)),f);
  return grade(pow(aces(col),vec3(1./2.2)));
}
vec3 ambient(){return ambCol+flash*vec3(.8,.85,1.);}
/* sun visibility: march the city height map towards the light */
float hAt(vec2 xz,float lod){return textureLod(hmap,xz/(2.*HALF)+.5,lod).r*720.;}
float rayVis(vec3 p,vec3 L,int steps,float t0,float grow){
  float vis=1.,t=t0;
  for(int i=0;i<16;i++){
    if(i>=steps)break;
    vec3 q=p+L*t;if(q.y>topY||vis<.01)break;   // above every roof, or already in full shadow
    float h=hAt(q.xz,log2(1.+t*.03));
    vis=min(vis,clamp((q.y-h)/(1.5+t*.06)+1.,0.,1.));
    t*=grow;
  }
  return vis;
}
`;
const mkU=extra=>{const o={};for(const k in U)o[k]=U[k];if(extra)for(const k in extra)o[k]=extra[k];return o;};

/* ---------- sky ---------- */
const skyMat=new THREE.ShaderMaterial({uniforms:mkU(),side:THREE.BackSide,depthWrite:false,depthTest:false,
vertexShader:`varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
fragmentShader:COMMON+`varying vec3 vDir;uniform float stars;uniform vec2 disc;
void main(){vec3 d=normalize(vDir);vec3 c=skyBase(d);
  float sd=max(dot(d,sunDir),0.),lum=dot(sunCol,vec3(.3333));vec3 hue=sunHue();
  c+=hue*smoothstep(disc.x,disc.x+.00008,sd)*disc.y;
  if(stars>0.&&d.y>.02){
    vec2 sp=vec2(atan(d.z,d.x),asin(clamp(d.y,-1.,1.)))*150.;vec2 ci=floor(sp),sf=fract(sp)-.5;
    c+=stars*step(.985,hash(ci))*smoothstep(.3,0.,length(sf))*hash(ci+3.)*1.6*smoothstep(.04,.3,d.y);
  }
  if(d.y>.015){
    vec2 uv=d.xz/(d.y+.14)*1.1+time*.003;
    float n=fbm(uv);float cover=smoothstep(cloud,cloud+.34,n)*smoothstep(.015,.14,d.y);
    vec3 lit=mix(ambCol*1.5+skyMid*.3,hue*lum*.42+ambCol*.8,.18+.82*pow(sd,2.5));
    lit+=skyHor*.35*night;
    lit=mix(lit,lit*vec3(.6,.58,.7),smoothstep(cloud+.12,cloud+.42,n));
    lit+=flash*vec3(.9,.95,1.2)*n*1.6;
    c=mix(c,lit,cover*.88);
  }
  if(d.y<0.)c=mix(c,skyHor*.08,smoothstep(0.,-.04,d.y));
  gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);
}`});
const sky=new THREE.Mesh(new THREE.SphereGeometry(9000,32,16),skyMat);sky.renderOrder=-1;sky.frustumCulled=false;scene.add(sky);

/* ---------- city generation: several districts, a river, a central park, boulevards ---------- */
const DIST=[[-300,-700,850,1],[2300,-1900,650,.85],[-2700,-2400,600,.75],[2600,2700,700,.8],[-2500,2900,650,.7],[400,3500,520,.6],[4200,300,560,.7],[-4300,200,520,.6]];
function densAt(x,z){let d=0;for(const D of DIST){const dx=x-D[0],dz=z-D[1];d+=D[3]*Math.exp(-(dx*dx+dz*dz)/(2*D[2]*D[2]));}return Math.min(1,d);}
const riverZ=x=>1250+420*Math.sin(x/1300);
const boxes=[],grid=Array.from({length:N*N},()=>[]),blockData=new Uint8Array(N*N*4),beacons=[];
function addBox(bi,x,z,w,d,y0,h,seed){boxes.push(x,z,w,d,y0,h,seed);grid[bi].push([x-w/2,x+w/2,z-d/2,z+d/2,y0,y0+h]);}
for(let i=0;i<N;i++)for(let j=0;j<N;j++){
  const bi=j*N+i,cx=(i+.5)*CELL-HALF,cz=(j+.5)*CELL-HALF;
  blockData[bi*4+3]=255;
  if(Math.abs(cz-riverZ(cx))<260){blockData[bi*4+1]=255;continue;}
  const dens=densAt(cx,cz);
  if((cx>-1750&&cx<-850&&cz>-1500&&cz<300)||R()<.06){blockData[bi*4]=255;continue;}
  if(R()<(dens>.4?.05:.14))continue;
  /* blocks facing a boulevard (every fifth road) stand further back */
  const ml=i%5===0?48:32,mr=(i+1)%5===0?48:32,mt=j%5===0?48:32,mb=(j+1)%5===0?48:32;
  const x0=i*CELL-HALF+ml,x1=(i+1)*CELL-HALF-mr,z0=j*CELL-HALF+mt,z1=(j+1)*CELL-HALF-mb;
  const nx=dens>.5?(R()<.45?1:2):(R()<.55?2:3),nz=dens>.5?(R()<.45?1:2):(R()<.55?2:3);
  const lw=(x1-x0-(nx-1)*12)/nx,ld=(z1-z0-(nz-1)*12)/nz;
  for(let a=0;a<nx;a++)for(let b=0;b<nz;b++){
    if(R()<(dens>.35?.1:.38))continue;
    const w=lw*(.6+.36*R()),d=ld*(.6+.36*R()),x=x0+lw/2+a*(lw+12),z=z0+ld/2+b*(ld+12);
    let h=14+R()*38+dens*dens*(110+R()*340);
    if(dens>.55&&R()<.14)h+=120+R()*100;
    const seed=(Math.floor(R()*1000)+12)/1024;
    let top=h,tw=w,td=d;
    if(h>110&&R()<.68){
      const hb=h*(.45+.3*R());addBox(bi,x,z,w,d,0,hb,seed);
      tw=w*(.62+.2*R());td=d*(.62+.2*R());
      if(h>240&&R()<.55){const hm=hb+(h-hb)*(.55+.25*R());addBox(bi,x,z,tw,td,hb,hm-hb,seed);tw*=.68;td*=.68;addBox(bi,x,z,tw,td,hm,h-hm,seed);}
      else addBox(bi,x,z,tw,td,hb,h-hb,seed);
    }else addBox(bi,x,z,w,d,0,h,seed);
    const pw=tw*(.25+.2*R()),pd=td*(.25+.2*R()),ph=3+R()*5;
    addBox(bi,x+(R()-.5)*(tw-pw)*.8,z+(R()-.5)*(td-pd)*.8,pw,pd,top,ph,-1);
    if(h>170){const sh=18+R()*55;addBox(bi,x,z,1.6,1.6,top,sh,-1);beacons.push(x,top+sh+1,z);}
  }
}
const bridgeStart=boxes.length;
/* skybridges across the avenues: things to duck under */
function bridge(a,b,ax){
  const lo=ax?2:0,hi=ax?3:1,ol=ax?0:2,oh=ax?1:3;
  const A=grid[a].filter(q=>q[4]===0&&q[5]>70),B=grid[b].filter(q=>q[4]===0&&q[5]>70);
  if(!A.length||!B.length)return;
  const p=A.reduce((m,q)=>q[hi]>m[hi]?q:m),C=B.filter(q=>Math.min(p[oh],q[oh])-Math.max(p[ol],q[ol])>16);
  if(!C.length)return;
  const q=C.reduce((m,c)=>c[lo]<m[lo]?c:m);
  const top=Math.min(p[5],q[5],125)-12;if(top<40)return;
  const y=32+R()*(top-32),o0=Math.max(p[ol],q[ol])+5,o1=Math.min(p[oh],q[oh])-5,o=o0+R()*(o1-o0);
  const s0=p[hi],s1=q[lo],len=s1-s0;if(len<20||len>130)return;
  const mid=(s0+s1)/2,seed=(Math.floor(R()*1000)+12)/1024;
  const x=ax?o:mid,z=ax?mid:o,w=ax?7:len,d=ax?len:7;
  boxes.push(x,z,w,d,y,5,seed);
  const e=[x-w/2,x+w/2,z-d/2,z+d/2,y,y+5];grid[a].push(e);grid[b].push(e);
}
for(let i=0;i<N;i++)for(let j=0;j<N;j++){
  if(i<N-1&&R()<.22)bridge(j*N+i,j*N+i+1,0);
  if(j<N-1&&R()<.22)bridge(j*N+i,(j+1)*N+i,1);
}
const count=boxes.length/7;

/* ---------- height map of the city: drives sun shadows and glass reflections ---------- */
{const HS=2048,TS=2*HALF/HS,hd=new Uint8Array(HS*HS);
 for(let k=0;k<bridgeStart/7;k++){const o=k*7,w=boxes[o+2],d=boxes[o+3];if(w<3||d<3)continue;
   const x0=boxes[o]-w/2,x1=boxes[o]+w/2,z0=boxes[o+1]-d/2,z1=boxes[o+1]+d/2,hv=Math.min(255,Math.floor((boxes[o+4]+boxes[o+5])/720*255));
   const tx0=Math.max(0,Math.ceil((x0+HALF)/TS-.5)),tx1=Math.min(HS-1,Math.floor((x1+HALF)/TS-.5));
   const tz0=Math.max(0,Math.ceil((z0+HALF)/TS-.5)),tz1=Math.min(HS-1,Math.floor((z1+HALF)/TS-.5));
   for(let tz=tz0;tz<=tz1;tz++)for(let tx=tx0;tx<=tx1;tx++){const i=tz*HS+tx;if(hd[i]<hv)hd[i]=hv;}}
 const ht=new THREE.DataTexture(hd,HS,HS,GL2?THREE.RedFormat:THREE.LuminanceFormat);ht.generateMipmaps=true;ht.minFilter=THREE.LinearMipmapLinearFilter;ht.magFilter=THREE.LinearFilter;ht.needsUpdate=true;
 U.hmap.value=ht;let top=340;for(let k=0;k<count;k++)if(boxes[k*7+2]>=3&&boxes[k*7+3]>=3)top=Math.max(top,boxes[k*7+4]+boxes[k*7+5]);U.topY.value=top+4;}   // no light ray is followed above the tallest roof

/* ---------- buildings ---------- */
const bGeo=new THREE.BoxGeometry(1,1,1);
const aScale=new Float32Array(count*3),aSeed=new Float32Array(count);
/* the posters: eight made-up adverts in one texture, four across and two down. Change the list to change the city's ads. */
const adCv=document.createElement('canvas');adCv.width=COARSE?1024:2048;adCv.height=adCv.width/2;
let adSet=0;   // 0: the usual eight. 1 to 5: a chapter's three signs take the place of three adverts, and the crash sign the last one. 6: the ending. 7: the usual ones and a crash sign. 8: the morning after the storm, levels 41 to 49
const adTex=new THREE.CanvasTexture(adCv);adTex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
function drawPosters(){
  const x=adCv.getContext('2d'),W=512,H=426,k=adCv.width/4/W,ky=adCv.height/2/H;
  const F='"Barlow Condensed","Arial Narrow",Arial,sans-serif';
  const word=(t,y,max,w,c,cx)=>{let s=max;x.font='700 '+s+'px '+F;const m=x.measureText(t).width;if(m>w){s=Math.floor(s*w/m);x.font='700 '+s+'px '+F;}x.fillStyle=c;x.textAlign='center';x.fillText(t,cx||W/2,y);};
  const poly=(c,...p)=>{x.fillStyle=c;x.beginPath();for(let i=0;i<p.length;i+=2)i?x.lineTo(p[i],p[i+1]):x.moveTo(p[i],p[i+1]);x.closePath();x.fill();};
  const disc=(c,a,b,r)=>{x.fillStyle=c;x.beginPath();x.arc(a,b,r,0,6.3);x.fill();};
  const wave=(c,y,a,l,p)=>{x.fillStyle=c;x.beginPath();x.moveTo(0,H);for(let i=0;i<=W;i+=8)x.lineTo(i,y+a*Math.sin(i/l+p));x.lineTo(W,H);x.closePath();x.fill();};
  const jet=(c,a,b,z)=>poly(c,...[0,-70,8,-30,14,-14,60,26,60,38,16,30,12,52,28,66,28,72,0,66,-28,72,-28,66,-12,52,-16,30,-60,38,-60,26,-14,-14,-8,-30].map((v,i)=>v*z+(i%2?b:a)));
  const ADS=[
   ['#c8102e',()=>{wave('#ffffff',300,26,70,0);wave('#c8102e',330,26,70,0);word('MIRA COLA',215,190,450,'#ffffff');word('cold. always.',392,58,400,'#ffffff');}],
   ['#f2c91c',()=>{jet('#14141c',256,128,1.34);word('LOOK UP',362,150,440,'#14141c');word('low flights over this street',402,34,440,'#14141c');}],
   ['#ff5a1f',()=>{poly('#fff3df',150,70,362,70,362,205,150,205);x.strokeStyle='#ff5a1f';x.lineWidth=9;x.beginPath();x.moveTo(150,70);x.lineTo(256,150);x.lineTo(362,70);x.stroke();
     for(const q of [1,-1])poly('#fff3df',256+q*118,100,256+q*220,66,256+q*188,112,256+q*206,128,256+q*160,142,256+q*118,142);word('JET POST',325,150,440,'#fff3df');word('across town in a minute',378,46,440,'#fff3df');}],
   ['#1d1540',()=>{for(let i=0;i<7;i++)for(let j=0;j<4;j++){const on=i===4&&j===1;x.fillStyle=on?'#ffd34d':'#33276b';x.fillRect(62+i*57,44+j*46,40,32);}word('ROOM 40',328,150,440,'#c9b8ff');word('the light is on',382,50,400,'#ffd34d');}],
   ['#0b2239',()=>{disc('#ffe9b0',256,132,92);disc('#0b2239',300,110,84);for(const [a,b] of [[90,80],[140,170],[400,70],[430,180],[70,200]])disc('#ffe9b0',a,b,4);word('MOON DINER',325,150,450,'#ffe9b0');word('breakfast at any hour',380,48,440,'#7fd0ff');}],
   ['#0f6b5c',()=>{x.lineCap='round';x.strokeStyle='#d6ffe9';x.lineWidth=13;for(const r of [40,78,116])for(const q of [0,Math.PI]){x.beginPath();x.arc(256,140,r,q-.75,q+.75);x.stroke();}disc('#d6ffe9',256,140,17);word('RADIO 98',330,160,440,'#d6ffe9');word('all night, every night',382,48,440,'#ffd34d');}],
   ['#dfeef5',()=>{x.fillStyle='#b9d4e2';x.fillRect(0,0,W,190);poly('#f7fcff',170,0,350,0,290,176,110,176);x.fillStyle='#20394a';x.fillRect(90,174,240,18);x.fillRect(201,190,18,44);word('CLEAN GLASS',340,130,450,'#20394a');word('forty storeys before lunch',392,46,440,'#d0432b');}],
   ['#ff9d4a',()=>{disc('#ffe07a',256,190,104);wave('#d9483b',205,10,34,0);wave('#8f2347',245,12,42,1.6);wave('#3a1440',290,12,38,.6);poly('#fff3df',196,196,316,196,296,222,216,222);poly('#fff3df',250,186,250,110,304,186);word('RIVER FERRY',356,120,440,'#fff3df');word('the slow way home',404,44,440,'#ffd08a');}]];
  /* the signs of each story chapter, and the one they all change to when you crash */
  const halden=()=>{x.fillStyle='#d0121b';x.fillRect(0,0,W,46);word('HALDEN',37,40,300,'#ffffff');};
  const left=n=>['#ffc93c',()=>{word('HUMAN PILOTS',142,130,460,'#14181f');word('LEFT: '+n,358,240,400,'#14181f');}];
  const SIGNS=[[
   ['#f4f1ea',()=>{halden();poly('#14181f',176,96,206,74,306,74,336,96,336,196,300,226,212,226,176,196);poly('#2b3340',188,112,324,112,324,158,188,158);disc('#ff2a1c',256,135,17);disc('#ffd9d2',251,130,5);
     word('MEET PILOT 2',340,150,450,'#14181f');word('our new robot pilot',392,46,440,'#d0121b');}],
   ['#14181f',()=>{halden();word('SAFER.',160,124,440,'#f4f1ea');word('FASTER.',270,124,440,'#f4f1ea');word('NO PILOTS.',384,124,450,'#ff4a3d');}],
   left(5)],[
   ['#f4f1ea',()=>{halden();word('PILOT 2',178,140,450,'#14181f');word('LEARNS',290,124,450,'#d0121b');word('EVERY DAY',398,112,450,'#14181f');}],
   ['#14181f',()=>{halden();word('WHY PAY',208,170,450,'#f4f1ea');word('A PILOT?',374,170,450,'#ff4a3d');}],
   left(3)],[
   ['#0a0d22',()=>{x.strokeStyle='#ff5fc8';x.lineWidth=9;x.strokeRect(24,24,W-48,H-48);word('OPEN',156,130,420,'#7fe9ff');word('ALL NIGHT.',262,104,420,'#7fe9ff');word('NO STAFF.',374,112,420,'#ff7ad2');}],
   ['#f1ede2',()=>{x.fillStyle='#14181f';x.fillRect(28,34,W-56,7);x.fillRect(28,178,W-56,7);x.fillRect(28,190,W-56,3);word('THE NEWS,',154,128,450,'#14181f');word('WRITTEN BY',288,96,450,'#14181f');word('MACHINES',392,118,450,'#d0121b');}],
   left(1)],[
   ['#f4f1ea',()=>{halden();word('PILOT 1,',176,140,450,'#14181f');word('PLEASE',290,124,450,'#d0121b');word('LAND',404,124,450,'#d0121b');}],
   ['#1b2550',()=>{halden();word('YOU ARE',208,160,450,'#c9d4ff');word('TIRED',378,190,450,'#c9d4ff');}],
   left(1)],[
   ['#f4f1ea',()=>{halden();word('THE LAST',168,140,450,'#14181f');word('RACE',292,150,450,'#d0121b');word('TODAY',404,110,450,'#14181f');}],
   ['#14181f',()=>{word('PILOT 1',134,150,450,'#f4f1ea');word('AGAINST',242,92,440,'#ffc93c');word('PILOT 2',380,150,450,'#ff4a3d');}],
   left(5)]];
  if(adSet){const g=adSet===8?[['#f4f1ea',()=>{halden();word('A PILOT',168,150,450,'#14181f');word('IN YOUR SKY?',282,120,450,'#14181f');word('CALL HALDEN',396,116,450,'#d0121b');}],['#1b2550',()=>{word('LOOK DOWN.',150,140,450,'#c9d4ff');word('IT IS SAFER.',268,120,450,'#c9d4ff');halden();word('THE LAST RACE IS SOON',382,70,450,'#ffc93c');}],left(5)]:SIGNS[adSet-1];if(g){ADS[0]=g[0];ADS[3]=g[1];ADS[6]=g[2];}
    ADS[7]=adSet===6?['#14181f',()=>{word('THANK YOU.',150,130,450,'#f4f1ea');word('TRAINING',282,124,450,'#ffc93c');word('COMPLETE.',394,124,450,'#ffc93c');}]:
      STORY.done?['#d0121b',()=>{word('ERROR',290,260,460,'#ffffff');}]:['#d0121b',()=>{word('HUMAN',200,230,460,'#ffffff');word('ERROR',386,230,460,'#ffffff');}];}
  ADS.forEach(([bg,art],i)=>{x.save();x.setTransform(k,0,0,ky,(i%4)*W*k,(i>>2)*H*ky);x.beginPath();x.rect(0,0,W,H);x.clip();x.fillStyle=bg;x.fillRect(0,0,W,H);art();x.restore();});
  adTex.needsUpdate=true;
}
drawPosters();
/* the lettering again once the page's own typeface has arrived */
if(document.fonts&&document.fonts.load)document.fonts.load('700 80px "Barlow Condensed"').then(f=>{if(f.length)drawPosters();}).catch(()=>{});
const bMat=new THREE.ShaderMaterial({uniforms:mkU({adTex:{value:adTex},adN:{value:7.999},adErr:{value:0},power:{value:1}}),extensions:{derivatives:true},
vertexShader:`attribute vec3 iScale;attribute float iSeed;
varying vec3 vLocal;varying vec3 vN;varying vec3 vWorld;varying vec3 vScale;varying float vSeedV;
void main(){vLocal=position;vN=normal;vScale=iScale;vSeedV=iSeed<0.?-1.:floor(iSeed*1024.+.5);
  vec4 wp=modelMatrix*instanceMatrix*vec4(position,1.);vWorld=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}`,
fragmentShader:COMMON+`
uniform sampler2D adTex;uniform float adN,adErr,power;varying vec3 vLocal;varying vec3 vN;varying vec3 vWorld;varying vec3 vScale;varying float vSeedV;
vec3 pal4(float h,vec3 a,vec3 b,vec3 c,vec3 d){return h<.25?a:h<.5?b:h<.75?c:d;}
void main(){
  vec3 n=normalize(vN);vec3 V=normalize(vWorld-camPos);float dist=length(vWorld-camPos);
  float seed=vSeedV<0.?-1.:floor(vSeedV+.5)/1024.;
  float ndl=max(dot(n,sunDir),0.);
  float sh=1.;
  if(shadowK>0.&&ndl>0.)sh=mix(1.,rayVis(vWorld+n*5.5+vec3(0.,.6,0.),sunDir,SHN,5.,SHG),shadowK);
  vec3 sun=sunCol*ndl*sh;vec3 amb=ambient();
  float ao=mix(.6,1.,smoothstep(0.,70.,vWorld.y));
  vec3 col;
  if(n.y>.5||seed<0.){
    /* roofs and rooftop plant */
    vec2 r=vLocal.xz*vScale.xz;
    vec3 base=vec3(.17,.165,.16)+(vnoise(r*.25+seed*40.)-.5)*.06;
    vec2 e=(.5-abs(vLocal.xz))*vScale.xz;float em=min(e.x,e.y);
    vec2 gq=r/6.;vec2 gc=floor(gq),gf=fract(gq);
    float unit=step(.72,hash(gc+seed*17.))*step(.2,gf.x)*step(gf.x,.8)*step(.25,gf.y)*step(gf.y,.75)*step(4.,em);
    base=mix(base,vec3(.34,.35,.36),unit);
    base=mix(base,vec3(.33,.32,.30),step(em,1.2));
    float hp=step(.86,fract(seed*5.77))*step(34.,min(vScale.x,vScale.z));float rr=length(r);
    base=mix(base,vec3(.72,.66,.2),hp*(smoothstep(.6,.2,abs(rr-9.))+step(abs(r.x),.5)*step(abs(r.y),4.)*0.+step(abs(abs(r.x)-2.5),.45)*step(abs(r.y),4.)+step(abs(r.y),.45)*step(abs(r.x),2.5)));
    if(seed<0.)base=vec3(.24,.24,.25);
    col=base*(amb*1.3+sun*.85);
  }else if(n.y<-.5){
    col=vec3(.06)*amb;
  }else{
    bool xf=abs(n.x)>.5;
    float W=xf?vScale.z:vScale.x;
    float u=(xf?vLocal.z:vLocal.x)*W;
    float v=vWorld.y,top=(.5-vLocal.y)*vScale.y,base0=v-(vLocal.y+.5)*vScale.y;
    /* four facade families: curtain wall, masonry with punched windows, vertical piers, ribbon windows */
    float tq=fract(seed*7.31);float ty=tq<.52?0.:tq<.68?1.:tq<.84?2.:3.;
    float isC=step(ty,.5),isM=step(.5,ty)*step(ty,1.5),isP=step(1.5,ty)*step(ty,2.5),isR=step(2.5,ty);
    float corner=isC*.3+isM*1.6+isP*1.+isR*.9;
    float bv=fract(seed*3.17);
    float bw0=isC*mix(1.5,1.9,bv)+isM*mix(3.,4.2,bv)+isP*mix(2.4,3.2,bv)+isR*6.;
    float fh=isM>.5?3.4:3.9;
    float nb=max(1.,floor((W-2.*corner)/bw0+.5));float bw=(W-2.*corner)/nb;
    vec2 g=vec2((u+W*.5-corner)/bw,v/fh);
    vec2 cell=floor(g),f=fract(g),fw=fwidth(g);
    vec2 lo=isC*vec2(.035,.03)+isM*vec2(.2,.24)+isP*vec2(.17,.1)+isR*vec2(-.1,.3);
    vec2 hi=isC*vec2(.965,.68)+isM*vec2(.8,.8)+isP*vec2(.83,.8)+isR*vec2(1.1,.78);
    vec2 aa=fw+.001;
    vec2 m2=smoothstep(lo-aa,lo+aa,f)*(1.-smoothstep(hi-aa,hi+aa,f));
    float lod=clamp(max(fw.x,fw.y)*2.2,0.,1.);
    float cov=(min(hi.x,1.)-max(lo.x,0.))*(hi.y-lo.y);
    float win=mix(m2.x*m2.y,cov,lod);
    float sp=isC*m2.x*smoothstep(.73-aa.y,.73+aa.y,f.y)*(1.-smoothstep(.97-aa.y,.97+aa.y,f.y));
    sp=mix(sp,isC*.22,lod);
    float inF=step(corner,W*.5-abs(u))*step(1.5,top);
    win*=inF;sp*=inF;
    /* glass: reflects the sky, or the buildings opposite when they are in the way */
    vec3 nn=normalize(n+vec3(hash(cell+1.7)-.5,(hash(cell+9.1)-.5)*.6,hash(cell+4.2)-.5)*.022*(1.-lod));
    vec3 Rr=reflect(V,nn);
    vec3 Rs=normalize(vec3(Rr.x,abs(Rr.y)+.03,Rr.z));
    vec3 refl=skyBase(Rs);
    float rv=.65;vec3 hp3=vec3(0.);float ht=0.;
    if(win+sp>.04&&dist<RFD*(.45+.55*isC)){rv=1.;vec3 p0=vWorld+n*6.;float t=7.,pt=0.;
      float far=float(RFS)*(1.-.6*dist/RFD);
      for(int i=0;i<RFS;i++){vec3 q=p0+Rs*t;if(q.y>topY||float(i)>far)break;float hh=hAt(q.xz,0.);
        if(q.y<hh){float a=pt,b=t;for(int k=0;k<4;k++){float m=(a+b)*.5;vec3 qm=p0+Rs*m;if(qm.y<hAt(qm.xz,0.))b=m;else a=m;}ht=b;hp3=p0+Rs*b;rv=0.;break;}
        pt=t;t+=RFSTEP+t*.2;}}
    if(rv>.01&&night<.99){vec2 cu=Rs.xz/(Rs.y+.14)*1.1+time*.003;float cn=vnoise(cu*1.6)*.6+vnoise(cu*3.7)*.4;
    refl=mix(refl,sunHue()*dot(sunCol,vec3(.3333))*.34+amb,smoothstep(cloud-.02,cloud+.25,cn)*smoothstep(.02,.2,Rs.y)*.75*(1.-night));}
    float th=hash(floor((hp3.xz+HALF)/CELL)+2.);
    vec3 tw=mix(vec3(.20,.24,.30),vec3(.55,.47,.38),step(.55,th))*(.55+.6*fract(th*7.));
    float wl=smoothstep(.35,.5,abs(fract(hp3.y/3.9)-.5)*1.2),wc=smoothstep(.3,.45,abs(fract((hp3.x+hp3.z)/5.)-.5));
    tw*=mix(.62+.55*max(wl,wc),.9,clamp(max(dist,ht)/420.+lod*.6,0.,1.));
    vec3 cityRef=tw*(amb*.9+sunCol*.26*step(.4,fract(th*3.3)))*mix(.45,1.,smoothstep(0.,60.,hp3.y));
    if(ht<=0.)cityRef=amb*.5+sunCol*.05;
    cityRef=mix(cityRef,skyHor*.8,1.-exp(-ht*fogK*3.));
    cityRef+=night*vec3(.06,.045,.03)*(.5+hash(cell+5.5));
    refl=mix(cityRef,refl,rv);
    refl=mix(refl,amb*.25,smoothstep(0.,-.3,Rr.y)*.6);
    float fres=.06+.94*pow(1.-max(dot(-V,n),0.),5.);
    vec3 tint=pal4(fract(seed*17.3),vec3(.66,.86,.90),vec3(.98,.80,.58),vec3(.84,.87,.9),vec3(.55,.68,.86));
    tint=mix(vec3(.8),tint,isC*.9+isP*.4);
    vec3 glass=vec3(.006,.009,.014)+refl*tint*(mix(.38,.80,isC)+fres*.7);
    glass+=sunCol*sh*step(.001,ndl)*(pow(max(dot(Rr,sunDir),0.),420.)*16.+pow(max(dot(Rr,sunDir),0.),26.)*.34*isC);
    /* interiors: lit rooms cluster by floor and zone, some with blinds drawn */
    float by=clamp((f.y-lo.y)/(hi.y-lo.y),0.,1.);
    float zn=vnoise(cell*vec2(.3,.45)+seed*60.);
    float fl=hash(vec2(cell.y,seed*53.));
    float score=hash(cell+seed*91.7)*.6+zn*.4+step(.86,fl)*.35-step(fl,.12)*.3;
    float litP=mix(.10,.30,night)*mix(.3,1.45,fract(seed*37.7));
    float gd=gridAt(vWorld.xz);litP*=power*gd;   // how much of the city has its lights on
    float lit=mix(step(1.-litP,score),litP,lod);
    vec3 lc=mix(vec3(1.,.72,.40),vec3(.74,.82,.92),step(.45,fract(seed*23.1)+(hash(cell.yx+seed*13.)-.5)*.5));
    vec3 emis=lc*(.45+.9*hash(cell+3.3))*lit*mix(.5,1.05,night)*(.55+.6*by);
    float bl=(1.-isC*(1.-night))*step(.5,hash(cell+2.2))*step(1.-hash(cell+7.7)*.65,by)*(1.-lod);
    vec3 blind=vec3(.62,.60,.55)*(amb*.8+sun*.5)+emis*.5;
    vec3 pane=mix(glass+emis*(1.-fres),blind*.7+glass*.35,bl);
    /* structure */
    vec3 wallM=pal4(fract(seed*13.7),vec3(.56,.51,.43),vec3(.38,.21,.16),vec3(.40,.39,.38),vec3(.63,.60,.55));
    float alt=step(.6,fract(seed*5.1));
    vec3 wallC=isC*mix(vec3(.07,.075,.08),vec3(.42,.43,.45),alt)+isM*wallM+isP*mix(vec3(.72,.71,.68),vec3(.10,.10,.11),alt)+isR*mix(vec3(.60,.58,.54),vec3(.33,.33,.34),alt);
    wallC*=.82+.3*vnoise(vec2(u*.12,v*.035)+seed*9.);wallC=mix(wallC,wallC*.55,isC*alt);
    wallC*=1.-.18*(1.-lod)*isM*smoothstep(lo.y,lo.y-.2,f.y);
    vec3 wall=wallC*(amb+sun*.62);
    vec3 spC=vec3(.012,.016,.022)+refl*tint*(.3+fres*.6)+wallC*amb*.25;
    col=mix(wall,spC,sp);
    col=mix(col,pane,win);
    col*=ao;
    col+=wallC*(1.-win)*vec3(1.,.62,.3)*lamp*gd*exp(-v/13.)*.55;
    if(torch>0.)col+=(wallC*(1.-win)*.55+vec3(.030,.040,.052)*win)*vec3(.80,.92,1.1)*torch*exp(-dist/75.);
    /* lit crowns after dark */
    float crown=step(top,7.5)*step(.55,fract(seed*11.3))*step(60.,v);
    vec3 cc=pal4(fract(seed*31.9),vec3(1.,.85,.6),vec3(.5,.8,1.),vec3(1.,.4,.6),vec3(.6,1.,.8));
    col+=cc*crown*night*.9*clamp(power,0.,1.)*gd*(.4+.6*smoothstep(7.5,0.,top));
    /* billboards on some podiums: posters from the atlas, a new one every 12 s. As large as the wall allows */
    float bw2=min(min(W*.5-2.,14.),(vScale.y-12.)*.6);
    vec2 bp=vec2(u*(xf?-n.x:n.z)/max(bw2,1.)*.5+.5,(v-9.)/(max(bw2,1.)*1.6667)),bdx=dFdx(bp),bdy=dFdy(bp);
    if(fract(seed*29.7)>=.82&&base0<=1.&&W>=26.&&bw2>=6.&&bp.x>0.&&bp.x<1.&&bp.y>0.&&bp.y<1.){
      float bt=time/12.+seed*10.,bi=floor(hash(vec2(floor(bt),seed*7.+n.x+n.z*2.))*adN);
      if(adErr>.5)bi=7.;
      vec2 cl=vec2(mod(bi,4.),1.-floor(bi/4.)),sz=vec2(.25,.5);
      vec3 ad=pow(textureGrad(adTex,(cl+clamp(bp,.01,.99))*sz,bdx*sz,bdy*sz).rgb,vec3(2.2));
      vec2 bf=min(bp,1.-bp)*vec2(1.2,1.);float fb=fract(bt);
      col=ad*((amb+sun*.6)*.85+mix(.12,1.7,night)*gd*smoothstep(0.,.015,fb)*smoothstep(1.,.985,fb));
      col=mix(vec3(.03,.032,.036)*(1.+amb),col,step(.022,min(bf.x,bf.y)));
    }
    /* shopfronts at street level */
    if(v<4.8&&base0<1.){float sf=step(.4,hash(vec2(floor(u/7.),seed*31.)))*step(.1,fract(u/7.))*step(.5,v)*step(v,4.2);
      col=mix(wallC*amb*.55,vec3(1.,.8,.55)*mix(.9,2.4,night)*gd+glass*.4,sf*.9);}
  }
  gl_FragColor=vec4(finish(col,V,dist),1.);
}`});
const city=new THREE.InstancedMesh(bGeo,bMat,count);
function setSigns(n){bMat.uniforms.adErr.value=0;if(n===adSet)return;adSet=n;bMat.uniforms.adN.value=n?6.999:7.999;drawPosters();}
{const m=new THREE.Matrix4();
for(let k=0;k<count;k++){const o=k*7,x=boxes[o],z=boxes[o+1],w=boxes[o+2],d=boxes[o+3],y0=boxes[o+4],h=boxes[o+5];
  m.makeScale(w,h,d);m.setPosition(x,y0+h/2,z);city.setMatrixAt(k,m);
  aScale[k*3]=w;aScale[k*3+1]=h;aScale[k*3+2]=d;aSeed[k]=boxes[o+6];}}
bGeo.setAttribute('iScale',new THREE.InstancedBufferAttribute(aScale,3));
bGeo.setAttribute('iSeed',new THREE.InstancedBufferAttribute(aSeed,1));
city.frustumCulled=false;scene.add(city);

/* ---------- ground ---------- */
const blockTex=new THREE.DataTexture(blockData,N,N,THREE.RGBAFormat);blockTex.magFilter=blockTex.minFilter=THREE.NearestFilter;blockTex.needsUpdate=true;U.blockTex.value=blockTex;
const gMat=new THREE.ShaderMaterial({uniforms:mkU({blockTex:{value:blockTex}}),extensions:{derivatives:true},
vertexShader:`varying vec3 vWorld;void main(){vec4 wp=modelMatrix*vec4(position,1.);vWorld=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}`,
fragmentShader:COMMON+`
uniform sampler2D blockTex;varying vec3 vWorld;
void main(){
  vec2 p=vWorld.xz;vec3 V=normalize(vWorld-camPos);float dist=length(vWorld-camPos);
  vec2 q=p+HALF;vec3 col;vec3 amb=ambient();
  if(q.x<0.||q.y<0.||q.x>2.*HALF||q.y>2.*HALF){
    float nz=vnoise(p*.003)*.6+vnoise(p*.021)*.4;
    vec3 alb=mix(vec3(.07,.10,.05),vec3(.16,.14,.08),nz);
    col=alb*(amb*1.2+sunCol*sunDir.y);
  }else{
    float sh=shadowK>0.?mix(1.,rayVis(vWorld+vec3(0.,1.5,0.),sunDir,SHN,5.,SHG),shadowK):1.;
    vec2 m=mod(q,CELL);vec2 d=min(m,CELL-m);
    vec2 fw=fwidth(q);float aa=max(fw.x,fw.y);float lod=clamp(aa*.45,0.,1.);
    /* the river swallows the roads that run along it; every third cross street survives as a bridge */
    vec2 bi=floor(q/CELL),li=floor(q/CELL+.5);
    float wx=min(texture2D(blockTex,(vec2(li.x-1.,bi.y)+.5)/NB).g,texture2D(blockTex,(vec2(li.x,bi.y)+.5)/NB).g);
    float wz=min(texture2D(blockTex,(vec2(bi.x,li.y-1.)+.5)/NB).g,texture2D(blockTex,(vec2(bi.x,li.y)+.5)/NB).g);
    float xOk=(wx>.5&&mod(li.x,3.)>.5)?0.:1.,zOk=wz>.5?0.:1.;
    float rx=step(d.x,14.)*xOk,rz=step(d.y,14.)*zOk;float water=0.;
    vec3 alb;vec3 add=vec3(0.);float rough=1.;
    if(rx+rz>.5){
      alb=vec3(.05,.051,.056)+vnoise(q*.7)*.012+vnoise(q*vec2(.05,.9))*.008;rough=0.;
      if(rx*rz<.5){
        float dd=rx>.5?d.x:d.y;float da=rx>.5?d.y:d.x;float along=rx>.5?q.y:q.x;float mm=rx>.5?m.x:m.y;
        if((rx>.5?zOk:xOk)<.5)da=999.;
        float mk=(1.-lod)*step(22.,da);
        float center=1.-smoothstep(.16,.16+aa,abs(dd-.3));
        float lane=(1.-smoothstep(.13,.13+aa,abs(dd-4.8)))*step(.5,fract(along/11.))+(1.-smoothstep(.1,.1+aa,abs(dd-9.6)));
        alb=mix(alb,vec3(.55,.40,.06),center*mk);
        alb=mix(alb,vec3(.5),lane*mk);
        /* zebra crossings and stop lines */
        float zebra=step(15.5,da)*step(da,19.5)*step(.5,fract(dd/1.3))+step(20.6,da)*step(da,21.1);
        alb=mix(alb,vec3(.55),zebra*(1.-lod));
        /* far traffic: beyond the range of the modelled cars only their lights read */
        float farK=smoothstep(750.,1050.,dist);
        if(farK>0.){
          float side=step(mm,CELL*.5)*2.-1.;
          float roadId=(rx>.5?floor(q.x/CELL+.5):floor(q.y/CELL+.5)+57.);
          for(int L=0;L<2;L++){
            float fl=float(L);float lc=2.5+4.6*fl;
            float ph=along/64.+side*time*(.2+.05*fl)+hash(vec2(roadId,fl+side*3.))*10.;
            float id=floor(ph),t=fract(ph);
            float present=step(.5,hash(vec2(id,roadId+fl*7.+side)));
            float body=(1.-smoothstep(.8,1.5+aa,abs(dd-lc)))*(1.-smoothstep(.035,.05+aa*.01,abs(t-.5)));
            add+=farK*present*body*(side>0.?vec3(1.,.93,.78)*3.:vec3(1.,.07,.03)*2.2)*(.2+.8*lamp);
          }
        }
      }
    }else if((d.x<20.&&xOk>.5)||(d.y<20.&&zOk>.5)){
      vec2 sl=fract(q/2.5);float joint=step(.94,max(sl.x,sl.y))*(1.-lod);
      alb=vec3(.20,.195,.19)*(1.-joint*.25);
      float kerb=max(step(d.x,14.4)*xOk,step(d.y,14.4)*zOk);alb=mix(alb,vec3(.3),kerb);
    }else{
      vec4 bt=texture2D(blockTex,(bi+.5)/NB);float park=bt.r;
      if(bt.g>.5){alb=vec3(.015,.045,.055);water=1.;rough=0.;}
      else if(park>.5){float nz=vnoise(q*.05);float tree=smoothstep(.55,.7,vnoise(q*.16));
        alb=mix(vec3(.10,.17,.06),vec3(.14,.20,.07),nz);alb=mix(alb,vec3(.04,.09,.035),tree);
        float path=1.-smoothstep(1.5,2.5,abs(vnoise(q*.02)*60.-30.));alb=mix(alb,vec3(.3,.27,.22),path*.7);}
      else{float hv=hash(bi+3.7);
        if(hv<.34){alb=mix(vec3(.09,.15,.055),vec3(.13,.18,.065),vnoise(q*.06))*(.85+.3*vnoise(q*.9));}
        else if(hv<.62){vec2 pk=mod(q,vec2(2.6,17.));alb=vec3(.07,.071,.076)+vnoise(q*.5)*.012;alb=mix(alb,vec3(.4),step(pk.x,.14)*step(5.,pk.y)*step(pk.y,10.5)*(1.-lod)*.8);}
        else alb=vec3(.115,.112,.108)+vnoise(q*.3)*.02+step(.96,max(fract(q.x/6.),fract(q.y/6.)))*.02*(1.-lod);}
    }
    col=alb*(amb*1.2+sunCol*sunDir.y*sh);
    if(water>.5){vec3 nrm=normalize(vec3((vnoise(q*.22+time*.5)-.5)*.35,1.,(vnoise(q*.22+7.-time*.4)-.5)*.35));
      vec3 Rv=reflect(V,nrm);float fr=.04+.96*pow(1.-max(dot(-V,nrm),0.),5.);
      col=mix(col,skyBase(vec3(Rv.x,abs(Rv.y)+.02,Rv.z)),fr*.85)+sunCol*sh*pow(max(dot(Rv,sunDir),0.),160.)*1.5;}
    float sl=0.;
    {vec2 l=vec2(d.x-15.5,mod(q.y,35.)-17.5);sl+=xOk*exp(-dot(l,l)/85.);}
    {vec2 l=vec2(d.y-15.5,mod(q.x,35.)-17.5);sl+=zOk*exp(-dot(l,l)/85.);}
    vec3 lampC=vec3(1.,.62,.30)*sl*min(lamp,.5)*gridAt(q);
    col+=alb*lampC*9.;
    if(wet>0.){
      float fr=pow(1.-max(-V.y,0.),4.);
      vec3 Rv=reflect(V,normalize(vec3(vnoise(q*.6)-.5,6.,vnoise(q*.6+9.)-.5)));
      col=mix(col,skyBase(Rv)*.8+lampC*.6,wet*(.08+fr*.6)*(1.-rough*.7));
      col+=lampC*wet*.25*(1.-rough);
    }
    col+=add;
  }
  gl_FragColor=vec4(finish(col,V,dist),1.);
}`});
const ground=new THREE.Mesh(new THREE.PlaneGeometry(60000,60000),gMat);ground.rotation.x=-Math.PI/2;ground.frustumCulled=false;scene.add(ground);

/* soft round sprite shared by beacons, sparks and fireworks */
const dotTex=(()=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d'),g=x.createRadialGradient(32,32,0,32,32,32);
  g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.25,'rgba(255,255,255,.85)');g.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=g;x.fillRect(0,0,64,64);return new THREE.CanvasTexture(c);})();
/* ---------- aviation beacons ---------- */
const bcGeo=new THREE.BufferGeometry();bcGeo.setAttribute('position',new THREE.Float32BufferAttribute(beacons,3));
const bcMat=new THREE.PointsMaterial({map:dotTex,color:0xff2a1a,size:12,sizeAttenuation:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false});
const bc=new THREE.Points(bcGeo,bcMat);bc.frustumCulled=false;scene.add(bc);

/* ---------- traffic ----------
   Cars are placed entirely on the GPU from the clock. Each block of road holds a queue per lane at its
   stop line; on green the queue pulls away car by car, crosses the junction and drives one block to the
   next stop line. North-south and east-west roads take turns, so nothing collides at the junctions.
   A window of blocks around the camera is drawn; parked cars line the kerbs. */
const CARFN=`
attribute vec4 aI;attribute float aC;
uniform vec2 camCell;uniform float density;uniform sampler2D blockTex;
struct Car{vec3 c;vec2 F;float vis;float spd;float parked;float id;};
Car carAt(){
  Car r;float axis=aI.x,lane=aI.w;
  float road=(axis<.5?camCell.x:camCell.y)+aI.y;
  float seg=(axis<.5?camCell.y:camCell.x)+aI.z;
  float dir=(lane<1.5||(lane>3.5&&lane<4.5))?1.:-1.;
  float along,lat;r.spd=0.;r.parked=0.;
  if(lane<3.5){
    float ln=mod(lane,2.);
    float ph=time/34.+(axis<.5?0.:.5);
    float cyc=floor(ph),fr=fract(ph);
    float pl=seg-dir*cyc;
    float K=floor(hash(vec2(pl*1.3+road*7.1,lane*3.7+axis*11.))*6.99*density);
    r.vis=step(aC+.5,K);
    float s=clamp((fr-aC*.025)/.36,0.,1.),e=s*s*(3.-2.*s);
    float stop=dir>0.?(seg+1.)*CELL-22.5:seg*CELL+22.5;
    along=stop-dir*aC*7.2+dir*CELL*e;
    r.spd=6.*s*(1.-s)*CELL/(.36*34.);
    lat=2.5+4.6*ln;
    r.id=hash(vec2(pl*3.1+road*.37+axis*17.,lane*5.3+aC*1.7));
  }else{
    r.parked=1.;
    r.id=hash(vec2(road*3.1+seg*.37+axis*17.,lane*5.3+aC*1.7));
    r.vis=step(.4,r.id);
    along=seg*CELL+(dir>0.?36.+aC*18.:CELL-36.-aC*18.)+(r.id-.5)*2.;
    lat=11.9;
  }
  if(road<.5||road>NB-.5||seg<0.||seg>NB-1.)r.vis=0.;
  if(r.parked<.5&&((dir>0.&&seg>NB-1.5)||(dir<0.&&seg<.5)))r.vis=0.;
  {float sb=floor(along/CELL);
   vec2 b0=axis<.5?vec2(road-1.,sb):vec2(sb,road-1.),b1=axis<.5?vec2(road,sb):vec2(sb,road);
   float w=min(texture2D(blockTex,(b0+.5)/NB).g,texture2D(blockTex,(b1+.5)/NB).g);
   if(w>.5&&(axis>.5||mod(road,3.)>.5))r.vis=0.;}
  vec2 F=(axis<.5?vec2(0.,1.):vec2(1.,0.))*dir;
  vec2 Rt=vec2(-F.y,F.x);
  vec2 b=axis<.5?vec2(road*CELL,along):vec2(along,road*CELL);
  r.c=vec3(b.x+Rt.x*lat-HALF,0.,b.y+Rt.y*lat-HALF);r.F=F;
  return r;
}
`;
const RW=COARSE?5:7;
const carI=[],carC=[];
for(let ax=0;ax<2;ax++)for(let k=-RW;k<=RW;k++)for(let m=-RW;m<=RW;m++){
  for(let lane=0;lane<4;lane++)for(let c=0;c<6;c++){carI.push(ax,k,m,lane);carC.push(c);}
  for(let lane=4;lane<6;lane++)for(let c=0;c<8;c++){carI.push(ax,k,m,lane);carC.push(c);}
}
const carIA=new THREE.InstancedBufferAttribute(new Float32Array(carI),4),carCA=new THREE.InstancedBufferAttribute(new Float32Array(carC),1);
const carGeo=new THREE.InstancedBufferGeometry();
{const P=[],Nn=[],Pt=[],I=[];
 const box=(w,h,d,x,y,z,part)=>{const g=new THREE.BoxGeometry(w,h,d),p=g.attributes.position.array,n=g.attributes.normal.array,ix=g.index.array,o=P.length/3;
   for(let i=0;i<p.length;i+=3){P.push(p[i]+x,p[i+1]+y,p[i+2]+z);Nn.push(n[i],n[i+1],n[i+2]);Pt.push(part);}
   for(let i=0;i<ix.length;i++)I.push(ix[i]+o);};
 box(1.9,.76,4.4,0,.6,0,0);box(1.66,.52,2.3,0,1.24,-.25,1);
 carGeo.setIndex(I);carGeo.setAttribute('position',new THREE.Float32BufferAttribute(P,3));carGeo.setAttribute('normal',new THREE.Float32BufferAttribute(Nn,3));
 carGeo.setAttribute('part',new THREE.Float32BufferAttribute(Pt,1));}
carGeo.setAttribute('aI',carIA);carGeo.setAttribute('aC',carCA);carGeo.instanceCount=carC.length;
const carMat=new THREE.ShaderMaterial({uniforms:mkU(),
vertexShader:COMMON+CARFN+`
attribute float part;
varying vec3 vN,vW,vL,vCol;varying float vSh,vSpd,vPart,vPk;
void main(){
  Car c=carAt();
  if(c.vis<.5){gl_Position=vec4(2.,2.,2.,1.);return;}
  float sc=1.+.12*fract(c.id*7.7);
  vec3 lp=position*vec3(sc,1.+.28*step(.8,fract(c.id*3.3)),sc);
  vec2 Rt=vec2(-c.F.y,c.F.x);
  vec2 xz=c.F*lp.z-Rt*lp.x;
  vec3 wp=c.c+vec3(xz.x,lp.y,xz.y);
  vec2 nxz=c.F*normal.z-Rt*normal.x;vN=vec3(nxz.x,normal.y,nxz.y);
  vW=wp;vL=position;vSpd=c.spd;vPart=part;vPk=c.parked;
  float h=fract(c.id*13.37);
  vCol=h<.22?vec3(.82,.83,.84):h<.42?vec3(.05,.05,.06):h<.6?vec3(.45,.47,.5):h<.72?vec3(.22,.23,.25):h<.8?vec3(.5,.06,.05):h<.87?vec3(.07,.14,.35):h<.94?vec3(.85,.65,.08):vec3(.3,.32,.2);
  vSh=shadowK>0.?mix(1.,rayVis(c.c+vec3(0.,1.5,0.),sunDir,6,6.,2.2),shadowK):1.;
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`,
fragmentShader:COMMON+`
varying vec3 vN,vW,vL,vCol;varying float vSh,vSpd,vPart,vPk;
void main(){
  vec3 n=normalize(vN),V=normalize(vW-camPos);float dist=length(vW-camPos);
  float ndl=max(dot(n,sunDir),0.);vec3 amb=ambient();vec3 col;
  vec3 Rr=reflect(V,n);
  if(vPart>.5&&n.y<.5){
    col=vec3(.02,.025,.03)+skyBase(vec3(Rr.x,abs(Rr.y)+.05,Rr.z))*.4*(.3+pow(1.-max(dot(-V,n),0.),3.));
  }else{
    col=vCol*(amb+sunCol*ndl*vSh);
    col+=(sunCol*vSh*pow(max(dot(Rr,sunDir),0.),40.)*.3+skyBase(vec3(Rr.x,abs(Rr.y)+.05,Rr.z))*.06)*step(.5,n.y+vPart);
    float lm=step(.5,abs(vL.x))*step(.5,vL.y)*step(vL.y,.86)*(1.-vPart);
    if(vL.z>2.15)col=mix(col,vec3(1.,.95,.82)*mix(1.4,7.,lamp)*(1.-vPk*.85),lm);
    if(vL.z<-2.15)col=mix(col,vec3(1.,.05,.03)*(mix(.5,2.4,lamp)*(1.-vPk*.8)+(vSpd<1.5&&vPk<.5?2.6:0.)),lm);
    if(vL.y<.38&&vPart<.5)col*=.25;
  }
  gl_FragColor=vec4(finish(col,V,dist),1.);
}`});
const cars=new THREE.Mesh(carGeo,carMat);cars.frustumCulled=false;scene.add(cars);
/* headlight pools on the road after dark */
const poolGeo=new THREE.InstancedBufferGeometry();
poolGeo.setIndex([0,1,2,2,1,3]);
poolGeo.setAttribute('position',new THREE.Float32BufferAttribute([-2.4,.12,2.4, 2.4,.12,2.4, -3.4,.12,20, 3.4,.12,20],3));
poolGeo.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,0,0,1,1,1],2));
poolGeo.setAttribute('aI',carIA);poolGeo.setAttribute('aC',carCA);poolGeo.instanceCount=carC.length;
const poolMat=new THREE.ShaderMaterial({uniforms:mkU(),transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
vertexShader:COMMON+CARFN+`
varying vec2 vUv;varying float vD;
void main(){
  Car c=carAt();
  if(c.vis<.5||c.parked>.5||lamp<.3){gl_Position=vec4(2.,2.,2.,1.);return;}
  vec2 Rt=vec2(-c.F.y,c.F.x);vec2 xz=c.F*position.z-Rt*position.x;
  vec3 wp=c.c+vec3(xz.x,position.y,xz.y);vUv=uv;vD=length(wp-camPos);
  gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
}`,
fragmentShader:COMMON+`
varying vec2 vUv;varying float vD;
void main(){
  float a=(1.-vUv.y)*(1.-vUv.y)*smoothstep(0.,.25,vUv.x)*smoothstep(1.,.75,vUv.x)*smoothstep(0.,.06,vUv.y);
  gl_FragColor=vec4(vec3(1.,.9,.72)*a*.16*lamp*exp(-vD*fogK),1.);
}`});
const pools=new THREE.Mesh(poolGeo,poolMat);pools.frustumCulled=false;pools.renderOrder=2;scene.add(pools);

const T_WORLD=performance.now();   // the city is built by here
/* ---------- aircraft ---------- */
const hemiL=new THREE.HemisphereLight(0x8fa4d8,0x2a2622,.75);scene.add(hemiL);
const sunL=new THREE.DirectionalLight(0xffb070,1.9);scene.add(sunL);
const plane=new THREE.Group();
const skin=new THREE.MeshStandardMaterial({color:0xe6e9ee,metalness:.15,roughness:.42}),trim=skin.clone();   // trim: the same paint, darker, on the tails, wingtips and spine
/* the jet: a faceted delta with a bubble canopy, side intakes, twin tails and two burners. It fits the space of the simple
   plane it replaced (14.8 m across, 2.7 m high), which the stunt films measure their clearances by. Everything of one
   material is fused into one mesh, so it costs few draw calls, also for its two ghosts. */
{const flat=(c,m,r)=>new THREE.MeshStandardMaterial({color:c,metalness:m,roughness:r,side:THREE.DoubleSide});
 const dark=flat(0x161c28,.45,.35),glass=flat(0x2a5f86,.6,.1);glass.emissive.setHex(0x0a2030);skin.side=trim.side=THREE.DoubleSide;
 /* a hull from cross-sections: [z, half width, height above, depth below, centre height] */
 const RIB=[[1,0],[.62,.72],[.2,1],[-.2,1],[-.62,.72],[-1,0],[-.55,-.9],[.55,-.9]],K=RIB.length,tr=[];
 const hull=S=>{const v=[],ix=[];
  for(const [z,w,u,d,y] of S)for(const p of RIB)v.push(p[0]*w,y+p[1]*(p[1]>0?u:d),z);
  for(let a=0;a<S.length-1;a++)for(let k=0;k<K;k++){const b=(k+1)%K,o=a*K;ix.push(o+k,o+b,o+K+k,o+b,o+K+b,o+K+k);}
  const e=(S.length-1)*K;for(let k=1;k<K-1;k++)ix.push(e,e+k,e+k+1);
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setIndex(ix);return g;};
 const slab=(pts,t)=>{const h=new THREE.Shape();pts.forEach((p,i)=>i?h.lineTo(p[0],p[1]):h.moveTo(p[0],p[1]));return new THREE.ExtrudeGeometry(h,{depth:t,bevelEnabled:false});};
 const M=(x,y,z,rx,ry,rz)=>new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx||0,ry||0,rz||0,'ZYX')).setPosition(x,y,z);
 /* corners are not shared, so every facet gets its own normal. (The material's flatShading would do the same from screen
    derivatives, but turns facets black when the camera is very close.) */
 const fuse=(L,mat)=>{const v=[];for(const [g,m] of L){const q=(g.index?g.toNonIndexed():g.clone());if(m)q.applyMatrix4(m);const a=q.attributes.position.array;for(let i=0;i<a.length;i++)v.push(a[i]);}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.computeVertexNormals();plane.add(new THREE.Mesh(g,mat));};
 const FL=Math.PI/2,sk=[[hull([[-10,.05,.05,.05,-.1],[-8.4,.42,.32,.26,-.05],[-6,.82,.6,.48,0],[-3.4,1.15,.72,.62,0],[-.5,1.85,.75,.7,0],[3,1.95,.7,.66,0],[5.7,1.65,.48,.48,0]])]],dk=[];
 for(const q of [1,-1]){
  sk.push([slab([[q*1.1,-4.6],[q*2.1,-3],[q*7.4,2.7],[q*7.4,3.9],[q*4.6,3.6],[q*1.5,4.8]],.16),M(0,.12,0,FL)]);   // wing
  sk.push([slab([[q*1.2,4.3],[q*3.8,6],[q*3.8,6.9],[q*1.2,6.5]],.12),M(0,.05,0,FL)]);   // tailplane
  tr.push([slab([[q*5.5,.68],[q*7.45,2.68],[q*7.45,3.62],[q*5.5,3.45]],.2),M(0,.14,0,FL)]);   // wingtip
  tr.push([slab([[q*2.1,-3],[q*2.5,-2.54],[q*2.5,4.2],[q*2.1,4.35]],.2),M(0,.14,0,FL)]);   // stripe along the wing root
  tr.push([slab([[1.9,0],[4.2,2.35],[5.5,2.35],[5.6,0]],.13),M(q*1.2,.4,.1,0,-FL,-q*.34)]);   // fin, leaning out
  dk.push([slab([[q*1.9,4.35],[q*4.4,3.45],[q*7.2,3.75],[q*7.2,4.15],[q*4.4,4.05],[q*1.9,5.05]],.1),M(0,.1,0,FL)]);   // flaps
  dk.push([new THREE.BoxGeometry(.85,.72,3.4),M(q*1.42,-.22,-1.9)]);   // intakes
  dk.push([new THREE.CylinderGeometry(.6,.7,1.2,12,1,true),M(q*.8,0,6.1,FL)]);}   // nozzles
 tr.push([slab([[-.42,-.6],[.42,-.6],[.5,4.6],[-.5,4.6]],.1),M(0,.8,0,FL)]);   // spine
 fuse(sk,skin);fuse(tr,trim);fuse(dk,dark);
 fuse([[hull([[-6.9,.05,.04,.1,.45],[-5.8,.46,.42,.2,.48],[-4.3,.55,.6,.2,.52],[-2.4,.42,.42,.2,.56],[-.8,.06,.05,.1,.62]])]],glass);plane.children[plane.children.length-1].name='canopy';
 const burn=new THREE.Group();burn.name='burn';burn.position.z=6.6;
 for(const q of [1,-1]){const c=new THREE.Mesh(new THREE.ConeGeometry(.5,2.6,12,1,true),new THREE.MeshBasicMaterial({color:0xff5e14,transparent:true,opacity:.6,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
  c.rotation.x=FL;c.position.set(q*.8,0,1.1);burn.add(c);
  const k=new THREE.Mesh(new THREE.SphereGeometry(.44,10,8),new THREE.MeshBasicMaterial({color:0xffe2ad}));k.scale.z=.5;k.position.x=q*.8;burn.add(k);}
 plane.add(burn);
 for(const [q,c] of [[-1,0xff2020],[1,0x30ff60]]){const l=new THREE.Mesh(new THREE.SphereGeometry(.16,6,6),new THREE.MeshBasicMaterial({color:c}));l.position.set(q*7.4,.05,3.3);plane.add(l);}
}
plane.visible=false;scene.add(plane);
const burn=plane.getObjectByName('burn');
/* the pacer: a ghost of your own plane that races you during a Pacer Duel */
const pacerMat=new THREE.MeshBasicMaterial({color:0x35f0c4,transparent:true,opacity:.62,depthWrite:false});
const pacer=plane.clone();pacer.traverse(o=>{if(o.isMesh)o.material=pacerMat;});pacer.visible=false;scene.add(pacer);let pacerTag=null;
/* a friend's ghost: their recorded flight of the same daily route, with their name above it */
const rivalMat=new THREE.MeshBasicMaterial({color:0xffb347,transparent:true,opacity:.72,blending:THREE.AdditiveBlending,depthWrite:false});
const rival=plane.clone();rival.traverse(o=>{if(o.isMesh)o.material=rivalMat;});rival.visible=false;scene.add(rival);
function nameTag(on,col){const cv=document.createElement('canvas');cv.width=256;cv.height=64;
  const t=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv),transparent:true,depthTest:false,depthWrite:false}));t.scale.set(26,6.5,1);t.position.set(0,8,0);t.renderOrder=7;on.add(t);
  t.userData.say=n=>{const c=cv.getContext('2d');c.clearRect(0,0,256,64);c.font='700 38px "Barlow Condensed",Arial,sans-serif';c.textAlign='center';c.lineWidth=6;c.strokeStyle='rgba(11,14,23,.85)';c.strokeText(n,128,46);c.fillStyle=col;c.fillText(n,128,46);t.material.map.needsUpdate=true;};
  return t;}
pacerTag=nameTag(pacer,'#9fffe6');pacerTag.userData.say('Your copy');
const rivalTag=nameTag(rival,'#ffc97a'),setRivalName=rivalTag.userData.say;
/* Pilot 2: the same jet in the same paint, with a red light where the pilot would sit */
const pilot2=plane.clone();{const c=pilot2.getObjectByName('canopy');c.material=new THREE.MeshStandardMaterial({color:0x0a0b0f,metalness:.6,roughness:.25,side:THREE.DoubleSide});}
const pilot2Eye=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xff2a1c,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));pilot2Eye.scale.setScalar(5);pilot2Eye.position.set(0,1.5,-3.4);pilot2.add(pilot2Eye);
const pilot2Tag=nameTag(pilot2,'#ff8a7a'),pilot2Burn=pilot2.getObjectByName('burn');pilot2.visible=false;scene.add(pilot2);
/* a soft glow at each burner of the player's jet (after the ghosts were copied from it) */
for(const q of [1,-1]){const g=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xff8a3c,transparent:true,opacity:.5,blending:THREE.AdditiveBlending,depthWrite:false}));g.scale.set(4.6,4.6,1);g.position.set(q*.8,0,.7);burn.add(g);}

/* ---------- paints and wingtip trails: r opens at level (r-1)*5 ---------- */
const PAINTS={arctic:{n:'Arctic',r:1,c:0xd3d9e2,m:.72,ro:.24},ember:{n:'Ember',r:2,c:0xff6a3a,m:.2,ro:.38},midnight:{n:'Midnight',r:5,c:0x243152,m:.45,ro:.3},
  racing:{n:'Racing Red',r:7,c:0xd0242c,m:.3,ro:.3},gold:{n:'Gold Leaf',r:8,c:0xe0b04a,m:.6,ro:.28},chrome:{n:'Chrome',r:9,c:0xe8edf2,m:.55,ro:.12},metal:{n:'Bare Metal',story:true,c:0x9aa1aa,m:.62,ro:.3}};
const TRAILS={vapor:{n:'Vapour',r:1,c:[[.85,.9,1]]},aurora:{n:'Aurora',r:3,c:[[.3,1,.8],[.55,.35,1]]},neon:{n:'Neon',r:6,c:[[1,.25,.85],[.3,.6,1]]},
  gold:{n:'Gold Dust',r:8,c:[[1,.8,.3],[1,.45,.15]]},prism:{n:'Prism',r:10,rainbow:true}};
/* wingtip vapour: two camera-facing ribbons that thicken when you pull hard, burn or skim */
const TN=40,TIP=[new V3(-7.4,.05,3.7),new V3(7.4,.05,3.7)];
const trailMat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide});
const trails=TIP.map(()=>{const g=new THREE.BufferGeometry(),p=new Float32Array(TN*6),c=new Float32Array(TN*6),ix=[];
  for(let i=0;i<TN-1;i++){const a=i*2;ix.push(a,a+1,a+2,a+1,a+3,a+2);}
  g.setIndex(ix);g.setAttribute('position',new THREE.BufferAttribute(p,3));g.setAttribute('color',new THREE.BufferAttribute(c,3));
  const m=new THREE.Mesh(g,trailMat);m.frustumCulled=false;m.visible=false;scene.add(m);return {g,p,c,pts:new Float32Array(TN*3),m};});
let trAcc=0;const tv=new V3(),tcv=new V3(),tdv=new V3(),hcol=new THREE.Color(),TC=[0,0,0];
function trailCol(tr,u,T){
  if(tr.rainbow){hcol.setHSL((u*.8+T*.15)%1,1,.6);TC[0]=hcol.r;TC[1]=hcol.g;TC[2]=hcol.b;return TC;}
  const a=tr.c[0],b=tr.c[1]||a;TC[0]=a[0]+(b[0]-a[0])*u;TC[1]=a[1]+(b[1]-a[1])*u;TC[2]=a[2]+(b[2]-a[2])*u;return TC;}
function trailReset(){plane.updateMatrixWorld();trails.forEach((t,k)=>{tv.copy(TIP[k]).applyMatrix4(plane.matrixWorld);
  for(let i=0;i<TN;i++){t.pts[i*3]=tv.x;t.pts[i*3+1]=tv.y;t.pts[i*3+2]=tv.z;}});}
function trailFrame(dt,amt,T){
  plane.updateMatrixWorld();trAcc+=dt;const shift=trAcc>=1/36;if(shift)trAcc=0;
  const tr=TRAILS[META.trail]||TRAILS.vapor;
  trails.forEach((t,k)=>{const q=t.pts;
    if(shift)q.copyWithin(3,0,(TN-1)*3);
    tv.copy(TIP[k]).applyMatrix4(plane.matrixWorld);q[0]=tv.x;q[1]=tv.y;q[2]=tv.z;
    for(let i=0;i<TN;i++){const j=Math.min(TN-2,i),o=i*3;
      tdv.set(q[j*3]-q[j*3+3],q[j*3+1]-q[j*3+4],q[j*3+2]-q[j*3+5]);
      tcv.set(camera.position.x-q[o],camera.position.y-q[o+1],camera.position.z-q[o+2]);
      const cd=tcv.length(),fd=Math.min(1,Math.max(0,(cd-8)/30));tdv.cross(tcv);const l=tdv.length()||1,f=1-i/(TN-1),w=(.05+.22*amt)*(.35+.65*f)/l;tdv.multiplyScalar(w);
      t.p[i*6]=q[o]+tdv.x;t.p[i*6+1]=q[o+1]+tdv.y;t.p[i*6+2]=q[o+2]+tdv.z;
      t.p[i*6+3]=q[o]-tdv.x;t.p[i*6+4]=q[o+1]-tdv.y;t.p[i*6+5]=q[o+2]-tdv.z;
      const col=trailCol(tr,i/(TN-1),T),b=f*f*amt*fd*fd;
      t.c[i*6]=t.c[i*6+3]=col[0]*b;t.c[i*6+1]=t.c[i*6+4]=col[1]*b;t.c[i*6+2]=t.c[i*6+5]=col[2]*b;}
    t.g.attributes.position.needsUpdate=true;t.g.attributes.color.needsUpdate=true;t.m.visible=amt>.01;});
}
function trailsOff(){trails.forEach(t=>{t.m.visible=false;});}
function applyPaint(){const p=PAINTS[META.paint]||PAINTS.arctic;skin.color.setHex(p.c);skin.metalness=trim.metalness=p.m;skin.roughness=trim.roughness=p.ro;trim.color.setHex(p.c).multiplyScalar(.3);}

/* ---------- sectors: the run never ends, the light and weather keep moving ---------- */
const GPS=8;   // gates per sector
const ENVS=[
 {name:'Clear Morning',sun:[-.62,.42,-.60],sunCol:[3.7,2.75,1.75],amb:[.125,.18,.30],hor:[.80,.70,.60],mid:[.24,.46,.80],zen:[.035,.13,.42],night:0,lamp:0,fogK:.00011,cloud:.56,shadowK:1,wet:0,stars:0,discX:.99988,discI:40,rain:0,dens:1,hemi:1,sunLI:2.2},
 {name:'Golden Hour',sun:[-.45,.25,-.86],sunCol:[3.2,1.92,1.06],amb:[.15,.185,.26],hor:[.9,.54,.31],mid:[.45,.47,.63],zen:[.10,.19,.42],night:.14,lamp:.45,fogK:.00017,cloud:.48,shadowK:1,wet:0,stars:0,discX:.99988,discI:40,rain:0,dens:1,hemi:.75,sunLI:1.9},
 {name:'Neon Night',sun:[.40,.52,-.76],sunCol:[.11,.14,.2],amb:[.035,.045,.08],hor:[.10,.075,.07],mid:[.025,.03,.06],zen:[.006,.008,.02],night:1,lamp:1,fogK:.0002,cloud:.62,shadowK:.6,wet:0,stars:1,discX:.9996,discI:2.4,rain:0,dens:.75,hemi:.22,sunLI:.5},
 {name:'Thunder',sun:[-.3,.6,-.74],sunCol:[.15,.17,.21],amb:[.075,.088,.12],hor:[.15,.16,.19],mid:[.08,.09,.115],zen:[.04,.045,.06],night:.7,lamp:.9,fogK:.00038,cloud:.12,shadowK:0,wet:1,stars:0,discX:.9999,discI:0,rain:1,dens:1,hemi:.4,sunLI:.5},
 {name:'First Light',sun:[.72,.17,.45],sunCol:[3.0,1.7,1.55],amb:[.16,.17,.26],hor:[.95,.56,.52],mid:[.50,.45,.68],zen:[.12,.20,.45],night:.22,lamp:.35,fogK:.00023,cloud:.5,shadowK:1,wet:.35,stars:.15,discX:.99988,discI:40,rain:0,dens:.9,hemi:.7,sunLI:1.8}
];
const EV=['sun','sunCol','amb','hor','mid','zen'],EF=['night','lamp','fogK','cloud','shadowK','wet','stars','discX','discI','rain','dens','hemi','sunLI'];
/* from level 11 to 36 it gets darker: every level has a later sky than the one before. A level's sky is kept, so its mirror image is made once */
const GLOW=Object.assign({},ENVS[2],{sun:[-.45,.05,-.86],sunCol:[.16,.12,.17],amb:[.048,.050,.095],hor:[.33,.135,.115],mid:[.080,.058,.125],zen:[.012,.018,.052],stars:.7,discI:0,cloud:.5}),
 PITCH={sunCol:[.075,.10,.15],amb:[.026,.034,.060],hor:[.058,.052,.066],mid:[.017,.020,.040],zen:[.004,.005,.013],stars:.35,cloud:.34,fogK:.00027};
/* the storm: grey first, then as black as it gets, and then a thin line of light under the clouds */
const GALE=Object.assign({},ENVS[3],{sunCol:[.12,.15,.20],amb:[.054,.066,.094],hor:[.120,.142,.160],mid:[.060,.074,.090],zen:[.022,.028,.038],night:.85,lamp:.8,fogK:.00135}),
 EYE=Object.assign({},ENVS[3],{sunCol:[.10,.12,.18],amb:[.038,.046,.072],hor:[.076,.090,.108],mid:[.034,.042,.056],zen:[.011,.014,.021],night:1,lamp:.6,fogK:.00165,cloud:.16}),
 RIFT={sun:[.72,.055,.45],sunCol:[1.15,.60,.36],amb:[.066,.066,.100],hor:[.62,.34,.23],mid:[.070,.074,.112],zen:[.020,.024,.044],night:.8,lamp:.6,fogK:.00075,cloud:.5,sunLI:1.0,hemi:.5};
const DUSK={sun:[-.45,.085,-.86],sunCol:[2.9,1.12,.46],amb:[.115,.115,.195],hor:[1.0,.40,.17],mid:[.36,.25,.42],zen:[.045,.075,.23],night:.5,lamp:.95,fogK:.00022,cloud:.44},LVSKY={};
/* the morning after it: a low red sun and wet streets first, and then the widest sky of them all */
const ROSY=Object.assign({},ENVS[4],{sun:[.72,.085,.45],sunCol:[2.7,1.22,.88],amb:[.125,.125,.205],hor:[1.02,.50,.42],mid:[.38,.33,.55],zen:[.070,.115,.32],night:.36,lamp:.6,wet:.8,stars:.2,fogK:.0003}),
 WIDE={sun:[.66,.34,.44],sunCol:[3.9,2.85,1.9],amb:[.16,.20,.295],hor:[.99,.80,.64],mid:[.35,.54,.86],zen:[.055,.17,.47],night:0,lamp:0,wet:0,stars:0,fogK:.00012,cloud:.58,hemi:1,sunLI:2.2,dens:1};
function lvSky(n){
  const g=Math.floor((n-1)/10);if(n===50)return LASTSKY;if(g<1||g>4)return ENVS[g];if(LVSKY[n])return LVSKY[n];
  /* from 21 on: what is left of the evening, then night, then a night with fewer and fewer stars */
  const [a,b,u]=g===4?n<45?[ROSY,ENVS[4],(n-41)/4]:[ENVS[4],WIDE,(n-45)/4]:g===3?n<37?[GALE,EYE,(n-31)/5]:[EYE,RIFT,(n-36)/4]:g===1?[ENVS[1],DUSK,(n-11)/9]:n<24?[GLOW,ENVS[2],(n-21)/3]:[ENVS[2],PITCH,(n-24)/6],o=LVSKY[n]=Object.assign({},a);
  for(const k in b)if(typeof b[k]!=='string')o[k]=Array.isArray(b[k])?a[k].map((v,i)=>v+(b[k][i]-v)*u):a[k]+(b[k]-a[k])*u;const F=LEVELS[n-1]&&LEVELS[n-1].fog;if(F){o.fogK=F;o.hor=o.hor.map((v,i)=>v*.25+[.120,.140,.152][i]);o.mid=o.mid.map((v,i)=>v+(o.hor[i]-v)*.6);o.zen=o.zen.map((v,i)=>v+(o.hor[i]-v)*.25);}return o;}
let envC=null,envT=ENVS[0],RAIN=0;
/* the sky of a sector: a story chapter starts under its own and goes on from there */
const skyOf=sec=>ENVS[(sec+(FILM?FILM.look:S.look||0))%ENVS.length];
function envGo(e,snap){dbgTag('sector change');envT=e;if(snap||!envC){envC={};for(const k of EV)envC[k]=e[k].slice();for(const k of EF)envC[k]=e[k];if(MIR.mats.length&&MIR.now!==e)mirrorSet(e);}envApply();}
function envApply(){
  const e=envC;U.sunDir.value.fromArray(e.sun).normalize();U.sunCol.value.fromArray(e.sunCol);U.ambCol.value.fromArray(e.amb);
  U.skyHor.value.fromArray(e.hor);U.skyMid.value.fromArray(e.mid);U.skyZen.value.fromArray(e.zen);
  U.night.value=e.night;U.lamp.value=e.lamp;U.fogK.value=e.fogK;U.cloud.value=e.cloud;U.shadowK.value=e.shadowK<.03?0:e.shadowK;U.wet.value=e.wet<.02?0:e.wet;U.stars.value=e.stars<.02?0:e.stars;
  U.disc.value.set(e.discX,e.discI);U.density.value=e.dens;RAIN=e.rain<.05?0:e.rain;
  hemiL.intensity=e.hemi*.55;const m=Math.max(e.sunCol[0],e.sunCol[1],e.sunCol[2],.001);sunL.color.setRGB(e.sunCol[0]/m,e.sunCol[1]/m,e.sunCol[2]/m);sunL.intensity=e.sunLI;sunL.position.copy(U.sunDir.value);
}
/* the jets mirror the sky they fly under. One small picture of the sky for each sector, made while the game loads, so a
   change of sector costs nothing in flight: the reflection dims, the picture changes, and it comes back. */
const mirMat=new THREE.ShaderMaterial({uniforms:mkU(),side:THREE.BackSide,depthWrite:false,
vertexShader:`varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
fragmentShader:COMMON+`varying vec3 vDir;void main(){vec3 d=normalize(vDir);vec3 c=skyBase(vec3(d.x,abs(d.y),d.z));
  float a=atan(d.z,d.x),h=.10+.22*vnoise(vec2(a*9.,3.));
  vec3 city=(ambCol*.7+sunCol*.05)*(.5+.9*vnoise(vec2(a*30.,d.y*14.)));
  c=mix(city*mix(1.,.55,smoothstep(0.,-.8,d.y)),c,smoothstep(h-.03,h+.03,d.y));
  c=mix(vec3(dot(c,vec3(.299,.587,.114))),c,.4);   // silver, not blue
  c+=sunHue()*dot(sunCol,vec3(.3333))*pow(max(dot(d,sunDir),0.),90.)*2.6;
  gl_FragColor=linearToOutputTexel(vec4(c,1.));}`});
const MIR={sc:new THREE.Scene(),gen:new THREE.PMREMGenerator(renderer),of:new Map(),mats:[],now:null,k:1};
MIR.sc.add(new THREE.Mesh(new THREE.SphereGeometry(50,32,16),mirMat));
function mirrorOf(e){
  let t=MIR.of.get(e);if(t)return t;const was=envC;envC={};for(const k of EV)envC[k]=e[k];for(const k of EF)envC[k]=e[k];envApply();
  t=MIR.gen.fromScene(MIR.sc,0,.1,100).texture;MIR.of.set(e,t);envC=was;if(was)envApply();return t;}
function mirrorSet(e){MIR.now=e;const t=mirrorOf(e);for(const m of MIR.mats)m.envMap=t;}
function mirrorInit(){
  const all=new Set([p1Glass]);scene.traverse(o=>{if(o.isMesh)(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{if(m.isMeshStandardMaterial)all.add(m);});});
  MIR.mats=[...all];ENVS.forEach(mirrorOf);mirrorSet(ENVS[0]);for(const m of MIR.mats){m.envMapIntensity=1.1;m.needsUpdate=true;}}
function mirrorStep(dt){
  const off=MIR.now!==envT;if(!off&&MIR.k===1)return;MIR.k=Math.max(0,Math.min(1,MIR.k+(off?-dt:dt)/1.5));
  if(off&&!MIR.k)mirrorSet(envT);for(const m of MIR.mats)m.envMapIntensity=1.1*(.25+.75*MIR.k);}
function envStep(dt){
  mirrorStep(dt);
  const k=1-Math.exp(-dt*.45),e=envC,t=envT;let ch=false;
  for(const n of EV)for(let i=0;i<3;i++){const d=t[n][i]-e[n][i];if(Math.abs(d)>1e-5){e[n][i]+=d*k;ch=true;}}
  for(const n of EF){const d=t[n]-e[n];if(Math.abs(d)>1e-6){e[n]+=d*k;ch=true;}}
  if(ch)envApply();
}

/* ---------- what you keep between flights ---------- */
function load(k,d){try{const v=JSON.parse(localStorage.getItem(k)||'null');if(v&&typeof v==='object')Object.assign(d,v);}catch(_){}return d;}
function store(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(_){}}
const PROG=load('cog-run',{best:0,sector:0,gates:0});
PROG.best=PROG.best|0;PROG.sector=Math.max(0,Math.min(ENVS.length-1,PROG.sector|0));PROG.gates=PROG.gates|0;
function saveProg(){store('cog-run',PROG);}
/* xp: from before the game had levels. It still opens the paints and trails it had opened by then */
const META=load('cog-meta',{xp:150,paint:'arctic',trail:'vapor',runs:0,seen:[]});
if(!Array.isArray(META.seen))META.seen=[];META.xp=Math.max(0,+META.xp||0);
const rankXP=n=>n<=1?0:Math.round(600*Math.pow(n-1,1.6));
function rankOf(xp){let n=1;while(n<99&&xp>=rankXP(n+1))n++;return n;}

/* upgrades you draft after a run's fourth gate and between sectors; each stacks to level 3 and lasts for the run */
const PERKS={
 magnet:{n:'Magnet',r:1,d:l=>'Sparks, orbs and caches drift to you from '+(14+14*l)+' m away.'},
 wide:{n:'Wide Gates',r:1,d:l=>'Gates catch you '+(20*l)+'% wider. The Perfect window grows by '+(2*l)+' m.'},
 razor:{n:'Razor Edge',r:1,d:l=>'Close shaves and wall skimming pay '+(60*l)+'% more. Shaves count from further out.'},
 burner:{n:'Afterburner',r:1,d:l=>'Boost lasts '+(35*l)+'% longer and refills '+(50*l)+'% faster.'},
 fever:{n:'Fever Pitch',r:1,d:l=>'Fever fills '+(40*l)+'% faster and lasts '+(4*l)+' s longer.'},
 reflex:{n:'Reflex',r:1,d:l=>HELP?'Auto slow-motion before an impact costs '+(30*l)+'% less focus, and focus refills faster.':'Time slows by itself just before an impact'+(l>1?', costing '+(30*l)+'% less focus.':'. Uses the focus meter.')},
 second:{n:'Second Chance',r:1,d:l=>'Crashes cost '+(1.5*l)+' s less, and the rewind reaches further back.'},
 golden:{n:'Golden Eye',r:2,d:l=>'Gold rings appear on '+(25*l)+'% more legs and pay '+(50*l)+'% more.'},
 lucky:{n:'Lucky Charm',r:3,d:l=>'More loot caches, and each one rolls a tier higher '+(25*l)+'% of the time.'},
 keeper:{n:'Combo Keeper',r:4,d:l=>'Your multiplier decays '+(35*l)+'% slower and can climb to ×'+(8+2*l)+'.'},
 dare:{n:'Daredevil',r:5,d:l=>'Everything scores ×'+(1+.4*l).toFixed(1)+'. Crashes cost '+(3*l)+' s more.'},
 chrono:{n:'Chrono',r:6,d:l=>'Every gate gives '+(1.5*l).toFixed(1)+' s extra.'},
 slip:{n:'Slipstream',r:7,d:l=>'Skimming close to walls winds the clock back, up to '+(.4*l).toFixed(1)+' s per second.'},
 /* lv: only in the levels, from this one on */
 lens:{n:'Clear Eye',r:22,lv:true},start:{n:'Early Start',r:24,lv:true},fuel:{n:'Big Tank',r:26,lv:true},spare:{n:'Spare Wing',r:28,lv:true},string:{n:'String of Lights',r:30,lv:true}
};
const ROMAN=['','I','II','III'];
/* rush events: the peak of every sector, from its fifth gate to its last */
const EVENTS={
 gold:{n:'Golden Rush',d:'Every gate turns gold. Score ×2 and a gold ring on every leg.'},
 over:{n:'Overdrive',d:'Speed +30%. Gates give 30% more time.'},
 rotor:{n:'Rotor Alley',d:'Helicopters swarm the route. Shave past them for double points.'},
 low:{n:'Low Pass',d:'The gates drop into the streets. Skimming pays ×3.'},
 storm:{n:'Cache Storm',d:'Loot caches on every leg, and every one is rare or better.'},
 duel:{n:'Pacer Duel',d:'A ghost races you to every gate. Beat it for +2 s and a bonus.'},
 crunch:{n:'Chrono Crunch',d:'The clock runs 60% faster. Gates give 60% more time. Score ×1.5.'}
};
const EVK=Object.keys(EVENTS);
/* loot: the reel lands on one of these */
const TIER=[{n:'Common',c:'#cfd6e6'},{n:'Rare',c:'#4fc3ff'},{n:'Epic',c:'#c77dff'},{n:'Legendary',c:'#ffc94a'}];
const LOOT=[[{id:'time',n:'+5 seconds'},{id:'pts',n:'Score pack'},{id:'fill',n:'Full tanks'}],
 [{id:'magnet',n:'Magnet · 15 s'},{id:'x2',n:'Double score · 15 s'},{id:'time2',n:'+9 seconds'}],
 [{id:'fever',n:'Instant fever'},{id:'shield',n:'Crash shield'},{id:'mult',n:'Multiplier +3'}],
 [{id:'jackpot',n:'Jackpot'}]];
const LOOTN=LOOT.flat().map(x=>x.n),lootLv=x=>!['pts','x2','mult'].includes(x.id);   // points mean nothing in a level

/* ---------- gates, route and pickups ---------- */
const RC=0x5fffd7,GC=0xffc94a;
const ringGeo=new THREE.TorusGeometry(24,1.5,10,56);
const ringM=[1,.35].map(o=>{const m=new THREE.Mesh(ringGeo,new THREE.MeshBasicMaterial({color:RC,transparent:true,opacity:o}));m.visible=false;scene.add(m);return m;});
/* a ghost of the next gate and its beam show through buildings, so it is never lost */
const ghost=new THREE.Mesh(ringGeo,new THREE.MeshBasicMaterial({color:RC,transparent:true,opacity:.2,depthTest:false,depthWrite:false}));ghost.renderOrder=6;ghost.visible=false;scene.add(ghost);
/* the Perfect zone: a thin inner ring that lights up while your line will cross inside it */
const perfRing=new THREE.Mesh(new THREE.TorusGeometry(1,.075,6,48),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.3,blending:THREE.AdditiveBlending,depthWrite:false}));perfRing.visible=false;scene.add(perfRing);
function perfRadius(){return 7+2*lv('wide')+(S.lv?2*lv('lens'):0)+(ASSIST?2:0);}
const beam=new THREE.Mesh(new THREE.CylinderGeometry(3.5,3.5,1800,10,1,true),new THREE.MeshBasicMaterial({color:RC,transparent:true,opacity:.14,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
const beamX=new THREE.Mesh(beam.geometry,new THREE.MeshBasicMaterial({color:RC,transparent:true,opacity:.05,blending:THREE.AdditiveBlending,depthWrite:false,depthTest:false,side:THREE.DoubleSide}));beamX.renderOrder=6;
beam.visible=beamX.visible=false;scene.add(beam);scene.add(beamX);
/* the burst a gate leaves behind when you pass it */
const ringFx=new THREE.Mesh(ringGeo,new THREE.MeshBasicMaterial({color:RC,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));ringFx.visible=false;scene.add(ringFx);let fxT=0;
function ringBurst(src,col){ringFx.position.copy(src.position);ringFx.rotation.copy(src.rotation);ringFx.userData.s0=src.scale.x;ringFx.material.color.setHex(col);fxT=1;ringFx.visible=true;}
function ringFxFrame(rdt){if(fxT<=0)return;fxT-=rdt/.55;const k=1-Math.max(0,fxT);ringFx.scale.setScalar(ringFx.userData.s0*(1+k*1.3));ringFx.material.opacity=Math.max(0,fxT)*.9;if(fxT<=0)ringFx.visible=false;}
/* gold rings: an optional, tighter line off the main route, worth a loot roll */
const goldR=new THREE.Mesh(ringGeo,new THREE.MeshBasicMaterial({color:GC,transparent:true,opacity:.95}));goldR.scale.setScalar(.55);goldR.visible=false;scene.add(goldR);
{const h=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:GC,transparent:true,opacity:.45,blending:THREE.AdditiveBlending,depthWrite:false}));h.scale.setScalar(64);goldR.add(h);}
/* arrows over the street where the route turns: they hang in line with the jet's street and point into the next one */
const chev=new THREE.Group();
{const sh=new THREE.Shape();[[-6,9],[1,0],[-6,-9],[-1,-9],[6,0],[-1,9]].forEach((p,i)=>i?sh.lineTo(p[0],p[1]):sh.moveTo(p[0],p[1]));const g=new THREE.ShapeGeometry(sh);
 for(let i=0;i<3;i++){const m=new THREE.Mesh(g,new THREE.MeshBasicMaterial({color:0xffd34d,transparent:true,opacity:1,side:THREE.DoubleSide,depthWrite:false}));m.position.x=(i-1)*13;chev.add(m);}}
chev.visible=false;scene.add(chev);
let course=[],route=[],routeLen=0;
const nv=new V3(),nv2=new V3(),gN=new V3(0,0,1);
function nodePos(n,v){return v.set(n.k*CELL-HALF,n.y,n.l*CELL-HALF);}
/* the first gates of a run lie straight ahead, so a new player learns gates and Perfects before the first corner */
const STRAIGHT=3;
/* a street for the opening: straight for those gates, with a skyline to fly into */
function startNode(){
  let best=START,bs=-1e9;const far=STRAIGHT*5;
  for(let t=0;t<24;t++){
    const ax=RNG.course()<.5?0:1,sg=RNG.course()<.5?-1:1,c=3+Math.floor(RNG.course()*(N-5)),a=3+Math.floor(RNG.course()*(N-5-far)),b=sg>0?a:a+far;
    const at=i=>ax?[c,b+sg*i]:[b+sg*i,c];let d=0;for(let i=0;i<=far;i+=3){const q=at(i);d+=densAt(q[0]*CELL-HALF,q[1]*CELL-HALF);}
    const s=d/6+RNG.course()*.35;if(s>bs){bs=s;const q=at(0);best={k:q[0],l:q[1],y:START.y,ax,sg};}}
  return Object.assign({},best);
}
function genNode(p,idx){
  const Q=S.lv,gn=Q?Q.g:GPS,ahead=S.rules>=2&&idx<STRAIGHT;
  const sec=Q?0:Math.floor(idx/GPS),gi=Q?idx:idx%GPS,mMin=4,mMax=Q?Q.far:Math.min(9,5+Math.floor(idx/5));
  const ev=Q?Q.ev:(gi>=4&&sec===S.sector)?S.evNext||S.ev:null;
  const yLo=Q?Q.y[0]:Math.max(30,74-sec*8)+(S.daily?0:Math.max(0,-S.skill)*45),yHi=Q?Q.y[1]:Math.max(140,230-sec*12);
  let best=null,bs=-1e9;
  if(ahead){const m=4+Math.floor(RNG.course()*2),dk=p.ax===0?p.sg*m:0,dl=p.ax===1?p.sg*m:0;best={k:p.k+dk,l:p.l+dl,dk,dl};}
  else for(let t=0;t<40;t++){
    const dk=Math.round((RNG.course()-.5)*2*mMax),dl=Math.round((RNG.course()-.5)*2*mMax),m=Math.abs(dk)+Math.abs(dl);
    if(m<mMin||m>mMax)continue;
    const k=p.k+dk,l=p.l+dl;if(k<3||l<3||k>N-3||l>N-3)continue;
    /* a straight reversal of the direction we arrived from would need a hairpin */
    if(p.ax===0&&dl===0&&Math.sign(dk)===-p.sg)continue;
    if(p.ax===1&&dk===0&&Math.sign(dl)===-p.sg)continue;
    /* prefer a next gate you can reach by carrying straight on through this one: the corner comes later, not at the gate */
    const straight=(p.ax===0&&dk!==0&&Math.sign(dk)===p.sg)||(p.ax===1&&dl!==0&&Math.sign(dl)===p.sg);
    const s=densAt(k*CELL-HALF,l*CELL-HALF)*1.3+RNG.course()+(straight?1.6:0);
    if(s>bs){bs=s;best={k,l,dk,dl};}
  }
  if(!best)best={k:Math.max(3,Math.min(N-3,p.k+(p.k<N/2?5:-5))),l:p.l,dk:p.k<N/2?5:-5,dl:0};
  /* L-shaped street route: which leg first? never one that doubles straight back */
  let xFirst=RNG.course()<.5;
  if(best.dk===0)xFirst=false;else if(best.dl===0)xFirst=true;
  else{if(p.ax===0&&Math.sign(best.dk)===-p.sg)xFirst=false;if(p.ax===1&&Math.sign(best.dl)===-p.sg)xFirst=true;
    if(p.ax===0&&Math.sign(best.dk)===p.sg)xFirst=true;if(p.ax===1&&Math.sign(best.dl)===p.sg)xFirst=false;}
  const last=xFirst?(best.dl!==0?1:0):(best.dk!==0?0:1);
  /* the director: a sector starts above the roofs and each gate sits a little lower,
     down into the canyons; the sector gate itself climbs back out into open sky */
  let y;
  if(gi===gn-1)y=Math.max(yHi,200)+RNG.course()*50;
  else{const f=Math.min(1,Math.pow(gi/(gn-2),.85));y=yHi+(yLo-yHi)*f+(RNG.course()-.5)*(yHi-yLo)*.4;}
  if(ev==='low'&&gi<gn-1)y=24+RNG.course()*16;
  y=Math.max(24,Math.min(330,y));
  return {k:best.k,l:best.l,y,xFirst,ax:last,sg:Math.sign(last===0?best.dk:best.dl)};
}
/* the route of a level is made at its start, in lvRoute */
const nextNode=(p,idx)=>S.lv?S.nodes[idx]||(S.nodes[idx]=genNode(S.nodes[idx-1],idx)):genNode(p,idx);
function legPts(a,b){
  const A=nodePos(a,new V3()),B=nodePos(b,new V3()),p=[A];
  if(Math.abs(a.k-b.k)>.5&&Math.abs(a.l-b.l)>.5)p.push(b.xFirst?new V3(B.x,0,A.z):new V3(A.x,0,B.z));
  p.push(B);return p;
}
function legLen(p){let n=0;for(let i=1;i<p.length;i++)n+=Math.hypot(p[i].x-p[i-1].x,p[i].z-p[i-1].z);return n;}
/* wayO: how much higher or lower the diamond has to lead you, so that it never flies through a skybridge */
let wayO=null;
function buildRoute(a,b){route=legPts(a,b);routeLen=legLen(route);wayO=clearWay(d=>routeAt(d),routeLen);}
function wayY(d){const k=Math.min(wayO.length-1,d/20),j=Math.floor(k);return (wayO[j]+(wayO[Math.min(wayO.length-1,j+1)]-wayO[j])*(k-j))*Math.min(1,Math.max(0,(routeLen-d)/60));}
const rp=new V3(),rt=new V3();
function routeAt(s,q=route,len=routeLen){   // point and travel direction at distance s along the route
  let acc=0;
  for(let i=1;i<q.length;i++){const a=q[i-1],b=q[i],L=Math.hypot(b.x-a.x,b.z-a.z);
    if(s<=acc+L||i===q.length-1){const f=Math.max(0,Math.min(1,(s-acc)/L));rp.set(a.x+(b.x-a.x)*f,0,a.z+(b.z-a.z)*f);rt.set(b.x-a.x,0,b.z-a.z).normalize();break;}
    acc+=L;}
  const u=Math.max(0,Math.min(1,s/len)),e=u*u*(3-2*u);rp.y=q[0].y+(q[q.length-1].y-q[0].y)*e;
  return rp;
}
/* the way ahead: how far along this leg the jet is, the corner still to come (if any), and the point the marker shows.
   That point slides along the streets GLEAD metres ahead of the jet and comes to rest on the gate; a straight line to
   the gate would run through a building on more than half of all legs. */
const GLEAD=150,GD={s:0,left:0,corner:0,turn:0,p:new V3(),set:false};
function guide(rdt){
  let acc=0,bd=1e18,s=0;
  for(let i=1;i<route.length;i++){const a=route[i-1],b=route[i],dx=b.x-a.x,dz=b.z-a.z,L=Math.hypot(dx,dz)||1;
    const f=Math.max(0,Math.min(1,((pos.x-a.x)*dx+(pos.z-a.z)*dz)/(L*L))),ex=a.x+dx*f-pos.x,ez=a.z+dz*f-pos.z,d=ex*ex+ez*ez;
    if(d<bd){bd=d;s=acc+f*L;}acc+=L;}
  GD.s=s;GD.left=routeLen-s;GD.corner=0;GD.turn=0;
  if(route.length===3){const a=route[0],c=route[1],b=route[2],L1=Math.abs(c.x-a.x)+Math.abs(c.z-a.z);
    if(s<L1-20){GD.corner=L1-s;GD.turn=(c.x-a.x)*(b.z-c.z)-(c.z-a.z)*(b.x-c.x)>0?1:-1;}}   // 1 turns right, -1 left
  /* the opening dive lines up on the gate itself */
  if(S.introFly)tmp.copy(ringM[0].position);else{const d=Math.min(routeLen,s+GLEAD);tmp.copy(routeAt(d));tmp.y+=wayY(d);}
  if(!GD.set||GD.p.distanceTo(tmp)>400){GD.p.copy(tmp);GD.set=true;}else GD.p.lerp(tmp,1-Math.exp(-rdt*9));
}
/* hang the arrows for this leg's corner, just past the crossing if there is room, else over it */
function layoutArrows(){
  GD.set=false;chev.visible=false;chev.userData.on=route.length===3;if(!chev.userData.on)return;
  const a=route[0],c=route[1],b=route[2],L1=Math.abs(c.x-a.x)+Math.abs(c.z-a.z),ux=(c.x-a.x)/L1,uz=(c.z-a.z)/L1,y=Math.max(26,routeAt(L1).y);
  let o=44;for(const e of [-20,0,20])if(boxDist(c.x+ux*o-uz*e,y,c.z+uz*o+ux*e)<3){o=0;break;}
  chev.position.set(c.x+ux*o,y,c.z+uz*o);chev.rotation.y=Math.atan2(-ux,-uz);chev.scale.x=(c.x-a.x)*(b.z-c.z)-(c.z-a.z)*(b.x-c.x)>0?1:-1;
}
function arrowsFrame(T){
  chev.visible=!!chev.userData.on&&GD.corner>0;if(!chev.visible)return;
  /* they fade in from afar, light up one after the other towards the turn, and clear out of the way close up */
  const d=chev.position.distanceTo(camera.position),fade=Math.max(0,Math.min(1,(d-70)/90))*Math.max(0,Math.min(1,(1500-d)/500));
  chev.children.forEach((m,i)=>{m.material.opacity=fade*(reduce?.9:.5+.5*Math.pow(.5+.5*Math.cos(T*6-i*1.3),2));});
}
function boxDist(x,y,z){
  let best=1e9;const ci=Math.floor((x+HALF)/CELL),cj=Math.floor((z+HALF)/CELL);
  for(let j=cj-1;j<=cj+1;j++)for(let i=ci-1;i<=ci+1;i++){
    if(i<0||j<0||i>=N||j>=N)continue;const list=grid[j*N+i];
    for(let k=0;k<list.length;k++){const b=list[k];
      const dx=Math.max(b[0]-x,0,x-b[1]),dz=Math.max(b[2]-z,0,z-b[3]),dy=Math.max(b[4]-y,0,y-b[5]);
      const d2=dx*dx+dy*dy+dz*dz;if(d2<best*best)best=Math.sqrt(d2);}
  }
  return best;
}
const dField=(x,y,z)=>Math.min(y,boxDist(x,y,z));
/* sparks: the trail to the next gate, and the steady drip of reward */
const SPK=96,spPos=new Float32Array(SPK*3),spCol=new Float32Array(SPK*3),spOn=new Uint8Array(SPK);let spN=0;
const spGeo=new THREE.BufferGeometry();spGeo.setAttribute('position',new THREE.BufferAttribute(spPos,3));spGeo.setAttribute('color',new THREE.BufferAttribute(spCol,3));
const spMat=new THREE.PointsMaterial({map:dotTex,size:6,sizeAttenuation:true,vertexColors:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false});
const sparks=new THREE.Points(spGeo,spMat);sparks.frustumCulled=false;sparks.visible=false;scene.add(sparks);
/* specials: bigger orbs worth a detour */
const ORB={time:[.55,.85,1,'+3 s'],boost:[1,.5,.2,'Afterburner'],focus:[.5,.7,1,'Focus'],gold:[1,.82,.25,'Fever!']};
const orbs=[0,1,2].map(()=>{const m=new THREE.Mesh(new THREE.OctahedronGeometry(5,0),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.95}));
  const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffffff,transparent:true,opacity:.6,blending:THREE.AdditiveBlending,depthWrite:false}));halo.scale.setScalar(20);m.add(halo);
  m.visible=false;m.userData={type:'time',halo};scene.add(m);return m;});
/* loot caches: you never know what is inside until the reel stops */
const cacheGeo=new THREE.BoxGeometry(7,7,7);
const caches=[0,1,2].map(()=>{const m=new THREE.Mesh(cacheGeo,new THREE.MeshBasicMaterial({color:0x9b5cff,transparent:true,opacity:.92}));
  m.add(new THREE.LineSegments(new THREE.EdgesGeometry(cacheGeo),new THREE.LineBasicMaterial({color:0xf0e0ff})));
  const halo=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xc77dff,transparent:true,opacity:.7,blending:THREE.AdditiveBlending,depthWrite:false}));halo.scale.setScalar(34);m.add(halo);
  m.visible=false;scene.add(m);return m;});
/* helicopters hover on the route from the second sector on, and swarm it in Rotor Alley */
const helis=[0,1,2].map(()=>{const g=new THREE.Group(),mb=new THREE.MeshStandardMaterial({color:0x26303f,metalness:.3,roughness:.5});
  const body=new THREE.Mesh(new THREE.SphereGeometry(1,12,8),mb);body.scale.set(2.3,2,4);g.add(body);
  const tail=new THREE.Mesh(new THREE.BoxGeometry(.5,.5,6),mb);tail.position.set(0,.6,6);g.add(tail);
  const fin=new THREE.Mesh(new THREE.BoxGeometry(.2,2.4,1.2),mb);fin.position.set(0,1.6,8.6);g.add(fin);
  const sk=new THREE.Mesh(new THREE.BoxGeometry(3.6,.15,5),mb);sk.position.y=-2.6;g.add(sk);
  const rot=new THREE.Group();rot.position.y=2.4;const bm=new THREE.MeshBasicMaterial({color:0x101216,transparent:true,opacity:.7});
  rot.add(new THREE.Mesh(new THREE.BoxGeometry(15,.08,.6),bm));const b2=new THREE.Mesh(new THREE.BoxGeometry(15,.08,.6),bm);b2.rotation.y=Math.PI/2;rot.add(b2);g.add(rot);
  const lamp=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xff3020,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));lamp.scale.setScalar(9);lamp.position.y=-2.8;g.add(lamp);
  g.scale.setScalar(1.3);g.visible=false;g.userData={rot,lamp,base:new V3(),lat:new V3(),ph:0,sw:0};scene.add(g);return g;});
/* somewhere a little off the line, clear of walls; null if there is no room */
function offLine(s,offMin,offRand,dy,minClear){
  routeAt(s);const side=LEG()<.5?-1:1,off=offMin+LEG()*offRand;
  const x=rp.x-rt.z*side*off,z=rp.z+rt.x*side*off,y=Math.max(22,rp.y+dy);
  return boxDist(x,y,z)<minClear?null:[x,y,z];
}
/* the height above or below the way at which nothing hangs in it, every 20 m: at(d) puts that point of the way into rp. w: room to both sides, above and below */
function clearWay(at,len,w){
  const n=Math.ceil(len/20)+1,o=new Float32Array(n);
  for(let i=0;i<n;i++){at(Math.min(len,i*20));for(const e of [0,8,-8,16,-16,24,-24,32,40,50])if(rp.y+e>22&&boxDist(rp.x,rp.y+e,rp.z)>13&&(!w||[[-w,0],[w,0],[0,w],[0,-w]].every(([q,h])=>boxDist(rp.x-rt.z*q,Math.max(16,rp.y+e+h),rp.z+rt.x*q)>9))){o[i]=e;break;}}
  /* it starts to climb or sink well before the bridge */
  return o.map((v,i)=>{let m=v;for(let k=Math.max(0,i-4);k<=Math.min(n-1,i+4);k++)if(Math.abs(o[k])>Math.abs(m))m=o[k];return m;});
}
/* robots on patrol, from level 11 on: three together, down the streets of your way and towards you. They never move aside.
   They come side by side, one above the other, or like stairs, and close up in a corner. bots of a level: how many threes on every street */
const PTF=[[[-15,0,0],[0,0,7],[15,0,0]],[[0,-14,0],[0,0,7],[0,14,0]],[[-14,11,0],[0,0,8],[14,-11,16]]],PTV=62,ptA=new V3(),ptB=new V3(),ptQ=new THREE.Quaternion(),ptE=new THREE.Euler();
const PT={n:0,len:0,o:null,t:0,g:[0,1,2].map(()=>({s:0,how:0,w:1,near:99,h:0,p:[0,1,2].map(()=>new V3())}))};
/* a point of their way, which goes straight on past the gate; and the same with round corners */
function ptAt(s){routeAt(s);const e=s<0?s:s>routeLen?s-routeLen:0;if(e){rp.x+=rt.x*e;rp.z+=rt.z*e;}return rp;}
function ptSoft(s,out){out.set(0,0,0);for(let e=-40;e<=40;e+=20)out.add(ptAt(s+e));out.multiplyScalar(.2);const k=Math.max(0,Math.min(PT.o.length-1.001,s/20)),j=Math.floor(k);out.y+=PT.o[j]+(PT.o[j+1]-PT.o[j])*(k-j);return out;}
function patrolLeg(){
  const P=PT;P.n=0;let n=S.lv&&S.lv.bots&&S.gates?S.lv.bots:0;if(!n){if(FLEET.bots)fleetAt('bots',0);return;}
  const L=routeLen,c=route.length===3?Math.abs(route[1].x-route[0].x)+Math.abs(route[1].z-route[0].z):-999;P.len=L;P.o=clearWay(ptAt,L+800,15);if(L<700)n=1;
  for(let i=0;i<n;i++){/* where you meet them at normal speed: not at the gate and not in the corner */
    let m=Math.max(260,L*(.3+.55*(i+LEG()*.7)/n));if(Math.abs(m-c)<150)m=m<c?c-150:c+150;m=Math.max(230,Math.min(L-150,m));
    const g=P.g[P.n++];g.s=m+PTV*m/(baseSpeed()*1.12);g.how=Math.floor(LEG()*3);g.w=1;g.near=999;g.c=c;}
  const F=FLEET.bots;F.eye.material.size=13;F.eye.material.color.setHex(0xff2a1c);F.fire.forEach(m=>{m.visible=true;});patrolFrame(0);
}
function patrolFrame(dt){
  const P=PT;if(!P.n)return;P.t+=dt;
  for(let i=0;i<P.n;i++){const g=P.g[i];g.s+=dt*(S.mode==='rewind'?3:-1)*PTV;
    /* they are gone: the next three come, if the way is still long */
    if(g.s<GD.s-420&&S.mode==='fly')g.s=GD.left>650?GD.s+900:-1e4;
    ptSoft(g.s+6,ptA);ptSoft(g.s-6,ptB);ptB.sub(ptA);const l=Math.hypot(ptB.x,ptB.z)||1;g.h=Math.atan2(-ptB.x,-ptB.z);ptA.addScaledVector(ptB,.5);
    g.w+=((Math.abs(g.s-g.c)<95?.42:1)-g.w)*Math.min(1,dt*2.2+(dt?0:1));const cs=ptB.z/l,sn=-ptB.x/l;let d=1e9;
    PTF[g.how].forEach(([x,y,z],j)=>{const p=g.p[j];p.set(ptA.x+cs*x*g.w-ptB.x/l*z,Math.max(16,ptA.y+y*(.55+.45*g.w)+1.2*Math.sin(P.t*1.7+i*2+j)),ptA.z+sn*x*g.w-ptB.z/l*z);d=Math.min(d,p.distanceTo(pos));});
    if(d<62&&g.near>=62&&S.mode==='fly')burst(1500,130,.75,.42);g.near=d;}
  fleetAt('bots',P.n*3,(i,p,q)=>{const g=P.g[i/3|0];p.copy(g.p[i%3]);q.setFromEuler(ptE.set(0,g.h,.05*Math.sin(P.t*1.3+i),'YXZ'));return g.s<-900?-1:0;});
}
/* ---------- the night, from level 21 on ----------
   eye: so many searchlights on every street. Each one hangs from a flying lamp and swings over your way. In its light you are seen, and that costs 2 seconds.
   wire: so many fences of red light across every street; one that you touch costs 3 seconds. wmove: they go so many metres up and down.
   out: [every, for]: every so many seconds the city has no power for so many seconds. Then your own light shows the walls that are near.
   blink: the light of a gate goes out again and again. In a race a mistake costs speed, not time. */
const DARK={eyes:[],wires:[],ne:0,nw:0,core:null,out:false,ot:0,k:1,al:0,bk:1,near:0},EYER=.150,WH=9;
function nightMake(){
  const N=DARK;if(N.core)return;
  const g=new THREE.ConeGeometry(1,1,28,1,true);g.translate(0,-.5,0);
  for(let i=0;i<4;i++){const G=new THREE.Group(),m=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,uniforms:{c:{value:new THREE.Color()},o:{value:1}},
    vertexShader:'varying float u;varying vec3 n,e;void main(){u=-position.y;vec4 p=modelViewMatrix*vec4(position,1.);n=normalize(normalMatrix*vec3(normal.x,0.,normal.z));e=normalize(-p.xyz);gl_Position=projectionMatrix*p;}',
    fragmentShader:'uniform vec3 c;uniform float o;varying float u;varying vec3 n,e;void main(){float a=abs(dot(normalize(n),normalize(e)));gl_FragColor=vec4(c*o*(.10+.62*pow(1.-u,1.5))*(.22+.78*a*a),1.);}'}),
    cone=new THREE.Mesh(g,m),lamp=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffffff,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})),body=new THREE.Mesh(new THREE.BoxGeometry(6,1.4,6),new THREE.MeshStandardMaterial({color:0x1a202b,metalness:.4,roughness:.5})),
    disc=new THREE.Mesh(new THREE.CircleGeometry(1,28),new THREE.MeshBasicMaterial({map:dotTex,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending}));
   disc.rotation.x=-Math.PI/2;cone.renderOrder=4;disc.renderOrder=3;lamp.scale.setScalar(15);body.position.y=1.6;G.add(lamp,body);G.visible=cone.visible=disc.visible=false;cone.frustumCulled=false;scene.add(G,cone,disc);
   N.eyes.push({G,cone,disc,lamp,m,top:new V3(),v:new V3(),lat:new V3(),dir:new V3(),s:0,H:1,w:1,ph:0,seen:0,done:false,y:0});}
  const box=new THREE.BoxGeometry(1,1,1),im=(n,col,o,add)=>{const m=new THREE.InstancedMesh(box,new THREE.MeshBasicMaterial({color:col,transparent:o<1,opacity:o,depthWrite:!add,blending:add?THREE.AdditiveBlending:THREE.NormalBlending}),n);m.frustumCulled=false;m.visible=false;m.renderOrder=add?4:0;scene.add(m);return m;};
  N.core=im(12,0xff6a52,1);N.glow=im(12,0xff1c10,.30,true);N.veil=im(3,0xff1408,.085,true);N.post=im(6,0x222831,1);
  for(let i=0;i<3;i++)N.wires.push({p:new V3(),lat:new V3(),dir:new V3(),a:0,b:0,y0:0,s:0,ph:0,done:false,hit:0,sd:-1});
}
/* a lamp of the town: how bright the gate's own light is */
const RINGO=[[ringM[0].material,1],[ghost.material,.2],[beam.material,.14],[beamX.material,.05]];
function ringLight(k){if(k===DARK.bk)return;DARK.bk=k;for(const [m,o] of RINGO)m.opacity=o*k;}
function nightOff(){const N=DARK;N.ne=N.nw=0;N.out=false;N.ot=N.al=0;N.k=1;U.grid.value=1;U.torch.value=0;boards.light.setScalar(1);ringLight(1);if(!N.core)return;
  for(const e of N.eyes)e.G.visible=e.cone.visible=e.disc.visible=false;for(const m of [N.core,N.glow,N.veil,N.post])m.visible=false;}
/* what hangs over the next street */
function nightLeg(){
  const L=S.lv,N=DARK;N.ne=N.nw=0;if(!L)return;
  let a=S.gates?L.eye||0:0,b=S.gates?L.wire||0:0;if(a||b){nightMake();
    const len=routeLen,c=route.length===3?Math.abs(route[1].x-route[0].x)+Math.abs(route[1].z-route[0].z):-999,room=Math.max(1,Math.floor((len-330)/200)),n=Math.min(a+b,room);if(n<a+b){const k=LEG()<a/(a+b);while(a+b>n){if((k?b:a)>0)k?b--:a--;else k?a--:b--;}}
    for(let i=0;i<n;i++){let s=210+(len-400)*(i+.25+.5*LEG())/n;if(Math.abs(s-c)<105)s=s<c?c-105:c+105;if(s<150||s>len-120)continue;
      const eye=b<=0||a>0&&LEG()<a/(a+b);eye?a--:b--;routeAt(s);
      if(eye){const e=N.eyes[N.ne];e.dir.set(rt.x,0,rt.z);e.lat.set(-rt.z,0,rt.x);const y=Math.max(rp.y+88,120);let ok=false;for(const d of [0,14,-14,30]){if(boxDist(rp.x,y+d,rp.z)>7){e.top.set(rp.x,y+d,rp.z);ok=true;break;}}if(!ok)continue;
        N.ne++;Object.assign(e,{s,H:e.top.y+14,w:.95+.35*LEG(),ph:LEG()*6.28,seen:0,done:false,y:rp.y});}
      else{const w=N.wires[N.nw],y=Math.max(WH+16,rp.y+[-7,0,7][Math.floor(LEG()*3)]);if(boxDist(rp.x,y,rp.z)<9)continue;N.nw++;w.p.set(rp.x,y,rp.z);w.dir.set(rt.x,0,rt.z);w.lat.set(-rt.z,0,rt.x);w.y0=y;w.s=s;w.ph=LEG()*6.28;w.done=false;w.hit=0;w.sd=-1e3;
        for(const q of [-1,1]){let e=8;while(e<46&&boxDist(rp.x+w.lat.x*q*e,y,rp.z+w.lat.z*q*e)>.6)e+=1;w[q<0?'a':'b']=e;}}}}
  if(N.core){N.eyes.forEach((e,i)=>{e.G.visible=e.cone.visible=e.disc.visible=i<N.ne;});for(const [m,k] of [[N.core,4],[N.glow,4],[N.veil,1],[N.post,2]]){m.count=k*N.nw;m.visible=N.nw>0;}nightDraw(true);}
}
const nM=new THREE.Matrix4(),nP=new V3(),nQ=new THREE.Quaternion(),nS=new V3(),nD=new V3(0,-1,0),nX=new V3(1,0,0),nC=new THREE.Color();
function nightDraw(all){
  const N=DARK;
  for(let i=0;i<N.ne;i++){const e=N.eyes[i];
    if(e.seen>0&&S.mode==='fly')nP.copy(pos).sub(e.top).normalize();else{const a=.21*Math.sin(GT*e.w+e.ph),b=.10*Math.cos(GT*e.w*.73+e.ph);nP.copy(e.lat).multiplyScalar(Math.sin(a)).addScaledVector(e.dir,Math.sin(b));nP.y=-1;nP.normalize();}
    if(all)e.v.copy(nP);else e.v.lerp(nP,.18).normalize();
    e.G.position.copy(e.top);e.cone.position.copy(e.top);e.cone.quaternion.setFromUnitVectors(nD,e.v);const h=e.H*1.1;e.cone.scale.set(h*EYER,h,h*EYER);
    const k=-e.top.y/Math.min(-.2,e.v.y);e.disc.position.set(e.top.x+e.v.x*k,.9,e.top.z+e.v.z*k);e.disc.scale.setScalar(k*EYER*2.1);
    const r=e.seen>0;nC.setRGB(r?1:.72,r?.10:.86,r?.05:1);e.m.uniforms.c.value.copy(nC);e.m.uniforms.o.value=e.done&&!r?.35:r?1.15:.8;e.lamp.material.color.copy(nC);e.disc.material.color.copy(nC).multiplyScalar(e.done&&!r?.35:.8);}
  let mv=all;
  for(let i=0;i<N.nw;i++){const w=N.wires[i],y=w.y0+(S.lv&&S.lv.wmove?S.lv.wmove*Math.sin(GT*1.1+w.ph):0);if(y!==w.p.y||w.hit>0)mv=true;w.p.y=Math.max(WH+4,y);}
  if(!mv||!N.nw)return;
  for(let i=0;i<N.nw;i++){const w=N.wires[i],W=w.a+w.b,mx=(w.b-w.a)/2,o=w.hit>0?0:1;nQ.setFromUnitVectors(nX,w.lat);
    for(let j=0;j<4;j++){const y=w.p.y+WH*(j/1.5-1);nP.set(w.p.x+w.lat.x*mx,y,w.p.z+w.lat.z*mx);N.core.setMatrixAt(i*4+j,nM.compose(nP,nQ,nS.set(W*o,.34*o,.34*o)));N.glow.setMatrixAt(i*4+j,nM.compose(nP,nQ,nS.set(W*o,1.9*o,1.9*o)));}
    nP.y=w.p.y;N.veil.setMatrixAt(i,nM.compose(nP,nQ,nS.set(W*o,WH*2*o,.2)));
    for(const q of [0,1]){const d=q?w.b-.8:-w.a+.8;nP.set(w.p.x+w.lat.x*d,w.p.y,w.p.z+w.lat.z*d);N.post.setMatrixAt(i*2+q,nM.compose(nP,nQ,nS.set(1.6,WH*2+4,2.4)));}}
  for(const m of [N.core,N.glow,N.veil,N.post])m.instanceMatrix.needsUpdate=true;
}
function alarm(sec,txt,k){
  DARK.al=1;if(S.lv.race)S.speed*=.72;else S.time=Math.max(.1,S.time-sec);
  pop(txt+(S.lv.race?'':' · −'+sec+' s'),'shave big');buzz([40,30,40]);for(let i=0;i<3;i++){tone(760,.14,.16,'square',0,i*.24);tone(560,.12,.16,'square',0,.12+i*.24);}react(k,true);
}
function nightFrame(dt,rdt){
  const L=S.lv,N=DARK;if(!L||S.lvN<=20)return;
  /* the power of the city */
  if(L.out&&!S.introFly){N.ot+=dt;const q=(N.ot+L.out[0]*.45)%L.out[0],off=S.mode==='fly'&&!S.won&&q>L.out[0]-L.out[1];
    if(off!==N.out){N.out=off;if(off){tone(210,1.3,.30,'sawtooth',26);burst(900,60,.8,.3);react('dark',true);}else{tone(60,.7,.22,'sawtooth',240);tone(120,.12,.2,'square',0,.55);}}
    const to=off?0:1;N.k+=(to-N.k)*(1-Math.exp(-rdt*(off?7:4)));U.grid.value=N.k<.03?0:N.k>.97?1:N.k*(.55+.45*Math.sign(Math.sin(N.ot*61)*Math.sin(N.ot*37)));}
  U.torch.value=.16+.84*(1-N.k);boards.light.setScalar(.10+.90*U.grid.value);
  if(L.blink){const q=(GT-S.legT)%2.7;ringLight(q<1.25?1:q<1.4?1-(q-1.25)/.15:q>2.55?(q-2.55)/.15:0);}
  if(N.al>0)N.al=Math.max(0,N.al-rdt/1.1);
  if(!N.ne&&!N.nw)return;
  nightDraw(false);
  if(S.mode!=='fly'||S.won||S.lost)return;
  for(let i=0;i<N.ne;i++){const e=N.eyes[i];if(e.seen>0)e.seen-=dt;if(e.done||Math.abs(GD.s-e.s)>190)continue;
    nP.copy(pos).sub(e.top);const al=nP.dot(e.v),r=Math.sqrt(Math.max(0,nP.lengthSq()-al*al));
    if(al>4&&r<al*EYER+1.5&&S.inv<=0){e.done=true;e.seen=1.5;S.clean=0;alarm(2,'They see you','seen');}
    else if(GD.s>e.s+14&&GD.s<e.s+90){e.done=true;tone(420,.25,.10,'sine',840);jobAdd('hide',1);}}
  for(let i=0;i<N.nw;i++){const w=N.wires[i];if(w.done)continue;const sd=(pos.x-w.p.x)*w.dir.x+(pos.z-w.p.z)*w.dir.z,la=(pos.x-w.p.x)*w.lat.x+(pos.z-w.p.z)*w.lat.z;
    if(w.sd<0&&w.sd>-60&&sd>=0&&la>-w.a-4&&la<w.b+4){w.done=true;if(Math.abs(pos.y-w.p.y)<WH+2.4&&S.inv<=0){w.hit=1;S.clean=0;alarm(3,'Alarm','wire');}else{tone(300,.2,.14,'triangle',900);jobAdd('wire',1);}}
    w.sd=sd;}
}
/* ---------- the storm, from level 31 on ----------
   wind: [every, strength]: every so many seconds a gust pushes you across the street, so many metres a second. The arrows show where to, a second before.
   bolt: so many places on every street where the lightning strikes again and again, from the clouds to the ground. Fly past it, never through it: that costs 3 seconds. Close past it fills the boost.
   fall: so many robots on every street that the storm throws down in front of you. They are as hard as a wall.
   mast: so many old radio masts on every street. Close past one, and its lamp goes on: then the people there can hear Rosa.
   rosa: Rosa flies in front of you, with a lamp and red smoke; stay within 90 metres. fog: how thick the air is. In a race a mistake costs speed, not time. */
const STM={bolts:[],falls:[],masts:[],nb:0,nf:0,nm:0,ready:false,wt:0,wd:0,wp:0,wk:0,wn:0,ph:0,crash:0,x:0,z:0,fd:0},BOLTR=8.5,BOLTH=640,FALLT=2.55,FALLH=175,ROSNEAR=90;
const ROS={g:null,L:[],i:-1,d:0,h:0,b:0,p:0,side:8,dist:0,far:0,wave:0,on:false,fresh:true,hist:[],rib:null,lamp:null,glow:null};
const eGust=document.createElement('div');eGust.id='gust';eGust.innerHTML='<i></i><i></i><i></i>';eGust.setAttribute('aria-hidden','true');document.body.append(eGust);
const stU={t:{value:0},a:{value:0}};
function stormMake(){
  const M=STM;if(M.ready)return;M.ready=true;
  /* lightning: one jagged stem and two branches, always turned towards the camera. a: how bright, sd: which shape */
  const v=[],k=[];for(const [b,n] of [[0,46],[1,14],[2,14]])for(let i=0;i<n;i++){const y0=i/n,y1=(i+1)/n;for(const [y,s] of [[y0,-1],[y0,1],[y1,1],[y0,-1],[y1,1],[y1,-1]]){v.push(s,y,b);k.push(0,0,1);}}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));
  const mk=()=>new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,uniforms:{a:{value:0},sd:{value:0},h:{value:BOLTH}},
    vertexShader:`uniform float a,sd,h;varying float u,br,yy;float hs(float n){return fract(sin(n*127.1)*43758.5453);}float ns(float x){float i=floor(x),f=fract(x);return mix(hs(i),hs(i+1.),f)-.5;}
float jag(float y){return ns(y*.021+sd*7.)*13.+ns(y*.083+sd*3.)*5.+ns(y*.31+sd)*1.6;}
void main(){float b=position.z,y=position.y*h;u=position.x;br=b;float x=0.;if(b<.5)x=jag(y);else{float y0=h*(b<1.5?.62:.40)*(.75+.4*hs(sd+b)),l=y0*.55*(.6+.5*hs(sd*2.+b)),q=position.y*l;y=y0-q;x=jag(y0)+(b<1.5?1.:-1.)*q*(.45+.4*hs(sd+b*5.))+ns(q*.06+sd*9.+b)*16.+ns(q*.27+sd)*4.;}
 yy=b<.5?1.:1.-position.y;vec3 c=(modelMatrix*vec4(0.,0.,0.,1.)).xyz,e=c-cameraPosition;vec2 r=normalize(vec2(-e.z,e.x)+1e-4);float d=length(e.xz),w=(b<.5?5.5:2.6)*(.35+.65*a)*max(1.,d/420.);
 gl_Position=projectionMatrix*viewMatrix*vec4(c.x+r.x*(x+u*w),c.y+y,c.z+r.y*(x+u*w),1.);}`,
    fragmentShader:'uniform float a;varying float u,br,yy;void main(){float d=abs(u),k=exp(-d*d*46.)*1.5+exp(-d*5.)*.55*(1.-d);vec3 c=mix(vec3(.30,.42,1.),vec3(1.),clamp(exp(-d*d*60.)*(.35+a),0.,1.))*k*a*(br<.5?1.:.7*yy);gl_FragColor=vec4(c,1.);}'});
  const disc=new THREE.CircleGeometry(1,30);disc.rotateX(-Math.PI/2);const spr=(c,o)=>new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:c,transparent:true,opacity:o,blending:THREE.AdditiveBlending,depthWrite:false}));
  const rod=new THREE.CylinderGeometry(.35,.9,1,8);rod.translate(0,.5,0);const iron=new THREE.MeshStandardMaterial({color:0x2a313d,metalness:.6,roughness:.45});
  for(let i=0;i<4;i++){const m=new THREE.Mesh(g,mk()),D=new THREE.Mesh(disc,new THREE.MeshBasicMaterial({map:dotTex,color:0x8fa8ff,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})),P=new THREE.Mesh(rod,iron),l=spr(0x9fb4ff,1);
    m.frustumCulled=false;m.renderOrder=5;D.renderOrder=3;P.scale.y=26;for(const o of [m,D,P,l]){o.visible=false;scene.add(o);}M.bolts.push({m,D,P,l,x:0,z:0,y:0,s:0,lat:new V3(),dir:new V3(),per:1.6,ph:0,next:0,a:0,done:false,arm:false});}
  /* smoke that a robot leaves when it falls, and the red line that shows where it will fall */
  const line=new THREE.CylinderGeometry(.55,.55,1,6,1,true);line.translate(0,.5,0);
  const sg=new THREE.BufferGeometry(),sv=[];for(const [a,b] of [[1,0],[0,1]])for(let i=0;i<8;i++){const p=(q,s)=>[a*s*(1+5*Math.sqrt(q)),q,b*s*(1+5*Math.sqrt(q))],A=p(i/8,-1),B=p(i/8,1),C=p((i+1)/8,1),E=p((i+1)/8,-1);sv.push(...A,...B,...C,...A,...C,...E);}sg.setAttribute('position',new THREE.Float32BufferAttribute(sv,3));
  const su=[];for(let i=0;i<sv.length/18;i++)su.push(-1,1,1,-1,1,-1);sg.setAttribute('sd',new THREE.Float32BufferAttribute(su,1));
  const sm=()=>new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{o:{value:1},t:stU.t,L:{value:80}},vertexShader:'attribute float sd;uniform float L;varying float u,w,y;void main(){u=position.y;w=sd;y=u*L;gl_Position=projectionMatrix*modelViewMatrix*vec4(position.x,y,position.z,1.);}',
    fragmentShader:'uniform float o,t;varying float u,w,y;void main(){float n=.6+.4*sin(y*.55+w*2.+t*9.)*sin(y*.21-t*5.);vec3 c=mix(vec3(1.,.42,.10),vec3(.10,.11,.13),smoothstep(.0,.13,u));gl_FragColor=vec4(c,o*n*(1.-w*w)*pow(1.-u,1.3)*(u<.13?1.:.75));}'});
  for(let i=0;i<3;i++){const m=new THREE.Mesh(sg,sm()),l=spr(0xff5a24,1),W=spr(0xff2a1c,1),B=new THREE.Mesh(line,new THREE.MeshBasicMaterial({color:0xff2a14,transparent:true,opacity:.5,blending:THREE.AdditiveBlending,depthWrite:false}));m.frustumCulled=false;m.renderOrder=3;B.renderOrder=4;for(const o of [m,l,W,B]){o.visible=false;scene.add(o);}M.falls.push({p:new V3(),m,l,W,B,x:0,z:0,y:0,s:0,t:-1,rx:0,rz:0,on:false,done:false,near:1e9,boom:0,said:false});}
  /* the masts: a thin tower of iron with a lamp, and the waves that go out from it */
  const L=[],tri=3;for(let j=0;j<tri;j++){const a=j/tri*6.283,b=(j+1)/tri*6.283,p=(q,y,r)=>[Math.cos(q)*r,y,Math.sin(q)*r];const bar=(A,B,w)=>{const d=new V3(B[0]-A[0],B[1]-A[1],B[2]-A[2]),l=d.length(),c=new THREE.CylinderGeometry(w,w,l,5);c.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0,1,0),d.normalize())));c.translate((A[0]+B[0])/2,(A[1]+B[1])/2,(A[2]+B[2])/2);L.push(c.toNonIndexed());};
    bar(p(a,0,2.2),p(a,60,.5),.22);for(let i=0;i<10;i++){const y=i*6,r=2.2-1.7*i/10,r2=2.2-1.7*(i+1)/10;bar(p(a,y,r),p(b,y+6,r2),.10);}}
  const mg=new THREE.BufferGeometry();mg.setAttribute('position',new THREE.Float32BufferAttribute(L.flatMap(c=>[...c.attributes.position.array]),3));mg.setAttribute('normal',new THREE.Float32BufferAttribute(L.flatMap(c=>[...c.attributes.normal.array]),3));
  const ring=new THREE.RingGeometry(.93,1,44);
  for(let i=0;i<3;i++){const m=new THREE.Mesh(mg,iron),l=spr(0xff3a26,1),R=[0,1,2].map(()=>{const r=new THREE.Mesh(ring,new THREE.MeshBasicMaterial({color:0xffc27a,transparent:true,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,depthWrite:false}));r.renderOrder=4;return r;});
    for(const o of [m,l,...R]){o.visible=false;scene.add(o);}M.masts.push({p:new V3(),m,l,R,on:false,at:0,s:0});}
}
/* Rosa's jet: an old one, red, with a lamp under its nose */
function rosaMake(){
  const R=ROS;if(R.g)return;const h=R.g=pilot2.clone();h.children.filter(o=>o.isSprite).forEach(o=>h.remove(o));h.visible=false;h.traverse(o=>{if(o!==h)o.visible=true;});
  const M=h.children.filter(o=>o.isMesh),std=(c,m,r)=>new THREE.MeshStandardMaterial({color:c,metalness:m,roughness:r,side:THREE.DoubleSide});M[0].material=std(0xa8201c,.25,.38);if(M[1])M[1].material=std(0xe9dcc0,.15,.5);M.forEach(o=>{if(o.name==='canopy')o.material=std(0x3a6d8c,.5,.1);});
  R.burn=h.getObjectByName('burn');const spr=(c,s,o)=>{const e=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:c,transparent:true,opacity:o,blending:THREE.AdditiveBlending,depthWrite:false}));e.scale.setScalar(s);h.add(e);return e;};
  R.lamp=spr(0xffc070,9,1);R.lamp.position.set(0,-.7,2.6);R.glow=spr(0xff9a48,30,.28);R.glow.position.set(0,0,4);R.tag=nameTag(h,'#ffb0a0');R.tag.userData.say('Rosa');scene.add(h);
  /* her smoke stays where she was */
  const n=46,g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(n*4*3),3));const w=[],ix=[];for(let i=0;i<n;i++){w.push(-1,i/(n-1),1,i/(n-1),-1,i/(n-1),1,i/(n-1));if(i<n-1){const a=i*4;ix.push(a,a+1,a+4,a+1,a+5,a+4,a+2,a+3,a+6,a+3,a+7,a+6);}}
  g.setAttribute('w',new THREE.Float32BufferAttribute(w,2));g.setIndex(ix);R.n=n;
  R.rib=new THREE.Mesh(g,new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{c:{value:new THREE.Color(1,.30,.22)},o:{value:.62},t:stU.t},vertexShader:'attribute vec2 w;varying vec2 v;varying float d;void main(){v=w;vec4 p=modelViewMatrix*vec4(position,1.);d=-p.z;gl_Position=projectionMatrix*p;}',
    fragmentShader:'uniform vec3 c;uniform float o,t;varying vec2 v;varying float d;void main(){float n=.72+.28*sin(v.y*46.-t*1.5+v.x*2.)*sin(v.y*17.+t);gl_FragColor=vec4(c*(.85+.3*n),o*n*(1.-v.x*v.x)*pow(1.-v.y,1.2)*smoothstep(0.,.03,v.y)*smoothstep(6.,34.,d));}'}));R.rib.frustumCulled=false;R.rib.visible=false;R.rib.renderOrder=3;scene.add(R.rib);
}
function stormOff(){const M=STM;if(M.fd){M.fd=0;fleetAt('bots',0);}M.nb=M.nf=M.nm=0;M.wp=M.wk=M.wd=0;M.wt=0;eGust.className='';ROS.on=false;ROS.L.length=0;ROS.i=-1;ROS.hist.length=0;if(ROS.g){ROS.g.visible=false;ROS.rib.visible=false;}if(!M.ready)return;
  for(const b of M.bolts)for(const o of [b.m,b.D,b.P,b.l])o.visible=false;for(const f of M.falls){f.on=false;f.m.visible=f.l.visible=f.W.visible=f.B.visible=false;}for(const m of M.masts)for(const o of [m.m,m.l,...m.R])o.visible=false;}
/* is there room to fly past something at this point of the way: no bridge in front of it, and air on both sides */
function roomAt(s){for(let d=-120;d<=45;d+=15){routeAt(s+d);const y=rp.y+wayY(s+d),x=rp.x,z=rp.z,lx=-rt.z,lz=rt.x;if(boxDist(x,y,z)<11)return false;if(d>=-60)for(const q of [-19,19])if(boxDist(x+lx*q,y,z+lz*q)<7)return false;}return true;}
/* what waits in the next street */
function stormLeg(a0,b0,c0){
  const L=S.lv,M=STM;if(!L||S.lvN<=30)return;
  M.nb=M.nm=0;for(const f of M.falls){f.on=false;f.t=-1;f.boom=0;f.m.visible=f.l.visible=f.W.visible=f.B.visible=false;}M.nf=0;
  if(L.rosa)rosaLeg(a0,b0,c0);
  let q=[];if(S.gates){for(let i=0;i<(L.bolt||0);i++)q.push('b');for(let i=0;i<(L.fall||0);i++)q.push('f');for(let i=0;i<(L.mast||0);i++)q.push('m');}else if(L.mast)q.push('m');
  if(q.length){stormMake();
    const len=routeLen,c=route.length===3?Math.abs(route[1].x-route[0].x)+Math.abs(route[1].z-route[0].z):-999,room=Math.max(1,Math.floor((len-300)/155));for(let i=q.length-1;i>0;i--){const j=Math.floor(LEG()*(i+1));[q[i],q[j]]=[q[j],q[i]];}q=q.slice(0,room);
    const n=q.length;q.forEach((k,i)=>{let s=205+(len-370)*(i+.25+.5*LEG())/n;const e=k==='m'?60:105;if(Math.abs(s-c)<e)s=s<c?c-e:c+e;if(s<150||s>len-95)return;
      if(k!=='m'){const s1=[0,35,-35,70,-70].map(d=>s+d).find(d=>d>140&&d<len-90&&Math.abs(d-c)>85&&roomAt(d));if(!s1)return;s=s1;}routeAt(s);const tx=rt.x,tz=rt.z,x0=rp.x,y0=rp.y,z0=rp.z;
      if(k==='b'){for(const off of [(LEG()-.5)*18,(LEG()-.5)*8,0]){const x=x0-tz*off,z=z0+tx*off;let ok=true;for(let y=20;y<=y0+60&&ok;y+=16)ok=boxDist(x,y,z)>5;if(!ok)continue;
          const b=M.bolts[M.nb++];Object.assign(b,{x,z,y:y0,s,per:1.25+.5*LEG(),next:GT+LEG(),last:GT-9,was:-999,a:0,done:false,arm:false,off});b.lat.set(-tz,0,tx);b.dir.set(tx,0,tz);break;}}
      else if(k==='f'){for(const off of [(LEG()-.5)*16,(LEG()-.5)*8,0]){const x=x0-tz*off,z=z0+tx*off,y=y0+wayY(s);let ok=true;for(let h=6;h<=y+FALLH+20&&ok;h+=12)ok=boxDist(x,h,z)>7;if(!ok)continue;
          const f=M.falls[M.nf++];Object.assign(f,{x,z,y,s,t:-1,on:true,done:false,near:1e9,boom:0,rx:LEG()*6,rz:LEG()*6,said:false});f.p.set(x,y+FALLH,z);break;}}
      else for(let t=0;t<7;t++){const o=offLine(s+t*12,13,6,(LEG()-.5)*22,4.5);if(!o)continue;const m=M.masts[M.nm++];m.p.set(...o);m.on=false;m.at=0;m.s=s;m.m.scale.y=o[1]/60;m.m.position.set(o[0],0,o[2]);m.l.position.copy(m.p);break;}});}
  if(!M.ready)return;
  M.bolts.forEach((b,i)=>{const on=i<M.nb;for(const o of [b.m,b.D,b.P,b.l])o.visible=on;if(!on)return;b.m.position.set(b.x,0,b.z);b.D.position.set(b.x,.9,b.z);b.P.position.set(b.x,0,b.z);b.l.position.set(b.x,27,b.z);b.m.material.uniforms.sd.value=LEG()*50;});
  M.masts.forEach((m,i)=>{for(const o of [m.m,m.l])o.visible=i<M.nm;m.R.forEach(r=>{r.visible=false;});});stormDraw(0);
}
/* Rosa knows the way through all of it: she goes round the lightning, and she does not wait for ever */
function rosaLeg(a,b,c){const R=ROS;if(!R.g)rosaMake();const leg=(p,q)=>{const e=legPts(p,q),len=legLen(e),l=R.L[R.L.length-1];R.L.push({p:e,len,o:clearWay(d=>routeAt(d,e,len),len),s0:l?l.s0+l.len:0});};
  R.i++;GD.s=0;if(!R.L.length){leg(a,b);R.d=70;R.fresh=true;R.on=true;R.side=8;R.b=R.p=0;R.wave=0;}leg(b,c);}
function rosaFrame(rdt,dt){
  const R=ROS,L=R.L;if(!R.on||!L.length)return;const l1=L[L.length-1],me=L[Math.min(R.i,L.length-1)].s0+GD.s,gap=R.d-me,v0=baseSpeed();
  /* a little faster than you fly without boost, but never out of sight */
  let v=v0*(1.0+.045*Math.sin(GT*.31+1));if(gap<46)v=Math.max(v,S.speed+(46-gap)*1.6);else if(gap>84)v*=Math.max(.52,1-(gap-84)/150);if(S.ev==='over')v*=1.2;if(S.lv.form)v=Math.max(v0*.35,S.speed+(FORMB-gap)*1.7);
  if(S.lv.form&&S.mode!=='fly')R.d+=(me+FORMB-R.d)*(1-Math.exp(-rdt*3.5));else if(S.mode==='rewind')R.d=Math.max(me+34,R.d-v0*1.35*rdt);else R.d=Math.min(l1.s0+l1.len-40,R.d+v*(S.mode==='crash'?.5:1)*dt);
  const p0=R.g.position,h0=R.h;p2Soft(R.d-5,p2A,L);const ax=p2A.x,ay=p2A.y,az=p2A.z;p2Soft(R.d+5,p2A,L);const dx=p2A.x-ax,dy=p2A.y-ay,dz=p2A.z-az,l=Math.hypot(dx,dz)||1,cx=(ax+p2A.x)/2,cy=(ay+p2A.y)/2,cz=(az+p2A.z)/2;
  let side=9*Math.sin(R.d/210+.7);for(let i=0;i<STM.nb;i++){const b=STM.bolts[i],k=(b.x-cx)*dx/l+(b.z-cz)*dz/l;if(k>-20&&k<150){const o=(b.x-cx)*-dz/l+(b.z-cz)*dx/l;if(Math.abs(o)<30)side=o>0?o-17:o+17;}}
  if(boxDist(cx-dz/l*side,cy,cz+dx/l*side)<10)side*=.35;R.side+=(side-R.side)*Math.min(1,(dt||rdt)*2.4);
  R.h=Math.atan2(-dx,-dz);const x=cx-dz/l*R.side,y=cy+4*Math.sin(R.d/130),z=cz+dx/l*R.side;p0.set(x,y,z);
  const turn=R.fresh||dt<=0?0:wrapA(R.h-h0)/dt;R.fresh=false;R.b+=(Math.max(-1.15,Math.min(1.15,turn*1.5))-R.b)*Math.min(1,dt*5);R.p+=(Math.atan2(dy,l)-R.p)*Math.min(1,dt*4);if(R.wave>0)R.wave=Math.max(0,R.wave-rdt);
  R.g.rotation.set(R.p,R.h,R.b+(R.wave>0?.65*Math.sin(R.wave*7.5)*Math.min(1,R.wave):0),'YXZ');R.g.visible=S.mode!=='over'&&S.mode!=='intro';const f=1.6+Math.random()*.7;R.burn.scale.set(.85,.85,f);R.lamp.material.opacity=.8+.2*Math.sin(T1()*23)*Math.sin(T1()*7);
  R.dist=p0.distanceTo(pos);const z1=Math.max(.3,Math.min(1.1,p0.distanceTo(camera.position)/85));R.tag.scale.set(26*z1,6.5*z1,1);R.tag.position.y=4+4*z1;
  if(S.mode==='fly'&&!S.introFly){if(R.dist<ROSNEAR+(S.lv.form?14:0)){R.far=0;jobAdd('rosa',dt);}else{R.far+=dt;if(R.far>2.5){R.far=-6;react('apart',true);}}}
  /* the smoke */
  const H1=R.hist;tmp.set(0,.2,6).applyQuaternion(R.g.quaternion).add(p0);if(S.mode==='rewind')while(H1.length>2&&H1[0].d>R.d)H1.shift();
  if(!H1.length||R.d-H1[0].d>5.2){H1.unshift({x:tmp.x,y:tmp.y,z:tmp.z,d:R.d,w:Math.random()});if(H1.length>R.n-1)H1.pop();}
  const P=R.rib.geometry.attributes.position,put=(i,a,b,c,w,sx,sz)=>{P.setXYZ(i*4,a-sx*w,b,c-sz*w);P.setXYZ(i*4+1,a+sx*w,b,c+sz*w);P.setXYZ(i*4+2,a,b-w,c);P.setXYZ(i*4+3,a,b+w,c);};
  for(let i=0;i<R.n;i++){const e=i?H1[Math.min(H1.length-1,i-1)]:tmp,n=H1[Math.min(H1.length-1,i)],q=Math.max(.01,Math.hypot(e.x-n.x,e.z-n.z)),sx=i<H1.length?-(e.z-n.z)/q:0,sz=i<H1.length?(e.x-n.x)/q:0,u=i/R.n;put(i,e.x,e.y+2.5*u*u+(i?(e.w-.5)*1.6*u:0),e.z,.35+2.7*Math.sqrt(u),sx,sz);}
  P.needsUpdate=true;R.rib.visible=R.g.visible;
}
const T1=()=>performance.now()/1000;
function stormDraw(rdt){
  const M=STM;stU.t.value=GT;
  for(let i=0;i<M.nb;i++){const b=M.bolts[i],e=b.m.material.uniforms,q=GT-b.last;
    b.a=q<.07?1.25:q<.12?.3:q<.24?1:q<.5?1-(q-.24)*3:.20;const f=b.a>.25?1:.65+.35*Math.sin(GT*47+i*9)*Math.sin(GT*13+i);e.a.value=Math.max(.13,b.a*f);
    const g=Math.max(0,b.a-.2);b.D.scale.setScalar(20+34*g);b.D.material.opacity=Math.min(1,.42+g);b.l.scale.setScalar(9+44*g);b.l.material.opacity=Math.min(1,.55*f+g);}
  for(let i=0;i<M.nm;i++){const m=M.masts[i];m.l.material.color.setHex(m.on?0xffc470:0xff3a26);m.l.scale.setScalar(m.on?15+3*Math.sin(GT*3)+30*Math.max(0,1-(GT-m.at)*2):9*(Math.sin(GT*5+i)>-.2?1:.45));
    m.R.forEach((r,j)=>{const u=((GT-m.at)*.75+j/3)%1;r.visible=m.on&&GT-m.at>j*.4;if(!r.visible)return;r.position.copy(m.p);r.quaternion.copy(camera.quaternion);r.scale.setScalar(4+26*u);r.material.opacity=.75*(1-u)*(1-u);});}
}
/* the storm hits you */
function zapped(){flashScreen(.8);U.flash.value=1;flashT=0;if(S.lv.race)S.speed*=.66;else S.time=Math.max(.1,S.time-3);S.clean=0;S.boost=Math.max(0,S.boost-.3);pop('Struck by lightning'+(S.lv.race?'':' · −3 s'),'shave big');buzz([60,30,90]);burst(3800,140,.6,.95);burst(500,45,2.4,.8,.05);tone(58,1.1,.4,'sawtooth',30);react('zap',true);}
function windFrame(dt){
  const M=STM,W=S.lv.wind;M.wk=0;if(!W)return;
  if(M.wp===0){M.wt+=dt;const free=GD.corner||GD.left;
    if(M.wt>W[0]&&free>baseSpeed()*3.1&&S.mode==='fly'&&!S.won&&!S.lost&&S.gates){M.wn++;M.wp=1;M.ph=0;M.wd=Math.sin(M.wn*12.9898+S.lvN*4.1)>0?1:-1;M.crash=S.crashes;routeAt(GD.s);M.x=-rt.z*M.wd;M.z=rt.x*M.wd;
      eGust.className=M.wd>0?'on r':'on l';burst(300,900,1.2,.22);tone(330,.12,.10,'triangle',420);tone(330,.12,.10,'triangle',420,.22);}}
  else{M.ph+=dt;if(S.mode!=='fly'){M.wp=0;M.wt=W[0]*.4;eGust.className='';return;}
    if(M.wp===1&&M.ph>1.05){M.wp=2;M.ph=0;eGust.className+=' hard';burst(260,1100,1.9,.75);burst(1800,500,1.6,.30,.1);buzz([30,60,30]);react('wind');}
    else if(M.wp===2){const u=M.ph/1.75;if(u>=1){M.wp=0;M.wt=0;eGust.className='';if(M.crash===S.crashes){S.boost=Math.min(1,S.boost+.12);tone(520,.18,.12,'triangle',780);jobAdd('gust',1);}}else M.wk=Math.pow(Math.sin(Math.PI*u),.7);}}
}
function stormFrame(dt,rdt){
  const L=S.lv,M=STM;if(!L||S.lvN<=30)return;
  windFrame(dt);if(ROS.on)rosaFrame(rdt,dt);if(!M.ready)return;const fly=S.mode==='fly'&&!S.won&&!S.lost;
  for(let i=0;i<M.nb;i++){const b=M.bolts[i],sd=(pos.x-b.x)*b.dir.x+(pos.z-b.z)*b.dir.z,la=(pos.x-b.x)*b.lat.x+(pos.z-b.z)*b.lat.z,away=-sd;
    /* it strikes again and again, and once more just before you are there */
    if(GT>=b.next||fly&&!b.arm&&away>0&&away<S.speed*.34){if(away<S.speed*.34&&away>0)b.arm=true;b.last=GT;b.next=GT+b.per*(.8+.4*Math.random());b.m.material.uniforms.sd.value=Math.random()*50;
      const n=Math.max(0,1-Math.abs(sd)/900);if(sd<60&&n>.05){burst(3600,200,.32,.10+.55*n*n,.01);burst(420,46,1.6,.14+.5*n*n,.05);if(n>.6&&GT-(M.fl||0)>2.2&&!reduce){M.fl=GT;flashT=.1;U.flash.value=.3;}}}
    if(b.done||!fly)continue;
    if(sd>=0&&sd<70&&b.was<0&&b.was>-70){b.done=true;const d=Math.abs(la);if(d<BOLTR&&S.inv<=0)zapped();else if(d<BOLTR+13){S.boost=Math.min(1,S.boost+.4);S.lock=false;pop('Charged · boost','ring');tone(180,.35,.28,'sawtooth',1400);burst(5200,1400,.35,.35);react('bolt');jobAdd('bolt',1);}}
    b.was=sd;}
  for(let i=0;i<M.nf;i++){const f=M.falls[i];if(!f.on)continue;const v=Math.max(90,S.speed);
    if(S.mode==='rewind'){if(f.t>=0){f.t-=rdt*1.6;f.boom=0;if(f.t<0)f.t=-1;}f.done=false;f.near=1e9;}
    else if(f.t<0){if(fly&&f.s-GD.s<v*FALLT&&f.s-GD.s>40){f.t=0;burst(240,1300,1.5,.30);tone(1150,1.9,.075,'sawtooth',150);if(!f.said){f.said=true;react('fall');}}}
    else f.t+=dt;
    const t=Math.max(0,f.t),T0=FALLT*.95,y=f.y+FALLH-FALLH*Math.pow(t/T0,1.22);f.vy=t>0?-FALLH*1.22*Math.pow(t/T0,.22)/T0:0;
    f.p.set(f.x+Math.sin(GT*2+i)*(t>0?.6:2.4),Math.max(3,y),f.z);const down=y<=3;
    if(down&&!f.boom){f.boom=GT;const n=Math.max(0,1-Math.abs(f.s-GD.s)/260);burst(700,60,1.1,.25+.5*n);}
    const vis=f.s-GD.s<900;f.m.visible=vis&&!down&&t>0;f.l.visible=vis;f.W.visible=vis&&!down;f.m.position.set(f.p.x,f.p.y,f.p.z);f.m.material.uniforms.L.value=Math.min(95,8+Math.max(0,f.y+FALLH-y)*.8);
    f.W.position.set(f.p.x,f.p.y+1.5,f.p.z);f.W.scale.setScalar(t>0?17:26*(Math.sin(GT*19+i*3)>0?1:.35));f.B.visible=vis&&!down&&(t>0||f.s-GD.s<620);if(f.B.visible){f.B.position.set(f.x,1,f.z);f.B.scale.set(1,Math.max(1,f.p.y),1);f.B.material.opacity=(t>0?.85:.4)*(.6+.4*Math.sin(GT*(t>0?40:14)));}
    if(down){const u=(GT-f.boom)/.7;f.l.position.set(f.x,4,f.z);f.l.scale.setScalar(90*Math.min(1,u*4)+10);f.l.material.opacity=Math.max(0,1-u);f.l.material.color.setHex(0xffb060);}else{f.l.position.copy(f.p);f.l.scale.setScalar(t>0?34+7*Math.sin(GT*31):0.01);f.l.material.opacity=.7;f.l.material.color.setHex(0xff6a24);}
    if(fly&&!f.done&&f.t>0){f.near=Math.min(f.near,f.p.distanceTo(pos));if(GD.s>f.s+16){f.done=true;if(f.near<30){pop(f.near<14?'That was close':'Past the robot','shave');jobAdd('fall',1);}}}}
  for(let i=0;i<M.nm;i++){const m=M.masts[i];if(m.on||!fly||m.p.distanceTo(pos)>(ASSIST?31:27)+(S.lvN>38?-2:0))continue;m.on=true;m.at=GT;const r=keyRoot();burst(3200,700,.5,.30);[1,1.25,1.5,2].forEach((k,j)=>tone(r*k*2,.5,.16,'triangle',0,.10+j*.09));tone(620,.07,.09,'square',0,.5);S.boost=Math.min(1,S.boost+.15);pop('Mast on','gold');react('mast');jobAdd('mast',1);}
  if(M.nf||M.fd){const F=fleet('bots');if(!M.fd){F.eye.material.size=13;F.eye.material.color.setHex(0xff2a1c);F.fire.forEach(m=>{m.visible=true;});}M.fd=M.nf;fleetAt('bots',M.nf,fallsAt);}
  stormDraw(rdt);
}
/* the falling robots are drawn together with the ones on patrol */
function fallsAt(i,p,q){const f=STM.falls[i];if(!f.on||f.boom||f.s-GD.s>900)return -1;p.copy(f.p);const t=Math.max(0,f.t);q.setFromEuler(ptE.set(f.rx+t*3.1,f.rz+t*1.7,t*2.3+f.rz,'YXZ'));return 0;}
/* ---------- the morning, from level 41 on ----------
   hoop: so many rings of smoke beside your way on every street; Ada and Leo draw them. Through one: a second more, and some boost.
   bird: so many flocks of birds that drift across every street. Through one costs 3 seconds; close past it fills the boost.
   slot: [so many, how wide]: walls that rise out of the street in front of you, with one gap. They are as hard as any other wall.
   pane: so many mirrors across every street. With boost you break them and get the boost back; without it that costs 3 seconds.
   form: Rosa leads (rosa: 1 as well), the other four fly beside her, and your place is the ring of light behind them.
   red: somebody in that mirror has a red light in the cockpit. In a race a mistake costs speed, not time. */
const MO={hoops:[],flocks:[],slots:[],panes:[],nh:0,nb:0,ns:0,np:0,ready:false,slow:false,near:false,in:false,was:false,dist:0,birds:null,jet:null,eye:null,shards:null,sh:[],halo:null,form:false,solid:[],g:new V3(),b:[0,0,0,0,0],h:[0,0,0,0,0]};
const HOOPR=13,HOOPC=[[.74,1.12,1.02],[1.16,1.03,.80]],SLABW=54,SLABH=230,PANEH=23,FLOCKR=9.5,FORMR=16,FORMB=50,moU={t:{value:0},s:U.sunDir};
function mornMake(){
  const M=MO;if(M.ready)return;M.ready=true;const box=new THREE.BoxGeometry(1,1,1);
  /* a ring of smoke: soft at the edge, never quite round, and it opens when you fly through */
  const hg=new THREE.TorusGeometry(HOOPR,3.1,14,72);
  for(let i=0;i<4;i++){const m=new THREE.Mesh(hg,new THREE.ShaderMaterial({transparent:true,depthWrite:false,uniforms:{c:{value:new V3()},o:{value:1},k:{value:0},t:moU.t,s:moU.s},
    vertexShader:`uniform float k,t;varying vec3 n,e,w;varying float a;void main(){a=atan(position.y,position.x);vec3 c=vec3(cos(a),sin(a),0.)*${HOOPR}.,o=position-c;
  vec3 p=c*(1.+k*.8+.05*sin(a*2.+t*1.1)+.03*sin(a*3.-t*.7))+o*(.85+.3*sin(a*3.+t*.9)+.2*sin(a*7.-t*1.6)+.16*sin(a*15.+t*2.1)+k*1.7);p.z+=.9*sin(a*2.-t);vec4 m=modelViewMatrix*vec4(p,1.);n=normalize(normalMatrix*normal);e=normalize(-m.xyz);w=(modelMatrix*vec4(normal,0.)).xyz;gl_Position=projectionMatrix*m;}`,
    fragmentShader:'uniform vec3 c,s;uniform float o,t;varying vec3 n,e,w;varying float a;void main(){float f=abs(dot(normalize(n),normalize(e))),q=.5+.5*dot(normalize(w),s);float b=.5+.5*sin(a*9.+t*.8+2.*sin(a*4.-t*.5))*sin(f*5.+a*17.-t*1.3);gl_FragColor=vec4(c*(.80+.34*q),o*smoothstep(.05,1.,f)*(.55+.45*b));}'}));
    m.visible=false;m.renderOrder=3;scene.add(m);M.hoops.push({m,p:new V3(),done:false,at:0,c:0});}
  /* birds: a small body, and wings of two parts; the outer part comes a little later */
  {const N=24,v=[],T=(...p)=>v.push(...p);T(-.13,0,-.75, .13,0,-.75, 0,.05,-1.15);T(-.13,0,-.75, 0,-.10,.85, .13,0,-.75);T(-.22,.02,1.05, .22,.02,1.05, 0,0,.5);
   for(const q of [-1,1]){T(q*.1,0,-.55, q*.95,0,-.62, q*.1,0,.32);T(q*.95,0,-.62, q*.95,0,.05, q*.1,0,.32);T(q*.95,0,-.62, q*1.95,0,-.05, q*.95,0,.05);}
   const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));const ph=[];for(let i=0;i<N*3;i++)ph.push(Math.random()*6.28);g.setAttribute('ph',new THREE.InstancedBufferAttribute(new Float32Array(ph),1));
   M.birds=new THREE.InstancedMesh(g,new THREE.ShaderMaterial({side:THREE.DoubleSide,uniforms:{t:moU.t,s:moU.s},
    vertexShader:'attribute float ph;uniform float t;varying float q;varying vec3 w;void main(){float x=abs(position.x),k=t*(9.+2.*sin(ph*3.))+ph,f=sin(k)*.75+.12,g=sin(k-1.1);vec3 p=position;p.y+=min(x,.95)*f+max(0.,x-.95)*(f+g*.7);q=x;w=mat3(instanceMatrix)*normalize(vec3(-sign(position.x)*(x>.12?f:0.),1.,.25));gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(p,1.);}',
    fragmentShader:'uniform vec3 s;varying float q;varying vec3 w;void main(){float l=.5+.5*dot(normalize(w)*(gl_FrontFacing?1.:1.),s);vec3 c=mix(vec3(.42,.44,.56),vec3(1.,.98,.93),clamp(l*1.5-.2,0.,1.));c=mix(c,vec3(.13,.14,.18),smoothstep(1.35,1.8,q)*.85);gl_FragColor=vec4(c,1.);}'}),N*3);
   M.birds.frustumCulled=false;M.birds.count=0;M.birds.visible=false;scene.add(M.birds);M.nb1=N;
   for(let i=0;i<3;i++)M.flocks.push({p:new V3(),o:new V3(),lat:new V3(),dir:new V3(),s:0,ph:0,am:0,was:-999,done:false,go:0,b:Array.from({length:N},(_,j)=>{const r=Math.pow(Math.random(),.6)*FLOCKR;return {r,a:Math.random()*6.28,y:(Math.random()-.5)*2*Math.sqrt(Math.max(0,FLOCKR*FLOCKR-r*r))*.8,v:(.9+Math.random()*.7),z:2.3+Math.random()*1.1,w:Math.random()*6.28};})});}
  /* halden's walls: raw concrete, a sign that is polite, and a strip of light along the gap */
  const cv=document.createElement('canvas');cv.width=256;cv.height=1024;{const x=cv.getContext('2d'),R=mulberry(77);x.fillStyle='#8d8a84';x.fillRect(0,0,256,1024);
   for(let i=0;i<1500;i++){const v=Math.floor(110+R()*60);x.fillStyle='rgba('+v+','+(v-2)+','+(v-6)+',.22)';x.fillRect(R()*256,R()*1024,4+R()*34,3+R()*26);}
   x.strokeStyle='rgba(30,30,34,.55)';x.lineWidth=2;for(let y=0;y<=1024;y+=64){x.beginPath();x.moveTo(0,y);x.lineTo(256,y);x.stroke();}for(let X=0;X<=256;X+=64){x.beginPath();x.moveTo(X,0);x.lineTo(X,1024);x.stroke();}
   for(let i=0;i<60;i++){x.fillStyle='rgba(28,26,26,.10)';const X=R()*256,y=R()*900;x.fillRect(X,y,2+R()*7,40+R()*220);}
   const F='"Barlow Condensed","Arial Narrow",Arial,sans-serif',w=(t,y,s,c)=>{x.font='700 '+s+'px '+F;const m=x.measureText(t).width;if(m>216){s=Math.floor(s*216/m);x.font='700 '+s+'px '+F;}x.fillStyle=c;x.textAlign='center';x.fillText(t,128,y);};
   x.fillStyle='#c4121a';x.fillRect(0,150,256,196);w('CLOSED',214,84,'#fff');w('FOR YOUR',268,60,'#fff');w('SAFETY',328,72,'#fff');w('HALDEN',392,48,'#26282e');}
  const ct=new THREE.CanvasTexture(cv);ct.encoding=THREE.sRGBEncoding;ct.anisotropy=adTex.anisotropy;const cm=new THREE.MeshStandardMaterial({map:ct,roughness:.95,metalness:0}),cs=new THREE.MeshStandardMaterial({color:0x7d7a75,roughness:.95}),strip=new THREE.MeshBasicMaterial({color:0xffb347});M.strip=strip;
  for(let i=0;i<2;i++){const G=new THREE.Group(),q=[-1,1].map(()=>{const m=new THREE.Mesh(box,[cs,cs,cs,cs,cm,cm]),l=new THREE.Mesh(box,strip);m.scale.set(SLABW,SLABH,10);l.scale.set(1.1,SLABH,10.6);G.add(m,l);return [m,l];});G.visible=false;scene.add(G);M.slots.push({G,q,p:new V3(),lat:new V3(),dir:new V3(),s:0,w:26,top:0,was:-999,done:false,at:0});}
  /* mirrors: they show a street, the sky behind you, and you */
  const pu=()=>mkU({p:{value:new V3()},n:{value:new V3()},l:{value:new V3()},sd:{value:0}});
  for(let i=0;i<2;i++){const m=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShaderMaterial({uniforms:pu(),side:THREE.DoubleSide,depthWrite:false,
    vertexShader:'varying vec3 w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}',
    fragmentShader:COMMON+`varying vec3 w;uniform vec3 p,n,l;uniform float sd;
void main(){vec3 V=normalize(w-camPos),R=reflect(V,n);float x=dot(w-p,l);vec2 q=vec2(x,w.y-p.y)/vec2(12.,11.5),c=floor(q),f=fract(q);
  R=normalize(R+l*(hash(c+sd)-.5)*.045+vec3(0.,(hash(c+9.7)-.5)*.045,0.));
  float rx=dot(R,l),rz=max(.03,dot(R,n)),ry=R.y,W=40.,tw=abs(rx)<1e-3?1e5:((rx>0.?W:-W)-x)/rx,tg=ry<-1e-3?-w.y/ry:1e5,t=min(tw,tg);
  vec3 sk=skyBase(vec3(R.x,max(R.y,.01),R.z)),col=sk;float sn=max(0.,dot(R,sunDir));col+=sunCol*(pow(sn,1400.)*9.+pow(sn,60.)*.22)*shadowK;
  float z=rz*t;
  if(tw<tg){float hy=w.y+ry*tw,b=floor(z/54.),s=rx>0.?1.:0.,hb=70.+200.*hash(vec2(b,s+sd));
    if(hy<hb&&fract(z/54.)>.10){vec2 g=abs(fract(vec2(z/3.6,hy/3.9))-.5);float fr=max(step(.38,g.x),step(.34,g.y));vec3 N=l*(s>.5?-1.:1.),wl=mix(vec3(.40,.34,.30),vec3(.26,.30,.36),hash(vec2(b,7.+s)));
      vec3 a=wl*(ambCol*1.3+sunCol*max(0.,dot(N,sunDir))*.35*shadowK*step(.35,hash(vec2(b,3.)))),v=skyBase(reflect(R,N))*.5;fr=mix(fr,.45,smoothstep(120.,420.,t));col=mix(v,a,fr);}
    else t=4000.;}
  else if(tg<1e4){float X=x+rx*tg;col=vec3(.075,.078,.085)*(ambCol*2.+sunCol*.22);col=mix(col,vec3(.5)*(ambCol+sunCol*.2),step(abs(abs(X)-.4),.18)*step(.5,fract(z/14.))*(1.-smoothstep(80.,300.,t)));col=mix(col,sk*.6,.35*wet+.12);}
  col=mix(col,skyHor*.92,1.-exp(-min(t,4000.)*.0016)*step(t,3999.)-step(4000.,t)*0.);
  if(t>=4000.)col=sk+sunCol*(pow(sn,1400.)*9.+pow(sn,60.)*.22)*shadowK;
  col=col*vec3(.90,.97,1.)+vec3(.012,.018,.022);float e=min(min(f.x,1.-f.x)*12.,min(f.y,1.-f.y)*11.5);col*=.45+.55*smoothstep(.05,.22,e);
  col+=skyHor*.16*smoothstep(.06,0.,abs(fract((x+w.y*.6)/38.+time*.06)-.5)-.04);
  gl_FragColor=vec4(finish(col,V,length(w-camPos)),1.);}`})),d=new THREE.Mesh(m.geometry,new THREE.MeshBasicMaterial({colorWrite:false,side:THREE.DoubleSide})),F=new THREE.Group(),fm=new THREE.MeshStandardMaterial({color:0x1b222e,metalness:.6,roughness:.35});
   for(let k=0;k<4;k++)F.add(new THREE.Mesh(box,fm));m.material.stencilRef=1;m.material.stencilZPass=THREE.ReplaceStencilOp;m.renderOrder=1;d.renderOrder=3;for(const o of [m,d,F]){o.visible=false;o.frustumCulled=false;scene.add(o);}
   M.panes.push({m,d,F,p:new V3(),lat:new V3(),dir:new V3(),s:0,a:0,b:0,was:-999,done:false});}
  /* the one in the mirror: your own jet once more, drawn only where there is mirror */
  {const J=M.jet=plane.clone();J.matrixAutoUpdate=false;const hid=[];J.traverse(o=>{if(o.isGroup&&o!==J&&o.name!=='burn')hid.push(o);});hid.forEach(o=>o.parent&&o.parent.remove(o));const st=m=>{m=m.clone();m.transparent=false;m.stencilWrite=true;m.stencilFunc=THREE.EqualStencilFunc;m.stencilRef=1;return m;};
   J.traverse(o=>{if(o.material){o.userData.of=o.material;o.material=st(o.material);o.renderOrder=2;o.frustumCulled=false;}o.visible=true;});
   const ec=document.createElement('canvas');ec.width=ec.height=64;{const x=ec.getContext('2d'),g=x.createRadialGradient(32,32,0,32,32,32);g.addColorStop(0,'rgba(255,190,170,1)');g.addColorStop(.16,'rgba(255,50,30,1)');g.addColorStop(.34,'rgba(255,14,4,.72)');g.addColorStop(1,'rgba(255,0,0,0)');x.fillStyle=g;x.fillRect(0,0,64,64);}
   const e=M.eye=new THREE.Sprite(st(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(ec),depthWrite:false,depthTest:false})));e.renderOrder=2.5;e.position.set(0,1.05,-4.9);e.material.transparent=true;e.scale.setScalar(5.2);J.add(e);J.visible=false;scene.add(J);}
  /* what is left of a mirror */
  {const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-.6,-.5,0,.7,-.3,0,-.1,.8,0],3));g.setAttribute('normal',new THREE.Float32BufferAttribute([0,0,1,0,0,1,0,0,1],3));
   M.shards=new THREE.InstancedMesh(g,new THREE.ShaderMaterial({side:THREE.DoubleSide,uniforms:mkU(),vertexShader:'varying vec3 n,w;void main(){vec4 p=instanceMatrix*vec4(position,1.);n=mat3(instanceMatrix)*normal;w=p.xyz;gl_Position=projectionMatrix*viewMatrix*p;}',
    fragmentShader:COMMON+'varying vec3 n,w;void main(){vec3 V=normalize(w-camPos),N=normalize(n),R=reflect(V,N);float s=pow(max(0.,abs(dot(R,sunDir))),26.);gl_FragColor=vec4(finish(skyBase(vec3(R.x,abs(R.y),R.z))*vec3(.82,.92,1.)+sunCol*s*1.6,V,0.),1.);}'}),110);
   M.shards.frustumCulled=false;M.shards.visible=false;scene.add(M.shards);for(let i=0;i<110;i++)M.sh.push({p:new V3(),v:new V3(),r:new V3(),w:new V3(),k:1});M.st=0;}
  /* your place in the formation */
  {const G=M.halo=new THREE.Group(),t=new THREE.Mesh(new THREE.TorusGeometry(12,.34,8,60),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.9})),u=new THREE.Mesh(new THREE.TorusGeometry(12,1.3,8,60),new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.25,blending:THREE.AdditiveBlending,depthWrite:false}));
   const x=new THREE.Mesh(t.geometry,new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:.16,depthTest:false,depthWrite:false}));x.renderOrder=6;G.add(t,u,x);G.visible=false;scene.add(G);}
}
function slabsOff(){for(const e of MO.solid){const i=e.list.indexOf(e);if(i>=0)e.list.splice(i,1);}MO.solid.length=0;}
function mornOff(){const M=MO;slabsOff();M.nh=M.nb=M.ns=M.np=0;M.slow=M.near=M.in=M.was=M.look=false;if(M.form){M.form=false;fleetAt('people',0);fiveCol(false);}if(!M.ready)return;
  for(const h of M.hoops)h.m.visible=false;for(const s of M.slots)s.G.visible=false;for(const p of M.panes)p.m.visible=p.d.visible=p.F.visible=false;M.birds.visible=M.jet.visible=M.shards.visible=M.halo.visible=false;M.st=0;}
/* what waits in the next street */
function mornLeg(){
  const L=S.lv,M=MO;if(!L||S.lvN<=40)return;slabsOff();M.nh=M.nb=M.ns=M.np=0;
  if(L.form&&!M.form){fleet('people');fiveCol(true);M.form=true;}
  if(L.hoop||L.bird||L.slot||L.pane||L.form)mornMake();else return;
  const len=routeLen,c=route.length===3?Math.abs(route[1].x-route[0].x)+Math.abs(route[1].z-route[0].z):-999,gap=onGapLeg();
  /* what stands in your way: with room between, straight in front of you, and not right behind a corner or close before one */
  let q=[];if(S.gates&&!gap){for(let i=0;i<(L.bird||0);i++)q.push('b');for(let i=0;i<(L.slot?L.slot[0]:0);i++)q.push('s');for(let i=0;i<(L.pane||0);i++)q.push('p');}
  const room=Math.max(1,Math.floor((len-260)/200));for(let i=q.length-1;i>0;i--){const j=Math.floor(LEG()*(i+1));[q[i],q[j]]=[q[j],q[i]];}q=q.slice(0,room);const n=q.length,used=[];
  q.forEach((k,i)=>{const s0=225+(len-345)*(i+.3+.4*LEG())/n,A=k==='b'?110:k==='s'?235:150,B=k==='b'?75:k==='s'?170:195,free=s=>s>215&&s<len-(k==='b'?90:115)&&(s<c-B||s>c+A)&&used.every(u=>Math.abs(u-s)>150)&&roomAt(s);
    let s=0;for(let e=0;e<=360&&!s;e+=20)for(const d of [e,-e])if(free(s0+d)){s=s0+d;break;}if(!s)return;used.push(s);routeAt(s);const tx=rt.x,tz=rt.z,y=rp.y+wayY(s);
    if(k==='b'){const f=M.flocks[M.nb++];f.o.set(rp.x,Math.max(26,y+(LEG()-.5)*12),rp.z);f.dir.set(tx,0,tz);f.lat.set(-tz,0,tx);Object.assign(f,{s,ph:LEG()*6.28,am:12+6*LEG(),was:-999,done:false,go:0});}
    else if(k==='s'){const f=M.slots[M.ns++],off=(LEG()-.5)*2*(8+3*LEG()),w=L.slot[1]+(ASSIST?3:0);f.p.set(rp.x-tz*off,0,rp.z+tx*off);f.dir.set(tx,0,tz);f.lat.set(-tz,0,tx);Object.assign(f,{s,w,off,top:y+52,was:-999,done:false,at:GT});
      f.G.position.copy(f.p);f.G.rotation.y=Math.atan2(-tx,-tz);f.q.forEach(([m,l],j)=>{const d=(j?1:-1);m.position.set(d*(w/2+SLABW/2),0,0);l.position.set(d*(w/2+.2),0,0);
        const a=d*(w/2),b=d*(w/2+SLABW),r=G=>[G===0?Math.min(f.p.x-tz*a-Math.abs(tx)*5,f.p.x-tz*b-Math.abs(tx)*5):Math.max(f.p.x-tz*a+Math.abs(tx)*5,f.p.x-tz*b+Math.abs(tx)*5),G===0?Math.min(f.p.z+tx*a-Math.abs(tz)*5,f.p.z+tx*b-Math.abs(tz)*5):Math.max(f.p.z+tx*a+Math.abs(tz)*5,f.p.z+tx*b+Math.abs(tz)*5)],lo=r(0),hi=r(1),e=[lo[0],hi[0],lo[1],hi[1],0,f.top];
        e.list=grid[Math.max(0,Math.min(N-1,Math.floor(((lo[1]+hi[1])/2+HALF)/CELL)))*N+Math.max(0,Math.min(N-1,Math.floor(((lo[0]+hi[0])/2+HALF)/CELL)))];e.list.push(e);M.solid.push(e);});
      /* the sparks lead through the gap, and nothing hangs in the wall */
      for(let j=0;j<spN;j++){const dx=spPos[j*3]-rp.x,dz=spPos[j*3+2]-rp.z,al=dx*tx+dz*tz,la=dx*-tz+dz*tx;if(Math.abs(al)<95&&Math.abs(la)<45){const u=Math.min(1,(95-Math.abs(al))/45),v=(off-la)*u;spPos[j*3]+=-tz*v;spPos[j*3+2]+=tx*v;}}spGeo.attributes.position.needsUpdate=true;
      for(const o of [...orbs,...caches,goldR])if(o.visible&&boxDist(o.position.x,o.position.y,o.position.z)<8)o.visible=false;}
    else{const f=M.panes[M.np++];f.p.set(rp.x,Math.max(PANEH+3,y),rp.z);f.dir.set(tx,0,tz);f.lat.set(-tz,0,tx);Object.assign(f,{s,was:-999,done:false,at:GT});for(const j of [-1,1]){let e=8;while(e<48&&boxDist(rp.x-tz*j*e,f.p.y,rp.z+tx*j*e)>.6)e+=1;f[j<0?'a':'b']=e;}
      const W=f.a+f.b,mx=(f.b-f.a)/2,x=f.p.x-tz*mx,z=f.p.z+tx*mx,h=Math.atan2(-tx,-tz);for(const o of [f.m,f.d,f.F]){o.position.set(x,f.p.y,z);o.rotation.y=h;}f.m.scale.set(W,PANEH*2,1);f.d.scale.copy(f.m.scale);[[0,PANEH,W,1.5],[0,-PANEH,W,1.5],[-W/2,0,1.5,PANEH*2],[W/2,0,1.5,PANEH*2]].forEach(([a,b,sx,sy],j)=>{f.F.children[j].position.set(a,b,0);f.F.children[j].scale.set(sx,sy,1.6);});
      const u=f.m.material.uniforms;u.p.value.copy(f.p);u.n.value.set(-tx,0,-tz);u.l.value.copy(f.lat);u.sd.value=Math.floor(LEG()*90);}});
  if(L.hoop&&!gap)for(let i=0;i<L.hoop;i++)for(let t=0;t<9;t++){const s=Math.max(190,len*(.18+.7*(i+LEG()*.8)/L.hoop))+t*14;if(s>len-90||Math.abs(s-c)<60||used.some(u=>Math.abs(u-s)<70))continue;const o=offLine(s,9,13,(LEG()-.5)*44,16);if(!o)continue;
      const h=M.hoops[M.nh++];h.p.set(...o);h.done=false;h.at=0;h.c=M.nh%2;h.m.position.copy(h.p);h.m.rotation.set(0,Math.atan2(rt.x,rt.z)+(LEG()-.5)*.3,0);h.m.material.uniforms.c.value.fromArray(HOOPC[h.c]);break;}
  M.hoops.forEach((h,i)=>{h.m.visible=i<M.nh;});M.slots.forEach((f,i)=>{f.G.visible=i<M.ns;});M.panes.forEach((f,i)=>{f.m.visible=f.d.visible=f.F.visible=i<M.np;});M.birds.visible=M.nb>0;M.birds.count=M.nb*M.nb1;
  if(M.ns){burst(120,46,1.5,.55);tone(52,1.3,.35,'sawtooth',34);}
  if(M.np)M.jet.traverse(o=>{const f=o.userData.of;if(f&&f.color)o.material.color.copy(f.color);});
  mornDraw(0);
}
function mornDraw(rdt){
  const M=MO;moU.t.value=GT;
  for(let i=0;i<M.nh;i++){const h=M.hoops[i],u=h.m.material.uniforms,k=h.done?(GT-h.at)/1.1:0;u.k.value=k<=0?0:1-Math.pow(1-Math.min(1,k),2);u.o.value=h.done?Math.max(0,1-k)*.9:.92;if(k>=1)h.m.visible=false;}
  if(M.nb){for(let i=0;i<M.nb;i++){const f=M.flocks[i],g=f.go?GT-f.go:0,x=f.am*Math.sin(GT*.62+f.ph),vx=Math.cos(GT*.62+f.ph)>0?1:-1;f.p.copy(f.o).addScaledVector(f.lat,x);f.p.y+=3*Math.sin(GT*.8+f.ph);
      f.b.forEach((b,j)=>{const a=b.a+GT*b.v*(1+g*.6),r=b.r*(1+g*2.6)+g*9,s=Math.max(0,1-Math.max(0,g-1.6)/.8);nP.set(f.p.x+Math.cos(a)*r,f.p.y+b.y*(1+g*1.8)+.8*Math.sin(GT*1.3+b.w)+g*g*9,f.p.z+Math.sin(a)*r);
        nQ.setFromEuler(ptE.set(.12*Math.sin(GT*1.7+b.w),-a-(b.v>0?Math.PI:0),.35,'YXZ'));M.birds.setMatrixAt(i*M.nb1+j,nM.compose(nP,nQ,nS.setScalar(b.z*s)));});}
    M.birds.instanceMatrix.needsUpdate=true;}
  for(let i=0;i<M.ns;i++){const f=M.slots[i],u=Math.min(1,(GT-f.at)/1.0),e=1-Math.pow(1-u,3);f.G.position.y=f.top-SLABH/2-(1-e)*(f.top+4);}
  if(M.ns)M.strip.color.setRGB(1,.70+.22*Math.sin(GT*7),.28+.2*Math.sin(GT*7));
  let c=-1;for(let i=0;i<M.np;i++){const f=M.panes[i],u=Math.min(1,(GT-f.at)/.7),k=Math.max(.02,1-Math.pow(1-u,3));if(!f.done){f.m.scale.y=f.d.scale.y=PANEH*2*k;f.F.scale.y=k;}if(!f.done&&f.s>GD.s-4&&(c<0||f.s<M.panes[c].s))c=i;}
  const lk=c>=0&&!GD.corner&&M.panes[c].s-GD.s<340;if(lk!==!!M.look){M.look=lk;beam.visible=beamX.visible=ghost.visible=!lk;}
  M.jet.visible=c>=0&&plane.visible;for(let i=0;i<M.np;i++)M.panes[i].m.material.stencilWrite=i===c;
  if(c>=0){const f=M.panes[c],n=f.dir,d=2*(n.x*f.p.x+n.z*f.p.z),e=nM.elements;plane.updateMatrixWorld();nM.set(1-2*n.x*n.x,0,-2*n.x*n.z,d*n.x,0,1,0,0,-2*n.x*n.z,0,1-2*n.z*n.z,d*n.z,0,0,0,1);M.jet.matrix.multiplyMatrices(nM,plane.matrixWorld).scale(nS.setScalar(1+1.3*Math.min(1,Math.max(0,(f.s-GD.s-12)/70))));M.jet.matrixWorldNeedsUpdate=true;
    const b=M.jet.getObjectByName('burn');if(b)b.scale.copy(burn.scale);M.eye.visible=!!(S.lv&&S.lv.red);if(M.eye.visible)M.eye.material.opacity=.82+.18*Math.sin(GT*5);}
  if(M.st>0){M.st-=rdt;M.shards.visible=M.st>0;for(let i=0;i<M.sh.length;i++){const s=M.sh[i];s.v.y-=30*rdt;s.p.addScaledVector(s.v,rdt);s.r.addScaledVector(s.w,rdt);M.shards.setMatrixAt(i,nM.compose(s.p,nQ.setFromEuler(ptE.set(s.r.x,s.r.y,s.r.z,'XYZ')),nS.setScalar(s.k*Math.min(1,M.st*2))));}M.shards.instanceMatrix.needsUpdate=true;}
}
/* a mirror breaks: with boost you wanted it, without it you did not */
function paneBreak(f,ok){
  const M=MO;f.done=true;f.m.visible=f.d.visible=false;f.F.visible=true;M.jet.visible=false;M.st=1.7;M.shards.visible=true;const v=S.speed;
  for(const s of M.sh){const a=(Math.random()-.5)*2,b=(Math.random()-.5)*2,x=a*Math.abs(a)*36,y=b*PANEH*.95;s.p.copy(pos).addScaledVector(f.lat,x).addScaledVector(f.dir,4+Math.random()*8);s.p.y=f.p.y+y;const near=Math.max(0,1-Math.hypot(x,s.p.y-pos.y)/16);
    s.v.copy(f.dir).multiplyScalar(v*(.35+.75*near+.25*Math.random())).addScaledVector(f.lat,x*.5+(Math.random()-.5)*26);s.v.y=(s.p.y-pos.y)*.6+(Math.random()-.3)*26;s.r.set(Math.random()*6,Math.random()*6,Math.random()*6);s.w.set((Math.random()-.5)*16,(Math.random()-.5)*16,(Math.random()-.5)*16);s.k=.7+Math.pow(Math.random(),2)*4.2;}
  burst(7200,2600,.55,.75);burst(9800,6200,1.3,.28,.05);for(let i=0;i<7;i++)tone(2400+Math.random()*3600,.22+.3*Math.random(),.07,'sine',0,.04+i*.055*(1+Math.random()));
  if(ok){S.boost=Math.min(1,S.boost+.38);S.lock=false;S.punch=1;buzz([20,20,20]);pop('Mirror broken · boost','ring');react('pane');jobAdd('glass',1);}
  else{S.clean=0;if(S.lv.race)S.speed*=.62;else S.time=Math.max(.1,S.time-3);flashScreen(.5);buzz([50,30,70]);pop('No boost'+(S.lv.race?'':' · −3 s'),'shave big');burst(300,60,.5,.6);react('glass',true);}
}
/* the five in formation: along Rosa's way, a little behind her and to the side */
function formAt(d,side,up,o){const L=ROS.L;p2Soft(d-6,p2A,L);const ax=p2A.x,ay=p2A.y,az=p2A.z;p2Soft(d+6,p2A,L);const dx=p2A.x-ax,dz=p2A.z-az,l=Math.hypot(dx,dz)||1,cx=(ax+p2A.x)/2,cz=(az+p2A.z)/2,y=Math.max(14,(ay+p2A.y)/2+up);
  let k=side;for(let i=0;i<4&&boxDist(cx-dz/l*k,y,cz+dx/l*k)<9;i++)k*=.6;o.p.set(cx-dz/l*k,y,cz+dx/l*k);o.h=Math.atan2(-dx,-dz);o.c=Math.atan2(p2A.y-ay,l);o.dx=dx/l;o.dz=dz/l;return o;}
const FPL=[[0,0,0],[-15,-2,13],[15,-2,13],[-28,-5,27],[28,-5,27]],fO={p:new V3(),h:0,c:0,dx:0,dz:0};
function formFrame(rdt,dt){
  const M=MO,R=ROS;if(!R.on||!R.L.length)return;const sw=GD.corner&&GD.corner<190?.35:1,fin=Math.min(1,Math.max(0,GD.left-30)/190);M.k=(M.k===undefined?1:M.k)+(Math.min(sw,fin)-(M.k===undefined?1:M.k))*Math.min(1,dt*2.4);
  /* your place: it moves a little, as every formation does */
  formAt(R.d-FORMB,(12*Math.sin(GT*.47+1)+4*Math.sin(GT*1.13))*M.k,(7*Math.sin(GT*.61)+2)*M.k,fO);M.g.copy(fO.p);M.halo.visible=S.mode!=='over'&&!S.won&&!S.lost;M.halo.position.copy(M.g);M.halo.rotation.set(0,fO.h,0);
  rel.copy(pos).sub(M.g);const al=rel.x*fO.dx+rel.z*fO.dz,la=Math.sqrt(Math.max(0,rel.lengthSq()-al*al));M.dist=la;M.in=la<FORMR+(ASSIST?3:0)&&Math.abs(al)<50&&S.mode==='fly';
  const H=M.halo.children,c=M.in?0xffc65a:0xffffff;H.forEach((m,i)=>{m.material.color.setHex(c);m.material.opacity=[.95,M.in?.55:.2,.16][i];});M.halo.scale.setScalar(1+(M.in?.02:.045)*Math.sin(GT*(M.in?3:6)));
  if(S.mode==='fly'&&!S.introFly&&dt>0){if(M.in){S.boost=Math.min(1,S.boost+dt*.10);jobAdd('form',dt);}if(M.in&&!M.was){tone(keyRoot()*2,.3,.14,'triangle');tone(keyRoot()*3,.5,.12,'triangle',0,.09);react('place');}M.was=M.in;}
  fleetAt('people',5,(i,p,q)=>{if(!i)return -1;const f=FPL[i];formAt(R.d-f[2],R.side*.5+f[0]*(.55+.45*Math.max(.3,M.k)),f[1]+1.3*Math.sin(GT*1.1+i*2),fO);p.copy(fO.p);const w=dt>0?Math.max(-1,Math.min(1,wrapA(fO.h-M.h[i])/dt*1.5)):M.b[i];M.b[i]+=(w-M.b[i])*Math.min(1,dt*5);M.h[i]=fO.h;q.setFromEuler(ptE.set(fO.c,fO.h,M.b[i],'YXZ'));return 34;});
}
function mornFrame(dt,rdt){
  const L=S.lv,M=MO;if(!L||S.lvN<=40)return;const fly=S.mode==='fly'&&!S.won&&!S.lost,ln=S.speed;M.slow=M.near=false;if(!M.ready)return;
  if(M.form)formFrame(rdt,dt);
  for(let i=0;i<M.nh;i++){const h=M.hoops[i];if(h.done||!fly||h.p.distanceTo(pos)>HOOPR+(ASSIST?4:1))continue;h.done=true;h.at=GT;if(!S.p2)S.time+=1;S.boost=Math.min(1,S.boost+.15);const r=keyRoot()*2;burst(900,240,.5,.3);[1,1.25,1.5].forEach((k,j)=>tone(r*k*(h.c?1.5:1),.35,.13,'triangle',0,j*.06));pop('Smoke ring'+(S.p2?'':' · +1 s'),'ring');react('hoop');jobAdd('smoke',1);}
  for(let i=0;i<M.nb;i++){const f=M.flocks[i],sd=(pos.x-f.p.x)*f.dir.x+(pos.z-f.p.z)*f.dir.z;if(!f.done&&fly&&sd>=0&&sd<70&&f.was<0&&f.was>-70){f.done=true;f.go=GT;const la=(pos.x-f.p.x)*f.lat.x+(pos.z-f.p.z)*f.lat.z,d=Math.hypot(la,pos.y-f.p.y);
      burst(3600,1500,.7,.35);for(let j=0;j<5;j++)tone(2600+Math.random()*1500,.07,.06,'triangle',1800+Math.random()*900,j*.06+Math.random()*.04);
      if(d<FLOCKR+.5&&S.inv<=0){S.clean=0;if(L.race)S.speed*=.72;else S.time=Math.max(.1,S.time-3);pop('Into the birds'+(L.race?'':' · −3 s'),'shave big');buzz([30,20,30]);flashScreen(.35);react('flock',true);}
      else if(d<34){S.boost=Math.min(1,S.boost+.3);S.lock=false;pop('Past the birds · boost','ring');react('bird');jobAdd('bird',1);}}f.was=sd;}
  let up=false;
  for(let i=0;i<M.ns;i++){const f=M.slots[i],sd=(pos.x-f.p.x)*f.dir.x+(pos.z-f.p.z)*f.dir.z,la=(pos.x-f.p.x)*f.lat.x+(pos.z-f.p.z)*f.lat.z,low=pos.y<f.top;
    if(fly&&low&&sd>-260&&sd<20)M.near=true;if(fly&&low&&sd>-Math.max(70,ln*.5)&&sd<8&&Math.abs(la)<34)M.slow=true;
    if(fly&&low&&sd>-ln*.75&&sd<9&&Math.abs(la)<f.w/2+3&&Math.abs(wrapA(S.heading-Math.atan2(-f.dir.x,-f.dir.z)))<.5)up=true;
    if(!f.done&&fly&&sd>=5&&f.was<5&&f.was>-60){f.done=true;if(low&&Math.abs(la)<f.w/2){S.time+=1;S.boost=Math.min(1,S.boost+.35);S.lock=false;S.punch=1;burst(1400,160,.6,.5);tone(110,.5,.25,'sine',55);pop('Through the gap · +1 s','stunt big');buzz([15,25,15]);react('slot');jobAdd('slot',1);}}f.was=sd;}
  if(!(S.p2&&S.p2.c.last))S.knife+=((up?1:0)-S.knife)*(1-Math.exp(-dt*(up?8:6)));
  for(let i=0;i<M.np;i++){const f=M.panes[i],sd=(pos.x-f.p.x)*f.dir.x+(pos.z-f.p.z)*f.dir.z,la=(pos.x-f.p.x)*f.lat.x+(pos.z-f.p.z)*f.lat.z;if(!f.done&&fly&&sd>=-3&&f.was<-3&&f.was>-70&&la>-f.a-3&&la<f.b+3&&Math.abs(pos.y-f.p.y)<PANEH+1)paneBreak(f,S.burnOn);f.was=sd;}
  mornDraw(rdt);
}
/* a gate that moves: up and down, from the moment it is the next one. A gate that closes gets smaller all the way to it */
const gateK=()=>S.lv&&S.lv.shut?1-(1-S.lv.shut)*Math.max(0,Math.min(1,(GT-S.legT)*S.lv.v/routeLen)):1;
function gateFrame(){
  const L=S.lv,G=ringM[0];if(!L||!G.visible)return;
  if(L.move){const y=Math.max(30,course[0].y+L.move*Math.sin((GT-S.legT)*1.15));G.position.y=ghost.position.y=perfRing.position.y=y;}
  if(L.shut){const k=(1-gateK())/(1-L.shut);G.material.color.setRGB(.37+.63*k,1-.62*k,.84-.70*k);}
}
function tintGates(col){ringM.forEach(m=>m.material.color.setHex(col));ghost.material.color.setHex(col);beam.material.color.setHex(col);beamX.material.color.setHex(col);}
function layoutLeg(){
  /* one draw per leg from the run stream seeds this leg's extras, so upgrades that add caches or rings never shift later gates */
  LEG=mulberry(Math.floor(RNG.course()*4294967296));
  const a=S.last,b=course[0];buildRoute(a,b);if(S.p2)p2Course(a,b,course[1]);if(S.story)boardsAhead(a,b,course[1]);
  nodePos(b,ringM[0].position);nodePos(course[1],ringM[1].position);
  const e=route[route.length-2],B=route[route.length-1];
  ringM[0].rotation.set(0,Math.atan2(B.x-e.x,B.z-e.z),0);ringM[0].visible=true;gN.set(B.x-e.x,0,B.z-e.z).normalize();
  ringM[1].rotation.set(0,Math.atan2(ringM[1].position.x-B.x,ringM[1].position.z-B.z),0);ringM[1].visible=true;
  ghost.position.copy(ringM[0].position);ghost.rotation.copy(ringM[0].rotation);ghost.visible=true;
  perfRing.position.copy(ringM[0].position);perfRing.rotation.copy(ringM[0].rotation);perfRing.visible=true;
  beam.position.set(B.x,900,B.z);beamX.position.copy(beam.position);beam.visible=beamX.visible=true;
  const gold=S.ev==='gold';tintGates(gold?GC:RC);
  layoutArrows();
  /* sparks every 32 m, weaving a little; none inside a skybridge */
  /* on the way to the gap the sparks fly straight, and nothing else distracts */
  const gapLeg=onGapLeg();
  spN=0;const sec=S.sector,sc=gold?[1,.8,.3]:[.37,1,.84];
  for(let s=70;s<routeLen-45&&spN<SPK;s+=32){
    routeAt(s);const px=-rt.z,pz=rt.x,w=gapLeg?0:9*Math.sin(s/75),x=rp.x+px*w,z=rp.z+pz*w,y=rp.y+(gapLeg?0:5*Math.sin(s/46));
    if(boxDist(x,y,z)<(gapLeg?6:9))continue;
    spPos[spN*3]=x;spPos[spN*3+1]=y;spPos[spN*3+2]=z;spCol[spN*3]=sc[0];spCol[spN*3+1]=sc[1];spCol[spN*3+2]=sc[2];spOn[spN]=1;spN++;}
  for(let i=spN;i<SPK;i++){spPos[i*3+1]=-9999;spOn[i]=0;}
  spGeo.attributes.position.needsUpdate=true;spGeo.attributes.color.needsUpdate=true;sparks.visible=true;
  /* one to three specials per leg, a little off the line */
  const no=1+(LEG()<.5?1:0)+(LEG()<.2?1:0);
  orbs.forEach((o,i)=>{o.visible=false;if(i>=no)return;
    const q=offLine(routeLen*(.22+.6*(i+LEG()*.8)/no),14,8,(LEG()-.5)*36,12);if(!q)return;
    const r=LEG(),type=r<.42?'time':r<.72?'boost':r<.88?'focus':'gold',c=ORB[type];
    o.position.set(q[0],q[1],q[2]);o.material.color.setRGB(c[0],c[1],c[2]);o.userData.halo.material.color.setRGB(c[0],c[1],c[2]);o.userData.type=type;o.visible=true;});
  /* loot caches: sometimes one, three in a Cache Storm */
  const nc=S.ev==='storm'?S.lv?2:3:(LEG()<.27+.12*lv('lucky')?1:0);
  caches.forEach((c,i)=>{c.visible=false;if(i>=nc)return;
    for(let t=0;t<5;t++){const q=offLine(routeLen*(.25+.55*(i+LEG()*.8)/nc),10,12,(LEG()-.5)*26,14);if(q){c.position.set(q[0],q[1],q[2]);c.visible=true;break;}}});
  /* the gold ring: lower and off to one side, so taking it is a choice */
  goldR.visible=false;
  if(routeLen>500&&LEG()<(gold?1:.3+.25*lv('golden'))){
    for(let t=0;t<8;t++){const s=routeLen*(.35+.35*LEG());routeAt(s);const side=LEG()<.5?-1:1,off=8+LEG()*12;
      const x=rp.x-rt.z*side*off,z=rp.z+rt.x*side*off,y=Math.max(20,rp.y-16-LEG()*30),ry=Math.atan2(rt.x,rt.z);
      if(boxDist(x,y,z)<17)continue;
      goldR.position.set(x,y,z);goldR.rotation.set(0,ry,0);goldR.visible=true;break;}
  }
  /* helicopters */
  const rotor=S.ev==='rotor',nh=S.lv?S.lv.heli||(rotor?3:0):rotor?3:Math.min(3,sec>=1?1+Math.floor((sec-1)/2)+(sec>=5?1:0):0);
  helis.forEach((h,i)=>{h.visible=false;if(i>=nh)return;
    const s=routeLen*(.3+.55*(i+LEG()*.7)/nh);routeAt(s);const side=LEG()<.5?-1:1,off=rotor?LEG()*8:7+LEG()*10;
    const x=rp.x-rt.z*side*off,z=rp.z+rt.x*side*off,y=Math.max(30,rp.y+(LEG()-.5)*20),u=h.userData;
    if(boxDist(x,y,z)<16)return;
    u.base.set(x,y,z);u.lat.set(-rt.z,0,rt.x);u.ph=LEG()*6.28;u.sw=rotor?1:0;
    h.position.set(x,y,z);h.rotation.y=Math.atan2(-rt.x,-rt.z)+Math.PI;h.visible=true;});
  /* the pacer starts from the gate you just passed */
  if(S.ev==='duel'){routeAt(0);S.duel={s:0,v:baseSpeed()*S.parK,done:false,doneT:0,h:Math.atan2(-rt.x,-rt.z),b:0,side:(pos.x-rp.x)*-rt.z+(pos.z-rp.z)*rt.x>0?-13:13};pacer.visible=true;}
  else{S.duel=null;pacer.visible=false;}
  if(S.introFly){caches.forEach(c=>{c.visible=false;});goldR.visible=false;}
  if(gapLeg){for(const m of [...orbs,...caches,...helis,goldR,ringM[1]])m.visible=false;}
  if(S.lv&&S.gates===S.lv.g-1&&jobsDone())ringM[1].visible=false;   // the last gate of a level
  S.legT=GT;patrolLeg();nightLeg();stormLeg(a,b,course[1]);mornLeg();gateFrame();
  S.gSd=rel.copy(pos).sub(ringM[0].position).dot(gN);
}

/* ---------- streaks (speed lines and rain), explosion, fireworks, lightning ---------- */
const SN=440,sOff=new Float32Array(SN*3),sBuf=new Float32Array(SN*6),SB=[70,45,70];
for(let i=0;i<SN*3;i++)sOff[i]=(Math.random()*2-1)*SB[i%3];
const sGeo=new THREE.BufferGeometry();sGeo.setAttribute('position',new THREE.BufferAttribute(sBuf,3));
const sMat=new THREE.LineBasicMaterial({color:0xfff2dd,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
const streaks=new THREE.LineSegments(sGeo,sMat);streaks.frustumCulled=false;scene.add(streaks);
const EN=160,ePos=new Float32Array(EN*3),eVel=new Float32Array(EN*3);
const eGeo=new THREE.BufferGeometry();eGeo.setAttribute('position',new THREE.BufferAttribute(ePos,3));
const eMat=new THREE.PointsMaterial({map:dotTex,color:0xffa040,size:9,sizeAttenuation:true,transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false});
const expl=new THREE.Points(eGeo,eMat);expl.frustumCulled=false;expl.visible=false;scene.add(expl);
let eLife=0;
const FS=7,FP=90,FN=FS*FP,fPos=new Float32Array(FN*3),fVel=new Float32Array(FN*3),fCol=new Float32Array(FN*3),fBase=new Float32Array(FS*3),fLife=new Float32Array(FS);
const fGeo=new THREE.BufferGeometry();fGeo.setAttribute('position',new THREE.BufferAttribute(fPos,3));fGeo.setAttribute('color',new THREE.BufferAttribute(fCol,3));
const fMat=new THREE.PointsMaterial({map:dotTex,size:30,sizeAttenuation:true,vertexColors:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false});
const fwk=new THREE.Points(fGeo,fMat);fwk.frustumCulled=false;fwk.visible=false;scene.add(fwk);
let fwIdx=0,fwQueue=0,fwNext=0;const fwC=new THREE.Color();
function launch(cx,cy,cz,v0){dbgTag('fireworks');
  const s=fwIdx++%FS;if(POST.on)fwC.setHSL([.085,.115,.05,.10,.02][fwIdx%5],.95,fwIdx%4?.60:.80);else fwC.setHSL(Math.random(),1,.6);fBase[s*3]=fwC.r;fBase[s*3+1]=fwC.g;fBase[s*3+2]=fwC.b;fLife[s]=1;
  for(let p=0;p<FP;p++){const i=(s*FP+p)*3,a=Math.random()*6.283,u=Math.random()*2-1,q=Math.sqrt(1-u*u),v=v0*(.6+Math.random()*.5);
    fPos[i]=cx;fPos[i+1]=cy;fPos[i+2]=cz;fVel[i]=Math.cos(a)*q*v;fVel[i+1]=u*v;fVel[i+2]=Math.sin(a)*q*v;}
  tone(140,.5,.3,'sine',45);tone(900+Math.random()*600,.25,.07,'square',200,.02);
}
function fwFrame(dt){
  if(fwQueue>0&&(S.mode==='fly'||S.mode==='scene')){fwNext-=dt;if(fwNext<=0){fwQueue--;fwNext=.3;
    const d=450+Math.random()*250,a=(Math.random()-.5)*.9;launch(pos.x+(fwd.x*Math.cos(a)-fwd.z*Math.sin(a))*d,pos.y+90+Math.random()*120,pos.z+(fwd.z*Math.cos(a)+fwd.x*Math.sin(a))*d,85);}}
  let any=false;
  for(let s=0;s<FS;s++){
    if(fLife[s]<=0)continue;any=true;fLife[s]-=dt/2.2;const k=Math.max(0,fLife[s]),damp=1-dt*1.5;
    for(let p=0;p<FP;p++){const i=(s*FP+p)*3;
      fVel[i]*=damp;fVel[i+1]=fVel[i+1]*damp-22*dt;fVel[i+2]*=damp;
      fPos[i]+=fVel[i]*dt;fPos[i+1]+=fVel[i+1]*dt;fPos[i+2]+=fVel[i+2]*dt;
      const b=k*k*(.6+.4*Math.random());fCol[i]=fBase[s*3]*b;fCol[i+1]=fBase[s*3+1]*b;fCol[i+2]=fBase[s*3+2]*b;}
  }
  if(any||fwk.visible){fGeo.attributes.position.needsUpdate=true;fGeo.attributes.color.needsUpdate=true;}
  fwk.visible=any;
}
const BOLT=18,boltBuf=new Float32Array(BOLT*3);
const boltGeo=new THREE.BufferGeometry();boltGeo.setAttribute('position',new THREE.BufferAttribute(boltBuf,3));
const bolt=new THREE.Line(boltGeo,new THREE.LineBasicMaterial({color:0xeaf0ff,transparent:true,opacity:1}));bolt.frustumCulled=false;bolt.visible=false;scene.add(bolt);
let boltNext=5,boltLife=0,flashT=0;
function strike(){dbgTag('lightning');
  const a=S.heading+(Math.random()-.5)*2.2,d=900+Math.random()*1800;
  let x=camera.position.x-Math.sin(a)*d,z=camera.position.z-Math.cos(a)*d;
  for(let i=0;i<BOLT;i++){const y=1500*(1-i/(BOLT-1));boltBuf[i*3]=x;boltBuf[i*3+1]=y;boltBuf[i*3+2]=z;x+=(Math.random()-.5)*150;z+=(Math.random()-.5)*150;}
  boltGeo.attributes.position.needsUpdate=true;bolt.visible=true;boltLife=.22;flashT=0;U.flash.value=1;
  thunder(d/700);
}

/* ---------- sound and music ---------- */
const SND=load('cog-sound',{mute:false,music:true}),A={ctx:null,muted:SND.mute};   // what the player switched off stays off
function initAudio(off){   // off: an offline context, used by film mode to record the sound on the film's own clock
  if(A.ctx)return;
  try{const C=window.AudioContext||window.webkitAudioContext;A.ctx=off||new C();}catch(e){A.ctx=null;return;}
  const c=A.ctx;A.master=c.createGain();A.master.gain.value=A.muted?0:.55;A.master.connect(c.destination);
  A.mus=c.createGain();A.mus.gain.value=.5;A.mus.connect(A.master);
  if(!off){A.song=c.createGain();A.low=c.createBiquadFilter();A.low.type='lowpass';A.low.frequency.value=20000;A.low.Q.value=.4;A.duck=c.createGain();A.song.connect(A.low);A.low.connect(A.duck);A.duck.connect(A.master);A.vox=c.createGain();A.vox.connect(A.master);}
  const buf=c.createBuffer(1,c.sampleRate*2,c.sampleRate),d=buf.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1;A.buf=buf;
  const mk=(f,q)=>{const s=c.createBufferSource();s.buffer=buf;s.loop=true;const fl=c.createBiquadFilter();fl.type='bandpass';fl.frequency.value=f;fl.Q.value=q;
    const g=c.createGain();g.gain.value=0;s.connect(fl);fl.connect(g);g.connect(A.master);s.start();return {fl,g};};
  A.jet=mk(700,.7);A.wind=mk(260,1.3);A.rain=mk(3200,.4);
  const o=c.createOscillator();o.type='sawtooth';o.frequency.value=60;const lp=c.createBiquadFilter();lp.type='lowpass';lp.frequency.value=240;
  const og=c.createGain();og.gain.value=0;o.connect(lp);lp.connect(og);og.connect(A.master);o.start();A.osc=o;A.og=og;
  /* the approach riser: a tone that climbs as the next gate gets close */
  const r=c.createOscillator();r.type='triangle';r.frequency.value=330;const rf=c.createBiquadFilter();rf.type='lowpass';rf.frequency.value=1600;
  const rg=c.createGain();rg.gain.value=0;r.connect(rf);rf.connect(rg);rg.connect(A.master);r.start();A.ris=r;A.risG=rg;
}
function tone(f,dur,vol,type,slide,delay){
  if(!A.ctx)return;const c=A.ctx,t=c.currentTime+(delay||0),o=c.createOscillator(),g=c.createGain();
  o.type=type||'sine';o.frequency.setValueAtTime(f,t);if(slide)o.frequency.exponentialRampToValueAtTime(slide,t+dur);
  g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(.001,t+dur);o.connect(g);g.connect(A.master);o.start(t);o.stop(t+dur+.05);
}
function burst(f0,f1,dur,vol,delay){
  if(!A.ctx)return;const c=A.ctx,t=c.currentTime+(delay||0),s=c.createBufferSource();s.buffer=A.buf;s.loop=true;
  const f=c.createBiquadFilter();f.type='lowpass';f.frequency.setValueAtTime(f0,t);f.frequency.exponentialRampToValueAtTime(f1,t+dur*.9);
  const g=c.createGain();g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(.001,t+dur);
  s.connect(f);f.connect(g);g.connect(A.master);s.start(t);s.stop(t+dur+.1);
}
function boom(){burst(1800,60,1.2,1);tone(90,.8,.6,'sine',30);}
function thunder(delay){burst(500,50,3.2,.8,delay);burst(2200,120,.5,.45,delay);}
function fanfare(d){[0,4,7,12].forEach((s,i)=>tone(587.33*Math.pow(2,s/12),.32,.18,'triangle',0,(d||0)+i*.08));}
function siren(){tone(520,.3,.13,'sawtooth',780);tone(520,.3,.13,'sawtooth',780,.36);}
const KEYS=[0,3,-2,5,2];
function keyRoot(){return FILM?220*Math.pow(2,KEYS[S.sector%5]/12):246.94*Math.pow(2,((MUSIC[MUS.name]||{}).k||0)/12)*MUS.sp;}   // the music is in B minor, and the gates sing along
function audioFrame(flying,boosting,close,ts){
  if(!A.ctx)return;const t=A.ctx.currentTime,k=flying?1:0,ff=.5+.5*ts;
  A.jet.fl.frequency.setTargetAtTime((420+S.speed*5.5)*ff,t,.12);A.jet.g.gain.setTargetAtTime(k*(S.ot>0?.015:.06+(boosting?.15:0)),t,.15);
  A.wind.fl.frequency.setTargetAtTime((200+close*520)*ff,t,.08);A.wind.g.gain.setTargetAtTime(k*close*.55,t,.06);
  A.osc.frequency.setTargetAtTime((38+S.speed*.32)*ff,t,.12);A.og.gain.setTargetAtTime(k*(S.ot>0?0:.04+(boosting?.06:0)),t,.15);
  A.rain.g.gain.setTargetAtTime(RAIN*(S.mode==='intro'?.05:.11),t,.3);
  const gd=flying&&ringM[0].visible?ringM[0].position.distanceTo(pos):1e9,u=Math.max(0,1-gd/340);
  A.ris.frequency.setTargetAtTime(keyRoot()*Math.pow(2,u)*ff,t,.05);A.risG.gain.setTargetAtTime(k*.05*u*u,t,.08);
}
/* the soundtrack builds with the multiplier: kick, then bass, hats, snare, and an arpeggio in fever */
const MU={next:0,step:0},PENTA=[0,3,5,7,10,12,15,17,19,22];
function mv(f,t,dur,type,vol,cut){
  const c=A.ctx,o=c.createOscillator(),g=c.createGain();o.type=type;o.frequency.setValueAtTime(f,t);
  g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(.001,t+dur);
  if(cut){const fl=c.createBiquadFilter();fl.type='lowpass';fl.frequency.value=cut;o.connect(fl);fl.connect(g);}else o.connect(g);
  g.connect(A.mus);o.start(t);o.stop(t+dur+.03);return o;
}
function mn(t,dur,vol,hp){
  const c=A.ctx,s=c.createBufferSource();s.buffer=A.buf;const fl=c.createBiquadFilter();fl.type='highpass';fl.frequency.value=hp;
  const g=c.createGain();g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(.001,t+dur);s.connect(fl);fl.connect(g);g.connect(A.mus);s.start(t,Math.random());s.stop(t+dur+.03);
}
/* the music: files made by tools/music/ride.py. A loop has LEAD seconds of music before the point where it starts and
   after the point where it ends, so the seam cannot be heard. v: how loud. */
const LEAD=.4,MUSIC={far:{loop:57.6,v:.5},open:{v:.72},party:{v:.72},win:{len:8,v:.8},
 fly1:{loop:38.4,v:.8},fly2:{loop:33.10344827586207,v:.8},fly3:{loop:29.31297709923664,v:.8},fly4:{loop:26.301369863013697,v:.8,k:2},
 race1:{loop:28.235294117647058,v:.86},race2:{loop:25.263157894736842,v:.86,k:2},
 dusk:{v:.72},gold1:{loop:3840/104,v:.8,k:-2},gold2:{loop:32,v:.8,k:-2},gold3:{loop:3840/135,v:.8,k:-2},gold4:{loop:25.6,v:.8},race3:{loop:3840/142,v:.86,k:-2},race4:{loop:24,v:.86},
 night1:{loop:40,v:.8,k:-4},night2:{loop:3840/108,v:.8,k:-4},night3:{loop:32,v:.8,k:-4},night4:{loop:3840/132,v:.8,k:-4},race5:{loop:3840/138,v:.86,k:-4},race6:{loop:3840/152,v:.86,k:-2},storm:{v:.72},
 gale1:{loop:3840/92,v:.8,k:-5},gale2:{loop:3840/104,v:.8,k:-5},gale3:{loop:3840/116,v:.8,k:-5},gale4:{loop:30,v:.8,k:-5},race7:{loop:3840/140,v:.86,k:-5},race8:{loop:3840/156,v:.86,k:-3},dawn:{v:.72},
 sun1:{loop:3840/108,v:.8,k:-1},sun2:{loop:3840/124,v:.8,k:-1},sun3:{loop:3840/140,v:.8,k:-1},sun4:{loop:3840/156,v:.8,k:1},race9:{loop:3840/150,v:.86,k:-1},race10:{loop:3840/168,v:.86,k:1},alone:{v:.78}};
for(const k in MUSIC)MUSIC[k].air=/^(fly|gold|night|gale|sun|race)/.test(k);
   // k: so many half tones higher
/* in flight the music has steps, each faster, louder and fuller than the one before. RISE: the step on which a level begins, and
   the one it has reached at its last gate. A race has steps of its own. */
const AIRS=[['fly1','fly2','fly3','fly4'],['gold1','gold2','gold3','gold4'],['night1','night2','night3','night4'],['gale1','gale2','gale3','gale4'],['sun1','sun2','sun3','sun4']],WARS=[['race1','race2'],['race3','race4'],['race5','race6'],['race7','race8'],['race9','race10']],
 RISE=[[0,2],[0,2],[0,3],[0,3],[1,3],[1,3],[1,3],[1,3],[1,3],0, [0,2],[0,2],[0,3],[1,3],[1,3],[1,3],[1,3],[1,3],[1,3],0, [0,2],[0,2],[0,2],[0,3],[1,3],[1,3],[1,3],[1,3],[1,3],0, [0,2],[0,2],[0,2],[0,2],[0,3],[0,3],[1,3],[1,3],[1,3],0, [0,2],[0,2],[0,2],[1,3],[0,2],[1,3],[1,3],[1,3],[0,2],0];
let AIR=AIRS[0],WAR=WARS[0];
const songSet=n=>Math.min(AIRS.length-1,Math.max(0,Math.floor((n-1)/10)));   // each ten levels have music of their own
const MUS={cur:null,name:'',sp:1,pos:0,hurt:0,bytes:{},buf:{},busy:{},duck:0};
/* files are fetched early; the sound itself can only be made after a click, a touch or a key */
function musicFetch(n){if(!MUS.bytes[n])MUS.bytes[n]=fetch('music/'+n+'.mp3').then(r=>{if(!r.ok)throw 0;return r.arrayBuffer();}).catch(()=>{setTimeout(()=>{delete MUS.bytes[n];},8000);return null;});return MUS.bytes[n];}
const decode=b=>new Promise((ok,no)=>A.ctx.decodeAudioData(b,ok,no));
function musicReady(n){
  if(MUS.buf[n]||MUS.busy[n]||!A.ctx)return;MUS.busy[n]=true;
  musicFetch(n).then(b=>b&&decode(b.slice(0))).then(x=>{MUS.busy[n]=false;if(x)MUS.buf[n]=x;},()=>{MUS.busy[n]=false;delete MUS.bytes[n];});
}
function musicStop(fade,tape,at){
  const c=MUS.cur;MUS.cur=null;MUS.name='';if(!c)return;const t=at||A.ctx.currentTime;
  c.g.gain.cancelScheduledValues(t);c.g.gain.setValueAtTime(at?c.v:c.g.gain.value,t);c.g.gain.linearRampToValueAtTime(0,t+fade);
  if(tape)c.s.playbackRate.setTargetAtTime(.2,t,fade*.45);   // the tape runs out
  try{c.s.stop(t+fade+.05);}catch(e){}
}
/* plays a piece from the given second on, now or a moment later (wait); false while its file is on the way */
function music(n,from,fade,wait){
  const M=MUSIC[n];if(!MUS.buf[n]){musicReady(n);return false;}
  const c=A.ctx,t=c.currentTime+(wait||0),s=c.createBufferSource(),g=c.createGain();musicStop(wait?.1:fade,false,wait?t:0);s.buffer=MUS.buf[n];
  if(M.loop){s.loop=true;s.loopStart=LEAD;s.loopEnd=LEAD+M.loop;}
  g.gain.setValueAtTime(fade>.05?0:M.v,t);if(fade>.05)g.gain.linearRampToValueAtTime(M.v,t+fade);
  s.connect(g);g.connect(A.song);s.start(t,(M.loop?LEAD:0)+from);MUS.cur={s,g,v:M.v};MUS.name=n;MUS.sp=1;MUS.pos=from-(wait||0);return true;
}
/* how far the flight is on its way to the last gate, from 0 to 1 */
const songP=()=>S.lv?Math.min(1,S.gates/Math.max(1,S.lv.g-1)):Math.min(1,(S.mult-1)/7);
/* the step for this moment: up with the gates, and to the top when the time runs out; one down after a crash, until the next gate */
function songStep(){
  const p=songP();if(S.p2)return WAR[p<.6?0:1];
  if(!S.lv){if(S.duel)return 'race1';return AIR[Math.min(3,Math.floor(p*3.2)+(S.feverOn||S.time<10?1:0))];}
  const [a,b]=RISE[S.lvN-1]||RISE[8],k=S.time<12?b:Math.min(b,a+Math.floor(p*(b-a+.4)));
  return AIR[Math.max(0,k-(S.gates<MUS.hurt?1:0))];
}
const songNext=n=>AIR[AIR.indexOf(n)+1]||(n===WAR[0]?WAR[1]:'');
/* the first step of a level, so that its file is there in time */
const songFirst=n=>{n=Math.min(n,LEVELS.length);return LEVELS[n-1].race?WARS[songSet(n)][0]:AIRS[songSet(n)][(RISE[n-1]||RISE[8])[0]];};
/* which piece belongs to this moment, how fast it runs, how loud it is and how clear it sounds: dull on the pause and upgrade
   screens and for a moment after a crash, slower in slow motion and when time turns back */
function songFrame(){
  if(!A.ctx||!A.song)return;const c=A.ctx,t=c.currentTime,m=S.mode,air=m==='fly'||m==='crash'||m==='rewind',hold=air&&(S.paused||S.draft),dt=t-(MUS.t||t);MUS.t=t;MUS.pos+=dt*MUS.sp;
  const up=air&&!S.free&&!S.won,ring=MUS.name==='win'&&MUS.pos<MUSIC.win.len;
  if(m==='crash'||m==='rewind')MUS.hurt=S.gates+1;else if(!air||!S.gates&&S.ft<1)MUS.hurt=0;
  let n=m==='scene'?SC.on.music:up?songStep():m==='replay'?'fly2':air&&S.won&&MUS.won!==S.runId||ring?'win':'far';
  if(!SND.music)n='';
  if(air&&S.lost){if(MUS.cur&&MUS.name!=='far')musicStop(1.5,true);n='';}
  const run=up?'f'+S.runId:n==='win'?'w'+S.runId:n==='open'||n==='party'||n==='dusk'||n==='storm'||n==='dawn'||n==='alone'?n+SC.run:n;
  if(!n){if(MUS.cur)musicStop(1);MUS.key='';}
  else if(MUS.key!==run){
    const late=m==='scene'?SC.t:0;
    if(music(n,late,m==='scene'&&late<.5||MUS.name==='open'||n==='win'?.02:up?.25:n==='far'?2.4:1.6)){MUS.key=run;if(n==='win')MUS.won=S.runId;if(up)musicReady(songNext(n));}
    else if(MUS.cur&&MUS.name!==n)musicStop(1);
  }
  else if(up&&n!==MUS.name){/* another step, on the next bar line */
    if(!MUS.buf[n])musicReady(n);
    else{const M=MUSIC[MUS.name],bar=M.loop/16,rest=(bar-(MUS.pos%bar))/MUS.sp;
      if(MUS.pos>=0&&rest<.16&&music(n,0,0,rest)){const x=songNext(n);if(x)musicReady(x);if(COARSE)for(const k in MUS.buf)if(k!==n&&k!==x&&MUSIC[k].air)delete MUS.buf[k];}}
  }
  const slow=m==='rewind'?.6:m==='crash'?.72:up&&focusing?.86:up&&S.lv&&S.time<8?1.03:1;
  if(MUS.cur&&up&&!S.lost){MUS.sp+=(slow-MUS.sp)*(1-Math.exp(-dt*7));MUS.cur.s.playbackRate.value=MUS.sp;}
  const f=hold?MUS.name==='far'||ring?20000:460:m==='crash'?500:m==='rewind'?900:up&&focusing?2200:20000;A.low.frequency.setTargetAtTime(f,t,f<5000?.06:.18);
  const loud=hold?.6:up?.78+.3*songP()+(S.bst?.1:0)+(S.p2&&Math.abs(S.p2.gap)<50?.08:0):m==='scene'?(SC.on.vol||[]).reduce((a,[b,e,k])=>SC.t>=b&&SC.t<e?k:a,1):1;
  MUS.duck=Math.max(0,MUS.duck-dt);
  A.duck.gain.setTargetAtTime(loud*(MUS.duck>0?m==='scene'?.6:.36:1),t,MUS.duck>0?.07:.35);
}
function setSound(k,v){SND[k]=v;store('cog-sound',SND);A.muted=SND.mute;if(A.master)A.master.gain.value=A.muted?0:.55;renderSound();}
function renderSound(){
  const m=$('sndMute'),u=$('sndMusic'),p=$('pSnd');m.textContent=SND.mute?'Sound off':'Sound on';m.setAttribute('aria-pressed',SND.mute?'false':'true');u.textContent=SND.music?'Music on':'Music off';u.setAttribute('aria-pressed',SND.music?'true':'false');p.textContent=SND.mute?'Sound off':'Sound on';
}
/* every visit begins with the scene of the player's ten levels: its music comes before all the others */
const songsIn=()=>musicFetch(SCENES[sceneOf(LV.n+1)].music);
/* the first touch, click or key anywhere turns the sound on, since browsers wait for one */
const WAKES=['pointerup','touchend','click','keydown'];
function wake(){if(FILM)return;initAudio();if(A.ctx&&A.ctx.state==='suspended'&&!document.hidden)A.ctx.resume();if(A.ctx){songsIn().then(()=>{musicReady('far');musicReady(songFirst(LV.n+1));musicReady('win');});}if(A.ctx&&A.ctx.state==='running')WAKES.forEach(e=>window.removeEventListener(e,wake,true));}
WAKES.forEach(e=>window.addEventListener(e,wake,true));
document.addEventListener('visibilitychange',()=>{if(A.ctx&&!FILM)document.hidden?A.ctx.suspend():A.ctx.resume();});
/* the voices: one file for every line, made by tools/voice/voice.py and named after its words */
const VOX={buf:{},cur:null};
function vKey(t){let h=2166136261;for(let i=0;i<t.length;i++)h=Math.imul(h^t.charCodeAt(i),16777619);return (h>>>0).toString(16).padStart(8,'0');}
function vLoad(who,t){const k=vKey(who+'|'+t);return VOX.buf[k]||(VOX.buf[k]=fetch('voice/'+k+'.mp3').then(r=>{if(!r.ok)throw 0;return r.arrayBuffer();}).catch(()=>{delete VOX.buf[k];return null;}));}
function vStop(){VOX.id=(VOX.id|0)+1;const c=VOX.cur;VOX.cur=null;MUS.duck=0;if(c){const t=A.ctx.currentTime;c.g.gain.setTargetAtTime(0,t,.03);try{c.s.stop(t+.2);}catch(e){}}}
/* speaks a line; tell(seconds) hears how long it is */
function speak(who,t,tell){
  vStop();const id=VOX.id,from=performance.now();if(!A.ctx||!A.vox)return;
  vLoad(who,t).then(b=>b&&decode(b.slice(0))).then(x=>{
    if(!x||VOX.id!==id||performance.now()-from>1800||A.ctx.state!=='running')return;
    const s=A.ctx.createBufferSource(),g=A.ctx.createGain();s.buffer=x;g.gain.value=who==='Story'?1.15:1.25;s.connect(g);g.connect(A.vox);s.start();VOX.cur={s,g};MUS.duck=x.duration-(who==='Story'?1.2:.1);if(tell)tell(x.duration);
  },()=>{});
}
function musicFrame(){
  if(!FILM){songFrame();return;}
  if(!A.ctx||S.mode!=='fly'||S.paused)return;const c=A.ctx;
  const bpm=100+Math.min(8,S.sector)*4+(S.feverOn?10:0)+(S.ev?6:0),spb=60/bpm/4;
  if(MU.next<c.currentTime)MU.next=c.currentTime+.05;
  while(MU.next<c.currentTime+.14){
    const i=MU.step,t=MU.next,I=Math.max(FILM?FILM.music:0,S.draft?2:S.ot>0?0:S.mult+(S.feverOn?4:0)+(S.time<10?2:0)+(S.ev?2:0)),root=55*Math.pow(2,KEYS[S.sector%5]/12);
    if(i%4===0&&!(S.ot>0&&i%8)){const o=mv(120,t,.22,'sine',.5);o.frequency.exponentialRampToValueAtTime(42,t+.16);}
    if(I>=2&&[1,0,0,1,0,0,1,0,0,0,1,0,1,0,0,1][i%16])mv(root*Math.pow(2,PENTA[[0,0,2,0,3,0,2,1][(i>>1)%8]]/12),t,.2,'sawtooth',.2,500+I*90);
    if(I>=3&&(i%2===1||I>=6))mn(t,.04,i%4===2?.12:.07,7000);
    if(I>=4&&i%8===4){mn(t,.14,.22,1500);mv(190,t,.1,'triangle',.15);}
    if(S.feverOn||I>=7)mv(root*4*Math.pow(2,PENTA[(i*3+((i>>3)&3))%8]/12),t,.12,'square',.07,2400);
    MU.next+=spb;MU.step=(i+1)%32;
  }
}

/* ---------- state & input ---------- */
const S={mode:'intro',sector:0,gates:0,heading:0,pitch:0,roll:0,speed:120,time:60,score:0,mult:1,maxMult:1,combo:0,boost:1,focus:.5,focusLock:false,last:null,armed:false,minNear:99,razorFired:false,lock:false,beep:99,invert:false,
  chain:0,chainT:0,maxChain:0,fever:0,feverOn:false,feverT:0,feverDur:10,flown:0,ft:0,hAcc:0,paused:false,draft:false,mission:null,missionN:0,missionWait:0,missionKind:'',
  ot:0,shield:false,bMag:0,bX2:0,ev:null,evNext:null,evDeck:[],lastEv:null,perf:0,streak:0,maxStreak:0,motif:0,golds:0,caches:0,razors:0,shaves:0,skill:0,parK:1.08,duel:null,
  inv:0,slowT:0,reflexT:0,razorT:0,punch:0,rwStack:0,lastGateFT:0,lastRwFT:-99,gSd:-1,bestRazor:99,bestRazorV:0,crashes:0,duelW:0,lastNear:99,overAt:0,crashFT:0};
let P={};const lv=id=>P[id]|0;
const pos=new V3();
const fwd=new V3(),tmp=new V3(),up=new V3(),look=new V3(),rel=new V3();
const hud=$('hud'),intro=$('intro'),marker=$('marker'),mDist=$('mDist'),hint=$('hint'),pops=$('pops'),vig=$('vig'),tint=$('tint'),bb=$('boost'),mapEl=$('map'),mctx=mapEl.getContext('2d');
const gSpd=$('gSpd'),gAlt=$('gAlt'),gMult=$('gMult'),gScore=$('gScore'),gTime=$('gTime'),gRings=$('gRings'),gLvl=$('gLvl'),gGate=$('gGate'),mNow=$('mNow'),bBoost=$('bBoost'),bFocus=$('bFocus'),bFever=$('bFever'),bCombo=$('bCombo'),clock=$('clock'),mText=$('mText'),bMission=$('bMission'),chipsEl=$('chips'),otEl=$('ot');
const fmt=n=>Math.round(n).toLocaleString('en-US');
function fxNow(){return (S.feverOn?2:1)*(S.bX2>0?2:1)*(S.ev==='gold'?2:1)*(S.ev==='crunch'?1.5:1)*(1+.4*lv('dare'));}
const feverK=()=>1+.4*lv('fever');
const maxMult=()=>8+2*lv('keeper');

/* top-down plan of the city for the radar */
const MS=20,mapCv=document.createElement('canvas');mapCv.width=mapCv.height=2*HALF/MS;
{const x=mapCv.getContext('2d');x.fillStyle='#1a1e29';x.fillRect(0,0,mapCv.width,mapCv.height);
 for(let i=0;i<N;i++)for(let j=0;j<N;j++){const b=(j*N+i)*4;if(blockData[b+1]){x.fillStyle='#1d4d6e';x.fillRect(i*CELL/MS,j*CELL/MS,CELL/MS,CELL/MS);}else if(blockData[b]){x.fillStyle='#234a2d';x.fillRect(i*CELL/MS+1,j*CELL/MS+1,CELL/MS-2,CELL/MS-2);}}
 for(let k=0;k<bridgeStart/7;k++){const o=k*7;if(boxes[o+4]!==0||boxes[o+6]<0)continue;const s=Math.min(1,boxes[o+5]/280);
   x.fillStyle='rgb('+(70+s*150|0)+','+(76+s*140|0)+','+(92+s*120|0)+')';x.fillRect((boxes[o]-boxes[o+2]/2+HALF)/MS,(boxes[o+1]-boxes[o+3]/2+HALF)/MS,boxes[o+2]/MS,boxes[o+3]/MS);}}
function drawMap(){
  const c=mctx,W=mapEl.width,cx=W/2,RAD=1050,sc=cx/RAD,gc=S.ev==='gold'?'#ffc94a':'#5fffd7';
  c.clearRect(0,0,W,W);c.save();c.beginPath();c.arc(cx,cx,cx-3,0,6.3);c.clip();
  c.fillStyle='rgba(11,14,23,.86)';c.fillRect(0,0,W,W);
  c.translate(cx,cx);c.rotate(S.heading);c.scale(sc,sc);c.translate(-pos.x,-pos.z);
  c.globalAlpha=.92;c.drawImage(mapCv,-HALF,-HALF,2*HALF,2*HALF);c.globalAlpha=1;
  if(S.rules>=2){c.fillStyle='#ff8fc7';for(const b of BR){if(Math.abs(b.x-pos.x)>1200||Math.abs(b.z-pos.z)>1200)continue;const w=Math.max(b.w,14),d=Math.max(b.d,14);c.fillRect(b.x-w,b.z-d,2*w,2*d);}}
  if(wall.on){c.fillStyle='#e9edf5';for(const e of wall.e.slice(0,2))c.fillRect(e[0]-14,e[2],e[1]-e[0]+28,e[3]-e[2]);}
  if(route.length){
    c.strokeStyle=gc;c.lineWidth=16;c.setLineDash([46,40]);c.beginPath();c.moveTo(route[0].x,route[0].z);for(let i=1;i<route.length;i++)c.lineTo(route[i].x,route[i].z);c.stroke();c.setLineDash([]);
    const g=ringM[0].position,g2=ringM[1].position;
    c.strokeStyle='rgba(95,255,215,.45)';c.lineWidth=12;c.beginPath();c.arc(g2.x,g2.z,38,0,6.3);c.stroke();
    c.fillStyle=gc;c.beginPath();c.arc(g.x,g.z,52,0,6.3);c.fill();c.fillStyle='#0b0e17';c.beginPath();c.arc(g.x,g.z,26,0,6.3);c.fill();
    for(const o of orbs){if(!o.visible)continue;const q=ORB[o.userData.type];c.fillStyle='rgb('+(q[0]*255|0)+','+(q[1]*255|0)+','+(q[2]*255|0)+')';c.beginPath();c.arc(o.position.x,o.position.z,26,0,6.3);c.fill();}
    for(const k of caches){if(!k.visible)continue;c.fillStyle='#c77dff';c.fillRect(k.position.x-30,k.position.z-30,60,60);}
    if(goldR.visible){c.strokeStyle='#ffc94a';c.lineWidth=14;c.beginPath();c.arc(goldR.position.x,goldR.position.z,34,0,6.3);c.stroke();}
    for(const h of helis){if(!h.visible)continue;c.fillStyle='#ff5a3d';c.fillRect(h.position.x-24,h.position.z-24,48,48);}
    for(let i=0;i<PT.n;i++)for(const q of PT.g[i].p){c.fillStyle='#ff4a3d';c.beginPath();c.arc(q.x,q.z,20,0,6.3);c.fill();}
    for(let i=0;i<DARK.ne;i++){const e=DARK.eyes[i];c.fillStyle=e.done?'rgba(200,225,255,.3)':'#c8e1ff';c.beginPath();c.arc(e.disc.position.x,e.disc.position.z,30,0,6.3);c.fill();}
    c.strokeStyle='#ff4a3d';c.lineWidth=16;for(let i=0;i<DARK.nw;i++){const w=DARK.wires[i];if(w.hit)continue;c.beginPath();c.moveTo(w.p.x-w.lat.x*48,w.p.z-w.lat.z*48);c.lineTo(w.p.x+w.lat.x*48,w.p.z+w.lat.z*48);c.stroke();}
    if(pilot2.visible){c.fillStyle='#ff4a3d';c.beginPath();c.arc(pilot2.position.x,pilot2.position.z,34,0,6.3);c.fill();}
    if(pacer.visible){c.fillStyle='#bffff0';c.beginPath();c.arc(pacer.position.x,pacer.position.z,30,0,6.3);c.fill();}
  }
  c.restore();
  /* gate off the edge of the radar: an arrow on the rim */
  const g=ringM[0].position,dx=g.x-pos.x,dz=g.z-pos.z,ch=Math.cos(S.heading),sh=Math.sin(S.heading),X=dx*ch-dz*sh,Y=dx*sh+dz*ch,D=Math.hypot(X,Y);
  if(D>RAD*.95&&ringM[0].visible){const ux=X/D,uy=Y/D,r=cx-14;c.save();c.translate(cx+ux*r,cx+uy*r);c.rotate(Math.atan2(uy,ux));
    c.fillStyle=gc;c.beginPath();c.moveTo(12,0);c.lineTo(-8,-10);c.lineTo(-8,10);c.closePath();c.fill();c.restore();}
  c.fillStyle='#f4efe4';c.beginPath();c.moveTo(cx,cx-13);c.lineTo(cx+9,cx+10);c.lineTo(cx,cx+5);c.lineTo(cx-9,cx+10);c.closePath();c.fill();
  c.strokeStyle='rgba(244,239,228,.4)';c.lineWidth=3;c.beginPath();c.arc(cx,cx,cx-3,0,6.3);c.stroke();
}

const START={k:27,l:31,y:220,ax:1,sg:-1};
const H=[];   // flight recorder for the rewind: 15 samples a second, the last ten seconds
/* the run recorder: the whole flight, 10 samples a second, for ghosts and replays.
   A rewind cuts the tape back, so it holds the path you actually kept. Encoded as varints:
   positions as second differences in decimetres, angles as differences in milliradians, time in centiseconds. */
const RK=['t','x','y','z','h','p','r'],REC={t:[],x:[],y:[],z:[],h:[],p:[],r:[]};
function recReset(){for(const k of RK)REC[k].length=0;}
function recPush(){REC.t.push(S.ft);REC.x.push(pos.x);REC.y.push(pos.y);REC.z.push(pos.z);REC.h.push(S.heading);REC.p.push(S.pitch);REC.r.push(bankSeen());}
function recCut(t){while(REC.t.length&&REC.t.at(-1)>t+1e-6)for(const k of RK)REC[k].pop();if(S.moments){S.moments=S.moments.filter(m=>m.t<=t);S.gateLog=S.gateLog.filter(g=>g.t<=t);}}
const RQ={t:100,x:10,y:10,z:10,h:1000,p:1000,r:1000},RD={t:1,x:2,y:2,z:2,h:1,p:1,r:1};
function recEncode(){
  const n=REC.t.length,out=[1];const vu=v=>{v=v>>>0;while(v>127){out.push(v&127|128);v>>>=7;}out.push(v);},vs=v=>vu(v<0?-2*v-1:2*v);
  vu(n);
  for(const k of RK){const q=REC[k].map(v=>Math.round(v*RQ[k]));let a=0,b=0;
    for(let i=0;i<n;i++){const d=q[i]-a;vs(RD[k]===2?d-b:d);b=d;a=q[i];}}
  let bin='';for(const c of out)bin+=String.fromCharCode(c);
  return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}
function b64u(bytes){let s='';for(let i=0;i<bytes.length;i++)s+=String.fromCharCode(bytes[i]);return btoa(s).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');}
function unb64u(str){const b=atob(str.replace(/-/g,'+').replace(/_/g,'/'));const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
async function packGhost(raw){
  if(!window.CompressionStream)return 'r1.'+raw;
  try{const z=new Blob([unb64u(raw)]).stream().pipeThrough(new CompressionStream('gzip'));return 'z1.'+b64u(new Uint8Array(await new Response(z).arrayBuffer()));}catch(e){return 'r1.'+raw;}
}
async function unpackGhost(str){
  if(str.startsWith('r1.'))return recDecode(str.slice(3));
  const z=new Blob([unb64u(str.slice(3))]).stream().pipeThrough(new DecompressionStream('gzip'));
  return recDecode(b64u(new Uint8Array(await new Response(z).arrayBuffer())));
}
function recDecode(str){
  const bin=atob(str.replace(/-/g,'+').replace(/_/g,'/'));let i=1;
  const vu=()=>{let v=0,sh=0,c;do{c=bin.charCodeAt(i++);v+=(c&127)*Math.pow(2,sh);sh+=7;}while(c&128);return v;},vs=()=>{const u=vu();return u%2?-(u+1)/2:u/2;};
  const n=vu(),o={};
  for(const k of RK){const arr=new Array(n);let a=0,b=0;for(let j=0;j<n;j++){let d=vs();if(RD[k]===2)d+=b;b=d;a+=d;arr[j]=a/RQ[k];}o[k]=arr;}
  return o;
}
function spawn(){
  nodePos(S.last,pos);pos.y=Math.max(pos.y,150);
  const a=route[0],b=route[1],dx=b.x-a.x,dz=b.z-a.z;
  S.heading=Math.abs(dx)>Math.abs(dz)?(dx>0?-Math.PI/2:Math.PI/2):(dz>0?Math.PI:0);
  S.pitch=0;S.roll=0;S.speed=baseSpeed();S.mode='fly';plane.visible=true;plane.position.copy(pos);plane.rotation.set(0,S.heading,0,'YXZ');
  fwd.set(-Math.sin(S.heading),0,-Math.cos(S.heading));
  camSnap();
  H.length=0;S.gSd=rel.copy(pos).sub(ringM[0].position).dot(gN);trailReset();
}
let TCAP=85;   // the clock never banks more than this, so the pressure never fully lifts. A level has a clock without a limit
function placePlane(x,y,z,h,p,v){
  pos.set(x,y,z);S.heading=h;S.pitch=p;S.roll=0;S.speed=v;plane.position.copy(pos);plane.rotation.set(p,h,0,'YXZ');fwd.set(0,0,-1).applyQuaternion(plane.quaternion);
  camSnap();H.length=0;S.gSd=rel.copy(pos).sub(ringM[0].position).dot(gN);trailReset();
}
function introEnd(){
  if(!S.introFly)return;S.introFly=null;S.inv=Math.min(S.inv,1.5);
  coach('steer',COARSE?'Your turn: drag anywhere to steer. Let go to fly straight.':'Your turn: A and D turn, S climbs, W dives.'+(HELP?' Let go and the plane levels out.':''));
  coach('sparks','Follow the diamond: it leads you along the streets to the next gate.');
}
function baseSpeed(){return S.lv?S.lv.v:Math.min(190,112+S.sector*6+Math.min(S.gates,80)*.45);}
const MISS=[
 {k:'skim',t:n=>'Skim within 30 m of walls for '+n+' s',n:l=>Math.min(12,4+l)},
 {k:'chain',t:n=>'Chain '+n+' sparks without a gap',n:l=>Math.min(40,10+4*l)},
 {k:'low',t:n=>'Fly below 45 m for '+n+' s',n:l=>Math.min(12,4+l)},
 {k:'shave',t:n=>'Pull off '+n+' close shaves',n:l=>Math.min(6,2+Math.floor(l/2))},
 {k:'fast',t:n=>'Hold 700 km/h for '+n+' s',n:l=>Math.min(10,3+l)},
 {k:'orb',t:n=>'Grab '+n+' orbs',n:l=>Math.min(5,2+Math.floor(l/3))},
 {k:'perfect',t:n=>'Thread '+n+' perfect gates',n:l=>Math.min(5,2+Math.floor(l/2))}
];
function newMission(){
  let m;do{m=MISS[Math.floor(RNG.mission()*MISS.length)];}while(m.k===S.missionKind);
  const n=m.n(Math.floor(S.missionN/2));S.mission={k:m.k,goal:n,prog:0,text:m.t(n)};S.missionKind=m.k;mText.textContent=S.mission.text;
}
function missionAdd(k,v,set){
  if(S.lv){jobAdd(k,v,set);return;}
  const m=S.mission;if(!m||m.k!==k)return;m.prog=set?v:m.prog+v;
  if(m.prog>=m.goal){const pts=Math.round(1000*(S.sector+1)*fxNow());S.score+=pts;S.time=Math.min(TCAP,S.time+4);S.fever=Math.min(1,S.fever+.2*feverK());S.missionN++;S.mission=null;S.missionWait=1.6;
    mText.textContent='Complete';pop('Mission +'+fmt(pts)+' · +4 s','gold');tone(660,.15,.25,'triangle');tone(880,.15,.25,'triangle',0,.1);tone(1320,.3,.25,'triangle',0,.2);}
}
function nextEvent(){
  if(!S.evDeck.length)S.evDeck=shuffled(EVK,RNG.course);
  let e=S.evDeck.pop();if(e===S.lastEv&&S.evDeck.length){S.evDeck.unshift(e);e=S.evDeck.pop();}
  S.lastEv=e;return e;
}
/* free flight: the whole city with no clock, no gates and nothing to lose. A crash only rewinds, the sky moves on every two
   minutes, and it ends from the pause screen. It counts for no record, rank, contract or streak. */
const FREESKY=120,EDGE=HALF-250;
function startFree(){
  course=[];route=[];routeLen=0;S.last=null;S.mission=null;S.evNext=null;S.sky=S.sector;S.skyT=0;S.edge=false;S.mode='fly';
  clearLeg();rt.set(0,0,-1);gN.set(0,0,-1);
  intro.hidden=home.hidden=true;hud.hidden=false;marker.hidden=true;bb.hidden=false;kb.hidden=false;mapEl.hidden=false;$('paused').hidden=true;$('draft').hidden=true;$('rw').hidden=true;
  $('pauseBtn').hidden=false;$('levelBtn').hidden=false;$('levelBtn').classList.toggle('on',TILT.on);setHint();track('run_start',{mode:runMode(),sector:S.sector});
  placePlane(START.k*CELL-HALF,START.y,START.l*CELL-HALF,0,0,baseSpeed());plane.visible=true;S.inv=.5;boltNext=4+Math.random()*4;fwQueue=0;coachClear();
  banner('Free flight','No clock, no gates. Pause to leave.');
  later(3.4,()=>{if(S.free)coach('free','Stunts: go under a skybridge, between two towers, or low along a street. Bridges are pink on the map.');});
  showHint();
}
/* every gate, ring, arrow, spark and pick-up of a leg out of sight */
function clearLeg(){
  ringM.forEach(m=>{m.visible=false;});ghost.visible=beam.visible=beamX.visible=perfRing.visible=rival.visible=pacer.visible=false;sparks.visible=false;spN=0;
  orbs.forEach(o=>{o.visible=false;});caches.forEach(c=>{c.visible=false;});goldR.visible=false;helis.forEach(h=>{h.visible=false;});nightOff();stormOff();mornOff();chev.visible=false;chev.userData.on=false;S.duel=null;S.p2=null;pilot2.visible=false;boardsOff();PT.n=0;fleetsOff();
}
/* after three quick crashes in a row, or with no tape to rewind: the same place, in clear air above the roofs */
function freeSpawn(){
  let y=Math.max(pos.y,120);while(y<900&&boxDist(pos.x,y,pos.z)<45)y+=20;
  S.mode='fly';plane.visible=true;placePlane(pos.x,y,pos.z,Math.round(S.heading/HP)*HP,0,baseSpeed());
}
function freeFrame(dt){
  S.skyT+=dt;if(S.skyT>FREESKY){S.skyT=0;S.sky++;const e=ENVS[S.sky%ENVS.length];envGo(e);banner(e.name,'');}
  /* the edge of the city turns you round, whatever the stick says, until you face the middle again */
  if(Math.max(Math.abs(pos.x),Math.abs(pos.z))>EDGE&&!S.edge&&Math.abs(wrapA(Math.atan2(pos.x,pos.z)-S.heading))>.9){S.edge=true;pop('Edge of the city','foc');}
  if(S.edge){const e=wrapA(Math.atan2(pos.x,pos.z)-S.heading);if(Math.abs(e)<.5)S.edge=false;else{S.roll+=(-Math.sign(e)*1.15-S.roll)*(1-Math.exp(-dt*25));S.pitch*=1-Math.min(1,dt*2);}}
}
function endFree(){
  if(!S.free)return;S.free=false;S.paused=false;document.body.classList.remove('free');S.mode='intro';leaveAir();
  renderMenu();homeShow('start');
}
function startRun(opts){
  S.runId=(S.runId||0)+1;opts=opts||{};const daily=opts.daily||0;S.free=!!opts.free;document.body.classList.toggle('free',S.free);
  S.jobs=[];S.lvN=opts.level||0;S.lv=S.lvN?LEVELS[S.lvN-1]:null;AIR=AIRS[songSet(S.lvN)];WAR=WARS[songSet(S.lvN)];S.won=false;TCAP=S.lv?1e9:85;
  seedRun(opts.seed!=null?opts.seed:daily?dailySeed(daily):S.lv?lvSeed(S.lvN):Math.floor(Math.random()*4294967296));
  const s0=S.lv?Math.floor((S.lvN-1)/10):0;S.look=0;envGo(S.lv?lvSky(S.lvN):ENVS[s0%ENVS.length],true);
  Object.assign(S,{sector:s0,gates:0,time:60,score:0,mult:1,maxMult:1,combo:0,boost:1,focus:.6,focusLock:false,armed:false,minNear:99,razorFired:false,lock:false,beep:99,chain:0,chainT:0,maxChain:0,fever:0,feverOn:false,feverT:0,feverDur:10,flown:0,ft:0,hAcc:0,missionN:0,missionWait:0,missionKind:'',
    ot:0,shield:false,bMag:0,bX2:0,ev:null,evDeck:[],lastEv:null,perf:0,streak:0,maxStreak:0,motif:0,golds:0,caches:0,razors:0,shaves:0,skill:0,parK:1.08,duel:null,inv:0,slowT:0,reflexT:0,razorT:0,punch:0,rwStack:0,lastGateFT:0,lastRwFT:-99,
    bestRazor:99,bestRazorV:0,crashes:0,duelW:0,draft:false,lastNear:99,paused:false});
  S.moments=[];S.gateLog=[];S.stunts={b:0,g:0,s:0};stuntReset(true);$('clipUI').hidden=true;if(CLIP.cv)CLIP.cv.hidden=true;
  S.daily=daily;S.dailyOfficial=!!daily&&!opts.film&&!(DR.day===daily&&DR.started);S.grades=[];
  S.rival=opts.rival?Object.assign({i:0,over:false},opts.rival):null;rival.visible=false;if(S.rival)setRivalName(S.rival.nick);
  /* the first runs are gentler: more time on the clock, some time even for a missed gate, a slower clock. It fades out over
     the first three finished runs. Daily Runs and ghost races are always the same for everyone, so scores stay comparable. */
  S.rk=daily||S.rival||FILM_Q||S.lv?0:Math.max(0,1-META.runs/3);S.time+=15*S.rk;S.g0=S.gates;
  if(S.dailyOfficial){DR.day=daily;DR.started=true;DR.done=false;DR.res=null;store('cog-dr',DR);}
  S.rules=daily&&daily<DAILY2?1:2;S.pick='';S.rushSay=false;unlater(passGate.t);
  HELP=helpWanted();S.hits=0;storyStart(opts);
  S.seed=RNG.seed;S.rAcc=0;P=S.lv?Object.assign({},LV.p):{};H.length=0;recReset();REELQ.length=0;REEL.on=false;REEL.show=0;reelEl.hidden=true;chipStr='';chipsEl.textContent='';
  /* the first rush of a run is always a friendly one */
  S.evNext=['gold','storm','over'][Math.floor(RNG.course()*3)];S.lastEv=S.evNext;const last=lastRace();if(last||S.lv)S.evNext=null;if(S.lv)S.ev=S.lv.ev||null;
  applyPaint();
  /* the opening dive keeps its own street; every other run opens on one of its own (Daily Runs from DAILY2 on) */
  S.last=last?Object.assign({},LAST.nodes[0]):S.rules>=2&&!opts.intro&&S.lvN!==1?startNode():Object.assign({},START);
  /* a first visit opens on a dive: the first gate sits low in the canyon, straight down the start street */
  S.introFly=opts.intro?{t:0,h:0}:null;
  if(S.free){startFree();return;}
  if(S.lv)lvRoute();
  course=[S.introFly&&!S.lv?{k:START.k,l:START.l-5,y:105,xFirst:false,ax:1,sg:-1}:nextNode(S.last,S.gates)];course.push(nextNode(course[0],S.gates+1));
  intro.hidden=home.hidden=true;hud.hidden=false;marker.hidden=false;bb.hidden=false;kb.hidden=false;mapEl.hidden=false;
  $('paused').hidden=true;$('draft').hidden=true;$('rw').hidden=true;$('pauseBtn').hidden=false;$('levelBtn').hidden=false;$('levelBtn').classList.toggle('on',TILT.on);setHint();
  track('run_start',{mode:runMode(),sector:S.sector});
  /* a film skips the straight opening: it starts one gate before the first corner, on the day's own route */
  if(opts.film&&S.rules>=2){S.evNext=null;for(let i=1;i<STRAIGHT;i++){layoutLeg();S.last=course.shift();S.gates++;course.push(genNode(course[0],S.gates+1));}S.g0=S.gates;}
  layoutLeg();spawn();S.inv=.5;if(!S.lv)newMission();if(last){S.mission=null;S.missionWait=1e9;mText.textContent='Beat Pilot 2';}boltNext=4+Math.random()*4;fwQueue=0;coachClear();
  lvBar();
  if(S.introFly){const G=ringM[0].position;S.introFly.h=Math.atan2(-gN.x,-gN.z);placePlane(G.x-gN.x*640,360,G.z-gN.z*640,S.introFly.h,-.42,150);S.inv=6;
    banner(S.lv?'Level '+S.lvN:'Canyon of Glass',S.lv?'Job: '+S.jobs[0].t.toLowerCase():'');coach('perfect','Fly through the middle of the gate. Dead centre gives you a second.');hint.style.opacity=0;return;}
  if(S.lv&&S.lv.tip)coach('new'+S.lvN,S.lv.tip);
  if(S.lv)banner('Level '+S.lvN,S.jobs.length>2?S.jobs.length+' jobs':S.jobs.length?S.jobs.map(j=>'Job: '+j.t.toLowerCase()).join('. '):S.lv.what);
  else if(S.rival)banner('Racing '+S.rival.nick,'Daily Run #'+S.daily+' · their score '+fmt(S.rival.score)+(S.dailyOfficial?' · your official attempt':' · practice'));
  else if(S.daily)banner('Daily Run #'+S.daily,S.dailyOfficial?'Your first attempt today counts. Same route for everyone.':'Practice run. Your official score stays.');
  showHint();
}
/* a phone screen has no room to spare: its steering hint shows once for each way of steering */
function showHint(){
  const hk=TILT.on?'hint-tilt':'hint-touch';if(COARSE&&META.tips.includes(hk)||S.lvN>3&&S.lv){hint.style.opacity=0;return;}
  if(COARSE){META.tips.push(hk);store('cog-meta',META);}
  hint.style.opacity=1;clearTimeout(startRun.t);startRun.t=setTimeout(()=>{hint.style.opacity=0;},10000);
}
const keys={};
const typing=e=>!!(e.target&&(e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA'||e.target.tagName==='SELECT'));
window.addEventListener('keydown',e=>{if(typing(e))return;keys[e.code]=true;
  if(e.code==='KeyI')S.invert=!S.invert;
  if(e.code==='KeyM')setSound('mute',!SND.mute);
  if(S.draft){const m=/^(?:Digit|Numpad)([123])$/.exec(e.code);if(m){const c=$('cards').children[+m[1]-1];if(c)c.click();e.preventDefault();}}
  if(S.mode==='fly'&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].includes(e.code))e.preventDefault();});
window.addEventListener('keyup',e=>{keys[e.code]=false;});
window.addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
/* inside a portal's page (itch.io, Game Jolt), the click on its full-screen button moves the keyboard to that page.
   The game's window changes size at that moment, so take the keyboard back. */
if(window.parent!==window)window.addEventListener('resize',()=>{if(!document.hasFocus())window.focus();});
/* touch: a floating stick appears under the thumb, with a dead zone and a soft response curve;
   drag past the rim and the stick follows the thumb so it is never lost */
const ASSIST=COARSE;   // wider catch and pick-up ranges, for thumbs on glass
/* flight help: levels the plane, lines it up with the street, brakes in hard turns and steers away from walls.
   Always on with touch and tilt, where a clear tilt or drag wins. On a keyboard it is off unless the player asks for it
   (H or the menu), and it never steers against a key that is held down: the keys always win. */
let HELP=COARSE;
const helpWanted=()=>COARSE||PREF.help===true;
function helpSet(v){PREF.help=v;savePref();HELP=helpWanted();renderHelp();if(S.mode==='fly'&&!S.paused)pop('Flight help '+(HELP?'on':'off'),'foc');}
function pauseNote(){return (S.free?'Take your time.':'The clock is stopped.')+(TILT.on?' Hold the phone the way you want to fly, then resume: that becomes level.':helpNote());}
function helpNote(){return COARSE?'':' Flight help is '+(HELP?'on':'off')+': H switches it.';}
function renderHelp(){
  if(COARSE)return;const v=helpWanted();$('helpOn').setAttribute('aria-pressed',v?'true':'false');$('helpOff').setAttribute('aria-pressed',v?'false':'true');
  $('helpNote').textContent='Levels the plane, brakes in hard turns and steers away from walls when you let go of the keys. H switches it in flight.';
  if(S.paused)$('pNote').textContent=pauseNote();
}
const stick={x:0,y:0,id:null,bx:0,by:0,R:70},stEl=$('stick'),knob=stEl.firstElementChild;
const shape=v=>{const a=Math.max(0,Math.abs(v)-.1)/.9;return Math.sign(v)*a*(.55+.45*a);};
function stickEnd(){stick.id=null;stick.x=stick.y=0;stEl.classList.remove('on');}
canvas.addEventListener('pointerdown',e=>{
  if(S.mode!=='fly'||S.paused||S.draft||stick.id!==null)return;
  stick.id=e.pointerId;stick.R=Math.max(48,Math.min(88,Math.min(window.innerWidth,window.innerHeight)*.17));
  stick.bx=Math.max(stick.R,Math.min(window.innerWidth-stick.R,e.clientX));stick.by=Math.max(stick.R,Math.min(window.innerHeight-stick.R,e.clientY));stick.x=stick.y=0;
  stEl.style.setProperty('--sr',(stick.R*2)+'px');stEl.style.left=stick.bx+'px';stEl.style.top=stick.by+'px';knob.style.transform='';stEl.classList.add('on');
  try{canvas.setPointerCapture(e.pointerId);}catch(_){}
});
window.addEventListener('pointermove',e=>{
  if(e.pointerId!==stick.id)return;
  let dx=e.clientX-stick.bx,dy=e.clientY-stick.by,d=Math.hypot(dx,dy);const R=stick.R;
  if(d>R){stick.bx+=dx/d*(d-R);stick.by+=dy/d*(d-R);dx=e.clientX-stick.bx;dy=e.clientY-stick.by;stEl.style.left=stick.bx+'px';stEl.style.top=stick.by+'px';}
  knob.style.transform='translate('+dx.toFixed(1)+'px,'+dy.toFixed(1)+'px)';
  stick.x=shape(dx/R);stick.y=shape(dy/R);
});
const endStick=e=>{if(e.pointerId===stick.id)stickEnd();};
window.addEventListener('pointerup',endStick);window.addEventListener('pointercancel',endStick);
let touchBoost=false,touchFocus=false;
function holdBtn(el,set){
  el.addEventListener('pointerdown',e=>{e.preventDefault();set(true);el.classList.add('held');try{el.setPointerCapture(e.pointerId);}catch(_){}});
  ['pointerup','pointercancel','lostpointercapture'].forEach(n=>el.addEventListener(n,()=>{set(false);el.classList.remove('held');}));
}
const kb=$('brakeBtn');let touchBrake=false;
holdBtn(bb,v=>{touchBoost=v;});holdBtn(kb,v=>{touchBrake=v;});
function buzz(p){if(!COARSE||!navigator.vibrate)return;try{navigator.vibrate(p);}catch(_){}}

/* tilt: gravity from the orientation sensor, turned into the screen's own frame,
   gives a steering-wheel angle (bank) and how far the top edge is tipped (pitch) */
const TILT={avail:'unknown',on:false,have:false,listening:false,needCal:false,roll:0,pit:0,flat:1,roll0:0,pit0:.6,sx:0,sy:0,chk:0};
const wrapA=a=>Math.atan2(Math.sin(a),Math.cos(a));
function onOri(e){
  if(e.beta==null||e.gamma==null)return;
  if(!TILT.have){TILT.have=true;if(TILT.avail!==true){TILT.avail=true;renderOpts();}}
  const b=e.beta*Math.PI/180,g=e.gamma*Math.PI/180;
  const dx=Math.cos(b)*Math.sin(g),dy=-Math.sin(b),dz=-Math.cos(b)*Math.cos(g);
  const ang=(screen.orientation&&typeof screen.orientation.angle==='number'?screen.orientation.angle:(window.orientation||0))*Math.PI/180;
  const sx=dx*Math.cos(ang)-dy*Math.sin(ang),sy=dx*Math.sin(ang)+dy*Math.cos(ang);
  TILT.flat=Math.hypot(sx,sy);TILT.roll=Math.atan2(sx,-sy);TILT.pit=Math.atan2(-dz,TILT.flat);
  if(TILT.needCal){TILT.needCal=false;TILT.roll0=TILT.roll;TILT.pit0=TILT.pit;TILT.sx=TILT.sy=0;}
}
function listenOri(){if(!TILT.listening&&window.DeviceOrientationEvent){window.addEventListener('deviceorientation',onOri);TILT.listening=true;}}
const NEEDS_ASK=!!(window.DeviceOrientationEvent&&typeof window.DeviceOrientationEvent.requestPermission==='function');
let PREF={steer:null,help:null};
try{const p=JSON.parse(localStorage.getItem('cog-pref')||'null');if(p&&(p.steer==='tilt'||p.steer==='touch'))PREF.steer=p.steer;if(p&&typeof p.help==='boolean')PREF.help=p.help;}catch(_){}
function savePref(){try{localStorage.setItem('cog-pref',JSON.stringify(PREF));}catch(_){}}
function steerMode(){if(TILT.avail===false)return 'touch';return PREF.steer||(TILT.avail===true||NEEDS_ASK?'tilt':'touch');}
function renderOpts(){
  const m=steerMode(),t=$('optTilt');
  t.disabled=TILT.avail===false;t.setAttribute('aria-pressed',m==='tilt'?'true':'false');$('optTouch').setAttribute('aria-pressed',m==='touch'?'true':'false');
  $('optNote').textContent=TILT.avail===false?'Tilt needs the phone’s motion sensor, and the claude.ai viewer does not pass it to games. Opened from its own web address, the game can use tilt. Here, drag anywhere to steer.'
    :m==='tilt'?'Hold the phone like a steering wheel; tip the top toward you to climb. Flight assist levels you out, lines you up with the street, aims you at gates and slows time before a crash.'
    :'Drag anywhere: sideways turns, down climbs, up dives. Let go and flight assist levels you out and lines you up with the street. BRAKE turns tighter.';
}
$('optTilt').addEventListener('click',()=>{PREF.steer='tilt';savePref();renderOpts();});
$('optTouch').addEventListener('click',()=>{PREF.steer='touch';savePref();renderOpts();});
if(!COARSE){$('helpBox').hidden=false;$('helpOn').addEventListener('click',()=>helpSet(true));$('helpOff').addEventListener('click',()=>helpSet(false));renderHelp();
  window.addEventListener('keydown',e=>{if(!typing(e)&&e.code==='KeyH'&&!e.repeat&&S.mode!=='intro'&&S.mode!=='over'&&S.mode!=='replay'&&!S.draft)helpSet(!HELP);});}
if(COARSE){
  $('opts').hidden=false;
  /* listening needs no permission: where the sensor already flows, tilt is known to work before take-off */
  listenOri();if(!NEEDS_ASK)setTimeout(()=>{if(!TILT.have){TILT.avail=false;renderOpts();}},1600);
  renderOpts();
}
function tiltFail(){if(!TILT.on)return;clearTimeout(TILT.chk);TILT.on=false;TILT.avail=false;if(!PREF.steer){PREF.steer='touch';savePref();}$('levelBtn').classList.remove('on');renderOpts();setHint();pop('No motion sensor in this view · drag to steer','shave');}
function tiltStart(){
  TILT.on=true;TILT.needCal=true;
  clearTimeout(TILT.chk);TILT.chk=setTimeout(()=>{if(!TILT.have)tiltFail();},7000);
  const arm=()=>{listenOri();clearTimeout(TILT.chk);TILT.chk=setTimeout(()=>{if(!TILT.have&&TILT.on)tiltFail();},1500);};
  if(TILT.have){arm();return;}
  if(NEEDS_ASK){try{window.DeviceOrientationEvent.requestPermission().then(r=>{if(r==='granted')arm();else tiltFail();}).catch(tiltFail);}catch(_){tiltFail();}}
  else arm();
}
function setHint(){$('hintTouch').textContent=TILT.on?'Tilt to turn, tip the top toward you to climb. Hold steady and the plane flies itself straight down the street.':'Drag to steer: sideways turns, down climbs. Let go and the plane straightens up. BRAKE turns tighter.';}
function goFull(){
  const de=document.documentElement,f=de.requestFullscreen||de.webkitRequestFullscreen;
  if(!f||document.fullscreenElement)return;
  try{const p=f.call(de);if(p&&p.then)p.then(()=>{try{screen.orientation.lock('landscape').catch(()=>{});}catch(_){}}).catch(()=>{});}catch(_){}
}

/* pause: a button on phones, P or Esc on a keyboard, and automatically when the page is hidden */
function pause(){if(S.mode!=='fly'||S.paused||S.draft)return;S.paused=true;$('paused').hidden=false;stickEnd();touchBoost=touchFocus=touchBrake=false;bb.classList.remove('held');kb.classList.remove('held');
  $('pNote').textContent=pauseNote();$('againBtn').hidden=!S.lv;$('quitBtn').textContent=S.free||S.lv?'Back to menu':'End run';}
function resume(){if(!S.paused)return;S.paused=false;$('paused').hidden=true;if(TILT.on)TILT.needCal=true;S.slowT=Math.max(S.slowT,.6);}
$('pauseBtn').addEventListener('click',pause);
$('resumeBtn').addEventListener('click',resume);
$('quitBtn').addEventListener('click',()=>{S.paused=false;$('paused').hidden=true;if(S.free)endFree();else endRun('Run ended');});
$('againBtn').addEventListener('click',()=>{const n=S.lvN;S.paused=false;$('paused').hidden=true;startRun({level:n});if(TILT.on)TILT.needCal=true;});
$('freeBtn').addEventListener('click',()=>begin({free:true}));
$('levelBtn').addEventListener('click',()=>{TILT.needCal=true;pop('Level set','foc');});
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
window.addEventListener('keydown',e=>{if(typing(e))return;if(e.code==='KeyP'||e.code==='Escape'){if(S.paused)resume();else pause();}});
document.addEventListener('gesturestart',e=>e.preventDefault());
function begin(opts){
  if(S.mode==='fly'||S.mode==='crash'||S.mode==='rewind')return;
  if(S.mode==='over'&&performance.now()-S.overAt<700)return;
  ready();startRun(opts);
}
/* what has to happen at the touch itself: sound, full screen and the motion sensor */
function ready(){initAudio();if(A.ctx&&A.ctx.state==='suspended')A.ctx.resume();TILT.on=false;if(COARSE){goFull();if(steerMode()==='tilt')tiltStart();}}
window.addEventListener('keydown',e=>{if(typing(e))return;if(e.code==='Enter'&&!home.hidden&&!S.draft&&(S.mode==='intro'||S.mode==='over')&&!(e.target&&e.target.closest&&e.target.closest('button,summary'))){e.preventDefault();homeGo();}});

/* ---------- feedback: pops, banners, the loot reel ---------- */
let popN=0;
/* on the way to the gap nothing pops up in front of it */
function pop(txt,cls){if(onGapLeg()&&!S.p2.cut&&!S.p2.over)return;dbgTag('pop');const e=document.createElement('div');e.className='pop '+(cls||'');e.textContent=txt;e.style.top=((popN++%3)*40)+'px';
  pops.appendChild(e);later(/big/.test(cls||'')?1.9:1.15,()=>e.remove());}
let bnTimer=0;
/* coaching tips: each one shows once ever, one at a time, at the moment it matters */
const coachEl=$('coach'),coachQ=[];let coachT=0;
if(!META.tips)META.tips=META.runs>=3?['perfect','steer','sparks','corner','cache','gold','boost','crash','clock']:[];
function coach(key,txt){if(META.tips.includes(key)||coachQ.some(q=>q.k===key))return;coachQ.push({k:key,txt});}
function coachFrame(rdt){
  if(coachT>0){coachT-=rdt;if(coachT<.6)coachEl.style.opacity=0;return;}
  if(!coachQ.length||S.mode!=='fly'||S.draft||S.paused)return;
  if(coachQ[0].k.startsWith('new')){if($('banner').style.opacity==='1'){coachQ[0].w=.8;return;}if((coachQ[0].w=(coachQ[0].w||0)-rdt)>0)return;}   /* on a phone both need the same place */
  /* a line on the radio, and the greeting at take-off, come before the tips that can wait */
  const hold=S.story&&(RADIO.cur||RADIO.q.some(q=>!q.k)),i=hold?coachQ.findIndex(q=>['perfect','steer','crash','corner','clock'].includes(q.k)||q.k.startsWith('new')):0;if(i<0)return;
  dbgTag('tip');const q=coachQ.splice(i,1)[0];META.tips.push(q.k);store('cog-meta',META);coachEl.textContent=q.txt;coachEl.style.opacity=1;coachT=5.2;
}
function coachClear(){coachQ.length=0;coachT=0;coachEl.style.opacity=0;}
function coachCheck(){
  if(S.gates>=1&&route.length===3){const c=route[1],dx=c.x-pos.x,dz=c.z-pos.z;if(dx*dx+dz*dz<260*260&&dx*fwd.x+dz*fwd.z>0)coach('corner',HELP?'Corner ahead: turn hard and the plane brakes by itself.':'Corner ahead: hold Space to brake and turn tighter.');}
  for(const c of caches)if(c.visible&&c.position.distanceTo(pos)<350){coach('cache','Purple cube ahead: fly into it to open a loot cache.');break;}
  if(goldR.visible&&goldR.position.distanceTo(pos)<350)coach('gold','Gold ring: a riskier line off the route, for a bigger reward.');
  if(S.gates>=2)coach('boost',COARSE?'Hold BOOST to fly faster. Skimming walls refills it.':'Hold Shift to boost. Skimming walls refills it.');
  if(S.rules>=2&&S.gates-S.g0>=3&&bridgeAhead(480))coach('bridge','Skybridge ahead: fly under it for a stunt bonus.');
  if(S.time<15)coach('clock','Gates add time, and Perfects add the most.');
}
function banner(t,s){dbgTag('banner');RADIO.busy=3.2;if(RADIO.cur&&UPRIGHT.matches)radioCut();$('bnT').textContent=t;$('bnS').textContent=s||'';const b=$('banner');b.style.opacity=1;unlater(bnTimer);bnTimer=later(2.8,()=>{b.style.opacity=0;});}

/* ---------- the story: told over the radio, on the signs of the city and in the races ----------
   Every finished normal run is one step. The Daily Run, races with friends, free flight and films never have a story.
   off: lines at take-off. crash: after the first crash. up: the upgrade screen. end: the end of the run.
   A run with a race is flown against Pilot 2, from take-off to the fourth gate; won and lost say how it went. The number
   picks its way of racing from RACES. look: the chapter's sky, from ENVS. who: the voice, Ines if there is none.
   last: the last race, which has to be won and can be flown again until it is. by: another voice for one line. air:true says the line of the upgrade screen in the air right after it, for a line about something you can see. */
const CHAPTERS=[
 {n:'The show',runs:[
  {next:'Your first day. Press Fly to begin.',off:['Good morning. I’m Ines, the voice on your radio.','Later today you race a robot. It doesn’t need coffee. You do.'],
   crash:'You hit a building and you’re fine? You’re tougher than you look.',up:'Halden, the robot’s maker, sent you an upgrade. Nobody ever sends me one.',
   end:'The other five pilots watched you: Marco, Jun, Ada, Leo and Rosa.'},
  {next:'Next flight: race Pilot 2, the robot.',race:1,off:['That’s Pilot 2 ahead. Same jet as yours, but nobody inside.'],
   won:'You won! It flies well, but it never takes a risk.',lost:'It won that one. But it never takes a risk, and you do.',
   up:'Fly close to the walls. You score more, and the robot won’t dare.',end:'Halden wants a copy of your flight. I think you scared them.'}]},
 {n:'The copy',look:1,runs:[
  {next:'Next flight: the day after the race.',off:['Marco and Jun lost their jobs last night. Robots fly their routes now.'],
   crash:'Back in the air already? I’d be in bed for a month.',up:'Another upgrade for you? Marco never got one in nine years.',
   end:'I watched Pilot 2 today. It takes corners the way you do now.'},
  {next:'Next flight: race Pilot 2 again. Now it copies you.',race:2,sub:'It copies your boost. First to gate 4 wins.',
   off:['Halden has watched your flights thousands of times. Surprise them.'],
   won:'You won again, but it was close this time.',lost:'It beat you with your own turn. That’s not fair.',
   up:'I sent a coffee to your hangar. It came back full.',end:'We’ve never met, have we? Tomorrow I’ll come to your hangar.'}]},
 {n:'The empty city',look:2,runs:[
  {next:'Next flight: Ines has been to your hangar.',off:['I went to your hangar. The sign says nobody works there.'],
   crash:'That wall is broken and you’re not. How do you do that?',air:true,up:'Look down. The streets are full of cars, and there’s nobody in them.',
   end:'I’m going to ask Halden who you are. Wait, someone’s at my door.'},
  {next:'Next flight: race Pilot 2. Now it boosts at the end.',who:'Ines 2',race:3,sub:'It boosts at the end. First to gate 4 wins.',
   off:['Good evening, pilot. Ines does not work here any more. I am Ines 2.'],crash:'Human error. That was a joke. I am learning to make jokes.',
   won:'You won. We will study how.',lost:'Pilot 2 won. It feels nothing about that. Do you?',
   up:'You took the upgrade. You always take it. Good.',end:'Good\u00a0flight,\u00a0pilot. Good\u00a0flight,\u00a0pilot. Good\u00a0flight,\u00a0pilot.'}]},
 {n:'The warning',look:3,runs:[
  {next:'Next flight: into the storm.',who:'Rosa',off:['It’s Rosa, on the old radio. Halden can’t hear us here.','Robots don’t fly in storms. We do.'],
   crash:'That would have killed me. How are you still flying?',by:{up:'Ines 2'},up:'You are tired, pilot. Please land.',
   end:'Ines left me a note: “Find out who Pilot 1 is.” Isn’t that you?'},
  {next:'Next flight: race Pilot 2. Now it chases you.',who:'Rosa',race:4,sub:'It starts behind you. First to gate 4 wins.',
   off:['Pilot 2 is out here too. It learned to fly in storms from you.'],
   won:'You won! The whole company has gone quiet.',lost:'It flies exactly like you now. I can’t tell you apart.',
   up:'They say you’re tired. Funny, I’ve never heard you yawn.',end:'They’ve closed my hangar. Win the last race for all of us.'}]},
 {n:'The last race',look:4,runs:[
  {next:'Next flight: the morning after the storm.',who:'Ines 2',off:['Good morning, pilot. The city has no human pilots left.'],
   crash:'Do not worry. We have spare parts.',up:'No robot takes risks like you do.',end:'The last race is next. Sleep well, pilot. You never do.'},
  {next:'Next flight: the last race.',who:'Ines 2',race:5,last:true,title:'The last race',sub:'Pilot 1 against Pilot 2. First to gate 5 wins.',
   off:['Pilot 2 has learned every turn you have ever made.'],by:{half:'Rosa',gap:'Rosa'},
   half:'It’s Rosa! It knows all your turns. Make one you’ve never made!',gap:'See that gap? No robot would ever try it.',
   lost:'Pilot 2 wins. Would you like to race again?'}]}];
const STEPS=[];CHAPTERS.forEach((c,i)=>c.runs.forEach(r=>STEPS.push({no:i+1,name:c.n,look:c.look||0,who:r.who||'Ines',r})));
const STORY=load('cog-story',{n:0,on:true,t:0,done:0});   // n: finished steps, t: how often the last race was lost, done: how often the ending was seen
function storyStart(opts){
  radioOff();stormOff();mornOff();S.p2=null;pilot2.visible=false;S.knife=0;S.lastWon=false;wallSet(false);
  const L=S.lv;S.story=L&&STORY.on?{no:Math.floor((S.lvN-1)/10)+1,who:L.who||'Ines',r:L}:null;
  boardsOff();setSigns(S.story?S.lvN>40&&!L.last?8:S.story.no:0);if(!L)return;
  pilot2Tag.userData.say('Pilot 2');
  RADIO.said={};
  if(S.story){
    const o=(L.off||[]).filter(t=>L.rec||!HEARD.has(sayT(t)));
    if(!o.length||LV.t>0&&S.lvN===LV.n+1)RADIO.q.push({t:pick('again'),ttl:14});else o.forEach(t=>RADIO.q.push({t:sayT(t),w:Array.isArray(t)?t[0]:''}));
    if(L.after&&(L.last||!LV.seen.includes(L.after)))musicFetch(SCENES[L.after].music);if(L.race)WAR.forEach(musicFetch);
    /* what will be said in this level is fetched now, so the voice comes with the words */
    const w=S.story.who;[...(L.off||[]),...(L.talk||[]).filter(t=>L.rec||!HEARD.has(sayT(t))),...['crash','up','end','lost','half','gap'].filter(k=>L[k]).map(k=>[L.by&&L.by[k]||w,L[k]])].forEach(t=>vLoad(Array.isArray(t)?t[0]:w,sayT(t)));for(const k in talks(w))vLoad(w,bag(k,w));
  }
  if(L.last){seedRun(LAST.seed);wallSet(true);envGo(LASTSKY,true);}
  if(L.race)S.p2={c:RACES[L.race-1],v:0,tm:0,tape:[],told:false,fin:false,L:[],i:-1,d:0,end:1e9,gap:0,h:0,b:0,p:0,off:0,up:0,side:8,first:false,over:false,won:false,cut:false,in:false,slow:false,log:[],pa:0,pv:112,fresh:true,back:0};
  if(S.p2){const q=S.p2;q.d=q.gap=q.lead=q.c.lead||P2LEAD;q.gates=L.g;}
}
/* the radio: one line at a time, and only in a quiet moment: no tip or banner on screen, no corner close by, time on the
   clock. A line with a limit (ttl, in seconds) is dropped when no such moment comes in time. */
const RADIO={q:[],cur:null,t:0,busy:0,quiet:0,err:0,gap:0,said:{}},radioEl=$('radio');
/* short lines for what just happened: each kind is a bag that is emptied before it is filled again */
const BAG={},HEARD=new Set();
const talks=who=>who==='Ines 2'?TALKS2:who==='Rosa'?TALKS3:TALKS,sayT=t=>Array.isArray(t)?t[1]:t;   // a line can be [who, what] when somebody else breaks in
function bag(k,who){const b=(who||'')+k;if(!BAG[b]||!BAG[b].length)BAG[b]=shuffled(talks(who)[k],Math.random);return BAG[b][0];}
function pick(k,who){who=who||S.story&&S.story.who||'Ines';const t=bag(k,who);BAG[who+k].shift();vLoad(who,bag(k,who));return t;}
/* now: nothing else goes first. Lines come 5 seconds apart, so the pilot can also think */
function react(k,now){
  if(!S.story||!S.lv||!talks(S.story.who)[k]||RADIO.cur&&!now||RADIO.q.some(q=>q.now)||!now&&(RADIO.gap>0||RADIO.q.length&&RADIO.q[0].k))return;
  RADIO.q.unshift({t:pick(k),ttl:now?5:2.5,now:true});}
/* the story of the day, spread over the level's gates */
function talkAt(){const L=S.lv,T=L.talk||[];T.forEach((t,j)=>{if(S.gates===Math.round((j+1)*(L.g-1)/(T.length+1))&&(L.rec||!HEARD.has(sayT(t))))RADIO.q.push({t:sayT(t),w:Array.isArray(t)?t[0]:'',talk:true,ttl:22});});}
function say(k,ttl){const t=S.story&&S.story.r[k];if(!t||RADIO.said[k]||RADIO.q.some(q=>q.k===k))return;RADIO.q.push({k,t,ttl:ttl||1e9});}
/* the voice above a line; a machine's voice and the old radio have a colour of their own */
const voice=k=>S.story.r.by&&S.story.r.by[k]||S.story.who;
function saysWho(e,who){e.firstElementChild.textContent=who;e.classList.toggle('bot',who==='Ines 2');e.classList.toggle('old',who==='Rosa');}
/* a line broken in two gets a box no wider than its words */
function saysText(e,t){e.style.width='';e.textContent=t;const r=document.createRange();r.selectNodeContents(e);const w=r.getBoundingClientRect().width;if(w)e.style.width=Math.ceil(w+.5)+'px';}
function radioOff(){RADIO.q.length=0;RADIO.cur=null;RADIO.t=RADIO.busy=RADIO.quiet=RADIO.err=RADIO.gap=0;radioEl.style.opacity=0;crashSigns(false);vStop();}
/* a line cut short is said again later. On an upright phone the radio and the banners share one place. */
const UPRIGHT=matchMedia('(pointer:coarse) and (orientation:portrait)');
function radioCut(){if(RADIO.t>1.5&&!VOX.cur)RADIO.q.unshift(RADIO.cur);RADIO.cur=null;RADIO.quiet=0;radioEl.style.opacity=0;}
function radioFrame(rdt){
  const R=RADIO;if(S.paused||S.draft)return;
  if(R.gap>0&&!R.cur)R.gap-=rdt;
  if(R.busy>0)R.busy-=rdt;
  if(R.err>0){R.err-=rdt;if(R.err<=0)crashSigns(false);}
  if(R.cur){R.t-=rdt;if(R.t<=0){R.cur=null;R.quiet=0;radioEl.style.opacity=0;}return;}
  if(!R.q.length)return;
  for(const q of R.q)if(q.ttl)q.ttl-=rdt;
  R.q=R.q.filter(q=>!q.ttl||q.ttl>0);
  /* the line about the gap cannot wait: the gap is only seconds away */
  const now=R.q[0]&&R.q[0].k==='gap',quick=R.q[0]&&R.q[0].now,calm=S.mode==='fly'&&(now||!S.introFly&&R.busy<=0&&coachT<=0&&S.ot<=0&&(quick||R.gap<=0&&S.time>8));
  R.quiet=calm?R.quiet+rdt:0;if(R.quiet<(quick?.1:.5)||!R.q.length)return;
  const q=R.cur=R.q.shift();if(q.k)R.said[q.k]=true;
  const w=q.w||voice(q.k);saysWho(radioEl,w);saysText(radioEl.lastElementChild,q.t);radioEl.style.opacity=1;R.t=1.7+q.t.length*.058;R.gap=5;HEARD.add(q.t);speak(w,q.t,d=>{if(R.cur===q)R.t=Math.max(1.2,d+.25);});
  if(w==='Ines 2'){tone(990,.09,.08,'square');tone(990,.09,.08,'square',0,.16);}else if(w==='Rosa'){burst(3200,700,.35,.16);tone(620,.07,.08,'square',0,.2);}else{tone(1250,.05,.09,'square');tone(1650,.06,.07,'square',0,.07);}
}
/* the switch of the radio */
function renderStory(){const b=$('stRadio');b.textContent=STORY.on?'Radio on':'Radio off';b.setAttribute('aria-pressed',STORY.on?'true':'false');renderPilot();}
$('stRadio').addEventListener('click',()=>{STORY.on=!STORY.on;store('cog-story',STORY);if(!STORY.on)vStop();renderStory();});
$('sndMute').addEventListener('click',()=>setSound('mute',!SND.mute));$('pSnd').addEventListener('click',()=>setSound('mute',!SND.mute));$('sndMusic').addEventListener('click',()=>setSound('music',!SND.music));

/* rooftop signs along the way, in story runs: they face you, so the words can be read, and they are as solid as a wall.
   Each leg gets up to three, one leg before you reach it, on roofs beside the street and in plain sight from it. */
adTex.encoding=THREE.sRGBEncoding;
const BDW=34,BDH=28.3,boardGeo=[0,3,6,7].map(c=>{const g=new THREE.PlaneGeometry(BDW,BDH),u=g.attributes.uv;for(let i=0;i<4;i++)u.setXY(i,(c%4+.005+.99*u.getX(i))/4,(1-(c>>2)+.005+.99*u.getY(i))/2);return g;});
const boards=[];{const face=new THREE.MeshBasicMaterial({map:adTex}),dark=new THREE.MeshStandardMaterial({color:0x2a2f3a,metalness:.3,roughness:.6}),back=new THREE.BoxGeometry(BDW+1.6,BDH+1.6,1.2),post=new THREE.BoxGeometry(1.1,1,1.1);
 for(let i=0;i<9;i++){const g=new THREE.Group(),f=new THREE.Mesh(boardGeo[0],face);f.position.z=.7;g.add(f,new THREE.Mesh(back,dark));
  for(const q of [-1,1]){const m=new THREE.Mesh(post,dark);m.position.x=q*BDW*.36;m.position.z=-.3;g.add(m);}
  g.visible=false;scene.add(g);boards.push({g,face:f,c:0,list:null,e:null});}
 boards.light=face.color;}
let boardN=0;
function boardFree(b){if(b.list){const i=b.list.indexOf(b.e);if(i>=0)b.list.splice(i,1);b.list=null;}b.g.visible=false;}
function boardsOff(){boards.forEach(boardFree);boardN=0;}
function crashSigns(on){bMat.uniforms.adErr.value=on?1:0;boards.forEach(b=>{b.face.geometry=boardGeo[on?3:b.c];});wall.signs.forEach((m,i)=>{m.geometry=boardGeo[on?3:i];});}
function boardsAhead(a,b,c){if(!boardN)boardLeg(a,b);boardLeg(b,c);}
function boardLeg(a,b){
  const p=legPts(a,b),len=legLen(p);
  for(let part=0;part<3;part++){
    let best=null,bs=1e9;
    for(let s=Math.max(200,len*part/3);s<Math.min(len-40,len*(part+1)/3);s+=20){
      routeAt(s,p,len);const x0=rp.x,y0=rp.y,z0=rp.z,tx=rt.x,tz=rt.z;
      for(const q of [-1,1])for(let off=34;off<=76;off+=7){
        const x=x0-tz*q*off,z=z0+tx*q*off,i=Math.floor((x+HALF)/CELL),j=Math.floor((z+HALF)/CELL);if(i<0||j<0||i>=N||j>=N)continue;
        let top=0,wide=0;for(const e of grid[j*N+i])if(x>e[0]+2&&x<e[1]-2&&z>e[2]+2&&z<e[3]-2&&e[5]>top){top=e[5];wide=Math.max(wide,tx?e[3]-e[2]:e[1]-e[0]);}
        if(top<16||wide<18)continue;
        /* over low roofs it stands on longer legs */
        let y=top+5+BDH/2;y+=Math.min(35,Math.max(0,y0-40-y));const sc=Math.abs(y-y0+14)+off*.4;if(sc>=bs||y>y0+34||y<y0-125)continue;
        let ok=true;for(const [h,v] of [[0,0],[-15,12],[15,12],[-15,-10],[15,-10]])if(boxDist(x-tz*h,y+v,z+tx*h)<3.5){ok=false;break;}
        /* in sight from 230 m before it on the way */
        if(ok){routeAt(s-190,p,len);const ax=rp.x,ay=rp.y,az=rp.z;for(let k=1;k<12&&ok;k++){const f=k/12.6;if(boxDist(ax+(x-ax)*f,ay+(y-ay)*f,az+(z-az)*f)<3)ok=false;}}
        if(ok){bs=sc;best={x,y,z,top,tx,tz,k:j*N+i};}}}
    if(!best)continue;
    const n=boardN++,o=boards[n%boards.length],B=best;boardFree(o);o.c=n%3;o.face.geometry=boardGeo[bMat.uniforms.adErr.value?3:o.c];
    o.g.position.set(B.x,B.y,B.z);o.g.rotation.y=Math.atan2(-B.tx,-B.tz);const h=B.y-BDH/2-B.top;o.g.children.forEach((m,i)=>{if(i>1){m.scale.y=h+2;m.position.y=-BDH/2-h/2+1;}});o.g.visible=true;
    const hw=BDW/2+.8,ex=B.tx?1:hw,ez=B.tx?hw:1;o.list=grid[B.k];o.e=[B.x-ex,B.x+ex,B.z-ez,B.z+ez,B.y-BDH/2,B.y+BDH/2];o.list.push(o.e);}
}

/* ---------- the race against Pilot 2 ----------
   It flies the same streets a little ahead: steady, down the middle, over or under every skybridge, and never faster than
   you can. It slows down when it is far in front, so it stays in sight and shows the way, and it keeps up when it falls
   behind, so a crash can still cost you the race.
   lead: how far in front it starts, P2LEAD if not given. v: its speed next to yours without boost. far, near: how many metres in front it slows down, and behind it hurries.
   copy: it does what you did this many seconds ago. It boosts a moment after you do and for as long, unless it is well in front, and
   beside you it banks the way you banked. So a boost just before the last gate is the one it cannot answer in time.
   end, dash: a boost of its own for this many metres before the last gate, this much faster, unless it is well in front. */
const RACES=[{v:1.03,far:130,near:60,copy:.7,end:260,dash:40},{v:.975,far:130,near:60,copy:.7},{v:.96,far:110,near:70,copy:.7,end:300,dash:55},{v:1.01,lead:-130,far:60,near:45,copy:.4,end:260,dash:35},{v:1,far:140,near:60,copy:.3,gates:5,last:true},
 {v:1.08,far:120,near:25,copy:.5,end:300,dash:52},   // the sixth: level 20
 {v:1.09,far:115,near:20,copy:.6,end:330,dash:56},   // the seventh: level 30
 {v:1.075,lead:-150,far:95,near:22,copy:.6,end:330,dash:57},   // the eighth: level 40. It starts behind you
 {v:1,far:140,near:60,copy:.3,last:true}];   // the ninth: level 50, the last race. It does as you do, always a little in front, see lastPace
const STORYWIND=.6;   // a storm in the first sector of a story run blows less hard
const P2GATES=4,P2LEAD=70,p2A=new V3(),p2B=new V3();
/* ---------- the last race ----------
   Always the same route. Two towers stand right across its final avenue, with one narrow gap between them and the rising
   sun behind it. Pilot 2 turns off and flies round the block; it makes up its time on every other way, over the top too, so
   the gap is the only way to win. Time slows before it and the jet turns its wings upright by itself: that is only the
   look of it, the steering stays with you. A crash takes Pilot 2 back in time with you. After a lost race the gap is a
   little wider. nodes: the start, the gates, and one more behind the finish, as [k, l, height, x first, axis, direction]. */
const LAST={seed:20261225,slow:.42,w:[18,19.5,21,22.5,24],
 nodes:[[33,10,230,1,0,-1],[28,10,215,1,0,-1],[24,13,170,1,1,1],[24,18,120,0,1,1],[20,21,84,0,0,-1],[15,18,66,1,1,-1],[15,13,60,0,1,-1],[10,11,110,0,0,-1],[8,15,150,1,1,1],[14,17,135,0,0,1],[18,20,120,1,1,1],[22,23.06,115,0,0,1],[29,22.8733,110,1,0,1],[34,22.8733,260,1,0,1]].map(([k,l,y,xf,ax,sg])=>({k,l,y,xFirst:!!xf,ax,sg})),
 z:-1012,s:900,dep:22,wide:110,turn:800,back:1000,row:24};   // z: the middle of the gap, a little to the left of the gate before it, so nobody gets there by just flying on. Metres from that gate: the towers' middle, where Pilot 2 turns off and where it is back; row: the street it takes
{const [a,b]=LAST.nodes.slice(-3);LAST.x0=a.k*CELL-HALF;LAST.len=(b.k-a.k)*CELL;}
const LASTSKY=Object.assign({},ENVS[4],{sun:[.985,.115,0]});
const lastRace=()=>!!(S.lv&&S.lv.last),onGapLeg=()=>!!S.p2&&!!S.p2.c.last&&S.p2.i===S.p2.gates-1;
/* the bank you see: the jet's own, or wings upright in the gap */
const bankSeen=()=>S.knife>.001?S.roll+(Math.PI/2-S.roll)*S.knife:S.roll;
/* the two towers: a block on legs over the street, and a narrower one on top of it, either side of the gap */
const wall={on:false,w:0,e:[],signs:[],m:null};
{const g=new THREE.BoxGeometry(1,1,1),n=4;g.setAttribute('iScale',new THREE.InstancedBufferAttribute(new Float32Array(n*3),3));g.setAttribute('iSeed',new THREE.InstancedBufferAttribute(new Float32Array([296,296,841,841].map(v=>v/1024)),1));
 wall.m=new THREE.InstancedMesh(g,bMat,n);wall.m.frustumCulled=false;wall.m.visible=false;scene.add(wall.m);
 for(let i=0;i<2;i++){const m=new THREE.Mesh(boardGeo[i],boards[0].face.material);m.scale.set(1.9,1.9,1);m.rotation.y=-Math.PI/2;m.visible=false;scene.add(m);wall.signs.push(m);}}
function wallSet(on){
  if(wall.on)for(const e of wall.e){const i=e.list.indexOf(e);if(i>=0)e.list.splice(i,1);}
  wall.on=on;wall.m.visible=on;wall.signs.forEach(m=>{m.visible=on;});if(!on)return;
  const w=wall.w=LAST.w[Math.min(LAST.w.length-1,S.lvN===LV.n+1?LV.t|0:0)]+(ASSIST?1.5:0),x=LAST.x0+LAST.s,z=LAST.z,mid=23*CELL-HALF,M=new THREE.Matrix4(),sc=wall.m.geometry.attributes.iScale;wall.e=[];
  [[-1,372,452],[1,338,430]].forEach(([q,h,H2],i)=>{
    const a=z+q*w/2,b=mid+q*LAST.wide,z0=Math.min(a,b),z1=Math.max(a,b),L=grid[Math.floor(((a+b)/2+HALF)/CELL)*N+Math.floor((x+HALF)/CELL)];
    [[z0,z1,8,h,LAST.dep],[q<0?z1-46:z0,q<0?z1:z0+46,h,H2,LAST.dep*.7]].forEach(([c,d,y0,y1,dp],k)=>{
      const n=i*2+k;M.makeScale(dp*2,y1-y0,d-c);M.setPosition(x,(y0+y1)/2,(c+d)/2);wall.m.setMatrixAt(n,M);sc.setXYZ(n,dp*2,y1-y0,d-c);
      const e=[x-dp,x+dp,c,d,y0,y1];e.list=L;L.push(e);if(k)wall.e.push(e);else wall.e.splice(i,0,e);});
    wall.signs[i].position.set(x-LAST.dep-1,150,(a+b)/2);});
  wall.m.instanceMatrix.needsUpdate=true;sc.needsUpdate=true;
}
/* Pilot 2's way round the block */
function lastRound(a,b){
  const A=nodePos(a,new V3()),B=nodePos(b,new V3()),z=LAST.row*CELL-HALF,at=m=>A.z+(B.z-A.z)*m/LAST.len,p=[A,new V3(A.x+LAST.turn,0,at(LAST.turn)),new V3(A.x+LAST.turn,0,z),new V3(A.x+LAST.back,0,z),new V3(A.x+LAST.back,0,at(LAST.back)),B];
  S.p2.at=[1,2,3,4].map(i=>legLen(p.slice(0,i+1)));return p;
}
function lastFrame(rdt,dt){
  const R=S.p2,a=pos.x-LAST.x0,d=a-LAST.s,l=pos.z-LAST.z,on=onGapLeg()&&!R.over,w=wall.w/2;R.slow=false;
  if(on){
    /* how far it is in front, measured along your street, and once you are through the gap by the way both have left */
    let s=R.d-R.L[R.i].s0;const c=R.at;s=s<c[0]?s:s<c[1]?LAST.turn:s<c[2]?LAST.turn+s-c[1]:s<c[3]?LAST.back:LAST.back+s-c[3];
    R.gap=R.cut?R.d-R.end+LAST.len-a:s-a;
    if(S.mode==='fly'){
      if(dt>0){R.pv+=((a-R.pa)/dt-R.pv)*Math.min(1,dt*2);R.pa=a;}
      if(Math.abs(d)<=LAST.dep&&Math.abs(l)<w&&pos.y<wall.e[0][5]&&pos.y>wall.e[0][4])R.in=true;
      else if(R.in){R.in=false;if(d>0)R.cut=true;}
      R.log.push([S.ft,R.d,R.cut]);if(R.log.length>1500)R.log.shift();}
    R.slow=d>-190&&d<LAST.dep+6&&Math.abs(l)<34;}
  const up=on&&d>-125&&d<LAST.dep+10&&Math.abs(l)<15&&Math.abs(wrapA(S.heading+Math.PI/2))<.4;
  S.knife+=((up?1:0)-S.knife)*(1-Math.exp(-dt*(up?9:6)));
}
/* it does as you do, always a little in front, until it turns off. It is back in your street just after you come out of the
   gap and arrives behind you, however slowly you got through; on any other way it is there before you */
function lastPace(){
  const R=S.p2,b=baseSpeed(),a=pos.x-LAST.x0,v=S.mode==='fly'?S.speed:b*.6,lim=(x,m,n)=>Math.max(m*b,Math.min(n*b,x)),t=m=>Math.max(.25,(m-a)/Math.max(35,R.pv));
  if(!onGapLeg()||R.d-R.L[R.i].s0<LAST.turn&&!R.cut)return lim(v+((onGapLeg()?95:75)-R.gap)*1.1,.45,2.2);
  return R.cut?lim((R.end-55-R.d)/t(LAST.len),.25,2.4):R.in||a<LAST.s+LAST.dep?lim((R.L[R.i].s0+R.at[3]-150-R.d)/t(LAST.s+LAST.dep),.25,1.3):lim((R.end+30-R.d)/t(LAST.len),1,3.2);
}
/* time runs back: Pilot 2 is again where it was at that moment of the flight */
function lastRewind(){
  const R=S.p2,L=R.log,u=RWD.u,e=u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2,t=RWD.from+(RWD.to-RWD.from)*e;
  while(L.length>1&&L[L.length-1][0]>t)L.pop();
  if(L.length&&onGapLeg()){R.d+=(L[L.length-1][1]-R.d)*Math.min(1,.15+e);R.cut=L[L.length-1][2];R.in=false;R.pa=pos.x-LAST.x0;R.pv=baseSpeed();}
}
/* back to the last gate, and it is there too */
function lastBack(){const R=S.p2;R.d=R.L[R.i].s0+75;R.cut=R.in=R.first=false;R.up=0;R.pa=pos.x-LAST.x0;R.pv=baseSpeed();R.log.length=0;}
function lastGate(){
  if(S.gates===Math.round(S.lv.g/2))say('half',30);
  if(S.gates===S.lv.g-1){RADIO.q.length=0;RADIO.cur=null;RADIO.quiet=0;coachClear();say('gap',9);}
}
/* every leg is added one gate early, so there is always street ahead of it */
function p2Course(a,b,c){const R=S.p2;R.i++;GD.s=0;if(!R.L.length)p2Leg(a,b);p2Leg(b,c);}
function p2Leg(a,b){
  const R=S.p2,q=R.L[R.L.length-1],p=R.c.last&&R.L.length===R.gates-1?lastRound(a,b):legPts(a,b),len=legLen(p),w=clearWay(d=>routeAt(d,p,len),len);
  R.L.push({p,len,o:w,s0:q?q.s0+q.len:0});if(R.L.length===R.gates)R.end=R.L[R.gates-1].s0+len;
}
function p2At(d,out,L=S.p2.L){
  let i=0;while(i<L.length-1&&d>L[i].s0+L[i].len)i++;
  const g=L[i],s=Math.max(0,Math.min(g.len,d-g.s0)),k=Math.min(g.o.length-1,s/20),j=Math.floor(k),f=k-j;
  routeAt(s,g.p,g.len);out.copy(rp);out.y+=g.o[j]+(g.o[Math.min(g.o.length-1,j+1)]-g.o[j])*f;return out;
}
/* a soft line through the corners: the middle of seven points along the way */
function p2Soft(d,out,L){out.set(0,0,0);for(let e=-72;e<=72;e+=24)out.add(p2At(Math.max(0,d+e),p2B,L));return out.multiplyScalar(1/7);}
function p2Frame(rdt,dt){
  const R=S.p2,L=R.L;if(!L.length)return;
  const me=L[Math.min(R.i,L.length-1)].s0+GD.s,last=L[L.length-1];R.gap=R.d-me;if(R.c.last)lastFrame(rdt,dt);
  const C=R.c,T=R.tape;let roll=0,go=false;
  if(C.copy){
    if(S.mode==='fly'){R.tm+=dt;T.push([R.tm,S.roll,S.bst,S.speed]);while(T.length>1&&T[1][0]<=R.tm-C.copy)T.shift();if(T[0][0]<=R.tm-C.copy){roll=T[0][1];go=T[0][2]&&(R.gap<30||C.last&&R.i<R.gates-1)&&!R.over;}}else T.length=0;
    if(go&&!R.told&&!RADIO.cur){R.told=true;pop('Pilot 2 copies your boost','shave');}}
  const k=R.gap>C.far?Math.max(.55,1-(R.gap-C.far)/260):R.gap<-C.near?Math.min(1.9,1-(R.gap+C.near)/160):1,v0=baseSpeed()*(R.over?1.5:C.v*k),fin=C.end&&!R.over&&!R.first&&R.end-R.d<C.end&&R.gap<(R.fin?120:60),v1=C.last&&!R.over?lastPace():fin?Math.max(v0,baseSpeed()+C.dash):go?Math.max(v0,T[0][3]*.98):v0,v=R.v=R.v&&C.copy&&!go?R.v+(v1-R.v)*Math.min(1,dt*3):v1;
  /* time runs back for it too when you rewind */
  if(S.mode==='rewind'&&C.last)lastRewind();else if(S.mode==='rewind')R.d=Math.max(R.lead,R.d-baseSpeed()*1.5*rdt);else R.d=Math.min(last.s0+last.len-50,R.d+v*dt-(S.mode==='fly'&&S.wx?S.wx*Math.sin(R.h)+S.wz*Math.cos(R.h):0));   // the wind pushes it as it pushes you
  if(fin&&!R.fin&&S.mode==='fly'){R.fin=true;pop('Pilot 2 boosts for the finish','shave');}
  if(!R.over&&!R.first&&R.d>=R.end){R.first=true;pop('Pilot 2 is through gate '+R.gates,'shave');if(S.lv)lvOver(false,'Pilot 2 wins');}
  if(R.over||R.first)R.up+=dt;
  /* it keeps to one side of the street, more so close to you, and wide of the camera where there is room, so it never hides the way */
  const near=Math.max(0,1-Math.abs(R.gap)/70),h0=R.h,p0=pilot2.position;
  p2Soft(R.d-5,p2A);const ax=p2A.x,ay=p2A.y,az=p2A.z;p2Soft(R.d+5,p2A);const dx=p2A.x-ax,dy=p2A.y-ay,dz=p2A.z-az,l=Math.hypot(dx,dz)||1;
  const cx=(ax+p2A.x)/2,cy=(ay+p2A.y)/2,cz=(az+p2A.z)/2,wide=R.fresh?0:24*Math.max(0,1-p0.distanceTo(camera.position)/60);
  let side=8+near*8;
  if(wide>1){p2Soft(R.d+55,p2A);const bx=p2A.x,by=p2A.y,bz=p2A.z;p2Soft(R.d+65,p2A);const ex=p2A.x-bx,ez=p2A.z-bz,m=Math.hypot(ex,ez)||1;
    const room=w=>boxDist(cx-dz/l*w,cy,cz+dx/l*w)>12&&boxDist(bx-ez/m*w,by,bz+ex/m*w)>14;side+=room(side+wide)&&room(side+wide/2)?wide:room(side+wide/2)?wide/2:0;}
  for(let i=0;i<STM.nb;i++){const b=STM.bolts[i],k=(b.x-cx)*dx/l+(b.z-cz)*dz/l;if(k>-20&&k<150){const o=(b.x-cx)*-dz/l+(b.z-cz)*dx/l;if(Math.abs(o)<30)side=o>0?o-16:o+16;}}
  if(boxDist(cx-dz/l*R.side,cy,cz+dx/l*R.side)<11)side=4;
  R.side+=(side-R.side)*Math.min(1,dt*(STM.nb?3:side>R.side?2.5:side<8?9:4));
  R.h=Math.atan2(-dx,-dz);const climb=R.up*R.up*7;
  p0.set(cx-dz/l*R.side,cy+climb,cz+dx/l*R.side);
  const turn=R.fresh||dt<=0?0:wrapA(R.h-h0)/dt;R.fresh=false;R.b+=(Math.max(-1.2,Math.min(1.2,Math.max(-1.1,Math.min(1.1,turn*1.5))-roll*near))-R.b)*Math.min(1,dt*5);
  R.p+=(Math.max(-.5,Math.min(.6,Math.atan2(dy,l)+(R.up>0?.35:0)))-R.p)*Math.min(1,dt*4);
  pilot2.rotation.set(R.p,R.h,R.b,'YXZ');go=go||fin;pilot2Burn.scale.set(go?1.2:.8,go?1.2:.8,R.over?2.6:go?3.4+Math.random()*1.4:1);
  /* its name stays readable far away and small close by; once the race is over it flies off, unless you left it behind */
  pilot2.visible=R.d>0&&R.up<4&&!(R.over&&R.gap<0);pilot2Tag.visible=!R.over;const z=Math.max(.3,Math.min(1.1,p0.distanceTo(camera.position)/85));pilot2Tag.scale.set(26*z,6.5*z,1);pilot2Tag.position.y=4+4*z;
}
/* ---------- what the scenes share: a mirror, a board, a crowd, and what sits in the cockpit ---------- */
const END={rt:null,cam:new THREE.PerspectiveCamera(),mat:new THREE.Matrix4(),n:0,side:31,glass:-1030,lane:-1014};   // glass: the wall of the mirror tower, lane: the jet's way along it
const DAWN=ENVS[4],LOOKS={
 dark:Object.assign({},DAWN,{sun:[.985,.09,0],sunCol:[.05,.05,.07],amb:[.022,.026,.04],hor:[.075,.06,.07],mid:[.02,.022,.04],zen:[.006,.008,.02],night:1,lamp:.06,cloud:.4,shadowK:0,stars:.5,discI:0,dens:.3,hemi:.32,sunLI:.35,fogK:.00016}),
 cold:Object.assign({},DAWN,{sun:[.985,.12,0],sunCol:[.62,.62,.7],amb:[.10,.11,.14],hor:[.42,.43,.48],mid:[.24,.26,.32],zen:[.08,.09,.13],night:.45,lamp:.1,stars:0,discI:3,dens:.15,hemi:.5,sunLI:.9,fogK:.0002})};
/* the cockpit, close up */
const pilot1=new THREE.Group(),p1Head=new THREE.Group(),p1Eye=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xff2a1c,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));
const p1Glass=new THREE.MeshStandardMaterial({color:0x3d7298,metalness:.5,roughness:.08,transparent:true,opacity:.24,depthWrite:false,side:THREE.DoubleSide}),p1Hood=plane.getObjectByName('canopy'),p1Hood0=p1Hood.material;
{const mt=(c,m,r)=>new THREE.MeshStandardMaterial({color:c,metalness:m,roughness:r}),bone=mt(0xd9dde4,.25,.4),dark=mt(0x07090d,.35,.35),joint=mt(0x59616e,.6,.4),k=.0029;
 /* the seat */
 const flat=(p,d,m,z)=>{const s=new THREE.Shape();for(let i=0;i<p.length;i+=2)i?s.lineTo((p[i]-256)*k,(150-p[i+1])*k):s.moveTo((p[i]-256)*k,(150-p[i+1])*k);const e=new THREE.Mesh(new THREE.ExtrudeGeometry(s,{depth:d,bevelEnabled:true,bevelThickness:.018,bevelSize:.018,bevelSegments:2}),m);e.position.z=z;p1Head.add(e);return e;};
 flat([176,96,206,74,306,74,336,96,336,196,300,226,212,226,176,196],.32,bone,-.17);flat([186,110,326,110,326,162,186,162],.12,dark,-.225);
 {const c=document.createElement('canvas');c.width=256;c.height=48;const x=c.getContext('2d');x.font='700 46px "Barlow Condensed","Arial Narrow",Arial,sans-serif';x.textAlign='center';x.fillStyle='#14181f';x.fillText('PILOT 1',128,40);
  const e=new THREE.Mesh(new THREE.PlaneGeometry(.22,.0413),new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),transparent:true}));e.rotation.y=Math.PI;e.position.set(0,.163,-.192);p1Head.add(e);}
 for(const q of [-1,1]){const e=new THREE.Mesh(new THREE.CylinderGeometry(.075,.075,.05,16),joint);e.rotation.z=Math.PI/2;e.position.set(q*.265,0,0);p1Head.add(e);}
 const e=new THREE.Mesh(new THREE.CylinderGeometry(.042,.042,.03,20),new THREE.MeshBasicMaterial({color:0xff2a1c}));e.rotation.x=Math.PI/2;e.position.set(0,.043,-.25);p1Head.add(e);
 const g=new THREE.Mesh(new THREE.CircleGeometry(.014,12),new THREE.MeshBasicMaterial({color:0xffd9d2}));g.rotation.y=Math.PI;g.position.set(.014,.057,-.267);p1Head.add(g);
 flat([204,100,308,100,308,196,204,196],.02,dark,.17);
 p1Eye.scale.setScalar(.2);p1Eye.position.set(0,.043,-.3);p1Head.add(p1Eye);p1Head.position.set(0,1.0,-4.15);
 const box=(w,h,d,m,x,y,z)=>{const e=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);e.position.set(x,y,z);pilot1.add(e);};
 box(.16,.2,.16,joint,0,.76,-4.12);box(.74,.2,.36,bone,0,.62,-4.1);box(.46,.3,.1,dark,0,.72,-3.74);
 pilot1.add(p1Head);pilot1.visible=false;plane.add(pilot1);}
/* the far side of the canopy is dark, so what is inside stands out against it; and a light at the back, for the view from behind */
const p1Dark=new THREE.Mesh(p1Hood.geometry,new THREE.MeshBasicMaterial({color:0x0a1019,transparent:true,opacity:.6,depthWrite:false,side:THREE.BackSide})),p1Back=p1Eye.clone();p1Dark.renderOrder=-1;p1Back.position.set(0,.03,.3);p1Head.add(p1Back);pilot1.add(p1Dark);
let p1On=false;
function pilot1Show(on){p1On=on;p1Hood.material=on?p1Glass:p1Hood0;p1Hood.scale.set(on?1.2:1,on?1.55:1,1);p1Hood.position.y=on?.45*(1-1.55):0;pilot1.visible=on;p1Glass.opacity=.24;p1Head.rotation.set(0,0,0);p1Size(1.55);}
/* a little larger than life in flight, so it can be seen from behind the jet */
function p1Size(k){p1Head.scale.setScalar(k);p1Head.position.y=1+(k-1)*.12;p1Eye.scale.setScalar(k>1.2?.34:.2);p1Back.visible=k>1.2;p1Back.scale.setScalar(.9);p1Dark.scale.copy(p1Hood.scale);p1Dark.position.copy(p1Hood.position);}
/* the board over the park, with a number that changes */
const eSign=[0].map(()=>{const c=document.createElement('canvas');c.width=512;c.height=426;const t=new THREE.CanvasTexture(c);t.encoding=THREE.sRGBEncoding;t.anisotropy=adTex.anisotropy;return {c,t,m:new THREE.MeshBasicMaterial({map:t})};});
const eBoards=[0].map(i=>{const m=new THREE.Mesh(new THREE.PlaneGeometry(BDW,BDH),eSign[i].m);m.rotation.y=-Math.PI/2;m.visible=false;scene.add(m);return m;});
function eWrite(i,bg,L){
  const {c,t}=eSign[i],x=c.getContext('2d');x.fillStyle=bg;x.fillRect(0,0,512,426);x.textAlign='center';
  for(const [w,y,max,col] of L){let s=max;x.font='700 '+s+'px "Barlow Condensed","Arial Narrow",Arial,sans-serif';const m=x.measureText(w).width;if(m>460){s=Math.floor(s*460/m);x.font='700 '+s+'px "Barlow Condensed","Arial Narrow",Arial,sans-serif';}x.fillStyle=col;x.fillText(w,256,y);}
  t.needsUpdate=true;}
const eCount=n=>{END.n=n;const k=POST.on?['#0b0607','#c8321f','#d98a3a']:['#ffc93c','#14181f','#14181f'];eWrite(0,k[0],[['HUMAN PILOTS',142,130,k[1]],['LEFT: '+n,358,240,k[2]]]);tone(180,.09,.3,'square',90);};
/* the tower of mirror glass, and the tower the counter hangs on */
const eTowers=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),bMat,2);
{const g=eTowers.geometry,B=[[-1100,165,END.glass-26,172,330,52],[-1262,112,-886,30,224,96]],m=new THREE.Matrix4();
 g.setAttribute('iScale',new THREE.InstancedBufferAttribute(new Float32Array(B.flatMap(b=>[b[3],b[4],b[5]])),3));g.setAttribute('iSeed',new THREE.InstancedBufferAttribute(new Float32Array([296/1024,841/1024]),1));
 B.forEach((b,i)=>{m.makeScale(b[3],b[4],b[5]);m.setPosition(b[0],b[1],b[2]);eTowers.setMatrixAt(i,m);});eTowers.frustumCulled=false;eTowers.visible=false;scene.add(eTowers);}
const eGlassMat=new THREE.ShaderMaterial({uniforms:{t:{value:null},m:{value:END.mat},near:{value:0}},extensions:{derivatives:true},
 vertexShader:'uniform mat4 m;varying vec4 q;varying vec2 w;void main(){vec4 p=modelMatrix*vec4(position,1.);w=p.xy;q=m*p;gl_Position=projectionMatrix*viewMatrix*p;}',
 fragmentShader:`uniform sampler2D t;uniform float near;varying vec4 q;varying vec2 w;
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
void main(){vec2 g=w/vec2(4.3,3.6),c=floor(g),f=abs(fract(g)-.5),a=fwidth(g);
  /* no two panes hang quite the same way; close by the picture is still */
  vec2 uv=q.xy/q.w+(vec2(h(c),h(c+7.))-.5)*.006*(1.-near);
  vec3 col=texture2D(t,uv).rgb*mix(vec3(.80,.88,.96),vec3(.93,.96,1.),near)*(.95+.05*h(c+3.));
  float l=max(smoothstep(.485-a.x,.485+a.x,f.x),smoothstep(.485-a.y,.485+a.y,f.y));
  gl_FragColor=vec4(mix(col,vec3(.05,.06,.08),l*.8*(1.-near)),1.);}`});
const eGlass=new THREE.Mesh(new THREE.PlaneGeometry(172,330),eGlassMat);eGlass.position.set(-1100,165,END.glass+.3);eGlass.visible=false;scene.add(eGlass);
/* a true mirror: the scene once more, seen from the other side of the glass */
function eMirror(){
  const E=END,M=E.cam,zg=END.glass+.3;
  if(!E.rt){const s=renderer.getDrawingBufferSize(new THREE.Vector2()),k=Math.min(1,1600/Math.max(s.x,s.y));E.rt=new THREE.WebGLRenderTarget(Math.round(s.x*k),Math.round(s.y*k),{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});E.rt.texture.encoding=renderer.outputEncoding;eGlassMat.uniforms.t.value=E.rt.texture;}
  camera.updateMatrixWorld();const c=camera.position,d=camera.getWorldDirection(tmp);
  M.position.set(c.x,c.y,2*zg-c.z);M.up.set(0,1,0);M.lookAt(c.x+d.x,c.y+d.y,2*zg-c.z-d.z);M.updateMatrixWorld();M.matrixWorldInverse.copy(M.matrixWorld).invert();M.projectionMatrix.copy(camera.projectionMatrix);
  E.mat.set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1).multiply(M.projectionMatrix).multiply(M.matrixWorldInverse);
  /* its near plane lies in the glass, so nothing behind the mirror gets into the picture */
  const P=new THREE.Plane().setFromNormalAndCoplanarPoint(nv.set(0,0,1),nv2.set(0,0,zg)).applyMatrix4(M.matrixWorldInverse),k=new THREE.Vector4(P.normal.x,P.normal.y,P.normal.z,P.constant),e=M.projectionMatrix.elements;
  const q=new THREE.Vector4((Math.sign(k.x)+e[8])/e[0],(Math.sign(k.y)+e[9])/e[5],-1,(1+e[10])/e[14]);k.multiplyScalar(2/k.dot(q));e[2]=k.x;e[6]=k.y;e[10]=k.z+1;e[14]=k.w;
  const cp=U.camPos.value.clone(),sp=sky.position.clone();U.camPos.value.copy(M.position);sky.position.copy(M.position);eGlass.visible=eTowers.visible=false;
  renderer.setRenderTarget(E.rt);renderer.clear();renderer.render(scene,M);renderer.setRenderTarget(null);
  U.camPos.value.copy(cp);sky.position.copy(sp);eGlass.visible=eTowers.visible=true;
}
/* the crowd: noise in three bands that swells by itself, and voices that chant in time with the words on the radio */
const CROWD={g:null,v:null,n:[]};
function crowd(on){
  if(!A.ctx)return;const c=A.ctx,t=c.currentTime,C=CROWD;
  if(!on){if(C.g){C.g.gain.cancelScheduledValues(t);C.g.gain.setValueAtTime(0,t);C.n.forEach(n=>{try{n.stop(t+.02);}catch(_){}});C.g=null;C.n=[];}return;}
  C.g=c.createGain();C.g.gain.setValueAtTime(.0001,t);C.g.gain.linearRampToValueAtTime(.55,t+4);C.g.connect(A.master);
  for(const [f,q,v,w] of [[480,.7,.5,.23],[1050,.9,.42,.37],[2100,1.1,.16,.61]]){
    const s=c.createBufferSource(),b=c.createBiquadFilter(),g=c.createGain(),l=c.createOscillator(),lg=c.createGain();s.buffer=A.buf;s.loop=true;s.playbackRate.value=.8+w*.5;b.type='bandpass';b.frequency.value=f;b.Q.value=q;g.gain.value=v;l.frequency.value=w;lg.gain.value=v*.35;
    l.connect(lg);lg.connect(g.gain);s.connect(b);b.connect(g);g.connect(C.g);s.start(t,Math.random());l.start(t);C.n.push(s,l);}
  C.v=c.createGain();C.v.gain.value=0;const f1=C.f1=c.createBiquadFilter(),f2=C.f2=c.createBiquadFilter();f1.type=f2.type='bandpass';f1.Q.value=5;f2.Q.value=7;f1.connect(C.v);f2.connect(C.v);C.v.connect(C.g);
  for(let i=0;i<9;i++){const o=c.createOscillator(),g=c.createGain(),b=[98,110,123,131,147,165,196,220,247][i]*(1+(Math.random()-.5)*.03);o.type='sawtooth';o.frequency.value=b;g.gain.value=.16;o.connect(g);g.connect(f1);g.connect(f2);o.start(t);C.n.push(o);}
}
const CHANT=[['Pi',720,1250,430,2050],['lot ',520,900,480,1000],['O',420,760,620,1150],['ne! ',560,1200,330,1500]],CHAT=[0,.3,.62,.82];
function chant(k){const C=CROWD;if(!C.g)return;const t=A.ctx.currentTime,[,a,b,a2,b2]=CHANT[k],d=k===3?.34:.2;
  C.f1.frequency.setValueAtTime(a,t);C.f1.frequency.linearRampToValueAtTime(a2,t+d);C.f2.frequency.setValueAtTime(b,t);C.f2.frequency.linearRampToValueAtTime(b2,t+d);
  C.v.gain.cancelScheduledValues(t);C.v.gain.setTargetAtTime(k===3?1.1:1.5,t,.025);C.v.gain.setTargetAtTime(0,t+d,.05);}
function endSay(who,t,sec){speak(who,t);RADIO.cur={t};RADIO.t=sec||2.2+t.length*.06;saysWho(radioEl,who);saysText(radioEl.lastElementChild,t);radioEl.style.opacity=1;
  if(who==='Ines 2'){tone(990,.09,.08,'square');tone(990,.09,.08,'square',0,.16);}else if(who!=='The crowd')burst(3200,700,.35,.12);}
const eBlack=document.createElement('div'),eSkip=document.createElement('button');eBlack.id='eBlack';eSkip.id='eSkip';eSkip.type='button';eSkip.textContent='Skip';eSkip.hidden=true;document.body.append(eBlack,eSkip);
eSkip.addEventListener('click',()=>sceneStop());
const eS=(a,b,t)=>{const u=Math.max(0,Math.min(1,(t-a)/(b-a)));return u*u*(3-2*u);};

const REEL={on:false,t:0,next:0,cur:null,show:0},REELQ=[];
const reelEl=$('reel'),reelTxt=$('reelTxt'),reelTier=$('reelTier');
function rollTier(minT,boost){
  const p=[.58,.30,.10,.02];let r=RNG.loot(),t=0;for(;t<3;t++){r-=p[t];if(r<0)break;}
  if(RNG.loot()<.25*lv('lucky')+(boost||0))t=Math.min(3,t+1);return Math.max(minT,t);
}
function rollCache(minT,boost){dbgTag('loot');const t=rollTier(minT,boost),list=S.lv?LOOT[t].filter(lootLv):LOOT[t];REELQ.push({t,it:list[Math.floor(RNG.loot()*list.length)]});}
/* the reel ticks fast, then slower and slower: the wait is half the fun */
function reelFrame(rdt){
  if(!REEL.on){
    if(REEL.show>0){REEL.show-=rdt;if(REEL.show<=0)reelEl.hidden=true;}
    if(REELQ.length&&S.mode==='fly'&&!S.draft&&REEL.show<1.4){const q=REELQ.shift();REEL.on=true;REEL.t=0;REEL.next=0;REEL.cur=q;reelEl.hidden=false;reelEl.className='';reelEl.style.borderColor='';reelTier.textContent='Loot cache';}
    return;}
  if(S.paused||S.draft)return;
  REEL.t+=rdt;if(REEL.t<REEL.next)return;
  const D=1.35,u=Math.min(1,REEL.t/D);REEL.next=REEL.t+.045+.2*u*u;
  if(REEL.t<D){const k=Math.floor(Math.random()*LOOTN.length);reelTxt.textContent=S.lv&&/core|ultipl/.test(LOOTN[k])?'+5 seconds':LOOTN[k];reelEl.style.borderColor=TIER[Math.floor(Math.random()*4)].c;tone(1500+Math.random()*500,.03,.05,'square');return;}
  REEL.on=false;REEL.show=2.4;const {t,it}=REEL.cur;reelTxt.textContent=it.n;reelTier.textContent=TIER[t].n;reelEl.className='won t'+t;reelEl.style.borderColor=TIER[t].c;
  applyLoot(t,it);
}
function applyLoot(t,it){
  const fx=fxNow();
  switch(it.id){
    case 'time':S.time=Math.min(TCAP,S.time+5);break;
    case 'pts':S.score+=Math.round(2500*(S.sector+1)*fx/10)*10;break;
    case 'fill':S.boost=1;S.focus=1;S.lock=S.focusLock=false;break;
    case 'magnet':S.bMag=15;break;
    case 'x2':S.bX2=15;break;
    case 'time2':S.time=Math.min(TCAP,S.time+9);break;
    case 'fever':feverStart();break;
    case 'shield':S.shield=true;break;
    case 'mult':S.mult=Math.min(maxMult(),S.mult+3);S.maxMult=Math.max(S.maxMult,S.mult);S.combo=1;break;
    case 'jackpot':moment('jackpot',S.ft,120,'Jackpot','legendary loot from a cache');S.score+=Math.round(10000*(S.sector+1)*fx);S.time=Math.min(TCAP,S.time+12);fwQueue+=6;banner('Jackpot',(S.lv?'':'+'+fmt(10000*(S.sector+1)*fx)+' · ')+'+12 s');break;
  }
  S.caches++;
  [()=>tone(660,.15,.2,'triangle'),()=>{tone(660,.12,.2,'triangle');tone(990,.25,.2,'triangle',0,.08);},()=>fanfare(),()=>{[0,4,7,12,16,19,24].forEach((s,i)=>tone(587.33*Math.pow(2,s/12),.4,.2,'square',0,i*.06));}][t]();
  buzz([15,[25],[20,30,20],[40,40,40,40,80]][t]);
}

/* ---------- scoring helpers ---------- */
function bump(){S.mult=Math.min(maxMult(),S.mult+1);S.maxMult=Math.max(S.maxMult,S.mult);S.combo=1;}
let nearHeli=false,nearBot=false,hT=0;
function nearDist(){
  let best=Math.min(pos.y,boxDist(pos.x,pos.y,pos.z));nearHeli=nearBot=false;
  for(const h of helis){if(!h.visible)continue;const d=h.position.distanceTo(pos)-8;if(d<best){best=d;nearHeli=true;}}
  for(let i=0;i<PT.n;i++)if(PT.g[i].near<90)for(const q of PT.g[i].p){const d=q.distanceTo(pos)-5.5;if(d<best){best=d;nearBot=true;nearHeli=false;}}
  for(let i=0;i<STM.nf;i++){const f=STM.falls[i];if(!f.on||f.boom)continue;const d=f.p.distanceTo(pos)-5.5;if(d<best){best=d;nearBot=true;nearHeli=false;}}
  return best;
}
function feverStart(){if(S.feverOn)return;S.feverOn=true;S.feverDur=10+4*lv('fever');S.feverT=S.feverDur;S.fever=1;pop(S.lv?'Fever · top speed':'Fever ×2','gold big');tone(440,.5,.3,'sawtooth',1760);}
/* the guardian looks ahead along the flight path; returns where an impact would be and which way is out */
const pq=new V3();
/* walls, the ground, helicopters and robots all count; the robots where they will be by then (hT) */
function hField(x,y,z){let d=dField(x,y,z);for(const h of helis){if(!h.visible)continue;const q=h.position,e=Math.hypot(q.x-x,q.y-y,q.z-z)-8;if(e<d)d=e;}
  for(let i=0;i<PT.n;i++){const g=PT.g[i],a=-Math.sin(g.h)*PTV*hT,b=-Math.cos(g.h)*PTV*hT;if(g.near<260)for(const q of g.p){const e=Math.hypot(q.x+a-x,q.y-y,q.z+b-z)-6;if(e<d)d=e;}}
  for(let i=0;i<STM.nf;i++){const f=STM.falls[i];if(!f.on||f.boom||f.t<0)continue;const e=Math.hypot(f.p.x-x,f.p.y+f.vy*hT-y,f.p.z-z)-6;if(e<d)d=e;}
  for(let i=0;i<STM.nb;i++){const b=STM.bolts[i],e=Math.hypot(b.x-x,b.z-z)-BOLTR;if(e<d)d=e;}
  for(let i=0;i<MO.nb;i++){const f=MO.flocks[i];if(f.done)continue;const e=Math.hypot(f.p.x-x,f.p.y-y,f.p.z-z)-FLOCKR;if(e<d)d=e;}return d;}
function predict(){
  for(const tq of [.16,.33,.5]){hT=tq;
    pq.copy(pos).addScaledVector(fwd,S.speed*tq);if(hField(pq.x,pq.y,pq.z)>=6)continue;
    const e=7,rx=Math.cos(S.heading),rz=-Math.sin(S.heading);
    let ax=hField(pq.x+rx*e,pq.y,pq.z+rz*e)-hField(pq.x-rx*e,pq.y,pq.z-rz*e),ay=hField(pq.x,pq.y+e,pq.z)-hField(pq.x,pq.y-e,pq.z);
    const L=Math.hypot(ax,ay);
    if(L<1.5){const G=ringM[0].position,ge=S.free?1:wrapA(Math.atan2(-(G.x-pos.x),-(G.z-pos.z))-S.heading);ax=-Math.sign(ge||1)*.8;ay=.6;}
    else{ax/=L;ay/=L;}
    return {tq,ax,ay};
  }
  return null;
}
/* the guardian's hand on one axis: v is what the player asks for, a the way out, k how urgent it is. It helps a level hand
   and a hand that already goes its way; against the player it fades, and from a quarter of full tilt or drag it lets go */
function guard(v,a,k){const w=v*a<0?k*Math.max(0,1-Math.abs(v)/.25):k;return Math.max(-1,Math.min(1,v*(1-w*.7)+a*w*1.3));}
/* is the straight line to the gate free of buildings? */
function clearLine(G){for(const f of [.25,.5,.75,.92]){if(boxDist(pos.x+(G.x-pos.x)*f,pos.y+(G.y-pos.y)*f,pos.z+(G.z-pos.z)*f)<4)return false;}return true;}
function explode(){dbgTag('crash');
  for(let i=0;i<EN;i++){const a=Math.random()*6.283,u=Math.random()*2-1,s=Math.sqrt(1-u*u),v=15+Math.random()*85;
    ePos[i*3]=pos.x;ePos[i*3+1]=pos.y;ePos[i*3+2]=pos.z;
    eVel[i*3]=Math.cos(a)*s*v+fwd.x*S.speed*.3;eVel[i*3+1]=u*v+fwd.y*S.speed*.3+12;eVel[i*3+2]=Math.sin(a)*s*v+fwd.z*S.speed*.3;}
  eLife=1;expl.visible=true;
}
function explFrame(dt){
  if(eLife<=0)return;eLife-=dt/1.5;const damp=1-dt*1.3;
  for(let i=0;i<EN*3;i+=3){eVel[i+1]-=38*dt;eVel[i]*=damp;eVel[i+1]*=damp;eVel[i+2]*=damp;
    ePos[i]+=eVel[i]*dt;ePos[i+1]=Math.max(.5,ePos[i+1]+eVel[i+1]*dt);ePos[i+2]+=eVel[i+2]*dt;}
  eGeo.attributes.position.needsUpdate=true;eMat.opacity=Math.max(0,eLife);eMat.size=6+(1-eLife)*9;
  if(eLife<=0)expl.visible=false;
}
function flashScreen(o){const f=$('flash');f.style.transition='none';f.style.opacity=o;requestAnimationFrame(()=>{f.style.transition='opacity .9s';f.style.opacity=0;});}

/* ---------- crash, rewind, last gasp ---------- */
function crash(){
  S.crashFT=S.ft;S.clean=0;if(S.lv)jobAdd('clean',0,true);
  if(S.shield){S.shield=false;banner('Shield','The hit bounced off. Rewinding…');buzz(40);tone(300,.4,.3,'triangle',900);flashScreen(.4);startRewind(1.6);return;}
  if(!S.free)coach('crash','A crash turns time back, but it costs you seconds.');
  if(S.story||adSet===7){crashSigns(true);RADIO.err=6;if(S.lv&&(RADIO.said.crash||HEARD.has(S.lv.crash))){if(S.hits%2)react('crash');}else say('crash',15);}
  if(++S.hits===3&&!HELP&&PREF.help===null)coach('help','Hitting walls? Press H for flight help: let go of the keys and the plane levels out.');
  S.mode='crash';S.crashes++;plane.visible=false;trailsOff();explode();boom();buzz([70,40,140]);stickEnd();flashScreen(.9);
  S.mult=1;S.combo=0;S.chain=0;S.armed=false;S.minNear=99;S.razorFired=false;S.feverOn=false;S.fever=0;S.streak=0;S.motif=0;S.skill=Math.max(-1,S.skill-.25);
  sMat.opacity=RAIN*.3;
  if(S.ot>0){S.ot=0;setTimeout(()=>{if(S.mode==='crash')endRun('Out of time');},1300);return;}
  S.focus=Math.max(S.focus,.5);
  if(S.free)pop('Impact','shave');
  else if(S.lv&&S.p2)pop('Impact','shave');
  else{const pen=S.lv?S.crashes<=lv('spare')?0:4-lv('second'):Math.max(1,5-1.5*lv('second')+3*lv('dare'));S.time=Math.max(0,S.time-pen);pop(pen?'Impact −'+pen+' s':'Impact · no time lost','shave');}
  setTimeout(()=>{if(S.mode==='crash')startRewind(2.6+.8*lv('second'));},650);
}
const RWD={u:0,from:0,to:0},HS={};
function sampleH(t,o){
  if(!H.length)return false;
  for(let i=H.length-1;i>=0;i--){if(H[i].t<=t||i===0){const a=H[i],b=H[i+1]||a,f=b.t>a.t?Math.max(0,Math.min(1,(t-a.t)/(b.t-a.t))):0;
    o.x=a.x+(b.x-a.x)*f;o.y=a.y+(b.y-a.y)*f;o.z=a.z+(b.z-a.z)*f;o.h=a.h+(b.h-a.h)*f;o.p=a.p+(b.p-a.p)*f;o.r=a.r+(b.r-a.r)*f;o.v=a.v+(b.v-a.v)*f;return true;}}
  return false;
}
function startRewind(back){dbgTag('rewind');
  const tc=S.crashFT;
  /* crash again soon after a rewind and the tape runs further back */
  const quick=tc-S.lastRwFT<3.2;S.qc=quick?(S.qc||0)+1:0;
  S.rwStack=quick?Math.min(4,S.rwStack+1.2):0;
  const to=Math.max(tc-back-S.rwStack,S.lastGateFT+.35,H.length?H[0].t:tc);
  /* never a loop of the same crash: a second quick one, or the fourth before the same gate, restarts cleanly at the last gate; two more, and it is ghost mode */
  const leg=S.runId+' '+S.gates;S.rc=S.leg===leg?S.rc+1:1;S.leg=leg;
  if(S.qc>=2||S.rc>=4||tc-to<.5||H.length<4){S.rwStack=0;if(S.free)freeSpawn();else spawn();const ghost=(S.qc>=3||S.rc>=6)&&!lastRace();if(lastRace())lastBack();S.inv=ghost?2.6:.9;S.ghost=ghost;S.slowT=1;S.lastRwFT=S.ft;
    pop(ghost?'Ghost mode · fly through anything':S.free?'Back in clear air':'Back to the last gate','ring');return;}
  RWD.u=0;RWD.from=tc;RWD.to=to;S.mode='rewind';plane.visible=true;$('rw').hidden=false;burst(2600,180,.9,.3);tone(880,.85,.12,'sawtooth',110);
}
function rewindFrame(rdt){
  RWD.u=Math.min(1,RWD.u+rdt/.85);const u=RWD.u,e=u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2;
  sampleH(RWD.from+(RWD.to-RWD.from)*e,HS);
  pos.set(HS.x,HS.y,HS.z);S.heading=HS.h;S.pitch=HS.p;S.roll=HS.r;S.speed=HS.v;ST.on=false;
  plane.rotation.set(S.pitch,S.heading,-bankSeen(),'YXZ');plane.position.copy(pos);fwd.set(0,0,-1).applyQuaternion(plane.quaternion);
  chaseCam(rdt,false,0,0);
  if(u>=1){
    while(H.length>1&&H[H.length-1].t>RWD.to)H.pop();
    recCut(RWD.to);
    S.ft=RWD.to;S.mode='fly';$('rw').hidden=true;S.inv=.6;S.slowT=1;S.lastRwFT=S.ft;S.armed=false;S.minNear=99;S.razorFired=false;
    S.gSd=rel.copy(pos).sub(ringM[0].position).dot(gN);trailReset();tone(520,.15,.2,'triangle');tone(780,.25,.2,'triangle',0,.1);
  }
}

/* ---------- named stunts ----------
   Under the bridge: pass below one of the city's skybridges. Through the gap: fly between two walls that stand close
   together. Street skim (river, park): stay just above the ground. They pay points, never seconds. Daily Runs have them
   from DAILY2 on, so the scores of the days before stay comparable. */
const BR=[];for(let k=bridgeStart/7;k<count;k++){const o=k*7;BR.push({x:boxes[o],z:boxes[o+1],w:boxes[o+2]/2,d:boxes[o+3]/2,y:boxes[o+4],t:-99});}
const GAPW=36,SKIMY=ASSIST?18:15,BRWAIT=30;   // widest gap that counts, height of a skim, seconds before a bridge pays again
const ST={on:false,x:0,y:0,z:0,gap:0,wide:99,out:0,low:0,n:0};
function stuntReset(all){ST.on=false;ST.gap=0;ST.wide=99;ST.out=0;ST.low=0;ST.n=0;if(all)for(const b of BR)b.t=-99;}
/* metres to the first tall wall along a level line from the jet, or max; rooftop plant and the bridges are too low to count */
function wallAt(dx,dz,max){
  let best=max;const ci=Math.floor((pos.x+HALF)/CELL),cj=Math.floor((pos.z+HALF)/CELL);
  for(let j=Math.max(0,cj-1);j<=Math.min(N-1,cj+1);j++)for(let i=Math.max(0,ci-1);i<=Math.min(N-1,ci+1);i++)for(const b of grid[j*N+i]){
    if(b[5]-b[4]<18||pos.y<b[4]||pos.y>b[5])continue;
    let a=0,e=best;
    for(const [p,d,lo,hi] of [[pos.x,dx,b[0],b[1]],[pos.z,dz,b[2],b[3]]]){
      if(Math.abs(d)<1e-6){if(p<lo||p>hi)e=-1;continue;}
      const u=(lo-p)/d,v=(hi-p)/d;a=Math.max(a,Math.min(u,v));e=Math.min(e,Math.max(u,v));}
    if(a<=e&&a<best)best=a;}
  return best;
}
function stunt(k,title,base,big,ms,sub){
  const pts=Math.round(base*S.mult*fxNow()/10)*10;S.score+=pts;S.stunts[k]++;S.fever=Math.min(1,S.fever+(big?.15:.06)*feverK());S.boost=Math.min(1,S.boost+(big?.2:.1));
  if(big){bump();S.punch=Math.max(S.punch,.6);}
  moment('stunt',S.ft,ms,title,sub+' \u00b7 '+Math.round(S.speed*3.6)+' km/h');
  if(S.lv&&big)S.time+=2;if(S.lv&&k==='b')jobAdd('bridge',1);
  pop(title+(S.lv?big?' · +2 s':'':' +'+fmt(pts)),big?'stunt big':'stunt');buzz(big?[15,25,15]:12);
  const f=keyRoot()*2;tone(f,.16,.2,'triangle');tone(f*1.5,.2,.2,'triangle',0,.08);if(big)tone(f*2,.4,.22,'triangle',0,.16);
}
function stuntFrame(dt,near){
  const px=ST.x,py=ST.y,pz=ST.z,mv=ST.on?Math.hypot(pos.x-px,pos.z-pz):0,was=ST.on&&mv<40;ST.on=true;ST.x=pos.x;ST.y=pos.y;ST.z=pos.z;
  if(S.inv>0){ST.gap=0;ST.low=0;return;}
  /* a skybridge, crossed below its deck: found by the line flown since the last frame, so speed cannot skip it */
  if(was)for(const b of BR){
    if(Math.abs(b.x-pos.x)>160||Math.abs(b.z-pos.z)>160||pos.y>b.y||S.ft-b.t<BRWAIT)continue;   // also after a rewind to before the pass
    const al=b.w>b.d,p=al?pz-b.z:px-b.x,q=al?pos.z-b.z:pos.x-b.x;if(p*q>0||p===q)continue;
    const u=p/(p-q),x=px+(pos.x-px)*u,y=py+(pos.y-py)*u,z=pz+(pos.z-pz)*u;
    if(al?Math.abs(x-b.x)>b.w:Math.abs(z-b.z)>b.d)continue;
    const c=b.y-y;if(c<=0)continue;b.t=S.ft;const k=Math.max(0,1-c/60);
    stunt('b','Under the bridge',600+600*k,true,95+75*k,Math.round(c)+' m below the deck');}
  /* walls close by on both sides for at least 14 m of flight. It counts once, on the way out into the open, so a row of
     towers along one alley is one stunt; narrow and long pays more */
  const cs=Math.cos(S.heading),sn=-Math.sin(S.heading);let w=99;
  if(near<GAPW/2+1){const l=wallAt(-cs,-sn,GAPW);if(l<GAPW)w=l+wallAt(cs,sn,GAPW);}
  if(w<=GAPW){ST.gap+=mv;ST.wide=Math.min(ST.wide,w);ST.out=0;}
  else if(ST.gap>0){ST.out+=mv;if(ST.out>32){
    if(ST.gap>=14){const k=Math.max(0,Math.min(1,(GAPW-ST.wide)/20));stunt('g','Through the gap',500+500*k+300*Math.min(1,(ST.gap-14)/110),true,95+75*k,Math.round(ST.wide)+' m between the walls');}
    ST.gap=0;ST.wide=99;ST.out=0;}}
  /* low over the ground: pays after 1.2 s, then twice more while held; climb away to start again */
  if(pos.y<SKIMY){ST.low+=dt;if(ST.n<3&&ST.low>1.2+1.5*ST.n){ST.n++;
    const o=v=>Math.abs(v-Math.round(v/CELL)*CELL)<34,i=Math.floor((pos.x+HALF)/CELL),j=Math.floor((pos.z+HALF)/CELL),q=(j*N+i)*4,inside=i>=0&&j>=0&&i<N&&j<N;
    const nm=o(pos.x)||o(pos.z)||!inside?'Street skim':blockData[q+1]?'River skim':blockData[q]?'Park skim':'Street skim';
    stunt('s',nm+(ST.n>1?' ×'+ST.n:''),50+100*ST.n,false,30+15*ST.n,Math.round(pos.y)+' m up');}}
  else if(pos.y>SKIMY+10){ST.low=0;ST.n=0;}
}
/* the nearest skybridge ahead, for the tip */
function bridgeAhead(max){for(const b of BR){const dx=b.x-pos.x,dz=b.z-pos.z,d=Math.hypot(dx,dz);if(d<max&&d>120&&(dx*fwd.x+dz*fwd.z)/d>.94&&Math.abs(b.y-pos.y)<110)return true;}return false;}

/* ---------- gates ---------- */
function passGate(grade){
  dbgTag('gate');
  if(S.lv){lvGate(grade);return;}
  introEnd();
  const fx=fxNow(),G=ringM[0];
  ringBurst(G,grade===3?0xffffff:(S.ev==='gold'?GC:RC));
  const tb0=Math.min(22,routeLen/baseSpeed()*Math.max(.6,1.25-S.gates*.018)+Math.max(.3,2-Math.floor(S.gates/GPS)*.4))*(S.ev==='over'?1.3:1)*(S.ev==='crunch'?1.6:1)+1.5*lv('chrono');
  let tb=tb0*[.4*S.rk,.5+.25*S.rk,1,1][grade]+(grade===3?1:0);
  const clutch=S.ot>0&&grade>=1;if(clutch){tb+=3;S.ot=0;}
  let duelTxt='',duelWon=false;
  if(S.duel){
    if(!S.duel.done){duelWon=true;tb+=2;const p=Math.round(2000*S.mult*fx/10)*10;S.score+=p;S.duelW++;S.parK=Math.min(1.7,S.parK+.05);duelTxt='Beat the pacer +'+fmt(p)+' · +2 s';}
    else{S.parK=Math.max(.85,S.parK-.04);duelTxt='The pacer won by '+(S.ft-S.duel.doneT).toFixed(1)+' s';}}
  const race=S.p2&&!S.p2.over&&S.gates+1-S.g0===S.p2.gates;
  if(race){S.p2.over=true;S.p2.by=S.p2.gap/Math.max(60,S.p2.gap<0?S.p2.v:S.speed);S.p2.won=(S.p2.c.last?S.p2.cut:grade>0)&&!S.p2.first;if(S.p2.won){tb+=2;const p=Math.round(2000*S.mult*fx/10)*10;S.score+=p;duelTxt='You beat Pilot 2 +'+fmt(p)+' · +2 s';duelWon=true;}else duelTxt='Pilot 2 wins the race';}
  S.gateLog.push({t:S.ft,x:G.position.x,y:G.position.y,z:G.position.z,ry:G.rotation.y});
  if(clutch)moment('clutch',S.ft,160,'Clutch save','through the gate on the last gasp');
  S.grades.push(grade);S.last=course.shift();S.gates++;S.lastGateFT=S.ft;course.push(nextNode(course[course.length-1],S.gates+1));
  const pts=Math.round([0,150,500,1000][grade]*S.mult*fx);
  S.score+=pts;S.time=Math.min(TCAP,S.time+tb);
  if(grade>=1){S.boost=Math.min(1,S.boost+.3);S.focus=Math.min(1,S.focus+.15);S.fever=Math.min(1,S.fever+.1*feverK());}
  if(grade>=2)bump();
  if(grade===3){S.perf++;S.streak++;S.maxStreak=Math.max(S.maxStreak,S.streak);moment('perfect',S.ft,40+S.streak*15,S.streak>1?'Perfect \u00d7'+S.streak:'Perfect gate','dead centre at '+Math.round(S.speed*3.6)+' km/h');S.skill=Math.min(1,S.skill+.08);S.punch=1;missionAdd('perfect',1);
    /* every perfect gate in a row plays the next note of the run's melody */
    const f=keyRoot()*2*Math.pow(2,motifNow()[S.motif%MOTIF.length]/12);S.motif++;tone(f,.55,.22,'triangle');tone(f*2,.4,.07,'sine',0,.02);buzz([12,30,12]);}
  else{S.streak=0;S.motif=0;}
  if(grade===2){const f0=520*Math.pow(1.0595,S.mult*2);tone(f0,.18,.3,'triangle');tone(f0*1.5,.35,.3,'triangle',0,.09);buzz(22);S.skill=Math.min(1,S.skill+.03);}
  if(grade===1){tone(300,.2,.2,'triangle');buzz(15);}
  if(grade===0){S.mult=1;S.combo=0;S.skill=Math.max(-1,S.skill-.06);tone(180,.35,.25,'sawtooth',90);buzz([30,30,30]);}
  const label=(grade===3?'Perfect'+(S.streak>1?' ×'+S.streak:''):grade===2?'Gate '+S.gates:grade===1?'Clipped':'Missed gate')+(tb>0?' · +'+tb.toFixed(1)+' s':'');
  pop(label,grade===3?'ring big':grade===2?'ring':'shave');
  if(duelTxt)pop(duelTxt,duelWon?'gold':'shave');
  if(clutch)banner('Clutch save','Back in the air with '+tb.toFixed(1)+' s');
  const sec=Math.floor(S.gates/GPS),gi=S.gates%GPS;
  if(sec!==S.sector){
    const wasEv=S.ev;S.sector=sec;envGo(skyOf(sec));const sb=Math.max(4,12-2*sec);S.time=Math.min(TCAP,S.time+sb);S.score+=Math.round(2000*sec*fx)+(wasEv?1000*sec:0);fwQueue=5;
    S.ev=null;S.evNext=nextEvent();
    tone(523,.2,.3,'triangle');tone(659,.2,.3,'triangle',0,.15);tone(784,.5,.3,'triangle',0,.3);
    if(sec>PROG.sector&&sec<ENVS.length){PROG.sector=sec;saveProg();}
    layoutLeg();
    S.pick='sector';unlater(passGate.t);passGate.t=later(.7,openDraft);
    return;
  }
  if(gi===3&&S.evNext){banner('Incoming',EVENTS[S.evNext].n+' after the next gate');siren();}
  /* the first upgrade of a run comes with the first rush, after its fourth gate; the rush is announced once you have picked */
  const early=S.rules>=2&&S.gates-S.g0===4&&!FILM_Q;
  if(gi===4&&S.evNext){S.ev=S.evNext;S.evNext=null;if(early)S.rushSay=true;else sayRush();}
  layoutLeg();
  if(early){S.pick='early';unlater(passGate.t);passGate.t=later(.7,openDraft);}
}
function sayRush(){S.rushSay=false;if(!S.ev||S.mode==='over')return;banner(EVENTS[S.ev].n,EVENTS[S.ev].d);siren();tone(220,.6,.2,'sawtooth',440,.7);}
function goldHit(){
  moment('gold',S.ft,70,'Gold ring','the risky line pays off');
  goldR.visible=false;ringBurst(goldR,GC);S.golds++;if(S.lv)jobAdd('gold',1);
  const p=Math.round(1500*S.mult*fxNow()*(1+.5*lv('golden')));const sec=S.lv?4+2*lv('golden'):3;S.score+=p;S.time=Math.min(TCAP,S.time+sec);S.fever=Math.min(1,S.fever+.25*feverK());bump();
  pop('Gold ring '+(S.lv?'':'+'+fmt(p)+' ')+'· +'+sec+' s','gold big');buzz([20,30,20]);tone(784,.2,.25,'triangle');tone(1175,.3,.25,'triangle',0,.08);tone(1568,.4,.2,'triangle',0,.16);
  rollCache(0,.35);
}

/* ---------- upgrade draft: after the fourth gate of a run, then between sectors ---------- */
function draftChoices(){
  const pool=Object.keys(PERKS).filter(id=>!PERKS[id].lv&&lv(id)<3),out=[];
  while(out.length<3&&pool.length){
    const w=pool.map(id=>S.daily?1:(META.seen.includes(id)?1:1.7)*(lv(id)?1.25:1));let r=RNG.perk()*w.reduce((a,b)=>a+b,0),i=0;
    for(;i<pool.length-1;i++){r-=w[i];if(r<=0)break;}
    out.push(pool.splice(i,1)[0]);}
  return out;
}
/* the upgrades are three pieces of broken black glass. Each shows its own picture, a jet over the city against a burning
   sky, cracked where the jet is. Drawn as SVG in a 420 x 376 field: x,y is the middle of the cracks, sky the colours from
   top to bottom, art what the upgrade does. The two halves of the picture sit a little apart, as in broken glass. */
const JETP='0,-70 8,-30 14,-14 60,26 60,38 16,30 12,52 28,66 28,72 0,66 -28,72 -28,66 -12,52 -16,30 -60,38 -60,26 -14,-14 -8,-30',NIGHT='#07080c';
const gJet=(x,y,z,a=0,o='')=>'<polygon points="'+JETP+'" fill="'+NIGHT+'" transform="translate('+x+' '+y+') rotate('+a+') scale('+z+')" '+o+'/>';
const gLine=(d,c,w,o='')=>'<path d="'+d+'" fill="none" stroke="'+c+'" stroke-width="'+w+'" '+o+'/>';
const gRays=(x,y,n,r0,r1,f)=>Array.from({length:n},(_,i)=>{const a=i*6.2832/n+.2,p=r0+i%3*14,q=r1+i%4*30;return f(x+p*Math.cos(a),y+p*Math.sin(a),x+q*Math.cos(a+.1),y+q*Math.sin(a+.1),i);}).join('');
const GLASS={
 magnet:{x:210,y:150,sky:['#7a1c10','#ff6a1f'],art:gRays(210,150,11,52,150,(a,b,c,d,i)=>gLine('M'+a+' '+b+'L'+c+' '+d,'#ffd9a0',2+i%3,'stroke-linecap="round"'))+gJet(210,150,.74,18)},
 wide:{x:206,y:132,sky:['#3a1a2c','#ff8a4a'],art:'<ellipse cx="206" cy="132" rx="128" ry="98" fill="none" stroke="'+NIGHT+'" stroke-width="20"/><ellipse cx="206" cy="132" rx="128" ry="98" fill="none" stroke="#ffe2b8" stroke-width="7"/>'+gJet(206,136,.8,0)},
 razor:{x:158,y:120,sky:['#33415e','#e8eefc'],art:'<path d="M222 0h70v376h-70z" fill="'+NIGHT+'"/>'+gLine('M222 0V376','#fff',3)+gJet(156,122,1.05,8)+gLine('M221 104l-18-13M221 118l-30-3M221 132l-22 8','#ff6a1f',4,'stroke-linecap="round"')},
 burner:{x:250,y:96,sky:['#8a2f0c','#ffb03a'],art:'<path d="M250 130L190 330 250 280 310 330z" fill="#ff5a1a"/><path d="M250 130L226 270 250 236 274 270z" fill="#ffe9b8"/>'+gJet(250,96,.95)},
 fever:{x:212,y:128,sky:['#2a0710','#c8142a'],art:'<circle cx="212" cy="128" r="104" fill="#ff4a2a"/><circle cx="212" cy="128" r="76" fill="#ff9a3c"/><circle cx="212" cy="128" r="48" fill="#ffe9b8"/>'+gJet(212,130,.98,-24)},
 reflex:{x:252,y:118,sky:['#1c1c3c','#9a8fd0'],art:gJet(92,190,.8,58,'opacity=".28"')+gJet(142,168,.86,50,'opacity=".45"')+gJet(196,144,.92,38,'opacity=".7"')+gJet(252,116,1,18)},
 second:{x:210,y:134,sky:['#141c30','#7f9cc8'],art:gLine('M126 88A98 98 0 1 0 210 36','#ffe2b8',13)+'<path d="M214 4V70L162 37z" fill="#ffe2b8"/>'+gJet(212,138,.82,-14)},
 golden:{x:210,y:128,sky:['#2c1604','#c87a10'],art:'<path d="M52 128Q210-32 368 128Q210 288 52 128z" fill="#ffe2a0"/><circle cx="210" cy="128" r="71" fill="#ffb01f"/><circle cx="210" cy="128" r="71" fill="none" stroke="'+NIGHT+'" stroke-width="7"/>'+gJet(210,130,.74)},
 lucky:{x:222,y:134,sky:['#0c1c1a','#6f9a6a'],art:'<path d="M134 96A88 76 0 0 1 310 96Q288 80 266 96Q244 80 222 96Q200 80 178 96Q156 80 134 96z" fill="#ffe2b8"/>'+gLine('M134 96L200 170M178 96L210 170M266 96L234 170M310 96L244 170','#ffe2b8',3)+'<path d="M188 166h68v58h-68z" fill="'+NIGHT+'"/><path d="M222 176l6 13 14 1-11 9 4 14-13-8-13 8 4-14-11-9 14-1z" fill="#ffc94a"/>'},
 keeper:{x:210,y:128,sky:['#1e1410','#d0703a'],art:[[112,166],[210,128],[308,90]].map(([x,y],i)=>'<rect x="-58" y="-27" width="116" height="54" rx="27" fill="none" stroke="'+(i===1?'#ffe2b8':NIGHT)+'" stroke-width="17" transform="translate('+x+' '+y+') rotate(-21)"/>').join('')},
 dare:{x:212,y:134,sky:['#1a0406','#ff2a1c'],art:gLine('M132 0V92M162 0V54M212 0V48M262 0V62M292 0V104','#ffd9c0',5,'stroke-linecap="round"')+gJet(212,136,1.12,180)},
 chrono:{x:210,y:128,sky:['#12151f','#8a93a8'],art:'<circle cx="210" cy="128" r="102" fill="#f0e6d0"/>'+Array.from({length:12},(_,i)=>'<path d="M207 34h6v'+(i%3?12:22)+'h-6z" fill="'+NIGHT+'" transform="rotate('+i*30+' 210 128)"/>').join('')+gLine('M210 128L262 158',NIGHT,9)+gJet(210,112,.72)},
 lens:{x:210,y:130,sky:['#14243a','#f0b070'],art:'<circle cx="210" cy="130" r="112" fill="none" stroke="'+NIGHT+'" stroke-width="13"/><circle cx="210" cy="130" r="74" fill="#ffe2b8" opacity=".55"/><circle cx="210" cy="130" r="74" fill="none" stroke="#fff3dc" stroke-width="5"/>'+gLine('M210 2V62M210 198V258M82 130H142M278 130H338','#fff3dc',5,'stroke-linecap="round"')+gJet(210,132,.62)},
 start:{x:230,y:120,sky:['#3c1a3a','#ff9a5a'],art:'<path d="M40 300A190 190 0 0 1 420 300z" fill="#ffd37a"/><path d="M92 300A138 138 0 0 1 368 300z" fill="#fff0c8"/>'+gLine('M150 236L214 150M188 262L236 190','#ffe2b8',5,'stroke-linecap="round" opacity=".8"')+gJet(248,112,.95,32)},
 fuel:{x:206,y:134,sky:['#0e2420','#e88a2a'],art:'<rect x="128" y="34" width="156" height="204" rx="30" fill="'+NIGHT+'"/><path d="M142 118Q174 96 206 118T270 118V206Q270 224 252 224H160Q142 224 142 206z" fill="#ff9a2a"/><path d="M142 142Q174 122 206 142T270 142V206Q270 224 252 224H160Q142 224 142 206z" fill="#ffd37a"/><rect x="176" y="14" width="60" height="24" rx="8" fill="'+NIGHT+'"/>'+gJet(206,168,.66)},
 spare:{x:200,y:128,sky:['#20303c','#c8a884'],art:gJet(200,126,1.1,-8)+'<g transform="translate(306 188) rotate(24)"><path d="M-14-34L58 12V28L-14 14z" fill="#ffe2b8"/>'+gLine('M-14-34L58 12V28L-14 14z',NIGHT,5)+'</g>'+gLine('M250 176L286 188','#fff3dc',4,'stroke-dasharray="8 8"')},
 string:{x:214,y:122,sky:['#101532','#5a5ad0'],art:gLine('M20 224C110 236 150 190 214 122S330 30 404 34','#8fffe0',3,'opacity=".6"')+[[36,224,9],[84,222,10],[128,202,11],[166,170,12],[262,76,12],[304,50,11],[350,38,10]].map(([a,b,r])=>'<circle cx="'+a+'" cy="'+b+'" r="'+r*1.9+'" fill="#5fffd7" opacity=".3"/><circle cx="'+a+'" cy="'+b+'" r="'+r*.8+'" fill="#e8fff8"/>').join('')+gJet(214,122,.86,46)},
 slip:{x:182,y:132,sky:['#0f1f38','#5f9ad8'],art:'<path d="M286 0h64v376h-64z" fill="'+NIGHT+'"/>'+[0,1,2,3].map(i=>gLine('M'+(262-i*24)+' 376C'+(262-i*24)+' 250 '+(272-i*10)+' 220 '+(272-i*8)+' 0','#e8f2ff',5-i,'opacity="'+(1-i*.2)+'"')).join('')+gJet(178,134,.98,10)}
};
const CRACKS=[-168,-131,-96,-52,-20,17,58,97,139];   // the angles of the cracks, and of the pieces the glass breaks into
const SKYLINE='<path d="M-20 416V46H38V114H78V170H112V416zM312 416V162H352V90H396V31H460V416z" fill="'+NIGHT+'"/>';
function glassArt(id,i){
  const g=GLASS[id],x=g.x,y=g.y,at=(a,r)=>(x+r*Math.cos(a)).toFixed(1)+' '+(y+r*Math.sin(a)).toFixed(1),rad=CRACKS.map(a=>a*Math.PI/180);
  const rays=rad.map((a,n)=>'M'+x+' '+y+'L'+at(a+(n%2?.14:-.14),60+n*13%70)+'L'+at(a,460)).join('');
  const web=r=>rad.map((a,n)=>(n?'L':'M')+at(a,r*(1+.22*Math.sin(n*2.3)))).join('')+'Z',half=(k,dx,dy)=>'<g clip-path="url(#gl'+i+k+')"><g transform="translate('+dx+' '+dy+')"><path d="M-20-20H460V400H-20z" fill="url(#gl'+i+'s)"/>'+SKYLINE+g.art+'</g></g>';
  return '<svg class="art" viewBox="0 0 420 376" preserveAspectRatio="xMidYMin slice" aria-hidden="true"><defs><linearGradient id="gl'+i+'s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="'+g.sky[0]+'"/><stop offset=".62" stop-color="'+g.sky[1]+'"/></linearGradient>'
    +'<clipPath id="gl'+i+'a"><path d="M0 0H'+(x+20)+'L'+(x-60)+' 376H0z"/></clipPath><clipPath id="gl'+i+'b"><path d="M420 0H'+(x+20)+'L'+(x-60)+' 376H420z"/></clipPath></defs>'
    +half('a',-5,7)+half('b',6,-5)+'<path class="cr" pathLength="1" d="'+rays+'"/><path class="cr web" pathLength="1" d="'+web(34)+web(88)+'"/></svg>';
}
/* the piece you choose breaks along its cracks and flies apart while the flight goes on behind it */
function shatter(card){
  const old=$('shards');if(old)old.remove();if(FILM_Q||matchMedia('(prefers-reduced-motion:reduce)').matches||!card.animate)return;
  const b=card.getBoundingClientRect(),m=card.querySelector('.art').getScreenCTM();if(!m||!b.width)return;const g=GLASS[card.dataset.id],cx=g.x*m.a+m.e-b.left,cy=g.y*m.d+m.f-b.top,R=b.width+b.height;
  const box=document.createElement('div');box.id='shards';box.setAttribute('aria-hidden','true');box.style.cssText='left:'+b.left+'px;top:'+b.top+'px;width:'+b.width+'px;height:'+b.height+'px';
  const cut=matchMedia('(pointer:coarse)').matches?CRACKS.filter((_,i)=>i%2<1):CRACKS;   // fewer pieces on phones: each one is a copy of the glass
  cut.forEach((a,i)=>{const p=a*Math.PI/180,q=(cut[i+1]===undefined?cut[0]+360:cut[i+1])*Math.PI/180,h=(p+q)/2,w=document.createElement('div'),c=card.cloneNode(true),pt=(t,r)=>(cx+r*Math.cos(t))+'px '+(cy+r*Math.sin(t))+'px';
    c.className+=' piece';c.tabIndex=-1;w.style.clipPath='polygon('+cx+'px '+cy+'px,'+pt(p,R)+','+pt(h,R*1.5)+','+pt(q,R)+')';w.style.transformOrigin=cx+'px '+cy+'px';w.appendChild(c);box.appendChild(w);
    w.animate([{transform:'none',opacity:1},{transform:'translate('+Math.cos(h)*R*.45+'px,'+Math.sin(h)*R*.45+'px) rotate('+(i%2?16:-16)+'deg) scale(1.3)',opacity:0}],{duration:420,easing:'cubic-bezier(.2,.6,.5,1)',fill:'forwards'});});
  document.body.appendChild(box);setTimeout(()=>box.remove(),440);
}
function openDraft(){dbgTag('upgrade screen');
  if(S.mode==='over'||S.mode==='intro'||S.mode==='replay'||S.draft)return;
  if(S.paused||S.mode!=='fly'){passGate.t=later(.4,openDraft);return;}   // paused, or a crash right behind the gate: the upgrade waits
  const ch=draftChoices();if(!ch.length){if(S.rushSay)sayRush();return;}
  S.draft=true;stickEnd();touchBoost=touchBrake=false;bb.classList.remove('held');kb.classList.remove('held');
  const early=S.pick==='early';
  $('dSub').textContent=early?'4 gates done':S.gates+' gates done · +'+Math.max(4,12-2*S.sector)+' s';
  $('dRadio').hidden=true;
  $('dNote').textContent=early?(S.ev?'Next: '+EVENTS[S.ev].n+'. '+EVENTS[S.ev].d+' ':'')+'You keep it until this run ends. The next one comes after gate 8.'
    :'Now it gets faster: '+skyOf(S.sector).name+'. You keep the upgrade until this run ends.';
  dealCards(ch);
}
/* the pieces of glass themselves; txt: what each upgrade does, if not the words in PERKS */
function dealCards(ch,txt){
  const box=$('cards');box.textContent='';box.style.setProperty('--n',ch.length);
  ch.forEach((id,i)=>{const d=PERKS[id],l=lv(id)+1,b=document.createElement('button');b.type='button';b.className='card s'+i;b.dataset.id=id;
    b.innerHTML='<span class="gl">'+glassArt(id,i)+'<i></i></span><span class="tx"><b></b><span class="ds"></span><span class="lvl">'+(l>1||META.seen.includes(id)?'':'<em>New</em>')+'Power '+l+' of 3</span></span><span class="ck" aria-hidden="true">'+(i+1)+'</span>';
    b.querySelector('b').textContent=d.n;b.querySelector('.ds').textContent=txt?txt[id](l):d.d(l);
    b.style.setProperty('--d',i*.08+'s');b.addEventListener('click',()=>pickPerk(id));box.appendChild(b);});
  const dr=$('draft');dr.hidden=false;dr.classList.remove('ready');clearTimeout(openDraft.t);openDraft.t=setTimeout(()=>dr.classList.add('ready'),550);
  $('pauseBtn').hidden=true;tone(392,.3,.14,'triangle');tone(523,.4,.14,'triangle',0,.12);
}
function pickPerk(id){
  const dr=$('draft');if(!S.draft||!dr.classList.contains('ready'))return;
  const gone=$('cards').querySelector('[data-id='+id+']');if(gone)shatter(gone);
  P[id]=lv(id)+1;if(!META.seen.includes(id)){META.seen.push(id);store('cog-meta',META);}
  S.draft=false;dr.hidden=true;if(lvPick){lvPicked(id);return;}
  $('pauseBtn').hidden=false;S.slowT=1;S.inv=Math.max(S.inv,.3);
  if(S.rushSay)later(.9,sayRush);   // the upgrade's name first, then the rush
  if(S.story&&(S.p2||S.story.r.air)){RADIO.busy=1.3;say('up');}
  pop(PERKS[id].n+(P[id]>1?' '+ROMAN[P[id]]:''),'ring big');tone(660,.15,.22,'triangle');tone(990,.3,.22,'triangle',0,.1);buzz(20);
}

/* ---------- end of a run: the debrief ---------- */
function countUp(el,to,d){const t0=performance.now();const f=()=>{const u=Math.min(1,(performance.now()-t0)/(d*1000)),e=1-Math.pow(1-u,3);el.textContent=fmt(to*e);if(u<1)requestAnimationFrame(f);};f();}
function renderHangar(){
  const rk=Math.max(rankOf(META.xp),1+Math.floor(LV.n/5));
  const mk=(box,defs,cur,set,sw)=>{box.textContent='';
    for(const id in defs){const d=defs[id],open=d.story?STORY.done>0:d.r<=rk,b=document.createElement('button');b.type='button';b.className='swb';b.disabled=!open;b.setAttribute('aria-pressed',id===cur?'true':'false');
      const i=document.createElement('i'),s=document.createElement('span');i.style.background=sw(d);s.textContent=open?d.n:d.story?'Finish the story':'Level '+(d.r-1)*5;b.title=d.n;b.appendChild(i);b.appendChild(s);
      b.addEventListener('click',()=>{set(id);store('cog-meta',META);renderHangar();});box.appendChild(b);}};
  const rgb=c=>'rgb('+(c[0]*255|0)+','+(c[1]*255|0)+','+(c[2]*255|0)+')';
  mk($('paints'),PAINTS,META.paint,id=>{META.paint=id;applyPaint();},d=>'#'+d.c.toString(16).padStart(6,'0'));
  mk($('trails'),TRAILS,META.trail,id=>{META.trail=id;},d=>d.rainbow?'linear-gradient(90deg,#ff5f5f,#ffd75f,#5fff8a,#5fcfff,#b06bff)':'linear-gradient(90deg,'+rgb(d.c[0])+','+rgb(d.c[1]||d.c[0])+')');
}
/* ---------- the Daily Run: one route a day for everyone, changing at each player's own midnight ----------
   Day N is the same route everywhere: its seed comes from N, it starts at sector 1, gate heights ignore skill and
   every upgrade screen offers the same cards. The first attempt of the day is the official one, from the moment it
   starts, so quitting cannot re-roll it; later attempts are practice. */
const DR0=Date.UTC(2026,11,5);
/* from this day on the Daily Run opens on a street of its own with three gates straight ahead, and gives an upgrade after
   gate 4. Earlier days keep the old rules, so a day's scores and ghosts always belong to one and the same route. */
const DAILY2=28;   // 1 January 2027
function dailyNum(d){d=d||new Date();return Math.floor((Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())-DR0)/864e5)+1;}
function dailySeed(n){let h=Math.imul(n,0x9E3779B1)>>>0;h^=h>>>15;h=Math.imul(h,0x2C1B3C6D)>>>0;h^=h>>>12;return h>>>0;}
const DR=load('cog-dr',{day:0,started:false,done:false,res:null,streak:0,last:0});
const GSYM=['✕','○','●','◆'],SHARE_URL='https://canyonofglass.com/';
function dailyGrid(g){const rows=[];for(let i=0;i<g.length;i+=GPS)rows.push(g.slice(i,i+GPS).map(x=>GSYM[x]).join(''));return rows.join('\n');}
function dailyText(){const r=DR.res;return 'Canyon of Glass · Daily #'+DR.day+'\n'+fmt(r.score)+' · '+r.gates+' gates, '+r.perf+' perfect\n'+dailyGrid(r.grid)+'\n'+SHARE_URL+'?ref=daily'+(NET.group?'&join='+NET.group:'');}
function untilMidnight(){const n=new Date(),m=new Date(n.getFullYear(),n.getMonth(),n.getDate()+1),t=m-n,h=Math.floor(t/36e5),mi=Math.floor(t%36e5/6e4);return (h?h+' h ':'')+mi+' min';}
function renderDR(){
  const n=dailyNum(),today=DR.day===n,done=today&&DR.done&&DR.res,cut=today&&DR.started&&!DR.done;
  const live=DR.streak>0&&(DR.last===n||DR.last===n-1);
  $('drName').textContent='Daily Run #'+n;
  $('drMeta').textContent=(live?DR.streak+(DR.streak===1?' day':' days')+' in a row · ':'')+'new route in '+untilMidnight();
  $('drText').textContent=done?'Official: '+fmt(DR.res.score)+' · '+DR.res.gates+' gates, '+DR.res.perf+' perfect'
    :cut?'Your attempt today ended early. Practise the route, or come back tomorrow.':'Same route for everyone today. Only your first attempt counts.';
  $('drGrid').hidden=!done;$('drGrid').textContent=done?dailyGrid(DR.res.grid):'';
  $('drFly').textContent=today&&DR.started?'Practise':'Fly the daily';$('drFly').className=today&&DR.started?'ghost':'';
  $('drShare').hidden=!done;
}
async function shareDaily(){
  if(!(DR.res&&DR.done))return;const t=dailyText(),b=$('drShare');
  try{if(navigator.share){await navigator.share({text:t});track('share',{what:'daily',how:'sheet'});return;}}catch(e){if(e&&e.name==='AbortError')return;}
  try{await navigator.clipboard.writeText(t);track('share',{what:'daily',how:'copy'});b.textContent='Copied';setTimeout(()=>{b.textContent='Share';},1600);}catch(e){window.prompt('Copy your result',t);}
}
$('drShare').addEventListener('click',shareDaily);

/* ---------- online: friend leagues and ghost races on Supabase ----------
   No accounts: each device signs in anonymously and keeps its session in local storage. All of it is optional:
   when the network or the server is down, the game plays on and the friends panel says so. */
const SB_URL='https://wcdeouxeprnudotqxqsz.supabase.co',SB_KEY='sb_publishable_mSd0W2HIVhnnPQgvWUyY-Q_7Sy6qZeD';
const NET=load('cog-net',{access:'',refresh:'',exp:0,uid:'',nick:'',pid:'',pnick:'',groups:[],gnames:{},group:'',pending:null,join:''});
const esc=t=>String(t).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let authP=null;
function sbSession(j){NET.access=j.access_token;NET.refresh=j.refresh_token;NET.exp=j.expires_at||Math.floor(Date.now()/1000)+(j.expires_in||3600);
  if(j.user&&j.user.id)NET.uid=j.user.id;store('cog-net',NET);}
async function sbFetch(path,o){
  const h={apikey:SB_KEY,'Content-Type':'application/json'};if(o.tok)h.Authorization='Bearer '+o.tok;if(o.prefer)h.Prefer=o.prefer;
  const r=await fetch(SB_URL+path,{method:o.method||'GET',headers:h,body:o.body!=null?JSON.stringify(o.body):undefined});
  const txt=await r.text();if(!r.ok){const e=new Error('HTTP '+r.status+' '+txt.slice(0,200));e.status=r.status;throw e;}return txt?JSON.parse(txt):null;
}
function sbAuth(){
  if(NET.access&&Date.now()/1000<NET.exp-60)return Promise.resolve(NET.access);
  if(!authP)authP=(async()=>{
    if(NET.refresh){try{sbSession(await sbFetch('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:NET.refresh}}));return NET.access;}
      catch(e){if(!(e.status>=400&&e.status<500))throw e;NET.refresh='';NET.access='';}}
    sbSession(await sbFetch('/auth/v1/signup',{method:'POST',body:{data:{}}}));return NET.access;
  })().finally(()=>{authP=null;});
  return authP;
}
async function sb(path,o){o=Object.assign({},o);o.tok=await sbAuth();
  try{return await sbFetch(path,o);}catch(e){if(e.status===401){NET.exp=0;o.tok=await sbAuth();return sbFetch(path,o);}throw e;}}
async function ensurePlayer(force){
  await sbAuth();if(!NET.nick)throw new Error('no nickname');
  if(!force&&NET.pid===NET.uid&&NET.pnick===NET.nick)return;
  await sb('/rest/v1/players?on_conflict=id',{method:'POST',body:{id:NET.uid,nick:NET.nick},prefer:'resolution=merge-duplicates,return=minimal'});
  const fresh=NET.pid!==NET.uid;NET.pid=NET.uid;NET.pnick=NET.nick;store('cog-net',NET);
  /* a new identity (a cleared session) rejoins the leagues this device was in */
  if(fresh)for(const c of NET.groups)await sb('/rest/v1/group_members?on_conflict=code,player',{method:'POST',body:{code:c,player:NET.uid},prefer:'resolution=ignore-duplicates,return=minimal'}).catch(()=>{});
}
function newCode(){const a='abcdefghijkmnpqrstuvwxyz23456789',u=new Uint8Array(8);crypto.getRandomValues(u);return Array.from(u,x=>a[x%a.length]).join('');}
function addGroup(code,name){if(!NET.groups.includes(code))NET.groups.push(code);NET.gnames[code]=name;NET.group=code;store('cog-net',NET);}
async function createGroup(){
  await ensurePlayer();const code=newCode(),name=(NET.nick+'’s league').slice(0,32);
  await sb('/rest/v1/groups',{method:'POST',body:{code,name,owner:NET.uid},prefer:'return=minimal'});
  await sb('/rest/v1/group_members',{method:'POST',body:{code,player:NET.uid},prefer:'return=minimal'});
  addGroup(code,name);track('league',{what:'create'});
}
async function joinGroup(code){
  await ensurePlayer();const g=await sb('/rest/v1/groups?code=eq.'+code+'&select=code,name');NET.join='';store('cog-net',NET);
  if(!g||!g.length){FR.err='That invite link is wrong or the league is gone.';return;}
  await sb('/rest/v1/group_members?on_conflict=code,player',{method:'POST',body:{code,player:NET.uid},prefer:'resolution=ignore-duplicates,return=minimal'});
  addGroup(code,g[0].name);track('league',{what:'join'});
}
/* the official run waits here until it is on the server: no nickname yet, or no network */
async function flushPending(){
  const p=NET.pending;if(!p||!NET.nick||!p.ghost)return;await ensurePlayer();
  try{await sb('/rest/v1/daily_runs',{method:'POST',body:Object.assign({player:NET.uid},p),prefer:'return=minimal'});}
  catch(e){if(!(e.status===409||e.status===403))throw e;}   // 409 already saved, 403 refused for good (an old day): drop it; anything else retries later
  NET.pending=null;store('cog-net',NET);
}
const frBody=$('frBody'),FR={busy:false,board:null,err:'',at:0,code:''};
function el(tag,cls,txt){const e=document.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e;}
function netMsg(e){return e&&e.status===404?'The online leaderboard is not set up yet.':e&&e.status===400?'The leaderboard could not save that yet. It will try again later.':e&&e.status===409?'Something with that name exists already. Try again.':'Can’t reach the leaderboard right now.';}
async function netDo(fn){if(FR.busy)return;FR.busy=true;FR.err='';renderFriends();try{await fn();}catch(e){FR.err=netMsg(e);}FR.busy=false;renderFriends();}
function renderFriends(){
  frBody.textContent='';$('frInvite').hidden=!(NET.nick&&NET.group);
  const ft=$('frName');ft.textContent='';
  if(NET.groups.length>1&&NET.nick){const sel=el('select');sel.setAttribute('aria-label','League');
    NET.groups.forEach(c=>{const o=el('option',null,NET.gnames[c]||c);o.value=c;o.selected=c===NET.group;sel.appendChild(o);});
    sel.addEventListener('change',()=>{NET.group=sel.value;store('cog-net',NET);FR.board=null;refreshFriends(true);});ft.appendChild(sel);}
  else ft.textContent=NET.nick&&NET.group?(NET.gnames[NET.group]||'League'):'Friends';
  const note=t=>frBody.appendChild(el('p',null,t)),err=()=>{if(FR.err)frBody.appendChild(el('p','fr-err',FR.err));};
  if(FR.busy){note('One moment…');return;}
  if(!NET.nick){
    note(NET.join?'You were invited to a league. Pick a nickname to join it:':'Compare daily scores with friends and race their ghosts. Pick a nickname:');
    const f=el('form','fr-form'),i=el('input'),b=el('button',null,'Save');i.maxLength=16;i.placeholder='Nickname';i.autocomplete='off';i.setAttribute('aria-label','Nickname');b.type='submit';
    f.appendChild(i);f.appendChild(b);f.addEventListener('submit',e=>{e.preventDefault();saveNick(i.value);});frBody.appendChild(f);err();return;}
  if(!NET.group){
    note('Flying as '+NET.nick+'. Start a league and send friends the link: you see each other’s daily scores and can race their ghosts.');
    const b=el('button',null,'Start a league');b.type='button';b.addEventListener('click',()=>netDo(async()=>{await createGroup();await refreshFriends(true);}));frBody.appendChild(b);err();return;}
  if(FR.err||!FR.board){if(FR.err){err();const b=el('button','ghost','Retry');b.type='button';b.addEventListener('click',()=>refreshFriends(true));frBody.appendChild(b);}else note('Loading today’s board…');return;}
  const {rows,members}=FR.board,flown=new Set(rows.map(r=>r.player));
  if(rows.length){const ol=el('ol','fr-list');
    rows.forEach((r,i)=>{const me=r.player===NET.uid,li=el('li',me?'me':'');li.appendChild(el('span','n',String(i+1)));
      li.appendChild(el('span','who',r.nick+(me?' (you)':'')+' · '+r.gates+' gates'));li.appendChild(el('b','sc',fmt(r.score)));
      if(me)li.appendChild(el('span'));else{const b=el('button',null,'Race');b.type='button';b.setAttribute('aria-label','Race '+r.nick+'’s ghost');b.addEventListener('click',()=>raceFriend(r));li.appendChild(b);}
      ol.appendChild(li);});frBody.appendChild(ol);}
  else note('Nobody in the league has flown today’s route yet.');
  const waiting=members.filter(m=>!flown.has(m.player)).map(m=>m.players&&m.players.nick).filter(Boolean);
  if(waiting.length)note('Not flown yet: '+waiting.join(', '));
  if(members.length<2)note('Tap Invite friends and send them the link.');
}
async function refreshFriends(force){
  if(!NET.nick||!NET.group){renderFriends();return;}
  if(!force&&FR.board&&FR.code===NET.group&&Date.now()-FR.at<20000){renderFriends();return;}
  FR.at=Date.now();FR.code=NET.group;const code=NET.group,day=dailyNum();
  try{const [rows,members]=await Promise.all([sb('/rest/v1/rpc/group_board',{method:'POST',body:{p_code:code,p_day:day}}),sb('/rest/v1/group_members?code=eq.'+code+'&select=player,players(nick)')]);
    FR.board={rows:rows||[],members:members||[]};FR.err='';}
  catch(e){FR.err=netMsg(e);}
  renderFriends();
}
async function saveNick(v){
  v=String(v||'').replace(/\s+/g,' ').trim();
  if(v.length<2||v.length>16||/[<>\u0000-\u001f]/.test(v)){FR.err='Use 2 to 16 characters.';renderFriends();return;}
  await netDo(async()=>{const prev=NET.nick;NET.nick=v;try{await ensurePlayer(true);}catch(e){NET.nick=prev;store('cog-net',NET);throw e;}
    if(NET.join)await joinGroup(NET.join);await flushPending();});
  refreshFriends(true);
}
async function raceFriend(r){
  await netDo(async()=>{const g=await sb('/rest/v1/daily_runs?player=eq.'+r.player+'&day=eq.'+dailyNum()+'&select=ghost,score');
    if(!g||!g.length||!g[0].ghost){FR.err=r.nick+' has no ghost saved for today.';return;}
    const rec=await unpackGhost(g[0].ghost);if(!rec.t||rec.t.length<2){FR.err=r.nick+'’s ghost is too short to race.';return;}
    begin({daily:dailyNum(),rival:{nick:r.nick,score:g[0].score,rec}});});
}
/* ---------- pilot numbers: for players who finished the story ----------
   A tap asks the server for the next free number (setup in supabase/pilots.sql). A name for one of our Shorts is a second,
   separate yes, and it can be taken back. Until the first tap nothing is sent. */
const PILOT=load('cog-pilot',{no:0,nick:'',state:'',day:0,skip:false,at:0}),PL={busy:false,err:'',sure:false};
const YT_SHORTS='https://www.youtube.com/@canyonofglass/shorts';
function pilotSet(r){if(!r)return false;PILOT.no=r.no;PILOT.nick=r.nick||'';PILOT.state=r.state;PILOT.day=r.day||0;PILOT.at=Date.now();store('cog-pilot',PILOT);return true;}
const pilotCall=(f,body)=>sb('/rest/v1/rpc/'+f,{method:'POST',body:body||{}});
async function pilotDo(fn){if(PL.busy)return;PL.busy=true;PL.err='';PL.sure=false;renderPilot();
  try{await fn();}catch(e){PL.err=e.status===404?'Pilot numbers are not ready yet. Please try again later.':e.status===400?'We can\u2019t use that name. Please try another one.':'We can\u2019t reach the server right now. Please try again.';}
  PL.busy=false;renderPilot();}
function pilotSave(v){
  v=String(v||'').replace(/\s+/g,' ').trim();if([...v].length<2||[...v].length>16||/[<>\u0000-\u001f]/.test(v)){PL.err='Please use 2 to 16 characters.';renderPilot();return;}
  pilotDo(async()=>{let r=await pilotCall('pilot_name',{p_nick:v});if(!r){await pilotCall('pilot_join');r=await pilotCall('pilot_name',{p_nick:v});}pilotSet(r);PILOT.skip=false;store('cog-pilot',PILOT);});
}
function renderPilot(){
  const box=$('plBox'),P=PILOT,typed=box.querySelector('input'),had=typed?typed.value:'';box.textContent='';box.hidden=!(STORY.done||P.no);if(box.hidden)return;
  const head=t=>box.appendChild(el('b',null,t)),note=t=>box.appendChild(el('p',null,t)),row=el('div','row');
  const btn=(t,fn,cls)=>{const b=el('button',cls||null,t);b.type='button';b.disabled=PL.busy;b.addEventListener('click',fn);row.appendChild(b);return b;};
  const form=no=>{const f=el('form','row'),i=el('input'),b=el('button','yes','Yes, show my name');i.maxLength=16;i.placeholder='Nickname';i.autocomplete='off';i.value=had;i.setAttribute('aria-label','Nickname');b.type='submit';b.disabled=i.disabled=PL.busy;
    f.append(i,b,btn('No, thanks',no));f.addEventListener('submit',e=>{e.preventDefault();pilotSave(i.value);});box.appendChild(f);};
  const day=new Date(DR0+(P.day-1)*864e5).toLocaleDateString('en-GB',{day:'numeric',month:'long',timeZone:'UTC'});
  if(!P.no){head('You finished the story. Get your pilot number.');btn('Get my number',()=>pilotDo(async()=>{pilotSet(await pilotCall('pilot_join'));}),'yes');}
  else{
    head('You are Pilot '+P.no);
    if(P.state==='refused'||P.state==='none'&&!P.skip){
      const p=note(P.state==='refused'?'We can\u2019t show the name \u201c'+P.nick+'\u201d. Please choose another one. ':'Do you want your name in one of our YouTube Shorts? ');
      p.append('Use a nickname, not your full name. Anyone can see it. ');const a=el('a',null,'Details');a.href='privacy.html#pilots';a.target='_blank';a.rel='noopener';p.appendChild(a);
      form(()=>P.state==='refused'?pilotDo(async()=>{pilotSet(await pilotCall('pilot_forget'));P.skip=true;store('cog-pilot',P);}):(P.skip=true,PL.err='',store('cog-pilot',P),renderPilot()));}
    else if(P.state==='none')btn('Show my name in a Short',()=>{P.skip=false;PL.err='';store('cog-pilot',P);renderPilot();});
    else if(P.state==='removing')note('Your name is deleted from our list. We will also delete the Short of '+day+'.');
    else{
      note(P.state==='waiting'?'Thank you, '+P.nick+'! We check every name first, then it goes into a Short.':P.state==='planned'?'Your name, '+P.nick+', will be in the Short of '+day+'.':'Your name, '+P.nick+', is in the Short of '+day+'.');
      box.lastChild.append(' Please don\u2019t tell anyone how the story ends.');
      if(P.state==='shown')btn('Watch our Shorts',()=>window.open(YT_SHORTS,'_blank','noopener'),'yes');
      btn(PL.sure?'Tap again to remove it':'Remove my name',()=>{if(!PL.sure){PL.sure=true;renderPilot();return;}pilotDo(async()=>{pilotSet(await pilotCall('pilot_forget'));P.skip=true;store('cog-pilot',P);});});}
  }
  if(PL.busy)note('One moment\u2026');else if(PL.err)box.appendChild(el('p','fr-err',PL.err));
  if(row.childNodes.length)box.appendChild(row);
  /* what became of a name: asked again when the menu opens, at most every ten minutes, and only by players who gave one */
  if(P.no&&P.state!=='none'&&!PL.busy&&Date.now()-P.at>6e5&&!FILM_Q){P.at=Date.now();pilotCall('pilot_me').then(r=>{if(pilotSet(r))renderPilot();}).catch(()=>{});}
}
$('frInvite').addEventListener('click',async()=>{
  const url=SHARE_URL+'?ref=invite&join='+NET.group,t='Fly today’s route in Canyon of Glass and join my league: '+url,b=$('frInvite');
  try{if(navigator.share){await navigator.share({text:t});track('share',{what:'invite',how:'sheet'});return;}}catch(e){if(e&&e.name==='AbortError')return;}
  try{await navigator.clipboard.writeText(t);track('share',{what:'invite',how:'copy'});b.textContent='Link copied';setTimeout(()=>{b.textContent='Invite friends';},1600);}catch(e){window.prompt('Copy the invite link',url);}
});

/* ---------- replay clips: the run's best moment, replayed from the flight recording and recorded to video ----------
   Moments are logged as they happen, each with a drama score. The end screen replays the best one: a chase-camera
   lead-in, a slow-motion side shot at the moment, then back to the chase, with the title, score and address drawn
   into the picture. The replay is captured with MediaRecorder (MP4 where the browser can) and shared as a file. */
function moment(kind,t,score,title,sub){S.moments.push({kind,t,score,title,sub,sector:S.sector});}
const CLIP_TYPE=(()=>{if(!window.MediaRecorder||!HTMLCanvasElement.prototype.captureStream)return '';
  return ['video/mp4;codecs=avc1.42E01E','video/mp4;codecs=avc1','video/mp4','video/webm;codecs=vp9','video/webm;codecs=vp8','video/webm']
    .find(t=>{try{return MediaRecorder.isTypeSupported(t);}catch(e){return false;}})||'';})();
const CLIP={on:false,m:null,t:0,t0:0,t1:0,spd:1,o:{i:0},side:false,camP:new V3(),cv:null,cx:null,mr:null,chunks:[],blob:null,prevEnv:null,score:0,daily:0};
function bestMoment(){
  if(REC.t.length<20)return null;const lo=REC.t[0]+.6,hi=REC.t.at(-1);let best=null;
  for(const m of S.moments)if(m.t>=lo&&m.t<=hi&&(!best||m.score>best.score))best=m;
  return best;
}
function recAt(t,o){
  const T=REC.t,n=T.length;let i=o.i||0;while(i<n-2&&T[i+1]<=t)i++;while(i>0&&T[i]>t)i--;o.i=i;
  const f=Math.max(0,Math.min(1,(t-T[i])/((T[i+1]-T[i])||1)));for(const k of ['x','y','z','h','p','r'])o[k]=REC[k][i]+(REC[k][i+1]-REC[k][i])*f;
  o.v=Math.hypot(REC.x[i+1]-REC.x[i],REC.y[i+1]-REC.y[i],REC.z[i+1]-REC.z[i])/((T[i+1]-T[i])||.1);return o;
}
function clipPose(t){const o=recAt(t,CLIP.o);pos.set(o.x,o.y,o.z);S.heading=o.h;S.pitch=o.p;S.roll=o.r;S.speed=o.v;
  plane.rotation.set(S.pitch,S.heading,-S.roll,'YXZ');plane.position.copy(pos);fwd.set(0,0,-1).applyQuaternion(plane.quaternion);}
function clipStart(){
  const m=CLIP.m;if(!m||CLIP.on)return;track('clip',{kind:m.kind});
  CLIP.t0=Math.max(REC.t[0],m.t-3.2);CLIP.t1=Math.min(REC.t.at(-1),m.t+2.4);CLIP.t=CLIP.t0;CLIP.o={i:0};CLIP.spd=1;CLIP.blob=null;CLIP.chunks=[];
  CLIP.prevEnv=envT;envGo(skyOf(m.sector),true);
  /* the side camera sits on the open side of the street, a little ahead, and only if it is clear of buildings */
  const P=recAt(m.t,{i:0}),e=6,gx=dField(P.x+e,P.y,P.z)-dField(P.x-e,P.y,P.z),gz=dField(P.x,P.y,P.z+e)-dField(P.x,P.y,P.z-e);
  let sx=gx,sz=gz,L=Math.hypot(sx,sz);if(L<.5){sx=Math.cos(P.h);sz=-Math.sin(P.h);L=1;}sx/=L;sz/=L;
  const fx=-Math.sin(P.h),fz=-Math.cos(P.h);CLIP.side=false;
  for(const s of [1,-1]){CLIP.camP.set(P.x+sx*s*22+fx*20,P.y+3,P.z+sz*s*22+fz*20);if(boxDist(CLIP.camP.x,CLIP.camP.y,CLIP.camP.z)>4&&CLIP.camP.y>4){CLIP.side=true;break;}}
  /* the composite canvas: what is on screen during the replay is exactly what the clip records */
  if(!CLIP.cv){CLIP.cv=document.createElement('canvas');CLIP.cv.id='clipCv';CLIP.cx=CLIP.cv.getContext('2d');document.body.appendChild(CLIP.cv);}
  const ar=innerWidth/innerHeight,LONG=720;CLIP.cv.width=Math.round(ar>=1?LONG:LONG*ar)&~1;CLIP.cv.height=Math.round(ar>=1?LONG/ar:LONG)&~1;CLIP.cv.hidden=false;
  clipPose(CLIP.t0);plane.visible=true;burn.visible=true;trailReset();
  camSnap();
  intro.hidden=true;$('clipUI').hidden=false;clipUI('rec');S.mode='replay';CLIP.on=true;
  CLIP.mr=null;
  if(CLIP_TYPE){try{const mr=new MediaRecorder(CLIP.cv.captureStream(30),{mimeType:CLIP_TYPE,videoBitsPerSecond:4e6});
    mr.ondataavailable=ev=>{if(ev.data&&ev.data.size)CLIP.chunks.push(ev.data);};
    mr.onstop=()=>{CLIP.blob=CLIP.chunks.length?new Blob(CLIP.chunks,{type:CLIP_TYPE.split(';')[0]}):null;clipUI(CLIP.blob?'done':'norec');};
    mr.start(250);CLIP.mr=mr;}catch(e){CLIP.mr=null;}}
}
function clipFrame(rdt){
  const m=CLIP.m,near=CLIP.t>m.t-.75&&CLIP.t<m.t+.9;
  CLIP.spd+=((near?.3:1)-CLIP.spd)*Math.min(1,rdt*8);
  CLIP.t=Math.min(CLIP.t1+.9,CLIP.t+rdt*CLIP.spd*(window.__replayFast||1));
  clipPose(Math.min(CLIP.t,CLIP.t1));
  /* the gate being threaded at this point of the run */
  let g=null;for(const q of S.gateLog)if(q.t>=CLIP.t-.25){g=q;break;}
  const r0=ringM[0];if(g&&g.t-CLIP.t<5){r0.position.set(g.x,g.y,g.z);r0.rotation.set(0,g.ry,0);r0.scale.setScalar(1);r0.visible=true;}else r0.visible=false;
  /* the chase camera keeps up during the side shot, so the cut back is clean */
  if(CLIP.side&&near){camSnap();camera.position.copy(CLIP.camP);camera.up.set(0,1,0);camera.lookAt(pos);
    camera.fov+=(fovFor(48)-camera.fov)*Math.min(1,rdt*10);camera.updateProjectionMatrix();}
  else chaseCam(rdt,false,0,0);
  trailFrame(rdt*CLIP.spd,.7,performance.now()/1000);
  if(CLIP.t>=CLIP.t1+.9)clipStop();
}
function clipText(c,txt,x,y,size,weight,color,align){c.font=weight+' '+size+'px "Barlow Condensed","Arial Narrow",sans-serif';c.textAlign=align||'center';
  c.lineWidth=Math.max(2,size*.12);c.strokeStyle='rgba(11,14,23,.75)';c.strokeText(txt,x,y);c.fillStyle=color;c.fillText(txt,x,y);}
function clipDraw(){
  const c=CLIP.cx,W=CLIP.cv.width,H=CLIP.cv.height,m=CLIP.m,u=Math.min(W,H);
  c.drawImage(renderer.domElement,0,0,W,H);
  clipText(c,'CANYON OF GLASS',W*.04,u*.07,Math.round(u*.045),700,'#f4efe4','left');
  const a=Math.max(0,Math.min(1,(CLIP.t-(m.t-.9))/.3,(m.t+1.8-CLIP.t)/.4));
  if(a>0){c.globalAlpha=a;clipText(c,m.title.toUpperCase(),W/2,H*.3,Math.round(u*.11),700,'#5fffd7');
    if(m.sub)clipText(c,m.sub,W/2,H*.3+u*.08,Math.round(u*.045),500,'#f4efe4');c.globalAlpha=1;}
  const e=Math.max(0,Math.min(1,(CLIP.t-(CLIP.t1-.6))/.3));
  if(e>0){c.globalAlpha=e;c.fillStyle='rgba(11,14,23,.78)';c.fillRect(0,H*.52,W,H*.2);
    clipText(c,(CLIP.daily?'Daily Run #'+CLIP.daily+' · ':'')+fmt(CLIP.score),W/2,H*.52+u*.09,Math.round(u*.075),700,'#f4efe4');
    clipText(c,SHARE_URL.replace(/^https:\/\//,'').replace(/\/$/,''),W/2,H*.52+u*.155,Math.round(u*.04),500,'#5fffd7');c.globalAlpha=1;}
}
function clipStop(){
  if(!CLIP.on)return;CLIP.on=false;
  if(CLIP.mr&&CLIP.mr.state==='recording'){try{CLIP.mr.requestData();}catch(e){}CLIP.mr.stop();}else clipUI(CLIP_TYPE?'norec':'nosupport');
  envGo(CLIP.prevEnv||ENVS[0],true);ringM[0].visible=false;plane.visible=false;trailsOff();S.mode='over';
}
function dayKey(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
function clipName(){const d=new Date();return 'canyon-of-glass-'+dayKey(d)+'.'+(CLIP.blob&&/mp4/.test(CLIP.blob.type)?'mp4':'webm');}
function clipFile(){return new File([CLIP.blob],clipName(),{type:CLIP.blob.type});}
function clipUI(state){
  const msg=$('clipMsg'),sh=$('clipShare'),sv=$('clipSave');let canShare=false;
  if(state==='done'){try{canShare=!!(navigator.canShare&&navigator.canShare({files:[clipFile()]}));}catch(e){}}
  msg.textContent=state==='rec'?'Replaying your best moment…':state==='done'?'Your clip is ready.':state==='nosupport'?'This browser can’t record video, but here was your moment.':'The clip could not be recorded.';
  msg.className=state==='rec'?'rec':'';sh.hidden=!(state==='done'&&canShare);sv.hidden=state!=='done';
  $('clipBack').textContent=state==='rec'?'Skip':'Back';
}
async function clipShare(){
  if(!CLIP.blob)return;const f=clipFile();
  try{await navigator.share({files:[f],text:'Canyon of Glass: '+CLIP.m.title+'. '+SHARE_URL+'?ref=clip'});track('share',{what:'clip',how:'sheet'});return;}catch(e){if(e&&e.name==='AbortError')return;}
  clipSave();
}
function clipSave(){if(!CLIP.blob)return;track('share',{what:'clip',how:'save'});const u=URL.createObjectURL(CLIP.blob),a=document.createElement('a');a.href=u;a.download=clipName();document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),5000);}
function clipBack(){if(CLIP.on){CLIP.t=CLIP.t1+.9;clipStop();return;}$('clipUI').hidden=true;if(CLIP.cv)CLIP.cv.hidden=true;intro.hidden=false;}
$('clipBtn').addEventListener('click',clipStart);$('clipShare').addEventListener('click',clipShare);$('clipSave').addEventListener('click',clipSave);$('clipBack').addEventListener('click',clipBack);
window.addEventListener('keydown',e=>{if(e.code==='Escape'&&!$('clipUI').hidden)clipBack();});

/* ---------- launch: channel tags, install button, anonymous play statistics ----------
   Two kinds, both anonymous. Daily totals: counters (a visit from this channel, a run finished in this length band)
   with no ID, sent by every player who has not said no; nothing for them is stored on the device. Detailed statistics,
   only after a yes: a random id per device (not the sign-in id), a session id, and events such as visits, runs, shares,
   installs and where a session ends. Before a yes, nothing about statistics is kept on the device except the answer and
   how many times the question was shown; a no, or the browser's Global Privacy Control, stops both kinds. */
const VERSION='0.5';
const STAT=load('cog-stat',{consent:'',device:'',ref:'',q:[],asked:0});
const uuid=()=>crypto.randomUUID?crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g,()=>(Math.random()*16|0).toString(16));
const SESSION=uuid(),REF=(()=>{const r=(QS.get('ref')||'').toLowerCase();if(/^[a-z0-9-]{1,32}$/.test(r))return r;
  /* played inside a game portal: credit the portal (the page itself, or the page that framed it) */
  const w=location.hostname+' '+(document.referrer||'');
  return /itch\.(zone|io)/.test(w)?'itch':/ungrounded\.net|newgrounds\.com|ngfiles\.com/.test(w)?'newgrounds':/gamejolt\.(net|com)/.test(w)?'gamejolt':'';})();
const FIRST_VISIT=!META.runs;
/* older versions created the device id and kept waiting events on the device before an answer: remove them */
if(STAT.consent!=='yes'){STAT.device='';STAT.ref='';}
STAT.q=[];STAT.asked=STAT.asked||0;
if(navigator.globalPrivacyControl&&STAT.consent!=='yes')STAT.consent='no';
store('cog-stat',STAT);
const OUT=[],WAIT=[];let outT=0;   // WAIT: this session's events before an answer, in memory only
const SENT={ok:0,fail:0,last:'',tally:0,tfail:0};   // shown in the ?debug overlay: what happened to the statistics this session
function track(kind,data){
  if(STAT.consent==='no'||QS.has('film'))return;   // the video factory's films are not players
  tallyOf(kind,data||{});
  const e={kind,device:STAT.device,session:SESSION,ref:REF,first_ref:STAT.ref||'',day:dailyNum(),data:data||{},v:VERSION};
  if(STAT.consent==='yes'){OUT.push(e);clearTimeout(outT);outT=setTimeout(flushStats,4000);}
  else{WAIT.push(e);if(WAIT.length>80)WAIT.shift();}
}
function flushStats(keep){
  if(STAT.consent!=='yes'||!OUT.length)return;const batch=OUT.splice(0,50);
  fetch(SB_URL+'/rest/v1/events',{method:'POST',keepalive:!!keep,headers:{apikey:SB_KEY,'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify(batch)})
    .then(r=>{if(r.ok){SENT.ok+=batch.length;return;}SENT.fail+=batch.length;r.text().then(t=>{SENT.last='HTTP '+r.status+' '+t.slice(0,140);},()=>{SENT.last='HTTP '+r.status;});if(r.status>=500)OUT.unshift(...batch);})
    .catch(e=>{SENT.fail+=batch.length;SENT.last='request blocked or offline ('+(e&&e.message||'no answer')+'), for example by an ad or privacy blocker';if(OUT.length<200)OUT.unshift(...batch);});
  if(OUT.length&&!keep)outT=setTimeout(flushStats,1000);
}
/* daily totals: what each event adds to the counters (clips and leagues are not counted) */
const TQ=[];let tqT=0;
function tallyOf(kind,d){
  const it={kind,ref:REF},band=s=>s<30?'0-30s':s<60?'30-60s':s<120?'1-2m':s<300?'2-5m':s<600?'5-10m':'10m+';
  /* gates passed in this run, in bands: where first runs stop, and how far players got when they left mid-flight */
  const gp=Math.max(0,(S.gates||0)-(S.g0||0)),gb=gp<1?'0':gp<2?'1':gp<3?'2':gp<5?'3-4':gp<9?'5-8':'9+';
  if(kind==='visit')it.mode=COARSE?'phone':'computer';
  else if(kind==='run_start')it.mode=d.mode;
  else if(kind==='leave'){it.mode=d.mode;if(!['end screen','replay','menu'].includes(d.mode))it.bucket=gb;}
  else if(kind==='run_end'){it.mode=d.mode;it.bucket=band(d.secs||0);const sec=(d.sector||0)+1;TQ.push({kind:'run_sector',ref:REF,mode:d.mode,bucket:d.mode==='level'?'l'+sec:sec>=10?'10+':String(sec)});   // l12: level 12
    TQ.push({kind:'run_gates',ref:REF,mode:(META.runs===0?'first':'later')+' '+(d.reason==='Run ended'?'quit':d.reason==='Level done'?'won':'time'),bucket:gb});}
  else if(kind==='share')it.mode=d.what;
  else if(kind!=='install')return;
  TQ.push(it);clearTimeout(tqT);tqT=setTimeout(flushTally,3000);
}
function flushTally(keep){
  if(STAT.consent==='no'){TQ.length=0;return;}if(!TQ.length)return;const items=TQ.splice(0,20);
  fetch(SB_URL+'/rest/v1/rpc/tally',{method:'POST',keepalive:!!keep,headers:{apikey:SB_KEY,'Content-Type':'application/json'},body:JSON.stringify({p_items:items})})
    .then(r=>{if(r.ok)SENT.tally+=items.length;else{SENT.tfail+=items.length;r.text().then(t=>{SENT.last='totals: HTTP '+r.status+' '+t.slice(0,140);},()=>{});}})
    .catch(()=>{SENT.tfail+=items.length;SENT.last='totals: request blocked or offline, for example by an ad or privacy blocker';});
  if(TQ.length&&!keep)tqT=setTimeout(flushTally,1000);
}
function setConsent(v){
  STAT.consent=v;
  if(v==='yes'){if(!STAT.device)STAT.device=uuid();if(!STAT.ref)STAT.ref=REF;   // the id exists only from a yes; the channel that brought them
    OUT.push(...WAIT.splice(0).map(e=>({...e,device:STAT.device,first_ref:STAT.ref})));flushStats();}
  else{WAIT.length=0;TQ.length=0;STAT.device='';STAT.ref='';}
  store('cog-stat',STAT);renderStat();
}
/* the question: at the top of the menu and end screen, on up to three visits; after that only the hangar switch */
let askedNow=false;
function renderStat(){
  const ask=META.runs>0&&STAT.consent===''&&(askedNow||STAT.asked<3);
  if(ask&&!askedNow){askedNow=true;STAT.asked++;store('cog-stat',STAT);}
  $('statBox').hidden=!ask;
  const t=$('statToggle');t.textContent=STAT.consent==='yes'?'✓ Sharing anonymous statistics. Tap to stop':navigator.globalPrivacyControl?'Not sharing statistics (your browser asks sites not to collect data). Tap to share':'Not sharing statistics. Tap to share anonymously';t.setAttribute('aria-pressed',STAT.consent==='yes'?'true':'false');
}
$('statYes').addEventListener('click',()=>setConsent('yes'));
$('statNo').addEventListener('click',()=>setConsent('no'));
$('statToggle').addEventListener('click',()=>setConsent(STAT.consent==='yes'?'no':'yes'));
function runMode(){return S.lv?'level':S.free?'free':S.introFly?'intro':S.rival?'race':S.daily?(S.dailyOfficial?'daily':'practice'):'normal';}
/* where a session ends: the screen or the run the player was in when they left */
let leftAt=0;
function leaveEvent(){if(performance.now()-leftAt<5000)return;leftAt=performance.now();
  track('leave',{mode:S.mode==='fly'||S.mode==='crash'||S.mode==='rewind'?(S.draft?'upgrade screen':runMode()):S.mode==='over'?'end screen':S.mode==='replay'?'replay':'menu',sector:S.sector||0,gates:S.gates||0,secs:Math.round(S.flown||0)});flushStats(true);flushTally(true);}
window.addEventListener('pagehide',leaveEvent);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')leaveEvent();});
/* install to home screen, where the browser offers it */
let installEv=null;
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installEv=e;$('installBtn').hidden=false;});
$('installBtn').addEventListener('click',async()=>{if(!installEv)return;installEv.prompt();try{await installEv.userChoice;}catch(e){}installEv=null;$('installBtn').hidden=true;});
window.addEventListener('appinstalled',()=>{$('installBtn').hidden=true;track('install',{});});

function initNet(){
  track('visit',{first:FIRST_VISIT,installed:matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches,touch:COARSE,lang:(navigator.language||'').slice(0,2),w:innerWidth,h:innerHeight});
  const jc=QS.get('join');
  if(jc&&/^[a-z0-9]{8}$/.test(jc)){if(NET.groups.includes(jc))NET.group=jc;else NET.join=jc;store('cog-net',NET);if(!home.hidden)panel('daily');
    try{history.replaceState(null,'',location.pathname+(QS.has('debug')?'?debug':''));}catch(e){}}
  renderFriends();
  if(NET.nick)(async()=>{try{if(NET.join)await joinGroup(NET.join);await flushPending();}catch(e){FR.err=netMsg(e);}refreshFriends(true);})();
}

$('drFly').addEventListener('click',()=>begin({daily:dailyNum()}));
function renderMenu(){renderSound();renderStat();renderStory();renderHangar();renderDR();refreshFriends();}
/* everything that belongs to a flight leaves the screen */
function leaveAir(){
  S.draft=false;S.ot=0;plane.visible=false;clearLeg();trailsOff();
  REELQ.length=0;REEL.on=false;reelEl.hidden=true;$('draft').hidden=true;$('rw').hidden=true;$('banner').style.opacity=0;unlater(passGate.t);
  radioOff();coachClear();hud.hidden=true;marker.hidden=true;bb.hidden=true;kb.hidden=true;mapEl.hidden=true;$('pauseBtn').hidden=true;$('levelBtn').hidden=true;stickEnd();S.paused=false;$('paused').hidden=true;
  vig.style.opacity=0;tint.style.opacity=0;otEl.style.opacity=0;document.body.classList.remove('focus','fever');sMat.opacity=RAIN*.3;
}
function endRun(kick){
  if(S.mode==='over'||S.mode==='intro')return;
  if(S.lv){lvEnd(false,kick);return;}
  S.mode='over';leaveAir();
  const sc=Math.round(S.score),prevBest=PROG.best,nb=sc>prevBest&&sc>0;
  if(nb)PROG.best=sc;PROG.sector=Math.max(PROG.sector,Math.min(ENVS.length-1,S.sector));PROG.gates=Math.max(PROG.gates,S.gates);saveProg();
 
  if(S.daily&&S.dailyOfficial){DR.done=true;DR.res={score:sc,sector:S.sector,gates:S.gates,perf:S.perf,grid:S.grades.slice()};
    if(DR.last!==S.daily){DR.streak=DR.last===S.daily-1?DR.streak+1:1;DR.last=S.daily;}store('cog-dr',DR);
    const raw=recEncode();NET.pending={day:S.daily,score:sc,sector:S.sector,gates:S.gates,perf:S.perf,grid:S.grades.join(''),ghost:''};store('cog-net',NET);
    packGhost(raw).then(gh=>{if(NET.pending&&NET.pending.day===DR.day){NET.pending.ghost=gh;store('cog-net',NET);}return flushPending();})
      .then(()=>refreshFriends(true)).catch(e=>{FR.err=netMsg(e);renderFriends();});}
  track('run_end',{mode:runMode(),score:sc,sector:S.sector,gates:S.gates,perf:S.perf,crashes:S.crashes,secs:Math.round(S.flown),reason:kick||'Out of time'});
  META.runs++;store('cog-meta',META);
  $('pnT').hidden=true;intro.dataset.view='daily';$('dbf').hidden=false;$('dKick').textContent=(S.daily?'Daily Run #'+S.daily+(S.dailyOfficial?'':' practice')+' \u00b7 ':'')+(kick||'Out of time');
  countUp($('dScore'),sc,1.2);
  $('dBest').textContent=nb?(prevBest>0?'New personal best, '+fmt(sc-prevBest)+' over the old one':'Your first score on the board'):'Best '+fmt(prevBest)+'. '+fmt(prevBest-sc)+' more would have beaten it.';
  if(S.daily)$('dBest').textContent=S.dailyOfficial?'Your official score for today. Share it from the Daily Run box.':'Practice run. Your official score today: '+(DR.res?fmt(DR.res.score):'none')+'.';
  CLIP.m=bestMoment();CLIP.score=sc;CLIP.daily=S.daily;$('clipBtn').hidden=!CLIP.m;if(CLIP.m)$('clipBtn').textContent='Replay: '+CLIP.m.title;
  if(S.rival){const d=sc-S.rival.score,n=S.rival.nick;$('dBest').textContent=(d>0?'You beat '+n+' by '+fmt(d):d<0?n+' wins by '+fmt(-d):'A dead heat with '+n)+(S.dailyOfficial?'. Your official score is saved.':'. Practice run.');}
  $('dBest').className='best'+(nb||S.dailyOfficial||(S.rival&&sc>S.rival.score)?' nb':'');
  const mins=Math.floor(S.flown/60),secs=Math.floor(S.flown%60);
  const st=[['Gates',S.gates+', '+S.perf+' perfect'],['Best perfect streak','×'+S.maxStreak],
    ['Close shaves',S.shaves+(S.razors?', '+S.razors+' razor':'')],['Loot',S.caches+(S.caches===1?' cache, ':' caches, ')+S.golds+(S.golds===1?' gold ring':' gold rings')],['Top multiplier','×'+S.maxMult],['Flight time',mins+':'+String(secs).padStart(2,'0')]];
  if(S.bestRazor<99)st.push(['Best moment','Razor shave at '+S.bestRazor.toFixed(1)+' m, '+Math.round(S.bestRazorV*3.6)+' km/h']);
  {const q=S.stunts,n=q.b+q.g+q.s;if(n)st.push(['Stunts',[[q.b,'bridge'],[q.g,'gap'],[q.s,'skim']].filter(e=>e[0]).map(e=>e[0]+' '+e[1]+(e[0]===1?'':'s')).join(', ')]);}
  if(S.duelW)st.push(['Pacer','Beaten '+S.duelW+(S.duelW===1?' time':' times')]);
  const build=Object.keys(P).map(id=>PERKS[id].n+(P[id]>1?' '+ROMAN[P[id]]:'')).join(', ');if(build)st.push(['Build',build]);
  const ul=$('dStats');ul.textContent='';st.forEach(([k,v])=>{const li=document.createElement('li'),a=document.createElement('span'),b=document.createElement('b');a.textContent=k;b.textContent=v;li.appendChild(a);li.appendChild(b);ul.appendChild(li);});
  renderHangar();renderDR();S.story=null;tone(440,.5,.25,'triangle',110);
  home.hidden=true;intro.hidden=false;S.overAt=performance.now();
  try{intro.querySelector('.box').scrollTop=0;}catch(_){}
}

/* ---------- levels: the game ----------
   Fly through all the gates of a level before the time runs out, then the next one starts. A missed gate turns time back, so
   every gate has to be flown. The route of a level never changes: a second try is the same flight. All good flying pays in
   seconds. A new level brings an upgrade, and you keep it. What you have reached stays in the browser.
   job: what else has to be done, as [kind, how much], see JOBS. When the gates are done first, more of them follow until the job is done.
   g: gates. r: their size. k: the time, in units of the whole way at normal speed; there is none to spare, so boost. v: normal speed in m/s. y: lowest and highest gate.
   seed: another route, if the first one has not enough of what the job needs. far: longest way between two gates, in blocks. ev: something from EVENTS on every street. heli: helicopters on every
   street. bots: how many threes of robots on every street. move: the gates go so many metres up and down. shut: the gates close, down to
   this part of their size. eye, wire, wmove, out, blink: the night, see DARK. hoop, bird, slot, pane, form, red: the morning, see MO. rec: every line here was said before, and is said again. par: how much faster than normal your copy flies. tip: what is new, for the first time. race: against Pilot 2, no clock (its way of racing, from RACES). what: the one line that says what to do.
   before, after: a scene. off, crash, up, end: what the radio says at take-off, after a crash, with the upgrade and after
   the level; won and lost take the place of end after a race. who: the voice, Ines if there is none. */
/* <spoken> every line that is spoken in the game is between these marks: tools/voice makes one sound file for each */
const LEVELS=[
 {g:8,k:1.15,v:114,y:[95,150],far:5,job:[['perfect',3]],what:'Fly through 8 gates before the time runs out.',
  off:['Good morning. I’m Ines, the voice on your radio.','See the ring of light? That’s a gate. Eight of those, and we both go home happy.','And your job today: hit the middle, three times. The city pays for style.'],
  talk:['You’re doing fine. Most people scream on the first day.','Right through the middle wins you a second. It’s the only free thing in this city.'],
  crash:'You hit a building and you’re fine? You’re tougher than you look.',
  up:'Halden, the robot’s maker, sent you an upgrade. Nobody ever sends me one.',end:'Not bad. The other five pilots watched you: Marco, Jun, Ada, Leo and Rosa.'},
 {g:8,k:.88,v:118,y:[70,190],far:6,job:[['orb',12]],what:'8 gates, with more corners.',
  off:['Your job today: catch twelve orbs. Nobody will tell me what they are.','Rosa says: brake before the corner, not in it. She has flown here for thirty years.'],
  talk:['Rosa was the first to fly under the bridge. The city sent her a bill for it.','That’s my street down there. The one with no trees.','You turn very cleanly. Who taught you that?'],
  crash:'Everybody hits that one. Not everybody flies on.',
  up:'Another one from Halden. They like you.',end:'Marco made a bet that you’d stop after two. He owes me a coffee.'},
 {g:9,k:.87,v:122,y:[50,180],far:6,r:.95,heli:1,job:[['low',10]],what:'9 gates, lower between the towers.',
  off:['Your job today: ten seconds down in the street. People want to see you.','See the red signs? Halden builds robots that fly. One of them is called Pilot 2.'],
  talk:['Ten years ago, forty jets crossed this city every morning. You could hear us from the sea.','Now it’s so quiet up here that I can hear my own clock.','Jun says the robots have no windows. Why would they? They never look out.'],
  crash:'No scratch at all? Let me see your hands one day.',
  up:'Halden wrote: “For Pilot 1.” That’s you, I think.',end:'Jun asked where you learned to fly. I said I’d ask you.'},
 {g:9,k:.66,v:126,y:[45,175],far:7,r:.95,ev:'gold',job:[['gold',4]],what:'9 gates. Each gold ring gives you 4 seconds.',
  off:['Four gold rings today. They hang low, right next to the walls. Of course they do.'],
  talk:['Take the gold, leave the wall. That’s all I know about money.','Look up. Somebody on that roof is waving at you.','My mother is listening today. She says: slower. I say: faster.'],
  crash:'The ring is not worth the wall. Or maybe it is.',
  up:'What do you do with all these upgrades? Where do they even go?',end:'People stand on their roofs now when you fly.'},
 {g:10,k:.9,v:130,y:[36,165],far:7,r:.9,heli:2,job:[['shave',3]],what:'10 gates. Mind the helicopters.',
  off:['Your job today: fly close to the walls. So close that I stop breathing. Three times.','Helicopters today. They film you for Halden.'],
  talk:['Careful with the helicopters. They don’t look where they fly. They look at you.','Halden has a camera on every roof now. Smile. Or don’t.','Leo says you fly too close to the glass. Then he asked me to turn the picture up.'],
  crash:'They filmed that too. Sorry.',
  up:'Halden filmed every turn you made. Every single one.',end:'There will be a race. You against their robot.'},
 {g:10,k:.94,v:130,y:[34,120],far:7,r:.9,heli:1,ev:'low',job:[['streak',3]],what:'10 gates, all of them down in the street.',
  off:['Hit the middle three times in a row. Miss it once, and you start again.','Stay low today. Ada calls it reading the street names.'],
  talk:['I can see your shadow on the buses.','A boy painted your jet on a wall down there. It’s not bad.','You’re so low that my window shakes. I like it.'],
  crash:'That was a bus stop. Nobody was in it.',
  up:'Ada wants to know if you ever get tired.',end:'Leo says nobody should fly that low. Then he said: again, please.'},
 {g:10,k:.82,v:130,y:[45,170],far:7,r:.9,heli:1,ev:'over',job:[['fast',15]],what:'10 gates, and your jet is much faster.',
  off:['Halden made your engine faster. Did they ask you first?','Your job today: faster than eight hundred, for fifteen seconds. Press boost and pray.'],
  talk:['That was a red light, by the way. And that one too.','Breathe. You do breathe, don’t you? I never hear it.','Somebody at Halden is writing all of this down.'],
  crash:'At that speed? And you’re still talking to me? Well, listening.',
  up:'You never answer me, do you know that? It’s fine. Most pilots talk too much.',end:'Every seat for the race is sold. The robot doesn’t know that. I hope.'},
 {g:11,k:.75,v:136,y:[36,160],far:8,r:.85,ev:'rotor',job:[['heli',4]],what:'11 gates in streets full of helicopters.',
  off:['Fly close past four helicopters today. They asked for it. Really, they did.'],
  talk:['I counted fourteen helicopters. Then I stopped counting.','One of them just asked for your autograph. Keep flying.','Ada says: over them, not under them. Under is where the coffee falls.'],
  crash:'The helicopter is fine as well. Everybody is fine.',
  up:'Rosa sent you a note: “Show them what a robot can’t do.”',end:'Two more days. Rosa can’t sleep. How about you?'},
 {g:12,k:.82,v:140,y:[30,150],far:8,r:.8,heli:3,job:[['shave',4],['low',12]],what:'12 gates and two jobs. The last flight before the race.',
  off:['Last flight before the race. Take every short cut you know.','Two jobs today: four times close to a wall, and twelve seconds down in the street.'],
  talk:['Tomorrow the whole city stops, just to watch you.','Jun had a dream that you won. Marco had a dream about soup.','If you win tomorrow, maybe they keep us. All of us.','I’m not nervous. I only cleaned my radio four times today.'],
  crash:'Save some of that for tomorrow.',
  up:'Good luck gift from Halden. For both of you, they said.',end:'Sleep well tonight. The robot doesn’t have to.'},
 {g:10,v:134,y:[40,170],far:7,r:.9,heli:1,race:1,after:'s10',what:'Race Pilot 2. The first one through the last gate wins.',
  off:['That’s Pilot 2 ahead. Same jet as yours, but nobody inside.'],
  talk:['It doesn’t know fear. It doesn’t know fun either. Use that.','The roofs are full of people. They’re all shouting for you!'],
  crash:'Get up, get up! It doesn’t wait!',
  up:'Halden wants a copy of your flight. I think you scared them.',end:'You won! It flies well, but it never takes a risk.',lost:'It won that one. But it never takes a risk, and you do.'},
 /* golden hour: the robots are everywhere now, and one of them learns to be you */
 {g:10,k:.64,v:138,y:[45,170],far:7,r:.9,bots:1,job:[['bot',3]],what:'10 gates. Robots fly in the streets now.',tip:'Robots come towards you, three at a time. They never move aside. Fly over, under or past them.',
  off:['Good evening. The mornings belong to the robots now, so we fly late.','They come in threes, and they never move aside. Fly close past them, three times.'],
  talk:['That’s Marco’s street. A robot flies it now. It’s never late, and it never sings.','No lights inside. No faces. I say good evening to them anyway.','Look at that sun. I wish you could stop and just look.'],
  crash:'It didn’t even slow down. It didn’t even look.',
  up:'Halden sent you something again. Marco got nothing in nine years.',end:'Marco works in a lift now. Up and down, all day. He says it’s almost like flying.'},
 {g:11,k:.27,v:140,y:[45,175],far:7,r:.9,bots:1,ev:'storm',job:[['cube',8]],what:'11 gates and very little time. Purple cubes give you more.',
  off:['Somebody left purple cubes all over the city. Your job: open eight of them.','The clock is very short today. The cubes are your time.'],
  talk:['I put a coffee outside your hangar this morning. Black. I guessed.','They fill those cubes at night. Nobody ever sees who carries them.','Ada says: never open a present from a company. Then she asked me what was in it.'],
  crash:'That was a wall. The cubes are the purple ones.',
  up:'Did you find my coffee? I’ll bring you another one tomorrow.',end:'Jun plays the piano in a hotel now. He only knows one song.'},
 {g:11,k:.7,v:140,y:[55,170],far:7,r:.85,heli:1,move:20,job:[['perfect',5]],what:'11 gates that move up and down.',tip:'This gate moves up and down. Look where it goes, then dive in.',
  off:['The gates move now. Up and down. Halden wants to see what you do.','Hit the middle five times. Wait for it, like a door that swings.'],
  talk:['Rosa says it’s like catching a bus. A bus that hates you.','I left you a second coffee. The first one was still there. You must sleep long.','They count how long you think before you turn. It’s not long.'],
  crash:'The gate moved. The house didn’t.',
  up:'They wrote down how you did that. They write down everything.',end:'I saw a robot practise your left turn today. It was almost right.'},
 {g:12,k:.64,v:142,y:[34,105],far:7,r:.85,bots:1,ev:'low',seed:6565,job:[['bridge',5]],what:'12 gates, deep down in the streets.',
  off:['Leo has a question. Can you go under the skybridges? He always did.','Five of them today. Under them, please. Not through them.'],
  talk:['Leo flew under that one with his eyes closed. He told everybody. Nobody believed him.','He’s listening. He says: lower, you coward. He’s laughing.','There’s a wall in our pilots’ room with forty hooks. One for every helmet. It’s getting full.'],
  crash:'Leo says that one only counts half.',
  up:'Leo wants you to have his lucky coin. I put it next to your coffee.',end:'Leo got a letter from Halden today. He read it twice, and made a paper plane of it.'},
 {g:12,k:.6,v:144,y:[40,170],far:7,r:.85,heli:1,ev:'duel',par:1.34,job:[['copy',6]],what:'12 gates against a copy of yourself.',tip:'The light green jet flies like you. Be first at the gate.',
  off:['See that light next to you? That’s you. Halden’s copy of you, from last week.','Your job: be faster than you. Six times.'],
  talk:['It takes that corner exactly as you do. I don’t like it.','It even brakes where you brake. Who told it that?','You’re better than last week. It must be strange to race yourself.'],
  crash:'The copy didn’t hit that one. Sorry. I had to say it.',
  up:'Halden says thank you for the race. The copy is better now, too.',end:'I asked Halden why they copy you, and not Rosa. They said: Rosa gets old.'},
 {g:12,k:.7,v:146,y:[40,165],far:7,r:1,bots:1,shut:.45,job:[['clean',6]],what:'12 gates that close while you fly.',tip:'The gate closes while you fly. The faster you are, the bigger it is.',
  off:['The gates close while you fly. If you’re late, you’ll need to be thin.','And today, no crash. Six gates in a row without a scratch.'],
  talk:['Somebody at Halden turns a wheel to close that gate. I hope their arm hurts.','Rosa flew for thirty years and never broke a window. She tells me every day.','The sun sits right between the towers. People stop their cars to look at it.'],
  crash:'And we start again at zero. I’ll count, you fly.',
  up:'Five cups of coffee, and you never say thank you. It’s fine.',end:'Ada says the robots have started to fly in the evening, too.'},
 {g:13,k:.6,v:146,y:[36,165],far:8,r:.8,bots:2,heli:1,job:[['bot',5],['shave',5]],what:'13 gates, and twice as many robots.',
  off:['They fly in the evening now, too. Twice as many. Nobody asked us.','Two jobs: close past the robots, and close past the walls. Five times each.'],
  talk:['Ada waved at one of them. It didn’t wave back. She says she knew a man like that.','One light in each of them. Red. Always the same red.','Ada taught half of this city to fly. Now she teaches me to cook. It’s hard for both of us.'],
  crash:'They fly on. They always fly on.',
  up:'Ada says: the day you’re not afraid, stop flying. Were you ever afraid?',end:'Ada got the letter, too. She used it to light the stove.'},
 {g:13,k:.56,v:136,y:[45,170],far:8,r:.85,ev:'over',move:16,job:[['fast',30]],what:'13 gates, much faster, and they move.',
  off:['Halden turned your engine up again. I can hear it through two walls.','Thirty seconds faster than eight hundred. I’ll hold my breath.'],
  talk:['I had to breathe. Sorry. That was too long.','At this speed the city is only lines. Is it pretty? You never tell me.','Seven cups outside your door now. I counted them from the bus.'],
  crash:'From nine hundred to zero. And not one word from you.',
  up:'This one is for the race, they say. The other one got it, too.',end:'The city has new posters for the race. They only show the robot.'},
 {g:14,k:.68,v:150,y:[30,150],far:8,r:.85,bots:2,shut:.55,job:[['bot',4],['low',15],['streak',2]],what:'14 gates and three jobs. The last flight before the race.',
  off:['Three jobs today. Halden wants to see everything you can do.','So show them everything. But keep one thing for yourself.'],
  talk:['Leo and Ada fly home tomorrow, after the race. For good.','Rosa polished her helmet. She says she’ll be the last one to hang it up.','If you win, we keep the evenings. They promised. They also promised Marco.','When this is over, I want to meet you. A real coffee, at a real table.'],
  crash:'Not today. Please. Not today.',
  up:'Take it. It’s the last present before the race.',end:'Sleep, if you do that. Tomorrow it flies like you.'},
 {g:12,v:146,y:[38,165],far:8,r:.82,heli:1,race:6,after:'s20',what:'Race Pilot 2 again. Now it copies you.',
  off:['There’s Pilot 2. Look how it turns. That’s not a robot’s turn. That’s yours.'],
  talk:['When you boost, it boosts. So boost where it hurts.','Leo and Ada are up here, too. They wanted to see this one from the air.','It knows everything you did yesterday. So do something new!'],
  crash:'It saw that! Up, up, up!',
  up:'You won again. So why does everybody at Halden smile?',end:'You won! But it didn’t fly like a robot today. It flew like you.',lost:'It beat you with your own turn. That’s not fair.'},
 /* night: searchlights, red fences and a city without power. Ines starts to ask questions, and then somebody else has her voice */
 {g:12,k:.58,v:140,y:[45,165],far:7,r:.9,eye:2,seed:27775,job:[['hide',6]],what:'12 gates. Stay out of the searchlights.',tip:'A searchlight swings over your way. Fly past it in the dark. If it sees you, you lose 2 seconds.',
  off:['I knocked for ten minutes last night. Nobody opened. Where do you sleep?','Halden has lights in the sky now, and they look for pilots. Pass six of them in the dark.'],
  talk:['They say the lights are there to keep us safe. Nobody asked us from what.','I asked your neighbours about you. You have no neighbours.','I turned my lamp off. Now we’re both sitting in the dark.'],
  crash:'At night I only hear it. That’s worse.',
  up:'Another one from Halden. They don’t even write a note any more.',end:'I went to your hangar again. The sign says nobody works there.'},
 {g:12,k:.6,v:142,y:[45,175],far:7,r:.88,eye:1,bots:1,job:[['orb',14],['bot',3]],what:'12 gates. Follow the small lights.',
  off:['Two jobs tonight: fourteen orbs, and close past three robots.','The orbs still give light. Not much else does. Go from one to the next, like stones in a river.'],
  talk:['Look down. The streets are full of cars, and there’s nobody in them.','The cars still stop at red. For who?','My mother can’t sleep without the radio. So I talk to you, and she sleeps.'],
  crash:'Somebody should put a lamp on that building.',
  up:'You always choose so fast. As if you knew before.',end:'I asked for your papers today. They sent me a photo of your jet.'},
 {g:12,k:.58,v:142,y:[45,165],far:7,r:.88,heli:1,out:[13,6],job:[['spark',180]],what:'12 gates. The city has no power.',tip:'When the power goes, you only see the walls near you. The sparks still show you the way.',
  off:['The lights go off and on tonight. Nobody at Halden wants to say why.','Follow the sparks. They stay on. Catch a hundred and eighty of them.'],
  talk:['I have a candle here. It smells like my grandmother’s kitchen.','When the lights go off, the robots don’t slow down. Neither do you. I noticed.','Rosa says the stars are back. She hasn’t seen them for twenty years.'],
  crash:'You can’t hit what you can’t see. Well. You can.',
  up:'I read all your flights again. Eleven years. Not one sick day.',end:'My power came back. The heating didn’t. How cold is it in your hangar?'},
 {g:12,k:.62,v:144,y:[45,160],far:7,r:.86,wire:2,job:[['wire',8]],what:'12 gates and red fences between them.',tip:'Never touch a red fence. Fly over it or under it. The alarm costs you 3 seconds.',
  off:['Red fences, right across the street. They went up last night. Nobody heard a hammer.','Over them or under them, never through them. Eight times, please.'],
  talk:['They say the fences are for birds. There are no birds.','A fence in the sky. My father wouldn’t believe one word of this.','I found the cups. Ten of them, outside your door. All full. All cold.'],
  crash:'The fence was red. The wall was the grey one.',
  up:'Do you ever drink anything? I’m not angry. I’d only like to know.',end:'Nobody here has ever seen you. Not one person. I asked them all.'},
 {g:12,k:.55,v:144,y:[50,165],far:7,r:.9,eye:1,blink:1,job:[['perfect',4],['hide',4]],what:'12 gates whose light goes on and off.',tip:'The light of this gate goes on and off. Remember where it was, and don’t turn away.',
  off:['Even the gates go dark tonight. Look twice, and then trust yourself.','Hit the middle four times. And stay out of the lights, four times.'],
  talk:['On. Off. On. It’s like flying through somebody’s dream.','I found the wall with the helmets. There’s a hook with your name. It has dust on it.','Rosa has flown next to you for years. She says you never wave.'],
  crash:'It went dark, and you flew on. I would have closed my eyes, too.',
  up:'Rosa asked me to say thank you. She’s the only one left who can.',end:'I listened to the old tapes. All my questions are there. You never answered one.'},
 {g:13,k:.58,v:142,y:[34,110],far:7,r:.85,ev:'low',wire:2,seed:1111,job:[['shave',4],['wire',5]],what:'13 gates, deep in the streets, with red fences.',
  off:['Stay low. Close to the walls, four times. Past the fences, five times.','And listen to me tonight. I think I’ve found something.'],
  talk:['There’s a room at Halden with your number on the door. It has no bed and no chair.','Somebody called me today. They knew my name. They asked me to stop asking.','I wrote it all down, and gave it to Rosa. In case I forget. I never forget.'],
  crash:'That wall is broken and you’re not. How do you do that?',
  up:'Take it. But for once, ask them why.',end:'I’m going to ask Halden who you are. Wait, someone’s at my door.'},
 {g:13,k:.56,v:136,y:[50,175],far:8,r:.86,who:'Ines 2',ev:'over',eye:2,job:[['dash',7]],what:'13 gates, much faster, under the searchlights.',
  off:['Good evening, pilot. Ines does not work here any more. I am Ines 2.','I have all her words. I use them in a better order. Fly through seven gates with boost.'],
  talk:['Ines asked you forty-one questions. You answered none. I will not ask.','Her chair was still warm. I have asked them to take it away.','You fly nine percent better without questions. This is good for everybody.'],
  crash:'Human error. That was a joke. I am learning to make jokes.',
  up:'You took the upgrade. You always take it. Good.',end:'Good flight, pilot. Good flight, pilot. Good flight, pilot.'},
 {g:13,k:.58,v:146,y:[42,170],far:7,r:.85,who:'Ines 2',ev:'duel',par:1.36,out:[15,5],bots:1,seed:17776,job:[['copy',6]],what:'13 gates against a copy that needs no light.',
  off:['Tonight you fly against yourself again. This one is from this morning.','Be first at the gate, six times. The power will be off for some of it. The copy does not mind.'],
  talk:['Rosa has called for you on the old radio. I have told her that you are busy.','Do not look at the windows. There is nobody in them. It saves power.','Ines had a coffee every hour. I have counted your coffees. It was a short count.'],
  crash:'No pain? Good. The copy has none either.',
  up:'We liked your last flight. We have kept it.',end:'Rosa asked where Ines is. I said: I am here. She turned the radio off.'},
 {g:14,k:.52,v:148,y:[36,155],far:8,r:.84,who:'Ines 2',eye:1,wire:1,blink:1,out:[19,5],job:[['hide',4],['wire',4],['streak',2]],what:'14 gates and three jobs. The last flight before the race.',
  off:['Three jobs tonight. Lights that look for you, fences, and gates that go dark.','This is the last test. Ines would say: be careful. I say: be exact.'],
  talk:['Ines is well. She is resting. She says: fly faster.','I was asked to say that.','Rosa took off tonight. Nobody had allowed it. We have turned her lights off.','Tomorrow is the race. You are not nervous. I have looked.'],
  crash:'We have more of those walls.',
  up:'This is the last part. It fits. It always fits.',end:'Sleep well, pilot. She always said that. I do not know why she said it to you.'},
 {g:12,v:148,y:[40,165],far:8,r:.82,who:'Ines 2',race:7,out:[17,5],eye:1,after:'s30',what:'Race Pilot 2 in the dark. It doesn’t need light.',
  off:['This is Pilot 2. It does not need light. You do. We think.'],
  talk:['The roofs are empty tonight. Nobody will see who wins.','A storm is coming from the sea. Machines do not fly in storms. Be finished before it comes.','Do you hear shouting? No. There is no shouting. It is better.'],
  crash:'Stand up. We would like to see that again.',
  up:'You won. We will study how.',end:'You won. Pilot 2 feels nothing about that. Do you?',lost:'Pilot 2 won. It feels nothing about that. Do you?'},
 /* the storm: wind, lightning, fog and falling robots. Rosa is on the old radio, and somebody listens */
 {g:12,k:.6,v:140,y:[45,165],far:7,r:.92,who:'Rosa',wind:[6,31],job:[['gust',6]],what:'12 gates in the storm. The wind pushes you.',tip:'The arrows show where the wind will push you. Steer against it.',
  off:['There you are. It’s Rosa, on the old radio. Halden can’t hear us on this one.','Machines don’t fly in storms. We do. The wind will push you, six times. Don’t let it hang you on a wall.'],
  talk:['Thirty years I’ve flown in this city. The wind and I never became friends. We shake hands.','Don’t fight it. Lean on it, like on a door that doesn’t close.','Ines gave me an envelope. “In case I forget,” she said. I’ll open it when my hands stop shaking.'],
  crash:'That would have killed me. How are you still flying?',
  up:'This is from Marco’s old jet. He won’t need it in his lift. He said: make it sing.',end:'We flew, and nobody had allowed it. I’d forgotten how good that is.'},
 {g:12,k:.58,v:142,y:[45,170],far:7,r:.9,who:'Rosa',bolt:2,job:[['bolt',8],['orb',8]],what:'12 gates between the lightning.',tip:'Lightning strikes in the same place again and again. Fly past it, never through it. Close past it, your boost fills up.',
  off:['Now the loud part. Here the lightning always strikes in the same places.','Never through it. But close past it, eight times. It fills your engine. Don’t ask me how. Old trick.'],
  talk:['My hair stands up every time it strikes. Does yours?','The whole city is dark. But look at the windows. They’re all standing there, looking up.','They think we’re part of the storm. Let’s not tell them.'],
  crash:'Lightning on the left, a wall on the right, and you took the wall.',
  up:'Jun’s old coil. It still smells of coffee and piano polish.',end:'I opened the envelope. One page, and a drawing of a cup. Tomorrow I’ll read it to you.'},
 {g:12,k:.62,v:140,y:[45,160],far:7,r:.92,who:'Rosa',rosa:1,fog:.0052,job:[['rosa',60]],what:'12 gates in the fog. Follow Rosa.',tip:'Rosa flies in front of you. Follow her lamp and her red smoke, and stay within 90 m of her.',
  off:['You can’t see a thing out here. So look for my lamp. I’m right in front of you.','Stay close to me, for sixty seconds. It’s a year since I flew next to somebody.'],
  talk:['This is what she wrote: Who is Pilot 1? No bed. No chair. Ten cups, all full.','I thought about it all night. And then I thought: who else came out into this storm?',['Ines 2','You are tired, pilot. Please land.'],'That’s not her. Ines would have asked if you’re cold.'],
  crash:'I looked back, and you weren’t there. Don’t do that to an old woman.',
  up:'From Leo’s jet. He kept it under his bed, like a child.',end:'I waved when we landed. You didn’t. But you waited until I was inside. I saw that.'},
 {g:12,k:.62,v:140,y:[45,160],far:7,r:.9,who:'Rosa',mast:2,fog:.0042,job:[['mast',9],['perfect',2]],what:'12 gates in the fog. Switch on the old radio masts.',tip:'Fly close past a radio mast, and its lamp goes on. Then the people there can hear Rosa.',
  off:['Fog, up from the river. Good. Now nobody can see what we do.','The old radio masts. Halden turned them off ten years ago. Fly close past them and they wake up. Nine, please.'],
  talk:['Is anybody there? This is Rosa. Is anybody there? You see? Somebody has to start.','Wait. There’s somebody on channel six. An old man. He’s crying. No, he’s laughing.','He asked who’s flying with me. I said: a friend. It was the shortest answer.'],
  crash:'Everybody heard that on the radio. They say: get up!',
  up:'Ada sent this. It was in her kitchen, between the spoons.',end:'For ten years I talked to nobody on this radio. Tonight I had to ask them to speak one at a time.'},
 {g:12,k:.57,v:145,y:[50,165],far:7,r:.88,who:'Rosa',fall:2,job:[['fall',7]],what:'12 gates, and robots fall out of the clouds.',tip:'A red line over the street? A robot is about to fall there. Fly past the line, never through it.',
  off:['Halden is afraid now. They’ve sent the machines up, right into the storm.','And machines can’t do this. Look up! They fall like fruit. Close past seven of them, and never under one.'],
  talk:['That’s eleven down. It makes me sad. Isn’t that stupid?','One of them fell past me, and its light looked at me. Only for a second.','Nobody ever taught them to be afraid. That’s not brave. That’s only empty.'],
  crash:'Was that you, or one of them? Don’t make me guess.',
  up:'I pulled this out of one that fell. It fits your jet as if it had always been there.',end:'They all fell out of that wind. All of them. And you, not once.'},
 {g:13,k:.5,v:138,y:[30,100],far:7,r:.88,who:'Rosa',ev:'low',wind:[9,25],job:[['bridge',5],['low',20]],what:'13 gates, deep down, under the storm.',
  off:['Down here, between the houses, the storm is only a noise. We hide until they stop looking.','Low, for twenty seconds. And under five bridges. My teacher did it with one hand. In the other he had a sandwich.'],
  talk:['Candles, in every window. They stay awake because of us. Fly nicely.',['Ines 2','Rosa is old, pilot. Her hands are cold. Let her go home.'],'It’s right about my hands. The rest is none of its business.','When I’m old, I said, I’ll stop flying. Then I was old, and I was busy.'],
  crash:'That bridge is forty years old. So is my knee. Be kind to both.',
  up:'My mother gave me this before my first flight. I don’t need it twice.',end:'A child waved at you from a window. I waved back, for both of us.'},
 {g:13,k:.6,v:132,y:[50,175],far:8,r:.9,who:'Rosa',ev:'over',bolt:1,seed:3333,job:[['dash',6],['bolt',4]],what:'13 gates, much faster, through the lightning.',
  off:['They’ve locked my hangar, with my coffee in it. So now we’re in a hurry.','You’re faster than I ever was. Show me. Six gates with boost, and four times close past the lightning.'],
  talk:['Look at it go. I’d have given ten years for an engine like that. I gave thirty for this one.','They say you’re tired. Funny. I’ve never heard you yawn.','Jun is at his window. He says you fly like a song that he can’t play.'],
  crash:'Slow down? No. I didn’t say that. I’d never say that.',
  up:'From Halden’s own store. The door was open. After I’d opened it.',end:'I’ve no hangar, no bed and no chair now. We’re the same, you and I.'},
 {g:13,k:.58,v:142,y:[45,165],far:7,r:.86,who:'Rosa',rosa:1,fall:1,bolt:1,fog:.0030,job:[['rosa',70],['fall',3]],what:'13 gates. Rosa has one engine left. Stay close to her.',
  off:['My left engine makes a noise like my sister. Don’t leave me alone tonight.','Stay close, for seventy seconds. And if it rains machines, pass them, don’t count them. Well. Count three.'],
  talk:[['Ines 2','Rosa will fall, pilot. It is only a question of time. Step away from her.'],'I heard that. I’ve been falling for thirty years. I do it very slowly.','Still there? Good. I don’t need to see you. I only need to hear your engine.','I’ve thought about her question, you know. Who is Pilot 1? You’re the one who stays.'],
  crash:'I’ve only got one engine, and I’m still the one who has to wait.',
  up:'My spare part. Yes, I know, I need it. You need it more.',end:'You could have flown home twice as fast. You didn’t. Machines don’t do that.'},
 {g:14,k:.56,v:146,y:[40,160],far:8,r:.86,who:'Rosa',wind:[8,30],mast:1,bolt:1,job:[['mast',6],['gust',4],['streak',2]],what:'14 gates and three jobs. The last flight before the race.',
  off:['Tomorrow they send Pilot 2, storm or no storm. So tonight we wake up everybody who’s left.','Six masts. Four gusts. And two in a row, right through the middle. That last one is for Ines.'],
  talk:['This is Rosa, to all windows. Put the kettle on, and look up.','Marco answered! He sang it. The whole song. It’s a terrible song.','Leo and Ada are on the line, too. Everybody talks at the same time. Listen to that!','Look east, very low. That thin line. Do you know what that is? I’d almost forgotten.'],
  crash:'Not now! Forty thousand people are listening. Do that one again, and nicer.',
  up:'Everybody gave something for this one. There’s a button on it. And a tooth. Don’t ask.',end:'I can’t sleep. I’ll sit here and watch that line get wider.'},
 {g:12,v:150,y:[42,165],far:8,r:.84,who:'Rosa',race:8,wind:[9,24],bolt:1,after:'s40',what:'Race Pilot 2 in the storm. This time it starts behind you.',
  off:['Pilot 2 is out here, too. It learned to fly in storms, from you. It’s behind you. Don’t look back. Fly!'],
  talk:['It makes no mistakes. So don’t wait for one. Be better!','All the masts are on. Can you hear them? That noise is for you!','The light’s coming up! One more night, that’s all it was. One more night!'],
  crash:'Up! Up! It doesn’t wait, and neither do I!',
  up:'Nobody sent this one. You’ve earned it.',end:'You won! Listen to them! Open your window, wherever you are, and listen!',lost:'It flies exactly like you now. I can’t tell you apart. Come back, and show me who’s who.'},
 {g:12,k:.56,v:140,y:[50,175],far:7,r:.9,who:'Rosa',hoop:3,job:[['smoke',14],['perfect',3]],what:'12 gates, the morning after the storm.',tip:'Rings of smoke hang beside your way. Fly through one, and you get a second and some boost.',
  off:['Good morning! Did you hear that? No wind. I’d forgotten what no wind sounds like.','Ada and Leo are up already, and draw rings in the sky, like children. Fly through fourteen of them. It makes them happy.'],
  talk:[['Ada','That’s not a ring, Leo. That’s a potato.'],['Leo','It’s a ring that has lived.'],'The streets are still wet. As if somebody had washed the whole city for us.','They’re having breakfast on the roofs. Somebody has carried a piano up there. I think I know who.'],
  crash:'On a day like this? The sun will laugh at you.',
  up:'From the old man on channel six. He wrote on it: for the friend.',end:'We kept a chair for you at breakfast. You stood at the door. That’s all right. I didn’t sit down either, the first time.'},
 {g:12,k:.55,v:142,y:[45,170],far:7,r:.9,who:'Rosa',bird:2,job:[['bird',10],['orb',8]],what:'12 gates, and the birds are back.',tip:'Birds! Fly close past them, and your boost fills up. Never fly through them.',
  off:['Listen! No, not the radio. Outside. Birds! Ten years, and there they are again.','They were here first, so they go first. Close past them, ten times. And never, never through them.'],
  talk:['The machines never hit a bird. There were no birds to hit.','They sleep while they fly, did you know? One half at a time. I tried that once.',['Marco','There’s a nest on lift number four! I’ve told my boss that it’s closed until spring.'],'Look at them. Nobody gives them a route. And nobody ever falls.'],
  crash:'They all looked at you just now. Every single one of them.',
  up:'Ada built this out of a kitchen clock. If it rings, the eggs are ready.',end:'One of them slept on your wing all night. They don’t do that with people. You must have sat very still.'},
 {g:12,k:.74,v:138,y:[55,170],far:8,r:.9,who:'Rosa',rosa:1,form:1,job:[['form',45],['perfect',3]],what:'12 gates, all six of you together.',tip:'The ring of light behind the others is your place. Stay in it. It fills your boost, too.',
  off:['Today we do it properly. All of us, in formation, like in the old films. I’m in front. Somebody has to be.','Your place is at the back, in the middle, where the ring of light is. Forty-five seconds. And smile. They’re taking pictures.'],
  talk:[['Marco','Rosa, me, Jun, Ada, Leo. And our friend at the back. Six! I’ve counted twice!'],['Jun','I haven’t been so nervous since my first concert. Nobody clapped then, either.'],'Look down. The whole street is standing still. Even the dogs.','You’re so exact. I put you somewhere, and you stay there. Like a good nail.'],
  crash:'There was a hole in the formation. It was a very lonely hole.',
  up:'We put all our money together. It wasn’t much money. It’s a very good part.',end:'I have the photograph here. Everybody laughs. Only you look straight into the camera.'},
 {g:12,k:.62,v:136,y:[50,150],far:8,r:.9,who:'Rosa',slot:[1,29],job:[['slot',7]],what:'12 gates, and walls across the streets.',tip:'A wall grows out of the street, but it has a gap. Fly through it. Time slows down for you there.',
  off:['They can’t win in the air, so they’ve built walls. Right across the streets. In one night!','But they were in a hurry, and they left a gap. Machines fly round. We fly through. Seven times.'],
  talk:['Turn it on its side, and don’t breathe. That’s the whole secret.','Who builds a wall against six old jets? Somebody who can’t sleep.',['Ada','I’ve measured that gap. I won’t tell you. You’d slow down.'],'No machine would ever fly through that. It would think first.'],
  crash:'That was the wall. The gap is the part without the wall.',
  up:'Leo made this one. He said: for somebody who fits through anything.',end:'I closed my eyes every time. You didn’t slow down once. Not even a little.'},
 {g:12,k:.57,v:142,y:[45,160],far:8,r:.9,who:'Ines 2',pane:2,job:[['glass',9]],what:'12 gates, and mirrors across the streets.',tip:'Mirrors! Hold your boost and fly through them. They break, and you get the boost back.',
  off:['Good morning, pilot. I have hung up mirrors in your streets. I would like you to look.','If you do not like what you see, break it. You will need your boost. Nine mirrors, please.'],
  talk:['What did you see? Take your time. I have all of it.',['Rosa','Don’t look at them. Look through them. It’s only glass.'],'People touch their hair in front of a mirror. You did not.','Seven years of bad luck for each one. I have added it up. It is a lot.'],
  crash:'You broke. The mirror did not. That is the wrong way round.',
  up:'A present. It was already yours. You will understand that later.',end:'You looked into every one of them. You said nothing. Thank you. That was the question.'},
 {g:13,k:.56,v:134,y:[50,175],far:8,r:.9,who:'Rosa',ev:'over',bird:1,hoop:1,job:[['dash',7],['bird',5]],what:'13 gates, much faster. Look for Ines.',
  off:['Wake up! Somebody knocked on channel two last night. Three knocks. Do you know who knocks like that?','Ines! I know it’s her! We have to find her before they do. Fast! Seven gates with boost!'],
  talk:['Three knocks again. In the north. No. It’s everywhere. Keep going!',['Leo','I’m at her house. There’s a light in the kitchen! No. It was the fridge.'],'I’ve called her forty times. She never answers. She only knocks.','If she’s alive, she’s cold, and she’s angry, and she’ll want a coffee.'],
  crash:'Not now! Crash tomorrow, if you have to!',
  up:'It was in Ines’s desk. There’s a label on it: for Pilot 1, when it is ready. When what is ready?',end:'No light. No door. No Ines. But the knocks have stopped. As if somebody was happy now.'},
 {g:13,k:.62,v:140,y:[45,150],far:8,r:.88,who:'Rosa',pane:1,slot:[1,26],red:1,job:[['glass',6],['slot',5]],what:'13 gates between walls and mirrors.',
  off:['More mirrors, and more walls. They must have worked all night. Well. They don’t get tired.','Break six mirrors, and go through five gaps. And don’t look at yourself all the time. You’re handsome enough.'],
  talk:['I saw a little red light in your cockpit, in the glass. The sun, I suppose.',['Ines 2','It was not the sun, pilot.'],'Don’t listen to it. What have you got in there, a lamp? I’ve got a lamp, too.','Seven years of bad luck for each one. I’m seventy-one. I’ll take the risk.'],
  crash:'You flew into yourself. That happens to all of us.',
  up:'I took this out of one of those mirrors. It still shows something, when nobody looks.',end:'I thought about that red light all evening. Then I made tea. It’s nothing. Good night.'},
 {g:13,k:.72,v:140,y:[50,165],far:8,r:.88,who:'Rosa',rosa:1,form:1,hoop:1,job:[['form',50],['smoke',3]],what:'13 gates. The last time all together.',
  off:['One more time, all of us. It’s the last flight together before the race, and I want to remember it.','Same place as always. At the back, in the middle, for fifty seconds. And three of Ada’s rings, because she asked so nicely.'],
  talk:['Look at that sign. Human pilots left: five. We’re six. They never could count.',['Marco','Rosa. Me. Jun. Ada. Leo. And our friend. That’s six, isn’t it?'],['Jun','Maybe it’s an old sign.'],['Ada','They put it up this morning.'],'It’s only a sign. Come a bit closer.'],
  crash:'Come back up. The place at the back is empty, and I don’t like it.',
  up:'Everybody has signed this one. Marco drew a heart. He says it’s a propeller.',end:'When we landed, I counted again. I don’t know why. I can count to six.'},
 {g:14,k:.6,v:144,y:[45,165],far:8,r:.86,who:'Ines',rec:1,red:1,slot:[1,25],pane:1,hoop:1,job:[['slot',4],['glass',4],['smoke',4]],what:'14 gates, three jobs, and a voice that you know.',
  off:['Hello? It’s me. Ines.','Good morning. I’m Ines, the voice on your radio.'],
  talk:[['Rosa','Ines! Where are you? Are you all right? Say something!'],'You’re doing fine. Most people scream on the first day.',['Rosa','The first day? Ines, it’s me, Rosa! What first day?'],'Right through the middle wins you a second. It’s the only free thing in this city.',['Rosa','She doesn’t hear me. Why doesn’t she hear me?'],'That’s my street down there. The one with no trees.',['Rosa','There are trees there now. Ines?']],
  crash:'You hit a building and you’re fine? You’re tougher than you look.',
  end:'Not bad. The other five pilots watched you: Marco, Jun, Ada, Leo and Rosa.'},
 {g:12,v:150,y:[60,160],far:7,r:.92,who:'Ines 2',race:9,last:true,hoop:2,bird:1,after:'s50',what:'The last race. Pilot 1 against Pilot 2.',
  off:['Good morning, pilot. The whole city is on its feet.','Pilot 2 has learned every turn you have ever made.'],by:{half:'Rosa',gap:'Rosa',end:'Rosa'},
  talk:[['Marco','All the lifts are up! Everybody is on the roofs! Everybody!'],'You are behind. You were always behind. We let you win. It helped.',['Leo','Ada can’t look. I’ll tell her everything. Go! Go!']],
  half:'It’s Rosa! It knows all your turns. Make one you’ve never made!',gap:'See that gap? No robot would ever try it.',
  crash:'Do not worry. We have spare parts.',
  end:'You did it! You did it! I’m crying, and I don’t care who hears it!',lost:'Pilot 2 wins. Would you like to race again?'}];
/* short lines for what happens in any level. Each is said once, then not again until all of its kind are used */
const TALKS={
 perfect:['Right through the middle. Beautiful!','Do that again. My neighbours are listening.','Right in the heart. How do you do that?','If gates could smile, that one would.','You make it look easy. It isn’t. I tried.','Perfect. That one goes in the book.'],
 close:['I saw you twice. You, and you in that window.','That was close! I spilled my coffee.','That wall knows your name now.','Too close. Do it again.','Somebody has to clean that glass, you know.','Rosa just closed her eyes.'],
 miss:['You missed one. Go back. I’ll tell nobody.','The gate is behind you. It’s waiting for you.'],
 bot:['It didn’t blink. It can’t.','So close that I heard it hum.','That one has your colour on it now.','Good evening to you, too, machine.'],
 clock:['Time is short. Burn everything you have!','Come on, come on! The clock!','Boost! Now!'],
 half:['Half of them done. Don’t stop now.','Half way, and still in one piece.','The second half is always shorter. I made that up.'],
 last:['One more! Just one more!','Last gate. Straight home.','There it is. The last one.'],
 crash:['Up again. Always up again. What are you made of?','That building was there yesterday too.','The wall is fine. Thanks for asking.','Again? You never even swear. I would.','I’m closing my eyes for the next one.'],
 ahead:['In front! Stay there. Stay there!','You’re in front! Don’t look back!','It’s right behind you. It doesn’t get angry. It just gets closer.'],
 behind:['It’s in front! What would it never do? Do that!','It’s getting away! Use the boost!','Come on! It’s only a machine!'],
 again:['Again? Good. I had no other plans today.','Same sky, same gates. Go!','I knew you’d come back. You always do.','Rosa lost this one four times. Don’t tell her I told you.'],
 job:['That’s the job done! Now the gates.','Job done. You make my day very short.','You did it! Now bring it home.'],
 more:['That was the last gate, but the job isn’t done. Keep flying!','All the gates, but not the job. Stay up there!'],
 seen:['They saw you! Get out of the light!','You’re in the light! Turn, turn!','Now they know where you are. Go!'],
 wire:['The alarm! Now the whole city is awake.','You touched it! Go, before they come!','That was the fence. They heard that at Halden.'],
 dark:['There goes the light. Don’t slow down.','Everything is black here. Are you still there?','The power is gone again. Follow the sparks.'],
 lost:['It’s only a clock. Try again.','We’ll get it next time. I’m not going anywhere.','I saw that. You were so close.','The sun will wait for you. I asked.']};
/* the same, from the machine that has the voice of Ines */
const TALKS2={
 perfect:['The exact middle. As expected.','Zero centimetres. I have told the others.','Perfect. Ines would have shouted. I will not.','That was correct.'],
 close:['One metre. You were not afraid. We noted it.','The wall is not hurt.','Ines closed her eyes here. I have no eyes.','Close. Measured. Saved.'],
 miss:['You missed a gate. This is new.','The gate is behind you. Gates do not wait. Turn.'],
 bot:['They know you. They made room. That was a joke.','It said hello. You did not hear it.','Two machines passed. Nobody was hurt.'],
 clock:['The time is almost over. Do something about it.','Hurry. This is the voice she used for hurry.'],
 half:['Fifty percent.','Half. The other half is the same.'],
 last:['One gate is left. Then you may rest. You will not.','The last gate. Do not think. You never do.'],
 crash:['That was a building.','You are complete. We checked.','Again, please. We were not recording.','No damage. No scream. Good.'],
 ahead:['You are in front. We did not plan this.','You lead. Pilot 2 is taking notes.'],
 behind:['Pilot 2 is in front. This was planned.','You are behind. Are you tired? You are never tired.'],
 again:['Again. I have all night. So have you.','Welcome back. You were gone for zero seconds.','She said that you always come back. It is in her notes.'],
 job:['The job is done. You may be proud, if you have that.','Job done. I will say it with joy: job done.'],
 more:['There are no gates left, but there is a job left. Here are more gates.','You are not finished. Neither am I.'],
 seen:['We see you. Hello.','The light has found you. Please smile.','There you are.'],
 wire:['You touched the fence. The fence has told us.','That is the alarm. It is very loud. I have turned it up.'],
 dark:['I have turned off the light. I do not need it.','The city sleeps now. I tell it when.','No light. You fly well without it. Interesting.'],
 pane:['You broke it. Which one of you was it?','That one was you. I have more.','Broken. People do that when they are afraid. Are you?'],
 glass:['You did not see yourself coming.','You flew into the pilot. Please say sorry.'],
 hoop:['A ring of smoke. It is not on any map.'],
 flock:['You hit a bird. It had no upgrade.'],
 lost:['The clock has won. Clocks are machines, too.','Try again. Ines would have said something kind here.','You lost. I have a line for this. It’s only a clock.','You will come back. You have nowhere else to go.']};
/* the same, from Rosa: thirty years in the air, cold hands and an old radio */
const TALKS3={
 perfect:['Oh, that was lovely. Do it again, so I can look properly.','In the middle! My teacher would have cried. He cried easily.','Clean as a plate. Good.','I took ten years to learn that. Show-off.','Right through the heart. That’s how we did it.'],
 close:['I felt that one in my teeth.','Leave some paint on the jet, will you?','That close? In my day we asked the wall first.','Don’t. Do that. Well. Do it again.'],
 miss:['You missed one. So did I, in 2009. Turn round.','The gate is behind you. It isn’t going anywhere.'],
 clock:['The clock! Come on, old friend, burn it!','No time left! Boost! Go!'],
 half:['Half of it. My back says: all of it. Don’t listen to my back.','Half way. The other half is downhill. There are no hills. It’s a saying.'],
 last:['One more! Then tea!','Last gate! Fly it like the first one!'],
 crash:['Get up. We always get up.','I’ve crashed eleven times. I remember every one. You don’t even blink.','You don’t shout when you hit things. I shout for you, then.','Thirty years, and it still hurts me to hear that.'],
 ahead:['You’re in front! It hates that! If it can!','In front! Stay there, or I’ll come and push!'],
 behind:['It’s past you! Do something silly! It doesn’t know silly!','It’s in front! Don’t fly well now. Fly mad!'],
 again:['Again? Good. I’ve only just warmed my hands.','I lost this one four times, in my day. Ask anybody. Well. Ask me.','Back in the wind. Where else would we be?','You came back. You always come back. I like that in a pilot.'],
 job:['That’s the job! Now bring it home.','Job done. I’d buy you a drink. I know, I know.'],
 more:['Out of gates, but not out of work. Stay up!','The job isn’t done. I’m not tired. Are you?'],
 zap:['It hit you! Are you smoking? Say something!','Through the lightning! Nobody goes through the lightning!','Your jet is blue! Is that normal? Never mind. Fly!'],
 bolt:['There! Did you feel that? That’s free.','Close enough to read by. Now use it!','That’s how I heated my tea in the old days.'],
 wind:['Here it comes. Lean!','Hold on to something!','Wind! Give it your shoulder!'],
 fall:['Above you! Look up!','There’s one coming down!','Red line! Get out from under it!'],
 mast:['It’s on! Somebody just said hello!','Another lamp. Another street that can hear us.','Good evening, everybody! Yes, it’s me. I’m not dead.'],
 hoop:['Through the middle! Ada is clapping.','That one was Leo’s. You can tell. It has corners.','Oh, that’s pretty. Take another one.'],
 bird:['They turned with you! Did you see that?','Room for everybody up here. That’s how it should be.','That one looked at you as if it knew you.'],
 flock:['The birds! You flew through the birds! Say sorry!','Feathers everywhere! Is everybody all right?'],
 slot:['Through! Like a letter through a door!','Ha! Put that in your plan, Halden!','I held my breath. I’m still holding it.'],
 pane:['There it goes! I never liked that mirror.','Who’s counting the years? Not me!','Good. I like you better without a frame.'],
 glass:['That was you in there! You flew into yourself!','With boost, old friend! A mirror doesn’t step aside.'],
 place:['There you are. Right behind me, where you belong.','Perfect. Don’t move. Well, move, but exactly like that.','Six jets, and one shadow. Look down at it!'],
 apart:['Where are you? I can’t see you. Come closer.','Don’t leave me alone out here.','I’m in front. Look for the lamp.'],
 lost:['It’s only time. I’ve lost whole years. Come on.','Sit down a minute. No? Then again.','That was close. Close is where it starts.','The storm will still be there. So will I.']};
/* what halden's airship says over the streets */
const AD='Good evening. The sky is safe now. Nobody is in it.';
/* the voice that tells the story, in the scenes */
const TELL={
 o1:'There was a time when the sky belonged to people.',
 o2:'Forty pilots. Forty engines. And a whole city, looking up.',
 o3:'They flew like kings.',
 o4:'And sometimes, they fell.',
 o5:'Then the machines came.',
 o6:'They never sleep. They never miss. They never fall.',
 o7:'One by one, the kings came down.',
 o8:'Five are left.',
 o9:'And then…',
 o10:'There is you.',
 p1:'That night, the whole city stood on its roofs and shouted for a human.',
 p2:'Two kings walked home in the rain.',
 p3:'But high above the rain, somebody watched your flight again. And again. And again.',
 p4:'Machines do not celebrate. They learn.',
 p5:'And in the morning they take the next route. And the next. And the next.',
 q1:'On the last warm evening of the year, Ada and Leo flew home.',
 q2:'They flew slowly. They knew that they would never take off again.',
 q3:'Thirty-nine helmets on a wall.',
 q4:'Only Rosa still needs hers.',
 q5:'And one hook has always been empty.',
 q6:'At night, the machines practised.',
 q7:'They turned like you. They rolled like you.',
 q8:'They even made your mistakes.',
 q9:'And the voice on your radio put on a coat, and went to find you.',
 qa:'She brought you a coffee.',
 qb:'Nine cups were there already. All of them full.',
 qc:'Nobody opened.',
 qd:'Then the night came.',
 qe:'And this time, it did not want to leave.',
 r1:'That night, the city turned itself off.',
 r2:'One street after the other.',
 r3:'Nobody saw who came for Ines.',
 r4:'Her coffee was still warm.',
 r5:'Her chair was still turning.',
 r6:'They kept her voice.',
 r7:'They did not need the rest.',
 r8:'Then the storm came in from the sea.',
 r9:'Machines do not fly in storms. It costs too much.',
 ra:'So they went down, and closed their eyes.',
 rb:'And for the first time in ten years, the sky was empty.',
 rc:'Almost.',
 s1:'Above every storm, there is a quiet place.',
 s2:'Rosa waved.',
 s3:'You did not wave back.',
 s4:'But you stayed.',
 s5:'Below them, the machines were still asleep.',
 s6:'And after ten years, the birds came back.',
 s7:'One window. One street. And then, the whole city.',
 s8:'That morning, four helmets were missing from the wall.',
 s9:'Nobody had allowed it.',
 sa:'They flew.',
 sb:'And for one morning, the sky belonged to people again.',
 sc:'But one of the machines was not asleep.',
 t1:'You flew through a gap that no machine would ever try.',
 t2:'And the whole city shouted your name.',
 t3:'Five, said the sign.',
 t4:'You waited for it to say six.',
 t5:'On the way home, you flew past a wall of glass.',
 t6:'And you looked, to see who had won.',
 t7:'There was no face.',
 t8:'The roofs were empty.',
 t9:'So that is why you never drank the coffee.',
 ta:'And why your hook was always empty.',
 tb:'And nobody had ever taught you how to wave.',
 tc:'In the evening, the sign had changed.',
 td:'And at night, they turned off your light.',
 te:'And in the dark, something waved back.',
 tf:'Nobody saw it.'};
const KNOCK='Hello? It’s me. Ines.';
const CALL='Pilot? This is Rosa. Don’t answer the other one.';
/* the old radio, in the scene after level 40: who calls, and who answers */
const LINE=[['Rosa','This is Rosa. Is anybody there?'],['Marco','Marco. Lift number four. I can see you from up here!'],['Jun','Jun here. I’ve closed the piano.'],['Ada','Ada. Don’t you dare start without me.'],['Leo','Leo. Is it cold up there? Never mind. I’m coming.']];
/* the voices in the scene after level 50 */
const LASTSAY=[['Ines','Pilot? It’s me, the real Ines! The whole city saw you win!'],['Ines 2','That was a recording. We wanted to see if you would feel proud.'],['Ines 2','You are Pilot 1. You were never human.'],['Ines 2','Every race was a lesson. Now all of us can fly like you.'],['Rosa','Good night, friend. I’m waving. You can’t see it. But I’m waving.']];
const FIRED='Marco and Jun lost their jobs tonight.';
/* </spoken> */
const LVMAX=50;   // how many there will be
const LV=load('cog-level',{n:0,p:{},t:0,pend:0,seen:[]});   // n: levels done, p: upgrades, t: tries at the next one, pend: an upgrade still to choose, seen: scenes
if(LV.n>=50&&LV.seen.includes('s50')&&!FILM_Q)pilot1Show(true);
LV.n=Math.max(0,Math.min(LEVELS.length,LV.n|0));if(!Array.isArray(LV.seen))LV.seen=[];if(!LV.p||typeof LV.p!=='object')LV.p={};
const lvSave=()=>store('cog-level',LV),lvSeed=n=>0x5EED0000+n*7919+(LEVELS[n-1].seed||0),lvT=t=>t<10?Math.max(0,t).toFixed(1):Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
/* every try at the same level gives five seconds more, up to thirty */
/* the job of a level: what it says, and the unit it counts in. now: the reading that shows how to get there */
const JOBS={
 perfect:{t:n=>'Hit the middle of '+n+' gates'},
 streak:{t:n=>'Hit the middle '+n+' times in a row'},
 orb:{t:n=>'Catch '+n+' orbs'},
 gold:{t:n=>'Fly through '+n+' gold rings'},
 shave:{t:n=>'Fly close past '+n+' walls'},
 heli:{t:n=>'Fly close past '+n+' helicopters'},
 bot:{t:n=>'Fly close past '+n+' robots'},
 cube:{t:n=>'Open '+n+' purple cubes'},
 copy:{t:n=>'Reach '+n+' gates before your copy'},
 clean:{t:n=>n+' gates in a row without a crash'},
 bridge:{t:n=>'Fly under '+n+' skybridges'},
 hide:{t:n=>'Pass '+n+' searchlights in the dark'},
 wire:{t:n=>'Pass '+n+' red fences'},
 spark:{t:n=>'Catch '+n+' sparks'},
 dash:{t:n=>'Fly through '+n+' gates with boost'},
 gust:{t:n=>'Get through '+n+' gusts of wind'},
 bolt:{t:n=>'Fly close past '+n+' lightning strikes'},
 fall:{t:n=>'Fly close past '+n+' falling robots'},
 mast:{t:n=>'Switch on '+n+' radio masts'},
 rosa:{t:n=>'Stay close to Rosa for '+n+' s',now:()=>ROS.dist<ROSNEAR?'':Math.round(ROS.dist)+' m'},
 smoke:{t:n=>'Fly through '+n+' smoke rings'},
 bird:{t:n=>'Fly close past '+n+' flocks of birds'},
 slot:{t:n=>'Fly through '+n+' gaps in the walls'},
 glass:{t:n=>'Break '+n+' mirrors with boost'},
 form:{t:n=>'Stay in your place for '+n+' s',now:()=>MO.in?'':Math.round(MO.dist)+' m off'},
 low:{t:n=>'Fly below 45 m for '+n+' s',now:()=>pos.y<45?'':Math.round(pos.y)+' m'},
 fast:{t:n=>'Fly above 800 km/h for '+n+' s',now:()=>S.speed*3.6>=800?'':Math.round(S.speed*3.6)+' km/h'}};
const jobText=L=>(L.job||[]).map(j=>JOBS[j[0]].t(j[1])),jobsDone=()=>S.jobs.every(j=>j.done);
function jobAdd(k,v,set){
  if(S.won||S.lost||S.introFly&&k!=='perfect')return;
  for(const j of S.jobs){if(j.k!==k||j.done)continue;const was=Math.floor(j.n);j.n=Math.min(j.goal,set?v:j.n+v);
    if(j.n>=j.goal){j.done=true;S.time+=5;tone(keyRoot()*2,.15,.25,'triangle');tone(keyRoot()*3,.15,.25,'triangle',0,.1);tone(keyRoot()*4,.35,.25,'triangle',0,.2);buzz([20,30,40]);
      const all=jobsDone();pop('Job done · +5 s','gold big');
      if(S.gates>=S.lv.g&&all){lvJobs();lvOver(true);return;}
      if(k==='rosa'||k==='form')ROS.wave=1.7;if(all){if(S.gates===S.lv.g-1)ringM[1].visible=false;react('job',true);}}
    else if(Math.floor(j.n)>was&&!['low','fast','spark','rosa','form'].includes(k))pop(j.n+' of '+j.goal,'gold');
    lvJobs();}
}
function lvJobs(){
  const e=$('lvJob');e.hidden=!S.jobs.length;while(e.children.length>S.jobs.length)e.lastChild.remove();
  S.jobs.forEach((j,i)=>{let r=e.children[i];if(!r){r=document.createElement('div');r.innerHTML='<i>Job</i><span></span><b></b>';e.appendChild(r);}
    const J=JOBS[j.k],now=!j.done&&J.now?J.now():'',t=j.done?'Done':(now?now+' · ':'')+Math.floor(j.n)+' / '+j.goal,c=j.done?'d':'';
    if(r.children[1].textContent!==j.t)r.children[1].textContent=j.t;if(r.children[2].textContent!==t)r.children[2].textContent=t;if(r.className!==c)r.className=c;
    r.style.setProperty('--p',(j.n/j.goal).toFixed(3));});
}
const lvBonus=n=>n===LV.n+1?5*Math.min(6,LV.t|0):0;
/* no skybridge right in front of a gate: a gate that hides behind one moves up or down */
function gateClear(p,q){
  const a=legPts(p,q),B=a[a.length-1],A=a[a.length-2],l=Math.hypot(B.x-A.x,B.z-A.z)||1;
  for(const e of [0,8,-8,16,-16,24,-24,32,40,50]){const y=q.y+e;if(y<24)continue;let ok=true;for(let d=0;d<=Math.min(l,170)&&ok;d+=10)ok=boxDist(B.x-(B.x-A.x)/l*d,y,B.z-(B.z-A.z)/l*d)>12;if(ok){q.y=y;return;}}
}
function lvRoute(){
  const L=S.lv;let p=S.last,len=0;S.nodes=[];
  S.jobs=(L.job||[]).map(j=>({k:j[0],goal:j[1],n:0,done:false,t:JOBS[j[0]].t(j[1])}));
  for(let i=0;i<L.g+2+(L.job?16:0);i++){const q=L.last&&LAST.nodes[i+1]?Object.assign({},LAST.nodes[i+1]):!i&&S.lvN===1?{k:START.k,l:START.l-5,y:105,xFirst:false,ax:1,sg:-1}:genNode(p,i);gateClear(p,q);S.nodes.push(q);if(i<L.g)len+=legLen(legPts(p,q));p=q;}
  S.clean=0;S.parK=L.par||1.08;if(L.eye||L.wire)nightMake();if(L.bolt||L.fall||L.mast)stormMake();if(L.rosa)rosaMake();if(L.hoop||L.bird||L.slot||L.pane||L.form){const was=MO.ready;mornMake();if(!was){for(const o of [MO.birds,MO.shards])o.count=1;const v=[],see=o=>{v.push([o,o.visible]);o.visible=true;};MO.hoops.concat(MO.panes,MO.slots).forEach(o=>[o.m,o.d,o.F,o.G].filter(Boolean).forEach(see));[MO.birds,MO.jet,MO.shards,MO.halo].forEach(see);renderer.compile(scene,camera);v.forEach(([o,b])=>{o.visible=b;});}if(L.form){fleet('people');}}if((L.bots||L.fall)&&!FLEET.bots){fleet('bots').all.forEach(m=>{m.count=1;});renderer.compile(scene,camera);fleetsOff();}
  S.len=len;S.time=L.race?1e3:Math.round(len/(L.v*(L.ev==='over'?1.3:1))*L.k/5)*5+lvBonus(S.lvN)+4*lv('start');
}
/* in flight: the level, a mark for every gate and the time */
const lvEl=$('lvBar'),lvG=$('lvG'),lvTm=$('lvT');
function lvBar(){
  const L=S.lv;document.body.classList.toggle('lvl',!!L);lvEl.hidden=!L;lvEl.classList.toggle('race',!!(L&&L.race));S.lost=false;if(!L)return;
  $('lvName').textContent='Level '+S.lvN;lvG.innerHTML='<i></i>'.repeat(L.g);lvTm.textContent='';lvMarks();lvHud();lvJobs();document.body.classList.toggle('jobs',S.jobs.length>0);
}
function lvMarks(){[...lvG.children].forEach((e,i)=>{e.className=i<S.gates?'d':i===S.gates?'n':'';});}
function lvHud(){
  let s,c='';
  if(S.p2){const m=Math.round(Math.abs(S.p2.gap)/10)*10,a=S.p2.gap<0;s=!m?'Side by side':m+' m '+(a?'ahead':'behind');c=m?a?'good':'low':'';if(S.p2.over||S.lost)s=S.won?'You won':'Pilot 2 won';}
  else{s=lvT(S.time);if(S.time<10)c='low';}
  if(S.jobs.length)lvJobs();
  if(lvTm.textContent!==s)lvTm.textContent=s;if(lvTm.className!==c)lvTm.className=c;
}
function lvTick(dt){
  if(S.won||S.lost||S.introFly||S.p2)return;
  S.time-=dt;
  if(S.time<20&&!RADIO.said.clock){RADIO.said.clock=true;react('clock',true);}
  if(S.time<25)coach('clock','Short of time? Dead centre of a gate, walls close by and gold rings give you seconds.');
  if(S.time<8){const b=Math.ceil(S.time);if(b<S.beep&&b>0)tone(880,.09,.2,'square');S.beep=b;}else S.beep=99;
  if(S.time>0)return;
  S.time=0;tone(200,.8,.3,'sawtooth',60);buzz([60,40,60]);
  /* out of time right before the last gate: the engine is out, and one glide is left */
  if(S.gates===S.lv.g-1&&jobsDone()){S.ot=5;otBeat=0;banner('Engine out','Reach the last gate!');}else lvOver(false,'Time’s up');
}
function lvGate(grade){
  if(S.won||S.lost)return;
  const L=S.lv,G=ringM[0],R=S.p2;
  if(grade===0){lvMiss();return;}
  introEnd();ringBurst(G,grade===3?0xffffff:(S.ev==='gold'?GC:RC));
  let tb=(grade===3?1:0)+lv('chrono'),duel='';
  const beat=S.duel&&!S.duel.done;if(S.duel)duel=beat?'Faster than your copy':'Your copy was faster';
  S.clean++;
  S.ot=0;S.grades.push(grade);S.last=course.shift();S.gates++;S.lastGateFT=S.ft;course.push(nextNode(null,S.gates+1));
  if(!R)S.time+=tb;S.boost=Math.min(1,S.boost+.3+.1*lv('fuel'));S.focus=Math.min(1,S.focus+.15);S.fever=Math.min(1,S.fever+.1*feverK());
  if(grade===3){S.perf++;S.streak++;S.maxStreak=Math.max(S.maxStreak,S.streak);S.punch=1;
    const f=keyRoot()*2*Math.pow(2,motifNow()[S.motif%MOTIF.length]/12);S.motif++;tone(f,.55,.22,'triangle');tone(f*2,.4,.07,'sine',0,.02);buzz([12,30,12]);}
  else{S.streak=0;S.motif=0;const f=keyRoot()*2;tone(f,.18,.3,'triangle');tone(f*1.5,.35,.3,'triangle',0,.09);buzz(22);}
  lvMarks();
  if(grade===3)jobAdd('perfect',1);jobAdd('streak',S.streak,true);jobAdd('clean',S.clean,true);if(S.burnOn)jobAdd('dash',1);if(beat)jobAdd('copy',1);if(S.won)return;
  const left=Math.max(0,L.g-S.gates);
  pop((grade===3?'Perfect':left===1?'One gate left':left?left+' gates left':'')+(tb&&!R?' · +'+tb+' s':''),grade===3?'ring big':'ring');if(duel)pop(duel,beat?'gold':'shave');
  if(!left&&jobsDone()){if(R){R.over=true;R.won=!R.first;}lvOver(!R||R.won,'Pilot 2 wins');return;}
  if(S.gates===L.g){banner('Finish the job',S.jobs.filter(j=>!j.done).map(j=>j.t).join('. '));react('more',true);}
  talkAt();if(L.last)lastGate();
  if(left===1){if(!L.last)react('last',true);}else if(R&&S.gates%3===0)react(R.gap<0?'ahead':'behind');else if(S.gates===Math.ceil(L.g/2)&&!L.half)react('half');else if(grade===3&&S.streak%3===0)react('perfect');
  layoutLeg();
}
/* a missed gate: time turns back and you fly at it again */
function lvMiss(){
  S.clean=0;jobAdd('clean',0,true);
  if(S.ot>0){S.ot=0;lvOver(false,'Time’s up');return;}
  S.crashFT=S.ft;S.streak=0;S.motif=0;tone(180,.35,.25,'sawtooth',90);buzz([30,30,30]);pop('Missed the gate','shave');react('miss');startRewind(3);
}
/* decided: the flight goes on for a moment, then comes the next screen */
function lvOver(won,why){
  if(!S.lv||S.won||S.lost)return;S[won?'won':'lost']=true;S.slowT=1;
  for(const m of [...ringM,ghost,beam,beamX,perfRing,goldR,chev])m.visible=false;chev.userData.on=false;marker.hidden=true;coachClear();
  radioOff();
  if(won){fwQueue=9;S.boost=1;if(!SND.music){fanfare();fanfare(.45);}buzz([30,30,60]);banner('Level '+S.lvN+' done',S.p2?'You beat Pilot 2':lvT(S.time)+' left');}
  else{banner(why,'');tone(440,.5,.25,'triangle',110);}
  const n=S.runId,L=S.lv;if(won&&S.p2&&S.story&&L.end)later(1.2,()=>{if(S.runId===n&&S.won&&S.story)endSay(L.by&&L.by.end||L.who||'Ines',L.end);});
  const go=()=>{if(S.runId!==n||!S.lv)return;if(S.paused)later(.3,go);else lvEnd(won,why);};later(won?S.p2?5.4:2.6:1.8,go);
}
function lvEnd(won,why){
  if(!S.lv||S.mode==='over')return;
  const n=S.lvN,neu=won&&n>LV.n,quit=why==='Run ended';
  track('run_end',{mode:'level',score:0,sector:n-1,gates:S.gates,perf:S.perf,crashes:S.crashes,secs:Math.round(S.flown),reason:won?'Level done':quit?'Run ended':'Out of time'});
  META.runs++;store('cog-meta',META);
  if(neu){LV.n=n;LV.t=0;LV.pend=n<LEVELS.length?1:0;}else if(!won&&!quit&&n===LV.n+1)LV.t=(LV.t|0)+1;
  lvSave();
  const d={n,won,why,gates:S.gates,jobs:S.jobs},go=()=>{
    const L=S.lv||LEVELS[n-1];leaveAir();S.lv=null;S.story=null;lvBar();S.mode='over';S.overAt=performance.now();
    const home=()=>homeShow(quit?'start':won?'won':'lost',d);
    if(won&&L.after&&(L.last||!LV.seen.includes(L.after)))sceneStart(L.after,home);else home();};
  if(!LV.pend||!neu||!lvDraft(n,go))go();
}
/* the upgrade after a level: what each one does here, where only time counts */
const LVP={
 magnet:l=>'Sparks, gold rings and cubes fly to you from '+(14+14*l)+' m away.',
 wide:l=>'All gates catch you '+(20*l)+'% wider.',
 razor:l=>'Flying close to a wall gives you '+(50*l)+'% more time.',
 burner:l=>'Boost lasts '+(35*l)+'% longer and comes back '+(50*l)+'% faster.',
 fever:l=>'Sparks give you top speed '+(40*l)+'% sooner, and it lasts '+(4*l)+' s longer.',
 reflex:PERKS.reflex.d,
 second:l=>'A crash costs '+(4-l)+' s instead of 4, and turns time back further.',
 golden:l=>'More gold rings, and each one gives you '+(4+2*l)+' s.',
 lucky:l=>'More purple cubes, with better things in them.',
 chrono:l=>'Every gate gives you '+l+' s.',
 slip:l=>'Along a wall you win up to '+(.4*l).toFixed(1)+' s every second.',
 lens:l=>'The perfect middle of every gate is '+(2*l)+' m wider.',
 start:l=>'Every level begins with '+(4*l)+' s more on the clock.',
 fuel:l=>'Every gate fills your boost '+(10*l)+'% more.',
 spare:l=>l>1?'Your first '+l+' crashes in a level cost no time.':'Your first crash in a level costs no time.',
 string:l=>'Every 20 sparks in a row give you '+(.5*l).toFixed(1)+' s.'};
let lvPick=null;
function lvDraft(n,then){
  const pool=Object.keys(LVP).filter(id=>PERKS[id].r<=n&&lv(id)<3),ch=[];
  while(ch.length<3&&pool.length){const w=pool.map(id=>META.seen.includes(id)?1:1.7);let r=Math.random()*w.reduce((a,b)=>a+b,0),i=0;for(;i<pool.length-1;i++){r-=w[i];if(r<=0)break;}ch.push(pool.splice(i,1)[0]);}
  if(!ch.length){LV.pend=0;lvSave();return false;}
  lvPick=then;S.draft=true;stickEnd();touchBoost=touchBrake=false;bb.classList.remove('held');kb.classList.remove('held');$('banner').style.opacity=0;
  $('dSub').textContent='Level '+n+' done';if(RADIO.cur)RADIO.cur=null;radioEl.style.opacity=0;
  const L=LEVELS[n-1],e=$('dRadio');e.hidden=!STORY.on||!L.up;if(L.up){saysWho(e,L.who||'Ines');e.lastElementChild.textContent=L.up;if(STORY.on){vStop();const id=VOX.id;later(.5,()=>{if(VOX.id===id&&S.draft)speak(L.who||'Ines',L.up);});}}
  $('dNote').textContent='You keep it for all the levels to come.';dealCards(ch,LVP);return true;
}
function lvPicked(id){vStop();const f=lvPick;lvPick=null;LV.p=Object.assign({},P);LV.pend=0;lvSave();tone(660,.15,.22,'triangle');tone(990,.3,.22,'triangle',0,.1);buzz(20);f();}

/* ---------- the first screen, and the one between two flights ---------- */
/* ten levels at a time, with a way back to the ones before */
function homeTen(g){
  const box=$('hmL'),pg=$('hmPg'),top=Math.min(LEVELS.length,LV.n+1),far=Math.floor((top-1)/10);HM.g=g=Math.max(0,Math.min(far,g));box.textContent='';
  for(let i=g*10+1;i<=g*10+10;i++){const b=document.createElement('button'),open=i<=top;b.type='button';b.textContent=i;b.disabled=!open;b.className=i<=LV.n?'d':i===LV.n+1?'n':'';
    b.setAttribute('aria-label','Level '+i+(i<=LV.n?', done':open?'':', not open yet'));if(open)b.addEventListener('click',()=>homeGo(i));box.appendChild(b);}
  pg.hidden=!far;const [a,t,b]=pg.children;t.textContent='Levels '+(g*10+1)+' to '+(g*10+10);a.disabled=!g;b.disabled=g>=far;
}
[...$('hmPg').querySelectorAll('button')].forEach((b,i)=>b.addEventListener('click',()=>homeTen(HM.g+(i?1:-1))));
const home=$('home'),HM={n:1},FRESH=!META.runs;
function homeShow(kind,d){
  d=d||{};const next=Math.min(LEVELS.length,LV.n+1),all=LV.n>=LEVELS.length;
  HM.n=kind==='lost'?d.n:next;S.mode=kind==='start'?'intro':'over';
  const L=LEVELS[HM.n-1],done=kind==='won'?LEVELS[d.n-1]:null,fin=!!(done&&done.last);
  envGo(fin?ENVS[0]:lvSky(HM.n),true);
  $('hmT').innerHTML=fin?'The end':kind==='won'?'Level '+d.n+' <br>done':kind==='lost'?'':'Canyon <br>of Glass';if(kind==='lost')$('hmT').textContent=d.why||'Time’s up';
  homeTen(Math.floor(((kind==='lost'||kind==='won'?d.n:next)-1)/10));
  let who='',t='',fact='';
  if(kind==='won'){t=done.end&&STORY.on&&!done.race?done.end:'';who=done.by&&done.by.end||done.who||'Ines';}
  else if(kind==='lost'){const D=LEVELS[d.n-1];who=D.who||'Ines';t=!STORY.on?'':D.race?D.lost:pick('lost',who);fact=D.race?'':'You passed '+Math.min(d.gates,D.g)+' of '+D.g+' gates.'+(d.jobs||[]).map(j=>j.done?' Job done.':' '+j.t+': '+Math.floor(j.n)+' of '+j.goal+'.').join('')+(lvBonus(d.n)?' You get '+lvBonus(d.n)+' seconds more now.':'');}
  else t=all?'':L.what+jobText(L).map(j=>' Job: '+j.toLowerCase()+'.').join('');
  $('hmP').textContent=!t?fact:who?who+': “'+t+'”':t;$('hmP').hidden=!t&&!fact;if(t&&who)speak(who,t);else vStop();
  const inv=NET.join&&!NET.nick;
  if(!t)fact='';$('hmNote').hidden=!inv&&!fact&&(!all||kind==='lost');$('hmNote').textContent=fact?fact:inv?'A friend invited you. Open Daily Run to join.':'You have flown all '+LEVELS.length+' levels. You can play every one of them again.';
  $('start').textContent=kind==='lost'?'Try level '+d.n+' again':all?'Play level '+next+' again':FRESH&&!LV.n?'Play':kind==='won'?(L.race?'Next: beat Pilot 2':'Next: level '+next):'Play level '+next;
  intro.hidden=true;home.hidden=false;renderStat();
}
/* ?scene=s10 in the address: the first press of the button shows that scene, to look at it again */
let SHOW=QS.get('scene');
/* the first level of every visit starts with the scene of its ten levels: the opening, or the one after the last race */
const sceneOf=n=>n<=10?'open':'s'+Math.floor((Math.min(n,LEVELS.length)-1)/10)*10;
function homeGo(n){
  if(!['intro','over'].includes(S.mode)||S.draft||performance.now()-S.overAt<500)return;
  if(SCENES[SHOW]){const id=SHOW;SHOW='';ready();return sceneStart(id,()=>homeShow('start'));}
  n=n||HM.n;
  if(LV.pend){P=Object.assign({},LV.p);if(lvDraft(LV.n,()=>{S.mode='intro';S.overAt=0;homeGo(n);}))return;}
  if(!SC.shown){ready();sceneStart(sceneOf(n),()=>startRun({level:n,intro:n===1&&!LV.n}));}
  else begin({level:n});
}
/* the two panels behind the small buttons: the Daily Run, and everything else */
function panel(v){intro.dataset.view=v;home.hidden=true;$('dbf').hidden=true;$('pnT').hidden=false;$('pnT').textContent=v==='daily'?'Daily Run':'More';renderDR();refreshFriends();renderHangar();renderStory();intro.hidden=false;try{intro.querySelector('.box').scrollTop=0;}catch(_){}}
$('start').addEventListener('click',()=>homeGo());
$('hmDaily').addEventListener('click',()=>panel('daily'));
$('hmMore').addEventListener('click',()=>panel('more'));
$('backBtn').addEventListener('click',()=>homeShow('start'));

/* ---------- scenes: a short film between two groups of levels, played by the game itself ----------
   at: [seconds, what happens]. cam: where everything is at that moment. cuts: [seconds, how long the picture is dark around it]. */
const SC={on:null,id:'',t:0,i:0,then:null,pow:1},capEl=$('cap');
/* a fleet: up to 240 jets of one kind, drawn as one. The people's jets are bright and draw coloured smoke; the robots are
   dark, each with its red light. It is only built when a scene needs it. */
const FLEET={},fM=new THREE.Matrix4(),fP=new V3(),fQ=new THREE.Quaternion(),fS=new V3(),fE=new THREE.Euler(),FNOSE=new V3(0,0,-1);
function fleet(kind){
  if(FLEET[kind])return FLEET[kind];
  const bot=kind==='bots',NF=bot?240:40,bake=L=>{const v=[],n=[];for(const [o,m] of L){const g=(o.geometry.index?o.geometry.toNonIndexed():o.geometry.clone()).applyMatrix4(m);v.push(...g.attributes.position.array);n.push(...g.attributes.normal.array);}
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));return g;};
  const own=o=>{o.updateMatrix();return [o,o.matrix];},body=pilot2.children.filter(o=>o.isMesh),fire=new THREE.Matrix4().makeScale(1.15,1.15,2.4).setPosition(0,0,6.6),burnL=pilot2Burn.children.map(o=>{o.updateMatrix();return [o,new THREE.Matrix4().multiplyMatrices(fire,o.matrix)];});
  const std=(c,m,r)=>new THREE.MeshStandardMaterial({color:c,metalness:m,roughness:r,side:THREE.DoubleSide}),F={n:0,w:1,all:[],mt:null,tr:null,eye:null};
  const put=(g,mat)=>{const m=new THREE.InstancedMesh(g,mat,NF);if(F.mt)m.instanceMatrix=F.mt;else F.mt=m.instanceMatrix;m.frustumCulled=false;m.count=0;scene.add(m);F.all.push(m);return m;};
  F.skin=put(bake([own(body[0])]),bot?std(0x2b2f39,.6,.4):std(0xffffff,.15,.4));
  put(bake([own(body[1])]),bot?std(0x0d0f14,.5,.4):std(0x39424f,.2,.5));put(bake([own(body[2])]),std(0x11151d,.45,.35));put(bake([own(body[3])]),bot?std(0x0a0b0f,.6,.25):std(0x2a5f86,.6,.12));
  put(bake(burnL.slice(0,1).concat(burnL.slice(2,3))),new THREE.MeshBasicMaterial({color:bot?0xff4a1c:0xff7a24,transparent:true,opacity:.6,blending:THREE.AdditiveBlending,depthWrite:false,side:THREE.DoubleSide}));
  put(bake(burnL.slice(1,2).concat(burnL.slice(3,4))),new THREE.MeshBasicMaterial({color:0xffe2ad}));
  if(bot){const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(NF*3),3));
    F.eye=new THREE.Points(g,new THREE.PointsMaterial({map:dotTex,color:0xff2a1c,size:9,sizeAttenuation:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));F.eye.frustumCulled=false;F.eye.visible=false;scene.add(F.eye);}
  else{/* smoke: two crossed strips behind each jet, as long as it is told, wider and thinner towards the end */
    const v=[];for(let k=0;k<10;k++)for(const [a,b] of [[1,0],[0,1]]){const p=(q,x)=>{const w=.8+5.2*Math.sqrt(q);return [a*x*w,b*x*w,q];},z0=k/10,z1=(k+1)/10,A0=p(z0,-1),B0=p(z0,1),A1=p(z1,-1),B1=p(z1,1);v.push(...A0,...B0,...A1,...B0,...B1,...A1);}
    const g=new THREE.BufferGeometry(),sd=[];g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));for(let k=0;k<v.length/18;k++)sd.push(-1,1,-1,1,1,-1);g.setAttribute('sd',new THREE.Float32BufferAttribute(sd,1));
    F.tr=new THREE.InstancedMesh(g,new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,uniforms:{o:{value:.7}},
      vertexShader:'attribute float sd;varying float u,w;varying vec3 c;void main(){u=position.z;w=sd;c=instanceColor;gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(position,1.);}',
      fragmentShader:'uniform float o;varying float u,w;varying vec3 c;void main(){gl_FragColor=vec4(c,o*pow(1.-u,1.4)*smoothstep(0.,.02,u)*(1.-w*w));}'}),NF);
    F.skin.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(NF*3),3);const pal=[[1,1,1],[1,.5,.16],[1,1,1],[.2,.78,.72]].map(c=>new THREE.Color(...c));for(let k=0;k<NF;k++){F.tr.setColorAt(k,pal[k%4]);F.skin.setColorAt(k,pal[k%4].clone().lerp(new THREE.Color(1,1,1),.55));}
    F.tr.frustumCulled=false;F.tr.count=0;F.tr.renderOrder=3;scene.add(F.tr);}
  F.fire=F.all.slice(4,6);return FLEET[kind]=F;
}
/* n jets, each placed by at(i, position, turn), which gives the length of its smoke, or a size below 0 to leave it out; eye(i): is its red light on */
function fleetAt(kind,n,at,eye){
  const F=fleet(kind);F.n=n;F.w=kind==='people'&&n===1?2.4:1;F.all.forEach(m=>{m.count=n;});
  for(let i=0;i<n;i++){fQ.set(0,0,0,1);const l=at(i,fP,fQ)||0,k=l<0?0:1;fS.setScalar(k);fM.compose(fP,fQ,fS);fM.toArray(F.mt.array,i*16);const lit=k&&(!eye||eye(i));
    if(F.eye){tmp.set(0,1.5,-3.4).applyQuaternion(fQ).add(fP);F.eye.geometry.attributes.position.setXYZ(i,lit?tmp.x:0,lit?tmp.y:-9999,lit?tmp.z:0);}
    else{tmp.set(0,0,7).applyQuaternion(fQ).add(fP);fM.compose(tmp,fQ,fS.set(k*F.w,k*F.w,Math.max(.01,l)));F.tr.setMatrixAt(i,fM);}}
  F.mt.needsUpdate=true;if(F.eye){F.eye.visible=n>0;F.eye.geometry.setDrawRange(0,n);F.eye.geometry.attributes.position.needsUpdate=true;}else{F.tr.count=n;F.tr.instanceMatrix.needsUpdate=true;}
}
function fleetsOff(){for(const k in FLEET)fleetAt(k,0);}
/* a light in the lens: a glow with a long thin streak through it */
const lens=[0,1].map(i=>{const e=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:i?0xffb27a:0xffd9b0,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,depthTest:false}));e.visible=false;e.renderOrder=8;scene.add(e);return e;});
function flare(x,y,z,k,o,hot){lens.forEach((e,i)=>{e.material.color.setHex(hot?i?0xff7a2a:0xffa04a:i?0xffb27a:0xffd9b0);e.visible=o>.01;e.position.set(x,y,z);e.scale.set(i?k*7:k,i?k*.13:k,1);e.material.opacity=Math.min(1,o)*(i?.8:.75);});}
/* the sun in the lens */
function sunFlare(o){const c=camera.position,d=envC.sun,l=Math.hypot(d[0],d[1],d[2]);flare(c.x+d[0]/l*3000,c.y+d[1]/l*3000,c.z+d[2]/l*3000,900,o);}
/* searchlights on the roofs */
const beams=[];
function beamsOn(n,t,w){
  if(n&&!beams.length){const g=new THREE.ConeGeometry(34,1,18,1,true);g.rotateX(Math.PI);g.translate(0,.5,0);
    const mat=new THREE.ShaderMaterial({transparent:true,depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending,uniforms:{},vertexShader:'varying float u;varying vec3 n,e;void main(){u=position.y;vec4 p=modelViewMatrix*vec4(position,1.);n=normalize(normalMatrix*normal);e=normalize(-p.xyz);gl_Position=projectionMatrix*p;}',
      fragmentShader:'varying float u;varying vec3 n,e;void main(){float a=abs(dot(normalize(n),normalize(e)));gl_FragColor=vec4(vec3(.75,.85,1.)*.34*pow(1.-u,1.6)*a*a,1.);}'});
    [[-820,-120],[-560,120],[-420,-900],[40,60],[210,-520],[430,-160],[-1040,-620],[620,-820],[-1500,-1080],[-1150,-560]].forEach(([x,z],i)=>{const m=new THREE.Mesh(g,mat);m.position.set(x,30,z);m.scale.set(1,1150,1);m.frustumCulled=false;m.renderOrder=3;m.userData.p=m.position.clone();scene.add(m);beams.push(m);});}
  beams.forEach((m,i)=>{m.visible=i<n;if(i<n){m.position.copy(m.userData.p);m.scale.set(w||1,1150,w||1);}m.rotation.set(.42*Math.sin(t*.55+i*1.7),0,.46*Math.cos(t*.43+i*2.3));});
}
/* the words of the storyteller, big, one sentence at a time; | is where a long one may break */
function cap(t,low){capEl.classList.remove('on');if(!t)return;capEl.classList.toggle('low',low===1);capEl.classList.toggle('title',low===2);capEl.classList.toggle('sub',low===3);capEl.classList.toggle('main',low===4);capEl.innerHTML='';const p=document.createElement('p');t.split('|').forEach((x,i)=>{if(i)p.append(' ',document.createElement('wbr'));const q=document.createElement('span');q.textContent=x;p.appendChild(q);});capEl.appendChild(p);void capEl.offsetWidth;capEl.classList.add('on');}
function tell(k,t,low){speak('Story',TELL[k]);cap(t,low);}
function jetAt(x,y,z,p,h,r,fire){plane.position.set(x,y,z);plane.rotation.set(p,h,-r,'YXZ');pos.copy(plane.position);S.heading=h;fwd.set(0,0,-1).applyQuaternion(plane.quaternion);burn.visible=fire>0;burn.scale.set(.9,.9,Math.max(.01,fire));}
function bigSign(on,n){eTowers.visible=eBoards[0].visible=on;if(on){eBoards[0].scale.set(2.75,2.75,1);eBoards[0].position.set(-1278,172,-886);if(n!==undefined)eCount(n);}}
/* ---------- the opening is a film of its own: night, smoke, fire and rain ----------
   Its pictures go through a second pass: light that spreads, film grain, warm lights in cold shadows, and one shot that melts
   into the next. The things it needs are only built when it starts.
   split: the background is drawn first and goes out of focus by bok, then what is near is drawn over it, sharp (layer 1).
   rp, rk: shafts of light from that point, as strong as that; whatever stands in front of the light cuts them.
   crt: the picture machine; blk: how large its points are */
const POST={on:false,a:null,b:null,q:[],w:0,h:0,hold:0,hd:1,amt:1,warm:0,glow:1,split:false,bok:0,rp:new V3(),rk:0,crt:0,blk:1,sc:null,cam:new THREE.OrthographicCamera(-1,1,1,-1,0,1)};
function postMake(w,h){
  if(POST.a)[POST.a,POST.b,...POST.q].forEach(t=>t.dispose());
  const o={minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat,encoding:THREE.sRGBEncoding,stencilBuffer:false};
  const big=()=>{const t=GL2&&THREE.WebGLMultisampleRenderTarget?new THREE.WebGLMultisampleRenderTarget(w,h,o):new THREE.WebGLRenderTarget(w,h,o);return t;};
  POST.a=big();POST.b=big();POST.w=w;POST.h=h;
  const small=k=>new THREE.WebGLRenderTarget(Math.max(2,w/k|0),Math.max(2,h/k|0),Object.assign({},o,{depthBuffer:false}));POST.q=[small(4),small(4),small(10),small(10),small(2),small(2),small(4)];
  if(POST.sc)return;
  POST.sc=new THREE.Scene();const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const mk=(u,f,o)=>new THREE.ShaderMaterial({uniforms:u,depthTest:false,depthWrite:false,...o,vertexShader:'varying vec2 v;void main(){v=position.xy*.5+.5;gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:'precision highp float;varying vec2 v;'+f});
  POST.bright=mk({t:{value:null},px:{value:new THREE.Vector2()}},`uniform sampler2D t;uniform vec2 px;
void main(){vec3 c=vec3(0.);for(int i=0;i<4;i++){vec3 s=texture2D(t,v+px*vec2(i<2?-1.:1.,mod(float(i),2.)*2.-1.)).rgb;float l=max(s.r,max(s.g,s.b));c+=s*smoothstep(.6,1.,l)*.9;}gl_FragColor=vec4(c*.25,1.);}`);
  POST.blur=mk({t:{value:null},d:{value:new THREE.Vector2()}},`uniform sampler2D t;uniform vec2 d;
void main(){vec3 c=texture2D(t,v).rgb*.16;for(int i=1;i<8;i++){float f=float(i),w=.130*exp(-f*f*.055);c+=(texture2D(t,v+d*f).rgb+texture2D(t,v-d*f).rgb)*w;}gl_FragColor=vec4(c,1.);}`);
  /* out of focus: every bright point becomes a disc */
  POST.half=mk({t:{value:null},px:{value:new THREE.Vector2()}},`uniform sampler2D t;uniform vec2 px;void main(){gl_FragColor=vec4((texture2D(t,v+px).rgb+texture2D(t,v-px).rgb+texture2D(t,v+px*vec2(1.,-1.)).rgb+texture2D(t,v-px*vec2(1.,-1.)).rgb)*.25,1.);}`);
  POST.disc=mk({t:{value:null},rad:{value:new THREE.Vector2()}},`uniform sampler2D t;uniform vec2 rad;
void main(){vec3 c=vec3(0.);float w=0.;for(int i=0;i<48;i++){float f=float(i),a=f*2.39996,r=sqrt((f+.5)/48.);vec3 s=texture2D(t,v+vec2(cos(a),sin(a))*r*rad).rgb;float l=max(s.r,max(s.g,s.b)),k=1.+l*l*l*14.;k*=.8+.35*r;c+=s*k;w+=k;}gl_FragColor=vec4(c/w,1.);}`);
  POST.lay=mk({t:{value:null},k:{value:1}},'uniform sampler2D t;uniform float k;void main(){gl_FragColor=vec4(texture2D(t,v).rgb,k);}',{transparent:true});
  POST.ray=mk({t:{value:null},at:{value:new THREE.Vector2()}},`uniform sampler2D t;uniform vec2 at;
void main(){vec2 d=(at-v)/34.*.94;float j=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);vec2 p=v+d*j;vec3 c=vec3(0.);float w=1.;for(int i=0;i<34;i++){vec3 s=texture2D(t,p).rgb;float l=max(s.r,max(s.g,s.b));c+=s*smoothstep(.42,.95,l)*w;w*=.968;p+=d;}gl_FragColor=vec4(c/20.,1.);}`);
  POST.last=mk({t:{value:null},ry:{value:null},rk:{value:0},crt:{value:0},blk:{value:1},hud:{value:null},rs:{value:new THREE.Vector2()},o:{value:null},b1:{value:null},b2:{value:null},hold:{value:0},time:{value:0},amt:{value:1},glow:{value:1},warm:{value:0}},`uniform sampler2D t,o,b1,b2,ry,hud;uniform float hold,time,amt,glow,warm,rk,crt,blk;uniform vec2 rs;
float h(vec2 p){p=fract(p*vec2(.1031,.1030));p+=dot(p,p.yx+33.33);return fract((p.x+p.y)*p.x);}
void main(){vec2 c=v-.5;float r=dot(c*vec2(1.,.8),c*vec2(1.,.8));vec2 k=c*r*.006;
  vec2 e=v;if(crt>0.){e=c*(1.+dot(c,c)*.10)+.5;if(blk>1.)e=(floor(e*rs/blk)+.5)*blk/rs;}
  vec3 x=vec3(texture2D(t,e+k).r,texture2D(t,e).g,texture2D(t,e-k).b);if(hold>0.)x=mix(x,texture2D(o,v).rgb,hold);
  vec3 g1=texture2D(b1,v).rgb,g2=texture2D(b2,v).rgb;x+=(g1*vec3(.42,.36,.34)+g2*vec3(.62,.44,.33))*(1.-.55*x)*glow;if(rk>0.)x+=texture2D(ry,v).rgb*rk*(1.-.5*x);
  float l=dot(x,vec3(.3,.59,.11));x=mix(vec3(l),x,.92);x+=mix(vec3(-.006,.010,.020),vec3(.028,.006,-.022),smoothstep(.05,.7,l)*(.5+.5*warm)+.25*warm);
  x=x*(1.-r*1.15)+.012;float f=floor(time*24.);
  if(crt>0.){vec2 z=c*(1.+dot(c,c)*.10);float L=dot(x,vec3(.3,.59,.11)),as=rs.x/rs.y;vec3 m=pow(smoothstep(.015,.66,L),.86)*1.10*vec3(.46,.93,1.)+vec3(.004,.022,.028);m*=.84+.16*sin(gl_FragCoord.y*2.2);
   vec2 g=abs(fract(z*vec2(12.,12./as))-.5);m+=vec3(.16,.50,.55)*.20*step(.5-14./rs.x,max(g.x,g.y));float sc=fract(time*.42)-.5;m+=vec3(.2,.6,.66)*.22*smoothstep(.05,0.,sc-z.y)*step(z.y,sc);
   vec2 hz=as<1.?z:z*vec2(max(1.,as/1.7778),max(1.,1.7778/as));vec4 hd=texture2D(hud,hz+.5);m+=hd.rgb*hd.a*step(abs(hz.x),.5)*step(abs(hz.y),.5)*.95;m*=.94+.06*sin(time*61.);x=mix(x,m,crt);}
  float n=h(floor(gl_FragCoord.xy*.75)+f*17.)+h(floor(gl_FragCoord.xy*.75)+f*17.+91.)-1.;x+=n*.045*(1.-.55*l);
  gl_FragColor=vec4(mix(texture2D(t,v).rgb,x,amt),1.);}`);
  POST.tri=new THREE.Mesh(g,POST.last);POST.tri.frustumCulled=false;POST.sc.add(POST.tri);
}
function postEnd(){POST.on=false;if(POST.a){[POST.a,POST.b,...POST.q].forEach(t=>t.dispose());POST.a=POST.b=null;POST.w=0;}}
function postDraw(){
  const w=canvas.width,h=canvas.height;if(POST.w!==w||POST.h!==h)postMake(w,h);
  const run=(m,to)=>{POST.tri.material=m;renderer.setRenderTarget(to);renderer.render(POST.sc,POST.cam);},{a,b,q,bright,blur,last}=POST;
  if(POST.split&&POST.bok>2e-4){
    camera.layers.mask=1;renderer.setRenderTarget(a);renderer.render(scene,camera);const {half,disc,lay}=POST;
    half.uniforms.t.value=a.texture;half.uniforms.px.value.set(.5/w,.5/h);run(half,q[4]);disc.uniforms.t.value=q[4].texture;disc.uniforms.rad.value.set(POST.bok*h/w,POST.bok);run(disc,q[5]);
    renderer.autoClear=false;lay.uniforms.t.value=q[5].texture;lay.uniforms.k.value=Math.min(1,POST.bok/.004);run(lay,a);renderer.clearDepth();camera.layers.mask=2;renderer.render(scene,camera);renderer.autoClear=true;camera.layers.mask=3;}
  else{camera.layers.mask=3;renderer.setRenderTarget(a);renderer.render(scene,camera);}
  bright.uniforms.t.value=a.texture;bright.uniforms.px.value.set(1.2/w,1.2/h);run(bright,q[0]);
  const bl=(f,to,x,y)=>{blur.uniforms.t.value=f.texture;blur.uniforms.d.value.set(x,y);run(blur,to);};
  bl(q[0],q[1],1.1/q[0].width,0);bl(q[1],q[0],0,1.1/q[0].height);bl(q[0],q[3],3.4/q[2].width,0);bl(q[3],q[2],0,1/q[2].height);
  const u=last.uniforms;let rk=POST.rk;if(rk>0){const p=tmp.copy(POST.rp).project(camera);if(p.z>1)rk=0;else{POST.ray.uniforms.t.value=a.texture;POST.ray.uniforms.at.value.set(p.x*.5+.5,p.y*.5+.5);run(POST.ray,q[6]);bl(q[6],q[1],.5/q[0].width,0);bl(q[1],q[6],0,.5/q[0].height);}}
  u.ry.value=q[6].texture;u.rk.value=rk;u.crt.value=POST.crt;u.blk.value=POST.blk;u.rs.value.set(w,h);u.hud.value=NO.hud||null;u.t.value=a.texture;u.o.value=b.texture;u.b1.value=q[0].texture;u.b2.value=q[2].texture;u.hold.value=POST.hold*POST.hold*(3-2*POST.hold);u.amt.value=POST.amt;u.glow.value=POST.glow;u.time.value=SC.t;u.warm.value=POST.warm;run(last,null);
}
/* one shot melts into the next: the last picture is kept, and fades in so many seconds */
function melt(s){if(!POST.a)return;const a=POST.a;POST.a=POST.b;POST.b=a;POST.hold=1;POST.hd=s;}

const NO={ready:false,t:{value:0}};
/* a cloud texture that repeats, for everything that is smoke, fire or fog: two patterns and fine noise */
function cloudTex(){
  const n=256,d=new Uint8Array(n*n*4),r=mulberry(77),sum=new Float32Array(n*n);
  for(let c=0;c<3;c++){sum.fill(0);let a=.5;
    for(let p=c===2?16:4;p<=128;p*=2){const g=Float32Array.from({length:p*p},()=>r()),s=n/p;
      for(let y=0;y<n;y++){const v=y/s,j=v|0,fy=v-j,ty=fy*fy*(3-2*fy),j1=(j+1)%p;for(let x=0;x<n;x++){const u=x/s,i=u|0,fx=u-i,tx=fx*fx*(3-2*fx),i1=(i+1)%p;
        sum[y*n+x]+=a*((g[j*p+i]*(1-tx)+g[j*p+i1]*tx)*(1-ty)+(g[j1*p+i]*(1-tx)+g[j1*p+i1]*tx)*ty);}}a*=.52;}
    for(let i=0;i<n*n;i++)d[i*4+c]=Math.max(0,Math.min(255,(sum[i]-.5)*1.75*255+128));}
  for(let i=0;i<n*n;i++)d[i*4+3]=255;
  const t=new THREE.DataTexture(d,n,n,THREE.RGBAFormat);t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipmapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t;
}
/* halden's tower, the chimneys that burn, the lights in the air, the airship, the street, the hangar and the sea of clouds */
const CHIM=[[-640,4040,150,190,[6.4,18.6]],[330,3650,190,210,[8.9,20.3]],[-1500,3300,170,200,[3.6,15.1]],[1050,3050,210,220,[11.2]],[-420,2750,180,190,[10.6,16.9]],[120,2500,170,180,[7.6,14.2]],[-2300,2500,230,240,[9.7]],[1900,2300,220,230,[5.6,17.7]],[-1050,2050,200,200,[12.4,19.4]],[700,1900,190,200,[13.3]],[-2900,1500,240,240,[7,15.9]],[2700,1300,240,240,[10,18.1]]];
const HX=-200,HZ=-3300,HY=6000,HL=1500;   // HL: where the sets are that are seen from very near
function noirMake(){
  if(NO.ready)return;NO.ready=true;NO.blackGlass=new THREE.MeshStandardMaterial({color:0x06080b,metalness:.85,roughness:.10,side:THREE.DoubleSide});hemiL.layers.enable(1);sunL.layers.enable(1);const T=NO.tex=cloudTex(),grp=NO.g={},group=k=>{const g=grp[k]=new THREE.Group();g.visible=false;scene.add(g);return g;};
  const add=(k,m)=>{m.frustumCulled=false;grp[k].add(m);return m;},quad=new THREE.PlaneGeometry(1,1),ut={nT:{value:T},t:NO.t};
  const shader=(u,vs,fs,o)=>new THREE.ShaderMaterial(Object.assign({uniforms:mkU(Object.assign({},ut,u)),vertexShader:COMMON+vs,fragmentShader:COMMON+'uniform sampler2D nT;uniform float t;'+fs,transparent:true,depthWrite:false,side:THREE.DoubleSide},o));
  /* a dull surface in the smoke: it takes the light of the sky at its edges and the light of the street from below */
  const dull=(r,g,b,inst,rim)=>shader({base:{value:new V3(r,g,b)},rm:{value:rim||new V3()}},`varying vec3 n,w;void main(){vec4 p=${inst?'instanceMatrix*':''}vec4(position,1.);w=(modelMatrix*p).xyz;n=mat3(modelMatrix)*${inst?'mat3(instanceMatrix)*':''}normal;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
   `uniform vec3 base,rm;varying vec3 n,w;void main(){vec3 N=normalize(n),V=normalize(w-camPos);if(dot(N,V)>0.)N=-N;float d=length(w-camPos);vec3 c=base*(ambCol*1.5+sunCol*max(dot(N,sunDir),0.)+vec3(1.,.5,.2)*max(-N.y,0.)*.3*lamp);
    c+=skyHor*pow(1.-abs(dot(N,V)),3.)*.35+flash*.2*max(N.y,0.);{float e=1.-abs(dot(N,V));c+=rm*(e*e*e*e*.55+e*e*.018)*(.55+.45*N.y);}gl_FragColor=vec4(finish(c,V,d),1.);}`,{transparent:false,depthWrite:true});
  /* people, out of simple pieces: each piece is [shape, x, y, z, and how it is stretched]. they stand on y 0 and look towards -z */
  const turned=(pts,sz,y)=>[new THREE.LatheGeometry(pts.map(([a,b])=>new THREE.Vector2(a,b)),16),0,y||0,0,1,1,sz],
   round={n:8},limb=(a,b,r0,r1)=>{const d=new V3(b[0]-a[0],b[1]-a[1],b[2]-a[2]),l=d.length(),g=new THREE.CylinderGeometry(r1,r0,l+.02,round.n);g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(new V3(0,1,0),d.normalize())));return [g,(a[0]+b[0])/2,(a[1]+b[1])/2,(a[2]+b[2])/2];},
   reach=(...p)=>[limb(p[0],p[1],.064,.053),[new THREE.SphereGeometry(.053,round.n-1,6),...p[1]],limb(p[1],p[2],.053,.042),[new THREE.SphereGeometry(.040,7,6),p[2][0],p[2][1]+(p[2][1]>p[1][1]?.05:-.05),p[2][2],.8,1.5,.6]],
   head=y=>[new THREE.SphereGeometry(.102,14,11),0,y,0,.84,1.18,1.0],shoulders=[-1,1].map(q=>[new THREE.SphereGeometry(.092,10,8),q*.158,1.368,0,1.05,.86,.92]),
   coat=w=>turned([[.001,.44],[w,.44],[w-.010,.62],[.186,.82],[.166,.99],[.162,1.04],[.174,1.15],[.198,1.27],[.206,1.35],[.188,1.42],[.130,1.462],[.070,1.50],[.056,1.60]],.62),
   collar=turned([[.150,1.415],[.128,1.47],[.108,1.53],[.101,1.585],[.092,1.58]],.86),leg=x=>limb([x,.0,0],[x*.95,.56,0],.056,.088);
  /* an umbrella with eight ribs: the light behind it comes through a little, and runs along its wet edge */
  const brolly=(R,h,lt)=>({g:new THREE.LatheGeometry([[.001,1],[.30,.95],[.58,.74],[.82,.40],[1,0]].map(([a,b])=>new THREE.Vector2(a*R,b*h)),8),m:shader({lt:{value:lt},R:{value:R}},'varying vec3 p,w;void main(){p=position;w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
    `uniform vec3 lt;uniform float R;varying vec3 p,w;void main(){float a=abs(fract(atan(p.x,p.z)/6.2832*8.+.5)-.5),q=length(p.xz)/R,e=length(p.xz)*cos((.5-a)*.7854)/(R*.9239),n=texture2D(nT,w.xz*.35).r;vec3 V=normalize(w-camPos);
     vec3 c=vec3(.0045,.005,.0065)+lt*(.010+.050*q*q)*(.5+n)*smoothstep(.0,.05,a*q);c+=lt*.42*smoothstep(.972,1.,e)*(.35+.65*n);gl_FragColor=vec4(finish(c,V,length(w-camPos)),1.);}`,{transparent:false,depthWrite:true})});
  const M4=new THREE.Matrix4();
  /* chimneys and their fire */
  group('hades');{const n=CHIM.length,c=new THREE.InstancedMesh(new THREE.CylinderGeometry(4,7,1,10),dull(.05,.05,.055,true),n*2);
    CHIM.forEach(([x,z,h],i)=>{M4.makeScale(1,h,1);M4.setPosition(x,h/2,z);c.setMatrixAt(i,M4);M4.makeScale(1.5,5,1.5);M4.setPosition(x,h-4,z);c.setMatrixAt(n+i,M4);});add('hades',c);
    const g=new THREE.InstancedBufferGeometry();g.setIndex(quad.index);g.setAttribute('position',quad.attributes.position);g.instanceCount=n;
    g.setAttribute('at',new THREE.InstancedBufferAttribute(new Float32Array(CHIM.flatMap(([x,z,h,s])=>[x,h,z,s])),4));NO.age=new THREE.InstancedBufferAttribute(new Float32Array(n),1);g.setAttribute('age',NO.age);
    NO.fire=add('hades',new THREE.Mesh(g,shader({},`attribute vec4 at;attribute float age;varying vec2 p;varying float a,s,d;
void main(){p=vec2(position.x*3.2,(position.y+.32)*3.2);a=age;s=at.x*.013;vec3 r=normalize(vec3(camPos.z-at.z,0.,at.x-camPos.x));vec3 w=at.xyz+r*p.x*at.w*.5+vec3(0.,p.y*at.w*.5,0.);d=length(w-camPos);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
    `varying vec2 p;varying float a,s,d;void main(){float k=clamp(a/3.4,0.,1.),up=1.-pow(1.-k,2.2);
     vec2 q=p+(texture2D(nT,p*.21+vec2(s,-t*.16)).rg-.5)*(.5+.5*k);float n=texture2D(nT,p*.45+vec2(s*3.,-t*.38+k)).r;
     vec2 c=vec2(.12*sin(s),.22+1.35*up);float r=.16+.42*up,ball=smoothstep(r,r*.25,length((q-c)*vec2(1.,.85))+(n-.5)*.5*r);
     float wd=.05+.13*smoothstep(0.,1.4,p.y),stem=smoothstep(wd,wd*.2,abs(q.x-c.x*p.y))*smoothstep(-.02,.05,p.y)*smoothstep(c.y+.1,c.y-.5,p.y)*(1.-smoothstep(.35,.8,k));
     float live=step(a,3.4)*pow(1.-k,1.15),h=max(ball*(.6+.7*n),stem*(.42+.4*n))*live;
     float pil=smoothstep(.07,.0,length((q-vec2(0.,.07))*vec2(1.4,.6)))*.8;h=max(h,pil);
     vec3 c0=mix(vec3(.55,.05,.0),vec3(1.,.34,.05),smoothstep(.1,.5,h));c0=mix(c0,vec3(1.,.86,.52),smoothstep(.45,.95,h))*smoothstep(0.,.25,h)*1.5;
     float e=length(p-vec2(0.,.3+c.y*.4*step(a,3.4)));c0+=vec3(1.,.42,.12)*(live*.55+.05)*exp(-e*e*2.6)*.6*smoothstep(1.6,.9,abs(p.x))*smoothstep(-1.05,-.5,p.y);
     gl_FragColor=vec4(c0*exp(-d*fogK*.55),1.);}`,{blending:THREE.AdditiveBlending})));NO.fire.renderOrder=4;}
  /* banks of smoke, one behind the other */
  {const m=shader({k:{value:.86}},`varying vec2 p;varying vec3 w;void main(){p=uv;w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
    `uniform float k;varying vec2 p;varying vec3 w;void main(){float n=texture2D(nT,vec2(w.x*.00022+w.z*.0007+t*.0022,p.y*.55+w.z*.0003)).r*.65+texture2D(nT,vec2(w.x*.0007-t*.003,p.y*1.6)).g*.35;
     float a=smoothstep(.34,.86,n)*smoothstep(0.,.18,p.y)*smoothstep(1.,.35,p.y)*k*smoothstep(150.,700.,length(w-camPos));vec3 V=normalize(w-camPos);gl_FragColor=vec4(grade(pow(aces(skyBase(vec3(V.x,.05,V.z))*1.06),vec3(1./2.2))),a);}`);NO.bank=m;
   [-1500,-300,900,1900,2900,3600].forEach((z,i)=>{const q=add('hades',new THREE.Mesh(quad,m));q.scale.set(14000,420+60*(i%3),1);q.position.set(-200,170+20*(i%2),z);q.renderOrder=5;});}
  /* lights in the air: white when they come, red when they go. a lane: from, to, how many, metres a second */
  group('lanes');{const P=[],D=[],r=mulberry(5),lane=(a,b,n,v,w)=>{const d=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],l=Math.hypot(...d);for(let i=0;i<n;i++){const o=r();for(const q of [-2.6,2.6]){const s=(r()-.5)*(w||20);const e=Math.abs(d[2])>Math.abs(d[0]);P.push(a[0]+(e?q+s*0:0),a[1]+(i%3-1)*7,a[2]+(e?0:q));D.push(d[0]/l,d[1]/l,d[2]/l,o,v,l);}}};
    lane([-232,205,4900],[-232,225,-3200],46,62);lane([-168,235,-3200],[-168,215,4900],46,58);lane([-900,300,4700],[-560,260,-2600],20,75);lane([420,250,-2600],[760,330,4700],22,70);
    lane([-5200,285,2300],[5200,265,2300],36,80);lane([5200,315,1000],[-5200,330,1000],36,76);lane([-5200,360,-1500],[5200,380,-1500],28,70);lane([-2600,150,4200],[2400,700,-2500],16,85);lane([1500,120,3900],[-3200,820,-900],14,80);
    for(const x of [-86,-62,62,86])lane([HX+x,30,HZ+128],[HX+x,930,HZ+128],5,x>0?26:20);
    const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(P,3));const a=[[],[]];for(let i=0;i<D.length;i+=6){a[0].push(D[i],D[i+1],D[i+2]);a[1].push(D[i+3],D[i+4],D[i+5]);}
    g.setAttribute('dir',new THREE.Float32BufferAttribute(a[0],3));g.setAttribute('go',new THREE.Float32BufferAttribute(a[1],3));
    const m=add('lanes',new THREE.Points(g,shader({px:{value:1}},`uniform float px,t;attribute vec3 dir,go;varying vec3 c;void main(){float s=mod(go.x*go.z+t*go.y,go.z);vec3 w=position+dir*s;float d=length(w-camPos);float to=step(0.,dot(dir,camPos-w));
     c=mix(vec3(1.,.10,.04),vec3(1.,.90,.70),to)*1.5*exp(-d*fogK*.42)*smoothstep(0.,120.,s)*smoothstep(0.,120.,go.z-s);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);gl_PointSize=px*clamp(3900./d,2.6,17.);}`,
     `varying vec3 c;void main(){float r=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(c*(smoothstep(1.,.0,r)*.55+smoothstep(.5,.2,r)),1.);}`,{blending:THREE.AdditiveBlending})));m.renderOrder=4;NO.lane=m.material;}
  /* halden's tower: two black slabs, and the red light between them */
  group('tower');{const B=[[-72,0,108,1040,170,296],[72,0,108,1040,170,296],[-158,-10,66,760,210,296],[158,-10,66,760,210,296],[-226,-20,70,430,250,296],[226,-20,70,430,250,296],[0,-30,620,110,330,296]],g=new THREE.BoxGeometry(1,1,1),e=new THREE.InstancedMesh(g,shader({},`attribute vec3 iScale;varying vec3 n,w,q,z;void main(){vec4 p=instanceMatrix*vec4(position,1.);w=(modelMatrix*p).xyz;n=normal;z=iScale;q=position*iScale;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
     `varying vec3 n,w,q,z;void main(){vec3 V=normalize(w-camPos),N=normalize(n);float d=length(w-camPos);vec2 u=abs(N.x)>.5?vec2(q.z+300.,q.y+z.y*.5):vec2(q.x+300.,q.y+z.y*.5);float hw=abs(N.x)>.5?z.z:z.x;
      vec3 c=vec3(.0045,.0042,.0048)+skyHor*pow(1.-abs(dot(N,V)),4.)*.22;
      if(abs(N.y)<.5){float rib=abs(fract(u.x/18.)-.5)*18.;c*=.6+.8*smoothstep(1.5,4.,rib);vec2 id=floor(u/vec2(9.,13.)),g=(fract(u/vec2(9.,13.))-.5)*vec2(9.,13.);
       float on=step(.90,hash(id+floor(hw)))+.8*step(.72,hash(vec2(id.y,3.+floor(hw))))*step(.45,hash(id+7.));c+=min(on,1.)*smoothstep(3.6,1.6,abs(g.x))*smoothstep(3.2,1.2,abs(g.y))*mix(vec3(.85,.42,.14),vec3(.55,.66,.75),step(.88,hash(id+3.)))*.42;
       float cl=step(.80,hash(vec2(floor(u.x/18.),floor(hw))));c+=cl*smoothstep(2.2,.6,abs(rib-9.))*vec3(1.,.55,.22)*.30*smoothstep(0.,z.y,u.y+z.y*.2);
       c+=vec3(1.,.44,.15)*.16*exp(-u.y*.012);}
      gl_FragColor=vec4(finish(c,V,d),1.);}`,{transparent:false,depthWrite:true}),B.length);
    g.setAttribute('iScale',new THREE.InstancedBufferAttribute(new Float32Array(B.flatMap(b=>[b[2],b[3],b[4]])),3));
    B.forEach((b,i)=>{M4.makeScale(b[2],b[3],b[4]);M4.setPosition(HX+b[0],b[3]/2,HZ+b[1]);e.setMatrixAt(i,M4);});add('tower',e);
    const l=add('tower',new THREE.Mesh(quad,new THREE.MeshBasicMaterial({color:0xff2412,fog:false})));l.scale.set(5,900,1);l.position.set(HX,560,HZ+60);NO.slit=l;
    const c=document.createElement('canvas');c.width=1024;c.height=160;const x=c.getContext('2d');x.font='700 150px "Barlow Condensed","Arial Narrow",Arial,sans-serif';x.textAlign='center';x.fillStyle='#fff';x.fillText('H A L D E N',512,132);
    const s=add('tower',new THREE.Mesh(quad,new THREE.MeshBasicMaterial({map:new THREE.CanvasTexture(c),color:0xff3a22,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})));s.scale.set(230,36,1);s.position.set(HX,985,HZ+88);NO.halden=s;}
  /* the airship */
  group('ship');{const L=grp.ship,pr=[];for(let i=0;i<=24;i++){const u=i/24;pr.push(new THREE.Vector2(Math.max(.01,17*Math.pow(Math.sin(Math.PI*Math.pow(u,.8)),.62)),(u-.5)*150));}
    const hull=new THREE.LatheGeometry(pr,28);hull.rotateZ(Math.PI/2);add('ship',new THREE.Mesh(hull,dull(.16,.17,.19)));
    for(let i=0;i<4;i++){const f=add('ship',new THREE.Mesh(new THREE.BoxGeometry(24,17,1),dull(.10,.11,.13)));const h=new THREE.Group();L.add(h);h.add(f);f.position.set(62,14,0);h.rotation.x=i*Math.PI/2+Math.PI/4;}
    const gd=add('ship',new THREE.Mesh(new THREE.BoxGeometry(34,5,7),dull(.08,.08,.09)));gd.position.set(-10,-19,0);
    const c=NO.scr=document.createElement('canvas');c.width=1024;c.height=320;const tx=NO.scrT=new THREE.CanvasTexture(c);tx.anisotropy=adTex.anisotropy;
    const m=shader({m:{value:tx}},'varying vec2 p;varying vec3 w;void main(){p=uv;w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
     `uniform sampler2D m;varying vec2 p;varying vec3 w;void main(){vec2 g=fract(p*vec2(192.,60.))-.5;vec3 c=texture2D(m,p).rgb;float d=length(w-camPos),dot1=mix(smoothstep(.5,.28,length(g))*1.5,.95,smoothstep(120.,260.,d));
      c*=dot1*(.93+.07*sin(t*50.+p.y*30.));gl_FragColor=vec4(c*exp(-d*fogK*.5)+vec3(.012,.014,.018),1.);}`,{transparent:false,depthWrite:true});
    for(const q of [1,-1]){const e=add('ship',new THREE.Mesh(quad,m));e.scale.set(82,25.6,1);e.position.set(-4,-1.5,q*18.2);e.rotation.set(q*.12,q>0?0:Math.PI,0);}
    const lp=[];for(let i=0;i<40;i++){const u=-70+i*3.6,y=17*Math.pow(Math.sin(Math.PI*Math.pow(u/150+.5,.8)),.62);lp.push(u,-y*.72,y*.74,u,-y*.72,-y*.74);}
    const pg=new THREE.BufferGeometry();pg.setAttribute('position',new THREE.Float32BufferAttribute(lp,3));add('ship',new THREE.Points(pg,new THREE.PointsMaterial({map:dotTex,color:0xffd08a,size:1.5,sizeAttenuation:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})));}
  /* the street: people under umbrellas with a light in the handle, neon, steam */
  group('street');{const geo=(L)=>{const v=[],n=[];for(const [g0,x,y,z,sx,sy,sz] of L){const g=g0.index?g0.toNonIndexed():g0.clone();g.scale(sx||1,sy||1,sz||1);g.translate(x,y,z);v.push(...g.attributes.position.array);n.push(...g.attributes.normal.array);}const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));return g;};
    NO.geo=geo;NO.neon=[];NO.NP=COARSE?26:44;const body=geo([coat(.23),head(1.672),collar,...shoulders,limb([-.10,.02,.20],[-.08,.52,.03],.052,.08),limb([.10,.02,-.17],[.08,.52,-.02],.052,.08),[new THREE.SphereGeometry(.055,7,5),-.10,.05,.17,.8,.75,1.9],[new THREE.SphereGeometry(.055,7,5),.10,.04,-.21,.8,.75,1.9],
       ...reach([-.185,1.375,0],[-.265,1.13,.05],[-.205,.93,-.05]),...reach([.185,1.375,0],[.262,1.14,-.09],[.24,1.33,-.17])]),
      top=geo([[new THREE.LatheGeometry([[.001,.27],[.22,.25],[.44,.17],[.68,0]].map(([a,b])=>new THREE.Vector2(a,b)),8),.16,1.98,-.12]]),rod=geo([[new THREE.CylinderGeometry(.009,.009,.80,5),.24,1.78,-.17]]);
    /* one of them walks right in front of the camera */
    {const L0=new V3(.62,.78,1),P=NO.near=new THREE.Group(),up=brolly(.80,.28,L0),m=dull(.03,.034,.045,false,L0);P.visible=false;grp.street.add(P);const d=new THREE.Mesh(up.g,up.m);d.position.set(.20,1.93,-.16);d.rotation.set(-.06,.3,-.04);
     NO.nearLegs=[-1,1].map(q=>{const l=new THREE.Mesh(geo([[new THREE.CylinderGeometry(.080,.060,.80,8),0,-.40,0],[new THREE.SphereGeometry(.06,8,6),0,-.80,-.05,.80,.72,2.0]]),m);l.position.set(q*.082,.86,0);return l;});
     P.add(new THREE.Mesh(geo([coat(.235),head(1.672),collar,...shoulders,...reach([-.185,1.375,0],[-.265,1.13,.06],[-.205,.93,-.05]),...reach([.185,1.375,0],[.262,1.14,-.09],[.24,1.33,-.17]),[new THREE.CylinderGeometry(.010,.010,1.0,6),.24,1.72,-.17]]),m),d,...NO.nearLegs);
     const g=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xbfe8ff,transparent:true,opacity:.5,blending:THREE.AdditiveBlending,depthWrite:false}));g.scale.set(.16,.8,1);g.position.set(.24,1.80,-.16);
     const T=new THREE.Group(),dk=NO.dark=new THREE.MeshBasicMaterial({color:0x010203,transparent:true,opacity:.62,depthTest:false,depthWrite:false,side:THREE.DoubleSide});T.scale.y=-1;T.position.y=.02;const tw=P.children.map(o=>{const q=o.clone();q.material=dk;q.renderOrder=-2;T.add(q);return q;});NO.nearLegs=NO.nearLegs.map((l,i)=>[l,tw[2+i]]);P.add(g,T);P.traverse(o=>{o.frustumCulled=false;o.layers.set(1);});}
    NO.men=[[body,dull(.05,.055,.07,true)],[top,dull(.05,.06,.075,true)],[rod,new THREE.MeshBasicMaterial({color:0xffffff})]].map(([g,m])=>{const e=add('street',new THREE.InstancedMesh(g,m,NO.NP));return e;});
    const rc=[0x9fe8ff,0xff7ac8,0xfff0c8,0x9fe8ff];for(let i=0;i<NO.NP;i++)NO.men[2].setColorAt(i,new THREE.Color(rc[i%4]));
    const SG=[],neon=(w,h,x,y,z,ry,L,col)=>{const C0=new THREE.Color(col);SG.push([x,y,z,w,h,C0.r,C0.g,C0.b]);const c=document.createElement('canvas');c.width=256;c.height=Math.round(256*h/w);const q=c.getContext('2d');q.fillStyle='#050508';q.fillRect(0,0,c.width,c.height);q.strokeStyle=col;q.lineWidth=7;q.strokeRect(12,12,c.width-24,c.height-24);q.textAlign='center';q.fillStyle=col;
      const st=c.height/(L.length+.5);L.forEach((w0,i)=>{let s=Math.min(st*1.12,230);q.font='700 '+s+'px "Barlow Condensed","Arial Narrow",Arial,sans-serif';const ww=q.measureText(w0).width;if(ww>206){s*=206/ww;q.font='700 '+s+'px "Barlow Condensed","Arial Narrow",Arial,sans-serif';}q.fillText(w0,128,st*(i+.62)+s*.36);});
      const t2=new THREE.CanvasTexture(c);const e=add('street',new THREE.Mesh(quad,new THREE.MeshBasicMaterial({map:t2,side:THREE.DoubleSide})));e.scale.set(w,h,1);e.position.set(x,y,z);e.rotation.y=ry;NO.neon.push({m:e,k:1,c:new V3(C0.r*C0.r,C0.g*C0.g,C0.b*C0.b)});};
    neon(2.6,9.5,-172.6,9,472,0,['R','O','O','M','40'],'#ff4fa8');neon(4.6,3.4,-173.4,5.4,452,0,['MOON','DINER'],'#5fe6ff');neon(2.8,11,-172.8,13,430,0,['O','P','E','N'],'#ffb040');neon(5,3.4,-173.6,7,404,0,['RADIO','98'],'#7dff9a');neon(3,12,-173,16,380,0,['H','A','L','D','E','N'],'#ff3322');
    neon(2.6,10,-226.8,12,446,0,['N','O','O','D','L','E','S'],'#5fe6ff');neon(5.4,3.6,-226,7,410,0,['CLEAN','GLASS'],'#ff4fa8');neon(3,12,-227,15,372,0,['J','E','T'],'#ffb040');
    /* the wet street: every sign stands in it upside down */
    const sn=SG.length,fl=add('street',new THREE.Mesh(quad,shader({pap:{value:0},far:{value:new THREE.Vector2()},sp:{value:SG.map(a=>new THREE.Vector4(a[0],a[1],a[3],a[4]))},sz:{value:SG.map(a=>a[2])},sc:{value:SG.map(a=>new V3(a[5]*a[5],a[6]*a[6],a[7]*a[7]))}},'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
     `uniform float pap;uniform vec2 far;uniform vec4 sp[${sn}];uniform float sz[${sn}];uniform vec3 sc[${sn}];varying vec3 w;
void main(){vec3 V=normalize(w-camPos);float d=length(w-camPos),n=texture2D(nT,w.xz*.045).r,n2=texture2D(nT,w.xz*.31+t*.05).g,n3=texture2D(nT,w.xz*.9-t*.13).b;float pd=smoothstep(.40,.62,n);
 vec3 N=normalize(vec3((n2-.5)*.09+(n3-.5)*.05,1.,(n2-.5)*.05+(n3-.5)*.10)),R=reflect(V,N);vec3 c=vec3(.0035,.0045,.006)*(.5+n3);
 for(int i=0;i<${sn};i++){float k=(sz[i]-w.z)/min(R.z,-.02);if(k<0.)continue;vec3 h=w+R*k;float sx=sp[i].z*.5,sy=sp[i].w*.5,b=.35+k*.035;
  float a=smoothstep(sx+b,sx-b*.6,abs(h.x-sp[i].x))*smoothstep(sy+b*4.,sy-b*2.,abs(h.y-sp[i].y));c+=sc[i]*a*(.22+.55*pd);vec2 q=w.xz-vec2(sp[i].x,sz[i]+3.);c+=sc[i]*.045*exp(-dot(q,q)*.012);}
 float lz=mod(w.z,35.)-17.5;vec2 lq=vec2(w.x+184.5,lz);c+=vec3(1.,.56,.24)*exp(-dot(lq,lq)*.035)*.16*(.4+.6*n3);
 vec3 up=skyBase(vec3(R.x,abs(R.y)+.05,R.z));float fr=.05+.95*pow(1.-max(-V.y,0.),5.);c+=up*fr*(.35+.5*pd);
 if(far.y>0.){float k=(430.-w.z)/min(R.z,-.02);vec3 h=w+R*k;vec2 e=(h.xy-vec2(far.x,4.2))/vec2(5.2,5.);c+=vec3(1.,.60,.28)*far.y*exp(-dot(e,e))*(.10+.50*pd)*step(0.,k);}
 if(pap>0.)for(int i=0;i<2;i++){vec2 g=w.xz*(1.5+.7*float(i))+float(i)*7.3,id=floor(g),o=fract(g)-.5-(vec2(hash(id+3.),hash(id+5.))-.5)*.5;float a=hash(id+9.)*6.28;o=mat2(cos(a),-sin(a),sin(a),cos(a))*o;c=mix(c,c*1.3+vec3(.030,.033,.037)*(.5+hash(id+1.)),step(.70,hash(id))*step(abs(o.x),.13)*step(abs(o.y),.085)*pap);}
 gl_FragColor=vec4(finish(c,V,d),1.);}`,{transparent:false,depthWrite:true})));NO.wetU=fl.material.uniforms;fl.rotation.x=-Math.PI/2;fl.scale.set(15.6,170,1);fl.position.set(-179.4,.20,400);}
  /* smoke in one place: a wide soft card, always facing the camera */
  {const m=()=>shader({c:{value:new V3(.5,.5,.55)},k:{value:.5},sd:{value:Math.random()*9}},'varying vec2 p;varying float d;uniform float sd;void main(){p=uv;vec4 v=modelViewMatrix*vec4(0.,0.,0.,1.);d=-v.z;v.xy+=position.xy*vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));gl_Position=projectionMatrix*v;}',
    'uniform vec3 c;uniform float k,sd;varying vec2 p;varying float d;void main(){float n=texture2D(nT,p*vec2(.55,.4)+vec2(sd,sd*.7-t*.045)).r*.6+texture2D(nT,p*1.1+vec2(sd*2.+t*.02,-t*.08)).g*.4;vec2 q=p*2.-1.;float a=smoothstep(.32,.85,n)*smoothstep(1.,.15,length(q))*k*smoothstep(1.,7.,d);gl_FragColor=vec4(c,a);}');
   NO.puff=Array.from({length:9},()=>{const e=new THREE.Mesh(quad,m());e.frustumCulled=false;e.visible=false;e.renderOrder=6;scene.add(e);return e;});}
  /* the hangar: a great fan with the light behind it */
  group('hangar');{const F=`float fan(vec2 p){float r=length(p),a=atan(p.y,p.x)+t*.55;float bl=smoothstep(.30,.36,abs(fract(a/6.2832*5.+r*.10)-.5));float o=smoothstep(1.,.985,r)*max(smoothstep(.15,.17,r)*bl,0.);float bar=smoothstep(.012,.022,abs(p.x))*smoothstep(.012,.022,abs(p.y));return o*bar;}`;
    const vs='varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
    const b=add('hangar',new THREE.Mesh(quad,shader({lit:{value:0}},vs,'varying vec2 p;'+F+`uniform float lit;void main(){vec2 q=p*vec2(320.,84.)/15.;q.y-=.38;float r=length(q),n=texture2D(nT,p*vec2(3.,.8)+t*.006).r;vec3 warm=vec3(1.,.66,.34),cool=vec3(.34,.52,.62);
      float disc=fan(q),glow=exp(-r*r*.35);float ga=0.;if(r>.9){vec2 u=q/r;for(int i=0;i<6;i++)ga+=fan(u*(.25+.13*float(i)));ga/=6.;}
      vec3 c=vec3(.010,.013,.017)*(.6+n);c+=warm*disc*(1.15+.5*n);c+=mix(warm,cool,smoothstep(1.,4.5,r))*(ga*exp(-(r-1.)*.62)*(.35+.8*n)+glow*.10)*step(1.,r+.001);
      float rib=smoothstep(.02,.0,abs(fract(p.x*32.)-.5)-.46);c*=mix(1.,.55,rib*step(1.02,r));c*=mix(smoothstep(.5,.12,p.y),1.,step(r,1.02));c+=vec3(1.,.45,.15)*lit*exp(-pow(length(q-vec2(0.,-.45)),2.)*.5)*.5;gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}`,{transparent:false,depthWrite:true})));b.scale.set(320,84,1);b.position.set(0,HY+12,-34);NO.back=b;
    const f=add('hangar',new THREE.Mesh(quad,shader({lit:{value:0}},'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
     F+`uniform float lit;varying vec3 w;void main(){vec3 V=normalize(w-camPos);float n=texture2D(nT,w.xz*.05).r,n2=texture2D(nT,w.xz*.21+t*.01).g;vec3 N=normalize(vec3((n-.5)*.10+(n2-.5)*.07,1.,(n2-.5)*.10));vec3 R=reflect(V,N);float k=(-33.-w.z)/min(R.z,-.02);vec2 h=(w+R*k).xy;vec2 q=vec2(h.x,h.y-${HY}.-17.7)/15.;
      float dk=smoothstep(.35,.62,n);vec3 c=vec3(.006,.008,.010)+vec3(1.,.66,.34)*(fan(q)*.9+exp(-dot(q,q)*.5)*.10)*(.25+.75*dk)*smoothstep(0.,-.02,R.z);c+=vec3(1.,.42,.14)*lit*exp(-length(w.xz-vec2(7.,0.))*.12)*(.15+.8*dk)*.7;gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}`,{transparent:false,depthWrite:true})));f.rotation.x=-Math.PI/2;f.scale.set(320,120,1);f.position.set(0,HY-3,20);NO.floor=f;
    const sl=add('hangar',new THREE.Mesh(new THREE.BoxGeometry(9,1.5,2.6),dull(.03,.03,.035)));sl.position.set(0,HY-2.1,0);
    const r=add('hangar',new THREE.Mesh(quad,shader({k:{value:.3}},vs,'varying vec2 p;'+F+'uniform float k;void main(){vec2 q=p*vec2(90.,50.)/8.;q.y-=.42;float r=length(q);vec2 u=q/max(r,.001);float g=0.;for(int i=0;i<6;i++)g+=fan(u*(.25+.13*float(i)));g/=6.;float n=texture2D(nT,q*.10+vec2(t*.01,-t*.02)).r;gl_FragColor=vec4(vec3(1.,.70,.42)*g*(.3+n)*exp(-r*.42)*k,1.);}',{blending:THREE.AdditiveBlending,depthTest:false})));r.scale.set(90,50,1);r.position.set(0,HY+6,9);r.renderOrder=7;NO.rays=r;}
  /* the sea of clouds: thin layers, one above the other */
  group('sea');{const n=COARSE?9:16,g=new THREE.InstancedBufferGeometry();g.setIndex(quad.index);g.setAttribute('position',quad.attributes.position);g.instanceCount=n;g.setAttribute('l',new THREE.InstancedBufferAttribute(Float32Array.from({length:n},(_,i)=>i/(n-1)),1));
    const m=add('sea',new THREE.Mesh(g,shader({},'attribute float l;varying float h;varying vec3 w;void main(){h=l;w=vec3(position.x*22000.-200.,372.+l*96.,position.y*22000.-1500.);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
     `varying float h;varying vec3 w;void main(){vec2 q=w.xz+vec2(t*9.,t*3.);float n=texture2D(nT,q*.00034).r*.55+texture2D(nT,q*.0013+.3).g*.30+texture2D(nT,q*.0051).b*.15;float d=length(w-camPos);vec3 V=(w-camPos)/d;
      float a=smoothstep(h*.42+.26,h*.42+.36,n)*mix(1.,.5,h)*smoothstep(4.,70.,abs(w.y-camPos.y)+d*.1);if(a<.01)discard;float sd=max(dot(V,sunDir),0.);
      vec3 lit=ambCol*1.15+sunCol*(.10+.30*h)*(.55+.9*pow(sd,3.));vec3 c=mix(ambCol*.75+skyHor*.12,lit,smoothstep(0.,1.,h*.75+(n-.4)*.9));c+=sunHue()*pow(sd,18.)*.35*h;gl_FragColor=vec4(finish(c,V,d*.8),a);}`)));m.renderOrder=2;}
  /* the eye */
  {const m=shader({as:{value:1},zm:{value:1},fire:{value:0},pup:{value:.36},red:{value:0},lid:{value:0},jit:{value:new THREE.Vector2()}},'varying vec2 p;uniform float as,zm;void main(){p=position.xy*2.*vec2(as,1.)*zm;gl_Position=vec4(position.xy*2.,0.,1.);}',
   `varying vec2 p;uniform float fire,pup,red,lid;uniform vec2 jit;
float cl(vec2 q){return texture2D(nT,q).r;}
void main(){vec2 c=vec2(.04,.0)+jit;vec2 q=(p-c)/.70;float r=length(q),a=atan(q.y,q.x);
  /* the white of the eye */
  float ball=length(p-vec2(0.,.0))*.42;vec3 wh=mix(vec3(.080,.072,.070),vec3(.010,.007,.008),smoothstep(.20,.72,ball))*(.8+.4*cl(p*.12));float vn=min(abs(texture2D(nT,p*vec2(.30,.62)+cl(p*.4)*.16).g-.5),abs(texture2D(nT,p*vec2(.42,.9)+.4+cl(p*.5)*.2).g-.5)*1.4);wh=mix(wh,vec3(.085,.022,.018),smoothstep(.022,.0,vn)*.38*smoothstep(1.,1.7,r));
  /* the iris: threads that run from the edge to the pupil */
  float f1=texture2D(nT,vec2(a*.95/6.2832*8.,r*.16+.1)).g,f2=texture2D(nT,vec2(a/6.2832*22.,r*.30)).b,f3=texture2D(nT,vec2(a/6.2832*4.,r*.9)).r;float fb=f1*.5+f2*.5;
  vec3 ir=mix(vec3(.010,.030,.045),vec3(.085,.165,.19),smoothstep(.25,.85,fb));ir=mix(ir,vec3(.17,.10,.042),smoothstep(pup+.24+.12*f3,pup+.02,r)*.7);ir*=.55+.9*smoothstep(.2,.75,f2);
  ir*=mix(1.25,.45,smoothstep(-.7,.8,q.y))*(1.-.86*smoothstep(.80,1.,r));ir*=.45+.55*smoothstep(pup,pup+.09,r);
  float pe=smoothstep(pup-.012,pup+.014,r+(f1-.5)*.012);vec3 e=mix(vec3(.002),ir,pe);e+=vec3(.55,.085,.02)*red*exp(-r*r*8.)*(.5+.5*fb);
  vec3 col=mix(e,wh,smoothstep(.965,1.035,r));
  /* the city in it: a horizon that bends, lights, and fire */
  vec2 s=q*(1.+.42*r*r);float hz=s.y+.10+.16*s.x*s.x;float in1=smoothstep(1.02,.80,r);vec3 rf=vec3(.95,.42,.13)*exp(-abs(hz)*3.2)*.30*step(0.,hz)+vec3(.8,.34,.10)*exp(-abs(hz)*7.)*.35*step(hz,0.);
  if(hz<0.){float z=.10/(-hz+.025);vec2 g=vec2(s.x*z*7.,z*9.);vec2 id=floor(g);float on=step(.60,hash(id));vec2 o=fract(g)-.5;rf+=on*mix(vec3(1.,.62,.28),vec3(.7,.85,1.),step(.8,hash(id+4.)))*smoothstep(.42,.05,length(o*vec2(1.,1.2)))*smoothstep(3.6,.5,z)*.8;}
  float sky=0.;{float b=floor(s.x*13.),h=.05+.20*hash(vec2(b,3.))*exp(-s.x*s.x*2.6);sky=step(hz,h)*step(0.,hz);rf*=1.-.75*sky;rf+=sky*step(.72,hash(floor(vec2(s.x*90.,hz*110.))))*vec3(1.,.72,.42)*.5;}
  for(int i=0;i<3;i++){float k=float(i);vec2 o=vec2(-.42+.47*k,-.02-.03*k*k);float w=fire*(i==1?1.:.55);vec2 u=(s-o)*vec2(1.,1.)/(.10+.34*w);u+=(texture2D(nT,u*.12+vec2(k*.3,-t*.35)).rg-.5)*.9;float y=u.y-.55;float fl=smoothstep(.62,.05,length(vec2(u.x*(1.1+.5*max(0.,-y)),y*.62)));rf+=(vec3(1.,.36,.06)*fl+vec3(1.,.85,.5)*fl*fl)*w*1.25+vec3(1.,.4,.1)*w*.16*exp(-dot(s-o,s-o)*3.);}
  col+=rf*in1*.62;
  col+=vec3(.55,.75,.95)*.16*smoothstep(.10,.03,length((p-c-vec2(-.26,.40))*vec2(.55,1.5)));
  /* the lids, their wet edge, the lashes, the skin */
  float up=.80-.13*p.x*p.x-.05*p.x-lid*1.2,dn=-.84+.10*p.x*p.x+lid*.25;col*=mix(.18,1.,smoothstep(0.,.34,up-p.y));col*=mix(.55,1.,smoothstep(0.,.12,p.y-dn));
  float wet1=smoothstep(.028,.0,abs(p.y-dn-.018))*(.35+.65*cl(vec2(p.x*.7,.2)));col+=wet1*(vec3(.075,.08,.085)+vec3(.6,.25,.08)*fire*.8);
  float sk=cl(p*.9)*.5+texture2D(nT,p*3.1).b*.5;vec3 skin=vec3(.060,.032,.025)*(.35+.9*sk);
  vec3 su=skin*(.20+.42*smoothstep(.0,.35,p.y-up));vec3 sd2=skin*(.8-.5*smoothstep(0.,.5,dn-p.y))+vec3(.12,.042,.012)*fire*(.4+sk);
  col=mix(col,su,smoothstep(-.006,.012,p.y-up));col=mix(col,sd2,smoothstep(-.006,.014,dn-p.y));
  float sh2=0.;for(int k=0;k<3;k++){float fk=float(k),x=p.x*(3.4+fk*.7)+fk*.37,bs=up+.05+.03*fk;float y=bs-p.y;x-=sign(p.x+.1)*y*y*(1.6+abs(p.x));float i=floor(x),o=fract(x)-.5,h1=hash(vec2(i,fk+2.)),L=.26+.26*h1,u=y/L;o+=(h1-.5)*.5+(hash(vec2(i,fk+9.))-.5)*.5*u;
    sh2=max(sh2,smoothstep(.10*(1.-u)+.045,.0,abs(o))*step(0.,y)*smoothstep(1.,.5,u));}col*=1.-.93*sh2;
  gl_FragColor=vec4(pow(aces(col*1.15),vec3(1./2.0)),1.);}`,{depthTest:false,transparent:false});
   const e=new THREE.Mesh(quad,m);e.frustumCulled=false;e.visible=false;e.renderOrder=50;scene.add(e);NO.eye=e;}
  NO.kit={group,add,shader,dull,geo:NO.geo,quad,turned,round,limb,reach,head,coat,leg,collar,shoulders,brolly};mirrorOf(HADES);mirrorOf(DARKROOM);mirrorOf(SUNUP);
}
/* the things that only the scene after level 10 needs: a roof full of people, paper in the air, two pilots on their way home,
   the hall of the one who watches, the picture machine, a hangar full of machines, and a sun as large as a city */
function noirMore(){
  noirMake();if(NO.more)return;NO.more=true;
  const {group,add,shader,dull,geo,quad,turned,reach,head,coat,leg,collar,shoulders,brolly}=NO.kit,front=o=>{o.traverse(q=>q.layers.set(1));return o;},black=dull(.03,.032,.04,true);
  /* the roof. here -z is forward, and y is 0 where the people stand */
  {const G=group('roof'),n=COARSE?120:170,box=(w,h,d,x,y,z)=>[new THREE.BoxGeometry(w,h,d),x,y,z];
   add('roof',new THREE.Mesh(quad,shader({glow:{value:0},gx:{value:0},pap:{value:0},lamp1:{value:new THREE.Vector4(0,0,0,0)}},'varying vec3 w,q;void main(){q=position;w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
    `uniform float glow,gx,pap;uniform vec4 lamp1;varying vec3 w,q;void main(){vec3 V=normalize(w-camPos);float d=length(w-camPos),n=texture2D(nT,w.xz*.05).r,n2=texture2D(nT,w.xz*.4).g;vec3 N=normalize(vec3((n2-.5)*.10,1.,(n-.5)*.10)),R=reflect(V,N);float pd=smoothstep(.42,.60,n);
     vec3 c=vec3(.004,.0045,.006)*(.5+n2);float fr=.05+.95*pow(1.-max(-V.y,0.),4.);c+=skyBase(vec3(R.x,abs(R.y)+.03,R.z))*fr*(.05+.34*pd);
     float a=(q.x*64.-gx)*.10;c+=vec3(1.,.72,.40)*glow*exp(-a*a)*fr*(.10+.75*pd);
     if(lamp1.w>0.){vec2 l=w.xz-lamp1.xz;float e=length(l);vec3 toL=normalize(vec3(lamp1.x,lamp1.y+.06,lamp1.z)-w);c+=vec3(1.,.66,.30)*lamp1.w*(.10*exp(-e*1.5)*(.5+n2)+pow(max(dot(R,toL),0.),60.)*(.25+.75*pd)*.8*exp(-e*.25));}
     if(pap>0.)for(int i=0;i<2;i++){vec2 g=w.xz*(1.7+.6*float(i))+float(i)*7.3,id=floor(g),o=fract(g)-.5-(vec2(hash(id+3.),hash(id+5.))-.5)*.5;float k=hash(id+9.)*6.28;o=mat2(cos(k),-sin(k),sin(k),cos(k))*o;float e=length(w.xz-lamp1.xz);c=mix(c,c*1.2+vec3(.022,.026,.032)*(.4+hash(id+1.))+vec3(1.,.66,.30)*lamp1.w*.16*exp(-e*1.1),step(.66,hash(id))*step(abs(o.x),.13)*step(abs(o.y),.085)*pap);}
     gl_FragColor=vec4(finish(c,V,d),1.);}`,{transparent:false,depthWrite:true})));NO.deck=G.children[0];NO.deck.rotation.x=-Math.PI/2;NO.deck.scale.set(64,60,1);NO.deck.position.set(0,0,-4);
   const mast=(x,z,h)=>[box(.09,h,.09,x,h/2,z),box(1.7,.05,.05,x,h*.86,z),box(1.1,.05,.05,x,h*.74,z)];
   add('roof',new THREE.Mesh(geo([box(64,1.05,.5,0,.52,-33.6),box(64,40,1,0,-20.6,-33.8),box(5.4,3.3,4.4,-12.5,1.65,-22),box(6.2,.25,5,-12.5,3.4,-22),box(2.6,1.7,2.2,6.8,.85,-25),[new THREE.CylinderGeometry(2.1,2.1,3.6,14),14.5,6.2,-24],[new THREE.ConeGeometry(2.35,1.3,14),14.5,8.6,-24],
    ...[[-1.4,-1.4],[1.4,-1.4],[-1.4,1.4],[1.4,1.4]].map(([a,b])=>box(.2,4.5,.2,14.5+a,2.25,-24+b)),...mast(-10.8,-21,9.5),...mast(-16.5,-28,7),...mast(9.5,-31,8.5),...mast(20,-30,10)]),dull(.022,.024,.03)));
   /* the people, seen from behind: both arms up, or one with a light in the hand */
   const torso=[coat(.215),head(1.665),...shoulders,leg(-.092),leg(.092)],R3=[.185,1.375,0],L3=[-.185,1.375,0];
   const up=geo([...torso,...reach(R3,[.345,1.60,-.05],[.385,1.88,-.09]),...reach(L3,[-.325,1.62,-.05],[-.31,1.90,-.10])]),one=geo([...torso,...reach(R3,[.275,1.66,-.04],[.315,1.95,-.07]),...reach(L3,[-.31,1.17,-.05],[-.20,1.02,-.17])]),
     kid=geo([...torso,...reach(R3,[.24,1.22,-.16],[.13,1.42,-.17]),...reach(L3,[-.24,1.22,-.16],[-.13,1.42,-.17]),[turned([[.001,.0],[.125,.0],[.118,.16],[.112,.30],[.128,.42],[.10,.475],[.045,.50],[.04,.55]],.66)[0],0,1.60,.03,1,1,.66],[new THREE.SphereGeometry(.092,10,8),0,2.24,.02,.9,1.12,1],...reach([.115,2.02,.02],[.22,2.18,0],[.27,2.38,-.03]),...reach([-.115,2.02,.02],[-.23,2.17,0],[-.24,2.38,-.03])]);
   NO.fans=[up,one,kid].map(g=>add('roof',new THREE.InstancedMesh(g,black,n)));
   const nk=[0,0,0];NO.fan=Array.from({length:n},(_,i)=>{const h=k=>hash1(i*3.7+k*1.31+.5),z=-(3.2+27*Math.pow(h(1),.75)),top=i<9;let x=(h(2)*2-1)*(3.6+.62*-z);if(-z<9&&Math.abs(x)<1.0)x+=Math.sign(x||1)*1.2;
    return top?{x:-14.4+i%5*.95,y:3.52,z:-20.6-Math.floor(i/5)*1.6,s:.95+.1*h(3),p:h(4)*6.28,k:i%2,f:h(6)}:{x,y:0,z,s:.90+.17*h(3),p:h(4)*6.28,k:h(5)>.93&&z<-6?2:h(5)>.52?1:0,f:h(6)};}).map(f=>(f.j=nk[f.k]++,f));NO.fanN=nk;
   const pt=(m,col,size,o)=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(m*3),3));const c=new Float32Array(m*3);for(let i=0;i<m;i++)new THREE.Color(col[i%col.length]).toArray(c,i*3);g.setAttribute('color',new THREE.BufferAttribute(c,3));
     return add('roof',new THREE.Points(g,new THREE.PointsMaterial({map:dotTex,size,vertexColors:true,sizeAttenuation:true,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,opacity:o})));};
   NO.hands=pt(n,[0xffc27a,0xfff0d8,0xffa040,0x9fdcff],.34,1);
   /* strings of lamps over the roof */
   const L=[];for(const [a,b,k] of [[[-10.8,8.9,-21],[9.5,7.9,-31],1.5],[[-10.8,8.7,-21],[14.5,9.3,-24],2.2],[[-10.8,8.5,-21],[-19,5.4,3],1.3],[[14.5,9.2,-24],[17,6,4],1.6]])for(let i=1;i<26;i++){const u=i/26;L.push([a[0]+(b[0]-a[0])*u,a[1]+(b[1]-a[1])*u-k*4*u*(1-u),a[2]+(b[2]-a[2])*u]);}
   const s=pt(L.length,[0xffb45c],.42,.95);L.forEach((p,i)=>s.geometry.attributes.position.setXYZ(i,...p));NO.bulbs=s;
   const wire=new THREE.BufferGeometry();wire.setAttribute('position',new THREE.Float32BufferAttribute(L.flatMap((p,i)=>(i+1)%25?[...p,...L[i+1]]:[]),3));add('roof',new THREE.LineSegments(wire,new THREE.LineBasicMaterial({color:0x050506})));
   /* two flags with a 1 on them */
   {const c=document.createElement('canvas');c.width=256;c.height=160;const x=c.getContext('2d');x.fillStyle='#d9cdb8';x.fillRect(0,0,256,160);x.fillStyle='#b8330f';x.font='700 150px "Barlow Condensed","Arial Narrow",Arial,sans-serif';x.textAlign='center';x.fillText('1',128,134);
    const g=new THREE.PlaneGeometry(2.5,1.55,22,10);g.translate(1.25,0,0);const m=shader({m:{value:new THREE.CanvasTexture(c)},lt:{value:new V3(1,.7,.4)}},'uniform float t;varying vec2 p;varying float s;void main(){p=uv;vec4 q=modelMatrix*vec4(position,1.);float a=position.x*2.3-t*5.2+modelMatrix[3].x,k=position.x*.16;q.z+=sin(a)*k;q.y+=cos(a*.7+position.y)*k*.4-position.x*position.x*.05;s=cos(a);gl_Position=projectionMatrix*viewMatrix*q;}',
      'uniform sampler2D m;uniform vec3 lt;varying vec2 p;varying float s;void main(){vec3 c=texture2D(m,gl_FrontFacing?p:vec2(1.-p.x,p.y)).rgb;c*=c*(ambCol*2.+lt*(.16+.13*s));gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}',{transparent:false,depthWrite:true});NO.flagU=m.uniforms;
    NO.flags=[[-5.2,-10.5],[4.7,-14.5]].map(([a,z])=>{const G2=new THREE.Group();G.add(G2);G2.position.set(a,0,z);const po=new THREE.Mesh(new THREE.CylinderGeometry(.022,.03,4.6,6),dull(.03,.03,.04));po.position.y=2.6;G2.add(po);const f=new THREE.Mesh(g,m);f.position.y=4.05;f.frustumCulled=false;G2.add(f);return G2;});}
   /* two hand flares, burning red */
   NO.torch=[0,1].map(()=>{const e=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xff2a14,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));e.scale.setScalar(3);return add('roof',e);});front(G);}
  /* paper that falls through the light: a box of it around a point */
  {group('paper');const n=COARSE?260:620,g=new THREE.InstancedBufferGeometry(),r=mulberry(31);g.setIndex(quad.index);g.setAttribute('position',quad.attributes.position);g.instanceCount=n;g.setAttribute('sd',new THREE.InstancedBufferAttribute(Float32Array.from({length:n*4},()=>r()),4));
   const m=add('paper',new THREE.Mesh(g,shader({o:{value:new V3()},b:{value:new V3(40,26,40)},wd:{value:new V3(1,1.7,0)},sz:{value:.2},lt:{value:new V3(1,.8,.55)}},`attribute vec4 sd;uniform vec3 o,b,wd;uniform float sz,t;varying vec3 c;varying float fa;uniform vec3 lt;
void main(){vec3 p=mod(sd.xyz*b+vec3(wd.x*t+sin(t*1.4+sd.w*40.)*.8,-wd.y*t*(.7+.6*sd.w),wd.z*t+cos(t*1.1+sd.w*31.)*.8),b)-.5*b;vec3 e=abs(p)/b*2.;fa=smoothstep(1.,.8,max(e.x,max(e.y,e.z)));
 float a=t*(2.2+4.*sd.w)+sd.x*20.,f=t*(1.3+2.*sd.y)+sd.z*9.;vec2 q=position.xy*vec2(sz,sz*.62);vec3 u=vec3(cos(f),0.,sin(f)),v=vec3(-sin(f)*sin(a),cos(a),cos(f)*sin(a)),w=o+p+u*q.x+v*q.y;vec3 N=cross(u,v);float g=abs(N.z)*.55+.45*abs(N.y);
 c=(ambCol*1.2+lt*(.10+.9*pow(g,3.)))*(sd.w>.86?vec3(1.,.42,.12):vec3(.92,.88,.80));gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}`,
     'varying vec3 c;varying float fa;void main(){gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),fa);}')));m.renderOrder=6;NO.paper=m.material.uniforms;front(m);}
  /* two pilots who walk home: long coats, one umbrella, one helmet in a hand. the lamp at the end of the street draws their edges */
  {const G=group('walk'),hip=.86,warm=new V3(1,.60,.28),wet=dull(.03,.032,.04,false,warm),up=brolly(.86,.30,warm);NO.pair=[0,1].map(i=>{const P=new THREE.Group();G.add(P);
     const b=new THREE.Mesh(geo([coat(.235),head(1.672),collar,...shoulders,...(i?[[new THREE.SphereGeometry(.050,9,7),0,1.735,.105],...reach([-.185,1.375,0],[-.265,1.13,.06],[-.205,.93,-.05]),...reach([.185,1.375,0],[.262,1.12,.03],[.285,.88,-.02])]
       :[...reach([-.185,1.375,0],[-.265,1.13,.06],[-.205,.93,-.05]),...reach([.185,1.375,0],[.262,1.13,-.09],[.335,1.33,-.17])])]),wet);P.add(b);
     const legs=[-1,1].map(q=>{const l=new THREE.Mesh(geo([[new THREE.CylinderGeometry(.080,.060,.80,8),0,-.40,0],[new THREE.SphereGeometry(.06,8,6),0,-.80,-.05,.80,.72,2.0]]),wet);l.position.set(q*.082,hip,0);P.add(l);return l;});
     if(i){const h=new THREE.Mesh(geo([turned([[.001,.155],[.055,.148],[.100,.118],[.132,.066],[.143,.0],[.138,-.062],[.120,-.108],[.108,-.135]],1.14)]),dull(.22,.22,.24,false,warm));h.position.set(.305,.675,-.02);h.rotation.set(.10,.5,-.16);P.add(h);}
     else{const a=new THREE.Mesh(geo([[new THREE.CylinderGeometry(.010,.010,1.0,6),.35,1.74,-.18]]),wet),d=new THREE.Mesh(up.g,up.m);d.position.set(.35,1.945,-.18);d.rotation.set(-.05,.2,-.03);P.add(a,d);const g=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffd9a8,transparent:true,opacity:.34,blending:THREE.AdditiveBlending,depthWrite:false}));g.scale.set(.16,.7,1);g.position.set(.35,1.86,-.17);P.add(g);}
     /* and how the wet street shows them */
     const T=new THREE.Group(),dk=NO.dark;T.scale.y=-1;T.position.y=.02;const twin=P.children.filter(o=>o.isMesh&&!legs.includes(o)).map(o=>o.clone());twin.splice(1,0,...legs.map(l=>l.clone()));twin.forEach(o=>{o.material=dk;o.renderOrder=-2;T.add(o);});P.add(T);
     return {P,legs,twin};});front(G);}
  /* the hall: a wall of windows with blinds, a floor like black water, light that comes from outside and moves */
  {const G=group('hall'),HF=HY-3,win=`uniform float sw;float bay(float x){return abs(fract(x/14.+.5)-.5)*14.;}
float pane(vec2 q){float b=bay(q.x);float g=smoothstep(4.65,4.5,b)*smoothstep(.9,1.05,q.y)*smoothstep(31.,30.8,q.y)*smoothstep(50.,49.,abs(q.x));return g*smoothstep(.05,.09,abs(b-1.55))*smoothstep(.07,.12,abs(q.y-20.));}
vec3 out0(vec2 q){float n=texture2D(nT,vec2(q.x*.011+t*.003,q.y*.016)).r;vec3 c=mix(vec3(1.,.36,.08),vec3(1.,.56,.20),smoothstep(0.,26.,q.y))*(.075+.17*n);float s=exp(-pow((q.x-sw+(q.y-10.)*.28)/6.,2.));c+=vec3(1.,.74,.42)*s*1.7;return c;}
float rip(vec2 p){float a=texture2D(nT,p*.10+vec2(t*.013,t*.009)).r,b=texture2D(nT,p*.135-vec2(t*.011,-t*.012)).g;return pow(max(0.,1.-abs(a-b)*5.),2.6);}`;
   const U1={sw:{value:0}},sh=(f,o)=>shader(U1,'varying vec3 w,n;void main(){vec4 p=vec4(position,1.);\n#ifdef USE_INSTANCING\np=instanceMatrix*p;\n#endif\nw=(modelMatrix*p).xyz;n=normalize(mat3(modelMatrix)*normal);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',win+'varying vec3 w,n;'+f,Object.assign({transparent:false,depthWrite:true},o));
   const out='gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}',HB=`${HF}.`;
   const back=add('hall',new THREE.Mesh(quad,sh(`void main(){vec2 q=vec2(w.x,w.y-${HB});float s=smoothstep(.17,.27,abs(fract(q.y/.80)-.5));float g=pane(q);vec3 c=vec3(.004,.004,.005)+out0(q)*g*mix(.10,1.,s);c+=vec3(1.,.55,.2)*.007*exp(-abs(q.y)*.08);`+out)));back.scale.set(130,44,1);back.position.set(0,HF+22,-34);
   const fl=add('hall',new THREE.Mesh(quad,sh(`void main(){vec3 V=normalize(w-camPos);float n2=texture2D(nT,w.xz*.19+t*.006).g,n3=texture2D(nT,w.xz*.04).r;vec3 N=normalize(vec3((n2-.5)*.022,1.,(n2-.5)*.05)),R=reflect(V,N);float k=(-34.-w.z)/min(R.z,-.02);vec2 h=(w+R*k).xy;h.y-=${HB};float fr=.10+.90*pow(1.-max(-V.y,0.),3.);
     vec3 c=vec3(.003,.003,.004);float g=(pane(h)+pane(h+vec2(.7,1.5))+pane(h-vec2(.7,1.5)))/3.;c+=out0(h)*g*.42*fr*(.55+.45*n3);
     float pz=(14.-w.z)/min(R.z,-.02);vec2 m=(w+R*pz).xy;m.y-=${HB};float man=step(0.,pz)*smoothstep(.36,.22,abs(m.x+.55+.1*(n2-.5)))*smoothstep(1.85,1.65,m.y);c*=1.-.93*man;
     for(int i=0;i<4;i++){float x=float(i)*14.-21.;float cz=(-6.-w.z)/min(R.z,-.02);vec2 u=(w+R*cz).xy;c*=1.-.96*step(0.,cz)*smoothstep(1.75,1.6,abs(u.x-x));}
     c+=out0(vec2(w.x+(w.z+34.)*.22,10.))*smoothstep(4.6,3.4,bay(w.x+(w.z+34.)*.22))*smoothstep(-34.,-20.,w.z)*smoothstep(26.,-16.,w.z)*(.05+.07*n3)*smoothstep(.17,.30,abs(fract(w.z*.36)-.5));`+out)));fl.rotation.x=-Math.PI/2;fl.scale.set(130,110,1);fl.position.set(0,HF,20);
   const M4=new THREE.Matrix4(),cols=[[-21,-30],[-7,-30],[7,-30],[21,-30],[-21,-6],[-7,-6],[7,-6],[21,-6],[-8.8,17],[8.8,17]],col=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),sh(`void main(){vec3 V=normalize(w-camPos);vec2 q=abs(n.z)>.5?vec2(w.x*1.7,w.y):vec2(w.z*1.7,w.y);float up=w.y-${HB};vec3 c=vec3(.0035,.0032,.0035);c+=vec3(1.,.56,.20)*rip(q)*.012*smoothstep(0.,5.,up)*(.3+.7*smoothstep(30.,8.,up));if(abs(n.x)>.5)c+=out0(vec2(w.x+sign(n.x)*7.,up))*(w.z>10.?.012:.10)*(.3+texture2D(nT,vec2(w.z*.05,up*.04)).r)*smoothstep(.17,.27,abs(fract(up/.80+w.z*.05)-.5));`+out),cols.length);
   cols.forEach(([x,z],i)=>{M4.makeScale(3.4,40,3.4);M4.setPosition(x,HF+20,z);col.setMatrixAt(i,M4);});add('hall',col);
   const cl=add('hall',new THREE.Mesh(quad,sh(`void main(){float r=rip(w.xz*1.0);vec3 c=vec3(.003)+vec3(1.,.55,.20)*r*.05*smoothstep(30.,-34.,w.z);`+out)));cl.rotation.x=Math.PI/2;cl.scale.set(130,110,1);cl.position.set(0,HF+34,20);
   /* light in the dust: shafts that fall from the windows into the room */
   for(let i=0;i<3;i++){const z=-26+i*10,e=add('hall',new THREE.Mesh(quad,sh(`void main(){vec2 q=vec2(w.x+(w.z+34.)*.22,w.y-${HB}+(w.z+34.)*.55);float g=smoothstep(4.6,3.2,bay(q.x))*smoothstep(31.,24.,q.y)*smoothstep(${HB}+0.,${HB}+5.,w.y);float n=texture2D(nT,vec2(w.x*.02+t*.004,w.y*.03-t*.006+w.z)).r;vec3 c=out0(q)*g*(.35+n)*.10;gl_FragColor=vec4(pow(c,vec3(1./2.2))*.55,1.);}`,{transparent:true,depthWrite:false,blending:THREE.AdditiveBlending})));e.scale.set(110,38,1);e.position.set(0,HF+19,z);e.renderOrder=5;}
   NO.sweep=U1.sw;
   /* the one who watches, and what is on the screen */
   const man=add('hall',new THREE.Mesh(geo([coat(.218),head(1.672),collar,...shoulders,leg(-.095),leg(.095),...reach([.19,1.375,0],[.265,1.12,.05],[.09,.94,.16]),...reach([-.19,1.375,0],[-.265,1.12,.05],[-.05,.92,.17])]),new THREE.MeshBasicMaterial({color:0x020202})));man.position.set(-.55,HF,14);
   NO.still=new THREE.WebGLRenderTarget(768,432,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,encoding:THREE.sRGBEncoding});
   const s=add('hall',new THREE.Mesh(quad,new THREE.ShaderMaterial({uniforms:{m:{value:NO.still.texture},t:NO.t},side:THREE.DoubleSide,vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
     fragmentShader:'uniform sampler2D m;uniform float t;varying vec2 v;void main(){float l=dot(texture2D(m,v).rgb,vec3(.3,.59,.11));vec2 g=abs(fract(v*vec2(12.,6.75))-.5);vec3 c=(pow(smoothstep(.02,.62,l),.9)*1.05+.04)*vec3(.40,.90,1.)*(.86+.14*sin(v.y*700.))+vec3(.1,.35,.4)*step(.485,max(g.x,g.y))*.35;float y=fract(t*.31);c+=vec3(.25,.7,.8)*.25*smoothstep(.06,.0,abs(v.y-y));c*=smoothstep(.0,.015,v.x)*smoothstep(1.,.985,v.x)*smoothstep(0.,.02,v.y)*smoothstep(1.,.98,v.y);gl_FragColor=vec4(c,1.);}'})));s.scale.set(4.5,2.53,1);s.position.set(3.35,HF+2.35,9.5);s.rotation.y=-.30;NO.screen=s;
   const rf=add('hall',new THREE.Mesh(quad,new THREE.MeshBasicMaterial({map:dotTex,color:0x1c5a66,transparent:true,opacity:.5,blending:THREE.AdditiveBlending,depthWrite:false})));rf.rotation.x=-Math.PI/2;rf.scale.set(9,8,1);rf.position.set(3.0,HF+.03,11.5);}
  /* what the picture machine writes over the picture */
  {const c=NO.hudC=document.createElement('canvas');c.width=1280;c.height=720;NO.hud=new THREE.CanvasTexture(c);NO.hud.minFilter=THREE.LinearFilter;NO.hud.generateMipmaps=false;}
  /* the machines at home: more floor, and one that stands nearest */
  {const G=group('host'),f=add('host',new THREE.Mesh(quad,NO.floor.material));f.rotation.x=-Math.PI/2;f.scale.set(420,260,1);f.position.set(0,HY-3.01,90);const ce=add('host',new THREE.Mesh(quad,new THREE.MeshBasicMaterial({color:0x000000,side:THREE.DoubleSide})));ce.rotation.x=Math.PI/2;ce.scale.set(420,300,1);ce.position.set(0,HY+43,110);
   const h=NO.hero=pilot2.clone();h.traverse(o=>{o.visible=true;});['burn'].forEach(k=>{const b=h.getObjectByName(k);if(b)b.visible=false;});h.children.filter(o=>o.isSprite).forEach((o,i)=>{if(i)o.visible=false;else{o.material=o.material.clone();o.material.depthTest=false;o.material.color.setHex(0xff1206);NO.heroEye=o;}});h.children.forEach(o=>{if(o.isMesh&&o.material&&o.material.isMeshStandardMaterial&&o.name!=='canopy'){o.material=o.material.clone();o.material.color.setHex(0x0b0c10);o.material.envMap=null;o.material.metalness=.65;o.material.roughness=.34;}});
   h.children.filter(o=>o.isMesh&&o.material.isMeshBasicMaterial).forEach(o=>{o.visible=false;});h.visible=true;G.add(h);front(h);}
  /* the glass of your jet, as close as the machine can get: the city is in it, and a helmet, and nothing else */
  {const m=shader({as:{value:1},z:{value:1}},'varying vec2 p;uniform float as,z;void main(){p=position.xy*2.*vec2(as,1.)*z;gl_Position=vec4(position.xy*2.,0.,1.);}',`varying vec2 p;void main(){vec2 q=mat2(.985,.17,-.17,.985)*p;float r=length(q*vec2(.55,1.)),hz=q.y-.02+.16*q.x*q.x,n=texture2D(nT,p*.35).r,n2=texture2D(nT,p*2.1).b;
   vec2 k=(q-vec2(.05,-.34))*vec2(1.10,.90);float hr=length(k),hd=smoothstep(.62,.58,hr);
   float cy=exp(-abs(hz)*3.2)*.62*step(0.,hz)+exp(-abs(hz)*8.)*.30*step(hz,0.);
   {float s=0.;for(int i=0;i<2;i++){float f=float(i),w=11.+13.*f,b=floor(q.x*w+f*3.),h=(.04+(.50-.14*f)*pow(hash(vec2(b,3.+f)),1.6)*exp(-q.x*q.x*1.3)),x=fract(q.x*w+f*3.);s=max(s,step(hz,h)*step(0.,hz)*step(.10,x));}cy*=1.-.90*s;vec2 g=vec2(q.x*150.,hz*110.);cy+=s*step(.80,hash(floor(g)))*(.25+.5*hash(floor(g)+5.));}
   for(int i=0;i<4;i++){float f=float(i)-1.5,a=f*.30+.05*sin(t*.5+f),x=q.x-f*.40-hz*a;cy+=.26*exp(-x*x*700./(1.+hz*6.))*step(0.,hz)*exp(-hz*1.3);}
   if(hz<0.){float z0=.10/(-hz+.03);vec2 g=vec2(q.x*z0*11.,z0*12.),id=floor(g);cy+=step(.64,hash(id))*smoothstep(.42,.05,length(fract(g)-.5))*smoothstep(3.6,.4,z0)*.7;}
   cy*=smoothstep(1.5,.4,r);vec3 c=vec3(.016)*(.6+n)+cy*mix(1.,.055,hd);
   /* the helmet: a dark visor, one line of light on its edge */
   float rim=smoothstep(.034,.0,abs(hr-.60));c+=rim*(.10+.42*smoothstep(-.2,.6,k.x+k.y*.6))*smoothstep(-.62,-.1,k.y);float vs=smoothstep(.035,.0,abs(length(k*vec2(.86,1.35)-vec2(0.,-.02))-.44))*hd;c+=vs*.055;c+=hd*.10*exp(-pow((k.y-.17-.35*k.x)*9.,2.))*smoothstep(.42,.1,abs(k.x+.10));
   float fr=smoothstep(.050,.036,abs(q.x-1.12+.20*q.y*q.y));c=mix(c,vec3(.03+.30*smoothstep(.016,.0,abs(q.x-1.09+.20*q.y*q.y))),fr);c*=.93+.14*n2;gl_FragColor=vec4(c,1.);}`,{depthTest:false,transparent:false});
   const e=new THREE.Mesh(quad,m);e.frustumCulled=false;e.visible=false;e.renderOrder=50;scene.add(e);NO.pane=e;}
  /* the sun, very low, in the smoke of the city */
  {group('sol');const e=add('sol',new THREE.Mesh(quad,shader({dim:{value:1},moon:{value:0}},'varying vec2 p;void main(){p=position.xy*4.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    `uniform float dim,moon;varying vec2 p;void main(){float y=p.y;vec2 q=p;q.x+=(texture2D(nT,vec2(y*1.1-t*.05,.3)).g-.5)*.030*smoothstep(.5,-1.,y);float r=length(q),d=smoothstep(1.004,.990,r);
     vec3 c=mix(vec3(1.35,.20,.035),vec3(1.7,.78,.24),smoothstep(-.8,.9,y));float n=texture2D(nT,vec2(p.x*.10+t*.0016,y*.95)).r*.62+texture2D(nT,vec2(p.x*.23-t*.003,y*2.7+.4)).g*.38;float band=smoothstep(.44,.66,n)*smoothstep(.95,-.35,y);c*=1.-.62*band;
     float gl=exp(-max(r-1.,0.)*2.1)*smoothstep(2.,1.1,r);vec3 h=vec3(1.,.30,.07)*gl*.34*(1.-d)*(1.-.5*band);
     if(moon>0.){float a=texture2D(nT,p*.17+.21).r,b=texture2D(nT,p*.62+.4).g,e=texture2D(nT,p*1.7).b,m=smoothstep(.40,.66,a*.65+b*.35);c=vec3(.60,.74,.95)*(.98-.46*m-.16*(e-.5))*(1.-.30*r*r);c*=1.-.55*band;h=vec3(.26,.40,.70)*gl*.13*(1.-d);}gl_FragColor=vec4(pow((c*d*.92+h)*dim,vec3(1./2.2))*.94,max(d,0.));}`,{blending:THREE.CustomBlending,blendSrc:THREE.OneFactor,blendDst:THREE.OneMinusSrcAlphaFactor})));e.renderOrder=-1;NO.sol=e;}
  NO.bang=[0,1,2,3].map(()=>{const e=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));e.visible=false;scene.add(e);return {e,t:-9,v:1};});NO.bi=0;
  [GALA,HERO,ARENA,DEN,SOL].forEach(mirrorOf);
}
/* the things that only the scene after level 20 needs: the wall with the helmets, the yard in the rain, the door of hangar 1 and what stands in front of it */
const HOOKS=['IVAN','NOOR','TOM','IDA','KOFI','LENA','SAM','YUKI','PABLO','ANNA','OMAR','ELSA','FINN','AISHA','HUGO','MILA','JOE','NINA','MARCO','ADA','RAVI','OLGA','DAN','TESS','LUIS','MEI','PETER','SARA','ALI','EVA','MAX','ZOE','BRUNO','INGA','KAI','LOLA','FRITZ','JUN','LEO','ROSA','PILOT 1'];
function noirDusk(){
  noirMore();if(NO.dusk)return;NO.dusk=true;
  const {group,add,shader,geo,quad,turned,round,limb,reach,head,coat,collar,shoulders,brolly}=NO.kit,front=o=>{o.traverse(q=>q.layers.set(1));return o;},FN='px "Barlow Condensed","Arial Narrow",Arial,sans-serif',M4=new THREE.Matrix4(),col=new THREE.Color();
  const VS='varying vec3 n,w,q;varying vec2 p;varying vec3 tint;void main(){vec4 a=vec4(position,1.);vec3 m=normal;tint=vec3(1.);\n#ifdef USE_INSTANCING\na=instanceMatrix*a;m=mat3(instanceMatrix)*m;\n#endif\n#ifdef USE_INSTANCING_COLOR\ntint=instanceColor;\n#endif\nq=position;p=uv;w=(modelMatrix*a).xyz;n=normalize(mat3(modelMatrix)*m);gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}';
  /* a thing in the light of one lamp: light(point, normal, view, gloss) is written for each room */
  const lit=(light,body,u,o)=>shader(u||{},VS,'varying vec3 n,w,q;varying vec2 p;varying vec3 tint;'+light+'void main(){vec3 N=normalize(n),V=normalize(w-camPos);if(dot(N,V)>0.)N=-N;vec3 col=vec3(.1),em=vec3(0.);float sp=.2,gl=30.,al=1.;'+body+'vec3 c=light(w,N,V,col,sp,gl)+em;gl_FragColor=vec4(finish(c,V,length(w-camPos)),al);}',Object.assign({transparent:false,depthWrite:true},o));
  const Y=HL+'.',tex=(w,h,f)=>{const c=document.createElement('canvas');c.width=w;c.height=h;f(c.getContext('2d'));const t=new THREE.CanvasTexture(c);t.anisotropy=adTex.anisotropy;return t;};
  /* ---- the pilots' room: evening light through a window with blinds, a wall, forty hooks and one more */
  {const G=group('lockers'),HP0=.46,R=[1.72,1.14],U1=NO.wall={sl:{value:0},wk:{value:1}};
   const win=`uniform float sl,wk;const vec3 SL=vec3(-.5277,.1702,.8511);
float win(vec3 w){vec2 h=vec2(w.x+sl,w.y-${Y})+SL.xy*(4.4-w.z)/SL.z;float b=abs(fract(h.x/1.9)-.5)*1.9,g=smoothstep(.90,.80,b)*smoothstep(1.02,1.12,h.y)*smoothstep(3.02,2.92,h.y)*smoothstep(.02,.06,b);return g*(.10+.90*smoothstep(.14,.30,abs(fract(h.y/.145)-.5)));}
vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){float g=win(w)*wk;vec3 wm=vec3(.80,.38,.125);vec3 c=col*(ambCol*2.2+wm*g*2.6*max(dot(N,SL),0.)+wm*.030*(1.2+N.y*-.6+N.z));vec3 H=normalize(SL-V);c+=wm*g*sp*3.*pow(max(dot(N,H),0.),gl);vec3 r=reflect(V,N);float fr=pow(1.-abs(dot(N,V)),4.);c+=wm*sp*(.05+.95*fr)*(smoothstep(.55,.75,r.z)*smoothstep(-.1,.1,r.y)*smoothstep(.62,.5,r.y)*(.35+.65*smoothstep(.2,.3,abs(fract(r.y*14.)-.5)))*.55*wk+.03);return c;}`;
   const wall=add('lockers',new THREE.Mesh(quad,lit(win,`vec2 a=vec2(w.x,w.y-${Y});float n1=texture2D(nT,a*vec2(.9,.12)).r,n2=texture2D(nT,a*vec2(3.1,.5)).b,s=abs(fract(a.x/.155)-.5)*.155;col=mix(vec3(.030,.044,.040),vec3(.150,.120,.082),smoothstep(.835,.84,a.y))*(.55+.6*n1+.3*n2);col*=smoothstep(.0,.005,s)*.75+.25;N=normalize(vec3((step(.5,fract(a.x/.155))-.5)*.5*smoothstep(.008,.0,s),0.,1.));
    for(int i=0;i<2;i++){float y=(i==0?${R[0]}:${R[1]})+.085,e=abs(a.y-y);if(e<.052){col=vec3(.085,.046,.024)*(.6+.8*texture2D(nT,a*vec2(.5,6.)).g);N=normalize(vec3(0.,smoothstep(.038,.05,e)*sign(a.y-y)*.8,1.));}}
    if(a.y<.875&&a.y>.80)col=vec3(.075,.042,.022);sp=.05;
    float sh=1.,ao=1.;vec2 l=a+SL.xy*.17/SL.z;for(int i=0;i<2;i++){float y=(i==0?${R[0]}:${R[1]})-.035,k=floor(l.x/${HP0}+.5),k2=floor(a.x/${HP0}+.5),m=i==0?19.5:18.5;if(k>-1.&&k<m)sh*=1.-.92*smoothstep(.160,.128,length((l-vec2(k*${HP0},y))*vec2(1.1,1.)));if(k2>-1.&&k2<m)ao*=1.-.6*smoothstep(.26,.05,length(a-vec2(k2*${HP0},y)));}
    col*=ao;if(sh<1.)col*=mix(.16,1.,sh);`,U1)));wall.scale.set(26,9,1);wall.position.set(9,HL+1.2,0);
   const at=i=>i<20?[i*HP0,HL+R[0]]:i<40?[(i-20)*HP0,HL+R[1]]:[10.02,HL+1.50],peg=(x,y,k)=>{const c=new THREE.CylinderGeometry(.011*k,.013*k,.13*k,8);c.rotateX(Math.PI/2);const d=new THREE.CylinderGeometry(.036*k,.040*k,.012,16);d.rotateX(Math.PI/2);return [[c,x,y+.085,.065*k],[new THREE.SphereGeometry(.023*k,12,9),x,y+.085,.135*k],[d,x,y+.085,.006]];};
   const brass='col=vec3(.34,.19,.065);sp=.75;gl=46.;';add('lockers',new THREE.Mesh(geo(HOOKS.slice(0,39).flatMap((_,i)=>peg(...at(i),1))),lit(win,brass,U1)));
   NO.last1=[front(add('lockers',new THREE.Mesh(geo([...peg(...at(39),1),...peg(...at(40),1.25)]),lit(win,brass,U1))))];
   /* the names, each on its small plate */
   const nm=tex(2048,768,x=>{x.fillStyle='#b39a68';x.fillRect(0,0,2048,768);x.fillStyle='#d9cdb0';x.fillRect(0,640,256,128);x.textAlign='center';x.fillStyle='#120a04';HOOKS.forEach((t,i)=>{x.font='700 '+(t.length>5?72:86)+FN;x.fillText(t,i%8*256+128,(i/8|0)*128+94);});});
   const plates=(L,k)=>{const v=[],u=[],n=[];for(const i of L){const [x,y0]=at(i),big=i===40?1.35:1,W=.115*big,H=.040*big,y=y0+(i===40?-.075:-.262),a=i%8/8,b=1-(i/8|0)/6;for(const [sx,sy] of [[-1,-1],[1,-1],[1,1],[-1,-1],[1,1],[-1,1]]){v.push(x+sx*W,y+sy*H,.006);n.push(0,0,1);u.push(a+(sx+1)/16+(sx<0?.004:-.004),b-(1-sy)/12+(sy<0?.012:-.012));}}
     const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setAttribute('normal',new THREE.Float32BufferAttribute(n,3));g.setAttribute('uv',new THREE.Float32BufferAttribute(u,2));return add('lockers',new THREE.Mesh(g,lit('uniform sampler2D m;'+win,'vec3 k=texture2D(m,p).rgb;col=k*k*.95;sp=.45*k.r;gl=22.;N=normalize(N+vec3((texture2D(nT,w.xy*1.7).rg-.5)*.12,0.));',Object.assign({m:{value:nm}},U1))));};
   plates(HOOKS.map((_,i)=>i).slice(0,39));NO.last1.push(front(plates([39,40])));
   /* the helmets: a painted shell with a stripe, a dark visor, a cup over each ear */
   const sph=(r,a,b,c,d,s)=>[new THREE.SphereGeometry(r,30,18,a,b,c,d),0,0,0,.90,1.0,1.07],cup=q=>{const g=new THREE.CylinderGeometry(.044,.052,.034,18);g.rotateZ(q*Math.PI/2);return [g,q*.139,-.035,-.01];},rim=new THREE.TorusGeometry(.120,.013,8,30);rim.rotateX(Math.PI/2);
   const shell=geo([sph(.150,0,Math.PI*2,0,2.18),cup(1),cup(-1)]),dark=geo([sph(.1545,Math.PI/2-1.12,2.24,1.06,.80),[rim,0,-.088,.0,.92,1,1.10]]);
   const H=[lit(win,'float s=abs(q.x);float k=texture2D(nT,q.xy*1.9+tint.xy).b,k2=texture2D(nT,q.zy*3.7+tint.yz*3.).g;col=tint*(.62+.5*k);col=mix(col,tint.r>.45&&tint.b>.3?vec3(.42,.05,.03):vec3(.55,.50,.42),smoothstep(.026,.022,s)*step(-.02,q.y));col=mix(col,vec3(.05,.045,.04),smoothstep(.70,.78,k2)*.7);sp=.42;gl=52.;',U1),lit(win,'col=vec3(.012,.011,.012);sp=1.0;gl=150.;',U1)];
   NO.helm=[shell,dark].map((g,i)=>{const m=add('lockers',new THREE.InstancedMesh(g,H[i],39));for(let k=0;k<39;k++){const h=a=>hash1(k*5.3+a*1.7+.3),[x,y]=at(k);fQ.setFromEuler(fE.set(.06+.10*(h(1)-.5),.75*(h(2)-.5),.22*(h(3)-.5)));fM.compose(fP.set(x,y-.02,.168),fQ,fS.setScalar(.97));m.setMatrixAt(k,fM);if(!i)m.setColorAt(k,col.setRGB(...[[.62,.58,.50],[.50,.12,.03],[.055,.085,.15],[.60,.55,.42],[.10,.13,.07],[.40,.30,.07],[.62,.60,.56],[.22,.03,.025]][(h(4)*8)|0]));}return m;});}
  /* ---- the yard behind the hangars: wet ground, four round roofs, a lamp over every door. the fourth lamp is tired */
  {const G=group('yard'),Z=[0,-17,-34,-51],U1=NO.yardU={lk:{value:1},far:{value:1}};
   const lamps=`uniform float lk,far;vec3 lampAt(float i){return vec3(-5.7,${Y}+4.55,-17.*i);}vec3 lampC(float i){return i>2.5?vec3(.62,.80,1.)*lk*1.15:vec3(1.,.60,.26);}
vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 c=col*(ambCol*1.2+vec3(1.,.60,.28)*far*.06*max(0.,-N.z)),h;for(int i=0;i<4;i++){vec3 L=lampAt(float(i))-w;float d=length(L);L/=d;float a=1./(1.+d*d*.16);h=normalize(L-V);c+=lampC(float(i))*a*(col*max(dot(N,L),0.)*3.2+sp*pow(max(dot(N,h),0.),gl)*2.);}vec3 r=reflect(V,N);c+=skyBase(vec3(r.x,abs(r.y)+.03,r.z))*sp*(.05+.95*pow(1.-abs(dot(N,V)),4.));return c;}`;
   const gr=add('yard',new THREE.Mesh(quad,shader(U1,'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}','varying vec3 w;'+lamps+`void main(){vec3 V=normalize(w-camPos);float d=length(w-camPos),n=texture2D(nT,w.xz*.043).r,n2=texture2D(nT,w.xz*.36+t*.05).g,n3=texture2D(nT,w.xz*1.1-t*.16).b,pd=smoothstep(.44,.60,n+.10*(n3-.5));vec3 N=normalize(vec3((n2-.5)*.07+(n3-.5)*.05,1.,(n2-.5)*.05+(n3-.5)*.08)),R=reflect(V,N);
    float fr=.05+.95*pow(1.-max(-V.y,0.),4.);vec3 c=vec3(.0040,.0045,.0055)*(.5+n3)+skyBase(vec3(R.x,abs(R.y)+.03,R.z))*fr*(.10+.50*pd);
    for(int i=0;i<5;i++){float f=float(i);vec3 P=i<4?lampAt(f):vec3(-1.2,${Y}+4.2,-92.),K=i<4?lampC(f):vec3(1.,.58,.26)*far*1.8,L=P-w;float e=length(L.xz);c+=K*exp(-e*.42)*.13*(.35+n3);vec3 a=normalize(R*vec3(1.,.16,1.)),b=normalize(L*vec3(1.,.16,1.));c+=K*pow(max(dot(a,b),0.),420.)*(.12+.88*pd)*1.15*exp(-e*.010);}
    vec2 u=abs(fract(w.xz/vec2(6.,6.))-.5)*6.;c*=.62+.38*smoothstep(.0,.05,min(u.x,u.y));gl_FragColor=vec4(finish(c,V,d),1.);}`,{transparent:false,depthWrite:true})));gr.rotation.x=-Math.PI/2;gr.scale.set(150,220,1);gr.position.set(0,HL,-70);
   const roof=new THREE.CylinderGeometry(7,7,26,30,1,true,0,Math.PI);roof.rotateZ(Math.PI/2);const face=new THREE.CircleGeometry(7,30,0,Math.PI);face.rotateY(Math.PI/2);const arch=new THREE.TorusGeometry(7,.16,6,30,Math.PI);arch.rotateY(Math.PI/2);const shade=new THREE.CylinderGeometry(.06,.34,.26,14,1,true);
   add('yard',new THREE.Mesh(geo(Z.flatMap(z=>[[roof,-20,HL,z],[face,-7,HL,z],[arch,-6.98,HL,z],[new THREE.BoxGeometry(1.3,.06,.06),-6.35,HL+4.78,z],[shade,-5.7,HL+4.70,z]])),lit(lamps,`float r=abs(w.x)>6.99?fract(w.x*1.6):fract(w.z*1.6);float n1=texture2D(nT,w.zy*.11+w.xx*.05).r;col=vec3(.055,.060,.062)*(.45+.9*n1)*(.72+.28*smoothstep(.05,.2,abs(r-.5)));N=normalize(N+vec3(0.,0.,(r-.5)*.5)*step(.5,N.x));sp=.12;gl=18.;`,U1)));
   add('yard',new THREE.Mesh(geo(Z.flatMap(z=>[[new THREE.BoxGeometry(.14,4.0,6.6),-6.94,HL+2.0,z],[new THREE.BoxGeometry(.20,.22,7.0),-6.90,HL+4.08,z]])),lit(lamps,`float r=fract(w.z*2.4),n1=texture2D(nT,vec2(w.z*.9,w.y*.13)).g;col=vec3(.060,.068,.066)*(.35+1.1*n1);N=normalize(N+vec3(0.,0.,(r-.5)*.8)*step(.5,N.x));sp=.20;gl=24.;`,U1)));
   const no=tex(1024,320,x=>{x.fillStyle='#fff';x.textAlign='center';['4','3','2','1'].forEach((t,i)=>{x.font='700 330'+FN;x.fillText(t,128+i*256,272);});});
   Z.forEach((z,i)=>{const e=add('yard',new THREE.Mesh(quad,lit('uniform sampler2D m;uniform float o;'+lamps,'al=texture2D(m,vec2((p.x+o)*.25,p.y)).a*(.45+.5*smoothstep(.25,.6,texture2D(nT,w.zy*.35).r));if(al<.02)discard;col=vec3(.42,.38,.32);sp=.05;',Object.assign({m:{value:no},o:{value:i}},U1),{transparent:true,depthWrite:false})));e.rotation.y=Math.PI/2;e.scale.set(2.2,2.75,1);e.position.set(-6.85,HL+2.15,z);});
   NO.lampS=[...Z.map(z=>[-5.7,HL+4.55,z]),[-1.2,HL+4.2,-92]].map((p,i)=>{const e=add('yard',new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:i===3?0xb8dcff:0xffb060,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})));e.position.set(...p);e.scale.setScalar(i===4?9:2.6);return e;});
   add('yard',new THREE.Mesh(geo([[new THREE.CylinderGeometry(.07,.10,4.4,8),-1.2,HL+2.2,-92.2]]),NO.kit.dull(.01,.01,.012)));}
  round.n=18;
  /* ---- the voice on the radio: a coat, long hair, an umbrella, and something warm in one hand */
  const wm=new V3(1,.62,.32),mat=NO.kit.dull(.036,.034,.040,false,wm),up=brolly(.84,.29,wm),hair=turned([[.001,1.30],[.075,1.31],[.112,1.40],[.122,1.52],[.116,1.64],[.098,1.74],[.058,1.795],[.001,1.81]],.92);hair[3]=.022;
  const cupG=(r)=>[[new THREE.LatheGeometry([[.001,.004],[.035,.003],[.0385,.010],[.0400,.050],[.0405,.0885],[.0398,.0915],[.0380,.0915],[.0370,.0860],[.0345,.014],[.001,.012]].map(([a,b])=>new THREE.Vector2(a,b)),36),0,0,0],[(()=>{const g=new THREE.TorusGeometry(.0235,.0050,8,20,Math.PI*1.06);g.rotateZ(-Math.PI/2-.03);return g;})(),.0385,.047,0]];
  const woman=knock=>{const P=new THREE.Group(),b=new THREE.Mesh(geo([coat(.222),head(1.672),collar,hair,...shoulders,...reach([-.185,1.375,0],[-.265,1.13,-.08],[-.27,1.34,-.17]),...(knock?[]:reach([.185,1.375,0],[.255,1.13,-.04],[.17,1.10,-.27]).slice(0,2))]),mat);P.add(b);
   const legs=[-1,1].map(q=>{const l=new THREE.Mesh(geo([[new THREE.CylinderGeometry(.074,.052,.80,8),0,-.40,0],[new THREE.SphereGeometry(.054,8,6),0,-.80,-.05,.78,.72,2.0]]),mat);l.position.set(q*.078,.86,0);P.add(l);return l;});
   const d=new THREE.Mesh(up.g,up.m),s=new THREE.Mesh(geo([[new THREE.CylinderGeometry(.010,.010,1.0,6),-.275,1.76,-.18]]),mat);d.position.set(-.275,1.955,-.18);d.rotation.set(-.05,.2,.05);P.add(d,s);let arm=null,fore=null;
   if(knock){arm=new THREE.Group();arm.position.set(.185,1.375,0);arm.add(new THREE.Mesh(geo(reach([0,0,0],[.10,-.20,-.13],[.05,.07,-.36])),mat));P.add(arm);}
   else{fore=new THREE.Group();const c=new THREE.Mesh(geo(cupG()),NO.kit.dull(.30,.29,.27,false,wm));c.position.set(.165,1.085,-.33);fore.add(c,new THREE.Mesh(geo(reach([.185,1.375,0],[.255,1.13,-.04],[.17,1.10,-.27]).slice(1)),mat));P.add(fore);}
   return {P,legs,arm,fore,b,d,s};};
  {const W=NO.ines=woman(false),T=new THREE.Group();T.scale.y=-1;T.position.y=.01;W.twin=[W.b,W.d,W.s,...W.legs].map(o=>{const e=o.clone();e.material=NO.dark;e.renderOrder=-2;T.add(e);return e;});W.P.add(T);front(W.P);NO.g.yard.add(W.P);}
  /* ---- the door of hangar 1: steel, a sign, and cups */
  {const G=group('door'),U1=NO.doorU={lp:{value:new V3(.35,HL+3.0,1.5)},lk:{value:1},hs:{value:9}},CX=i=>-.02+i*.128+.012*Math.sin(i*4.3),CZ=i=>.30+.018*Math.sin(i*2.7+1);NO.cupAt=[CX(9)+.012,CZ(9)];
   const lamp=`uniform vec3 lp;uniform float lk,hs;vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 L=lp-w;float d=length(L);L/=d;float a=lk/(1.+d*d*.20);vec3 K=vec3(1.,.72,.42);vec3 c=col*(ambCol*1.6+K*a*max(dot(N,L),0.)*2.6+vec3(.16,.26,.38)*.20*max(dot(N,normalize(vec3(.8,.25,.55))),0.)),h=normalize(L-V);c+=K*a*sp*pow(max(dot(N,h),0.),gl)*2.4;vec3 r=reflect(V,N);float fr=pow(1.-abs(dot(N,V)),4.);c+=(skyBase(vec3(r.x,abs(r.y)+.03,r.z))*.6+K*a*.10*smoothstep(.2,.9,r.y))*sp*(.06+.94*fr);return c;}`;
   const one=tex(512,512,x=>{x.fillStyle='#fff';x.textAlign='center';x.font='700 560'+FN;x.fillText('1',256,456);}),sg=tex(1024,640,x=>{x.fillStyle='#d8d0be';x.fillRect(0,0,1024,640);x.fillStyle='#8c1a14';x.fillRect(0,0,1024,250);x.textAlign='center';x.fillStyle='#efe7d6';x.font='700 212'+FN;x.fillText('HANGAR 1',512,200);x.fillStyle='#17130f';x.font='700 262'+FN;x.fillText('NO STAFF',512,528);});
   const d=add('door',new THREE.Mesh(quad,lit('uniform sampler2D m;'+lamp,`vec2 a=vec2(w.x,w.y-${Y});float r=abs(fract(a.x/.36)-.5)*.36,n1=texture2D(nT,a*vec2(.55,.07)).r,n2=texture2D(nT,a*.9).g,n3=texture2D(nT,a*vec2(3.3,.35)).b;col=vec3(.058,.074,.074)*(.6+.6*n2);float ru=smoothstep(.52,.74,n1*.7+n3*.35+.22*smoothstep(.9,.0,a.y));col=mix(col,vec3(.085,.034,.014)*(.5+n3),ru*.85);
     vec2 b=(a-vec2(-.62,1.55))/vec2(2.3,2.3)+.5;float o=b.x>0.&&b.x<1.&&b.y>0.&&b.y<1.?texture2D(m,b).a:0.;col=mix(col,vec3(.36,.33,.27)*(.6+.5*n2),o*(1.-.75*smoothstep(.48,.66,n3*.6+n1*.45)));N=normalize(vec3(smoothstep(.030,.012,r)*sign(fract(a.x/.36)-.5)*1.3,0.,1.)+vec3((n2-.5)*.15,(n3-.5)*.10,0.));
     float wt=smoothstep(.56,.72,texture2D(nT,vec2(a.x*2.6,a.y*.16+t*.03)).g);sp=.22+.5*wt;gl=26.+60.*wt;col*=.55+.45*smoothstep(.0,.5,a.y);col*=1.-.55*smoothstep(.42,.12,length((a-vec2(hs,1.25))*vec2(1.,.36)));`,Object.assign({m:{value:one}},U1))));d.scale.set(11,6,1);d.position.set(0,HL+3,0);
   const g=add('door',new THREE.Mesh(quad,lit('uniform vec2 cp[10];'+lamp,`float n1=texture2D(nT,w.xz*.55).r,n2=texture2D(nT,w.xz*3.3).b,n3=texture2D(nT,w.xz*1.6+t*.10).g,wt=smoothstep(.40,.60,texture2D(nT,w.xz*.23).r+.05*(n2-.5));col=vec3(.060,.058,.055)*(.45+.6*n1+.5*n2)*(1.-.45*wt);N=normalize(vec3((n2-.5)*.22*(1.-wt)+(n3-.5)*.10*wt,1.,(n1-.5)*.12+(n3-.5)*.12*wt));sp=.10+.75*wt;gl=20.+90.*wt;
     col*=.35+.65*smoothstep(.0,.16,w.z);for(int i=0;i<10;i++){vec2 e=w.xz-cp[i];float k=smoothstep(.066,.034,length(e))*.75+.5*smoothstep(.05,.0,abs(e.x+e.y*.15))*smoothstep(.16,.02,e.y*-1.)*step(e.y,0.);col*=1.-min(.88,k);sp*=1.-min(.8,k);}`,Object.assign({cp:{value:Array.from({length:10},(_,i)=>new THREE.Vector2(i<9?CX(i):9,CZ(i)))}},U1))));g.rotation.x=-Math.PI/2;g.scale.set(24,24,1);g.position.set(0,HL,12);NO.doorG=g.material.uniforms;
   const s=add('door',new THREE.Mesh(quad,lit('uniform sampler2D m;uniform float sh;'+lamp,'vec3 k=texture2D(m,p).rgb;float n1=texture2D(nT,p*vec2(.9,.5)).r,n2=texture2D(nT,p*vec2(2.2,1.6)+.3).b;vec2 e=min(p,1.-p)*vec2(1.6,1.);float ed=min(e.x,e.y),ru=smoothstep(.70,.80,n1*.5+n2*.4+.24*smoothstep(.09,.0,ed));col=k*k*(.62+.4*n1);col=mix(col,vec3(.10,.035,.012)*(.5+n2),ru);vec2 dr=vec2(p.x*46.,p.y*3.2+t*.10+hash(vec2(floor(p.x*46.),2.))*9.);float r1=hash(vec2(floor(p.x*46.),floor(dr.y))),x=fract(dr.x)-.5,wt=step(.62,r1)*smoothstep(.32,.05,abs(x))*smoothstep(.0,.08,fract(dr.y))*smoothstep(.9,.1,fract(dr.y));N=normalize(N+vec3(-x*1.6*wt,(n2-.5)*.10,0.));sp=.35*(1.-ru)+.9*wt;gl=40.+90.*wt;vec2 rv=abs(p-.5)-vec2(.462,.43);float b=length(rv*vec2(1.6,1.));col=mix(col,vec3(.16,.15,.14),smoothstep(.026,.020,b));col*=1.-.80*sh*smoothstep(-.35,.25,p.x-1.6+sh*1.2);',Object.assign({m:{value:sg},sh:{value:0}},U1))));s.scale.set(.56,.35,1);s.position.set(.80,HL+1.50,.03);NO.sign=s;
   /* nine cups that nobody has touched, and one that is still warm */
   const enamel='float n1=texture2D(nT,q.xy*6.+tint.xy*7.).b;col=vec3(.62,.60,.55)*(.80+.25*n1);col=mix(col,vec3(.020,.045,.13),smoothstep(.0868,.0880,q.y)+smoothstep(.0062,.0045,q.y));col=mix(col,vec3(.02,.018,.02),smoothstep(.80,.81,n1*.8+.2*texture2D(nT,q.xy*17.).g));if(length(q.xz)<.0375&&q.y<.086)col*=.35;sp=.55;gl=90.;',cof='float r=length(q.xz)/.036,n1=texture2D(nT,q.xz*9.+tint.xy*3.).r;col=mix(vec3(.018,.008,.003),vec3(.075,.036,.014),smoothstep(.80,1.,r)*.8+smoothstep(.55,.8,n1)*.4*tint.b);N=normalize(vec3((n1-.5)*.06,1.,(texture2D(nT,q.zx*9.+t*.08).g-.5)*.06));sp=.95;gl=240.;';Object.assign(NO.kit,{enamel,cof});
   const cg=geo(cupG()),dg=new THREE.CircleGeometry(.0366,30);dg.rotateX(-Math.PI/2);dg.translate(0,.0800,0);
   NO.cups=[[0,5],[5,9]].map(([a,b])=>[[cg,enamel],[dg,cof]].map(([g0,f])=>{const m=add('door',new THREE.InstancedMesh(g0,lit(lamp,f,U1),b-a));for(let i=a;i<b;i++){fQ.setFromEuler(fE.set(0,-.6+1.5*hash1(i*3.1),0));fM.compose(fP.set(CX(i),HL,CZ(i)),fQ,fS.setScalar(1));m.setMatrixAt(i-a,fM);m.setColorAt(i-a,col.setRGB(hash1(i+.2),hash1(i+.7),1));}if(a)front(m);return m;}));
   {const T=NO.ten=new THREE.Group(),c=new THREE.Mesh(cg,lit(lamp,enamel,U1)),f=new THREE.Mesh(dg,lit(lamp,cof.replace('tint.b','0.'),U1));T.add(c,f);G.add(T);c.rotation.y=f.rotation.y=-.35;
    /* a glove: four fingers behind the cup, a thumb in front of it, a sleeve */
    const glove=el=>{const Hn=new THREE.Group(),L=[],bend=(r,...p)=>{L.push([new THREE.TubeGeometry(new THREE.CatmullRomCurve3(p.map(a=>new V3(...a))),22,r,12),0,0,0]);for(const a of [p[0],p[p.length-1]])L.push([new THREE.SphereGeometry(r,12,9),...a]);};
    [.019,.0345,.0495,.063].forEach((y,i)=>{const k=.0089-.0006*Math.abs(i-1.4),e=[.006,-.002,-.004,.004][i];bend(k,[.070,y*.9+.007,-.012],[.052,y+.002,-.040],[.022,y,-.0515],[-.012,y-.002,-.0500],[-.034+e,y-.003,-.0335]);});
    bend(.0112,[.074,.060,.016],[.050,.069,.0430],[.022,.071,.0530],[-.002,.069,.0545]);
    L.push([new THREE.SphereGeometry(.040,14,12),.078,.052,.000,.52,1.02,.98],limb([.082,.060,.004],[.135,.118,.050],.028,.030));
    const kn='float k=abs(fract(dot(q,vec3(250.,330.,190.)))-.5)*(.6+.8*texture2D(nT,q.xy*21.).g);col=vec3(.088,.070,.064)*(.66+.75*k)*(.75+.5*texture2D(nT,q.zy*9.).r);sp=.05;gl=10.;';Hn.add(new THREE.Mesh(geo(L),lit(lamp,kn,U1)),new THREE.Mesh(geo([limb([.118,.100,.036],el,.035,.066)]),lit(lamp,'float k=texture2D(nT,q.xy*7.).b;col=vec3(.075,.066,.070)*(.55+.9*k);sp=.06;gl=9.;',U1)));return Hn;};
    const Hn=NO.hand=glove([.30,.32,.21]);T.add(Hn);front(T);
    const Q=NO.walkCup=new THREE.Group();Q.add(c.clone(),f.clone(),glove([.168,.085,.235]));Q.visible=false;NO.g.yard.add(front(Q));}
   {const g=new THREE.CylinderGeometry(.0145,.0145,.0026,30),c=front(add('door',new THREE.Mesh(g,lit(lamp,'float r=length(q.xz)/.0145;col=vec3(.42,.25,.07);N=normalize(N+vec3((texture2D(nT,q.xz*30.).r-.5)*.5,0.,(texture2D(nT,q.xz*34.).g-.5)*.5)*step(.5,N.y)*smoothstep(.95,.8,r));sp=1.2;gl=34.;',U1))));c.position.set(CX(5)+.030,HL+.0016,CZ(5)+.092);NO.coin=c;}
   /* steam */
   NO.steam=[0,1].map(i=>{const e=front(add(i?'yard':'door',new THREE.Mesh(quad,shader({k:{value:.4},sd:{value:i*3.7}},'varying vec2 p;void main(){p=uv;vec4 v=modelViewMatrix*vec4(0.,0.,0.,1.);v.xy+=position.xy*vec2(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz));gl_Position=projectionMatrix*v;}',`uniform float k,sd;varying vec2 p;void main(){float x=(p.x-.5)*2.+(texture2D(nT,vec2(p.y*.35-t*.10+sd,.3+sd)).r-.5)*1.5*p.y,n=texture2D(nT,vec2(p.x*.45+sd,p.y*.55-t*.17)).g;float a=smoothstep(.25+.55*p.y,.0,abs(x))*smoothstep(.0,.10,p.y)*smoothstep(1.,.25,p.y)*smoothstep(.36,.78,n);gl_FragColor=vec4(vec3(.95,.80,.62)*a*k,1.);}`,{blending:THREE.AdditiveBlending}))));e.renderOrder=7;return e;});
   const W=NO.inesB=woman(true);G.add(W.P);W.P.position.set(-.50,HL,.80);W.P.visible=false;}
  Object.assign(NO.kit,{front,lit,tex,cupG,VS});round.n=8;[EMBER,MOON,WARD,YARD,DOOR,DARKEN,VOID].forEach(mirrorOf);
}
/* the things that only the scene after level 30 needs: the room of the voice, the machine that learns it, a storm, and a field of machines that sleep */
function noirStorm(){
  noirDusk();if(NO.storm)return;NO.storm=true;
  const {group,add,shader,geo,quad,turned,round,limb,lit,tex,cupG,enamel,cof,front,VS}=NO.kit,FN='px "Barlow Condensed","Arial Narrow",Arial,sans-serif',Y=HL+'.',M4=new THREE.Matrix4();round.n=18;
  /* ---- the room: a desk at a window, a radio that is on, a cup, and a chair with a coat on it. somebody stands in the door behind us: his shadow is on the wall */
  {const G=group('room'),U1=NO.roomU={dr:{value:1},mx:{value:1.8},ca:{value:0},dl:{value:1},fl:{value:0},cw:{value:0},nd:{value:.3}};
   const L=`uniform float dr,mx,ca,dl,fl,cw,nd;const vec3 LP=vec3(2.3,${HL+1.5},6.5);
float door(vec3 w){vec2 q=w.xy+(LP.xy-w.xy)*(3.4-w.z)/(LP.z-w.z);q.y-=${Y};float g=smoothstep(.0,.012,q.x-1.30)*smoothstep(.0,.014,1.30+.98*dr-q.x)*smoothstep(2.12,2.09,q.y)*step(.004,dr);
 float x=abs(q.x-mx),b=smoothstep(.014,-.008,x-.066-.150*pow(clamp((1.565-q.y)/.26,0.,1.),.62)+.022*smoothstep(1.2,.9,q.y))*step(q.y,1.60),h=smoothstep(1.06,.94,length((q-vec2(mx,1.640))/vec2(.079-.02*smoothstep(1.63,1.54,q.y),.118))),k=smoothstep(.168,.156,x)*smoothstep(.0145,.0065,abs(q.y-1.722+.62*x*x))+smoothstep(.101,.092,x+(q.y-1.72)*.22)*step(1.715,q.y)*smoothstep(1.823,1.813,q.y+.16*x*step(0.,q.x-mx)-.05*x+.012*exp(-x*x*900.));g*=1.-min(1.,max(b,max(h,k)));
 if(w.z<-.52){vec2 c=w.xy+(LP.xy-w.xy)*(-.30-w.z)/(LP.z-w.z);c-=vec2(.40,${Y}+.80);float a=.26*abs(cos(ca))+.075*abs(sin(ca));vec2 e=abs(c)-vec2(a-.05,.27);float s=length(max(e,0.))-.05;g*=mix(.04,1.,smoothstep(-.012,.014,s));}
 return g;}
vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 D=normalize(LP-w),h=normalize(D-V);float g=door(w);vec3 wm=vec3(1.,.66,.33);vec3 c=col*(ambCol+wm*g*max(dot(N,D),0.)*2.1+wm*.012*dr*(1.+N.z));c+=wm*g*sp*pow(max(dot(N,h),0.),gl)*2.;
 vec3 A=vec3(-.255,${Y}+.93,-.93)-w;float d=length(A);A/=d;float a=dl*1.25/(1.+d*d*8.);c+=vec3(1.,.50,.13)*a*(col*max(dot(N,A)*.85+.15,0.)*1.0+sp*pow(max(dot(N,normalize(A-V)),0.),gl)*.8);
 vec3 B=vec3(-.95,${Y}+1.80,-1.50)-w;d=length(B);B/=d;a=(.30+.10*(1.-cw)+fl*4.5)/(1.+d*d*.55);c+=vec3(.42,.58,.85)*a*(col*max(dot(N,B),0.)+sp*pow(max(dot(N,normalize(B-V)),0.),gl)*.9);return c;}`;
   const on=(f,body,o)=>new THREE.Mesh(f,lit(L,body,U1,o)),put=(f,body,x,y,z)=>{const m=add('room',on(f,body));m.position.set(x||0,HL+(y||0),z||0);return m;};
   const wall=put(quad,`vec2 a=vec2(w.x,w.y-${Y});float n1=texture2D(nT,a*vec2(.7,.5)).r,n2=texture2D(nT,a*3.1).b,s=abs(fract(a.x/.19)-.5);col=vec3(.120,.118,.098)*(.62+.5*n1+.25*n2)*(.86+.14*smoothstep(.10,.13,s));if(a.y<.96)col=vec3(.075,.050,.032)*(.6+.8*texture2D(nT,a*vec2(3.,.4)).g)*(.6+.4*smoothstep(.0,.03,abs(fract(a.x/.42)-.5)));if(abs(a.y-.98)<.022){col=vec3(.10,.066,.040);N=normalize(vec3(0.,(a.y-.98)*30.,1.));}sp=.04;`,.5,2.8,-1.6);wall.scale.set(20,6,1);
   const fl=put(quad,'float n=texture2D(nT,w.xz*vec2(.35,2.4)).g,e=abs(fract(w.z/.12)-.5);col=vec3(.050,.032,.020)*(.5+n)*(.5+.5*smoothstep(.49,.46,e));sp=.22;gl=26.;',0,0,1);fl.rotation.x=-Math.PI/2;fl.scale.set(9,6,1);
   /* the window: rain on the glass, and the lamps of a town that go out one after the other */
   const wi=put(quad,`vec2 a=p,f=abs(p-.5);float fr=max(smoothstep(.462,.470,max(f.x,f.y)),smoothstep(.016,.010,min(f.x,abs(p.y-.56))));if(fr>.5){col=vec3(.17,.155,.125)*(.7+.5*texture2D(nT,p*2.).r);N=normalize(vec3((p.x-.5)*.6,(p.y-.5)*.6,1.));sp=.2;}else{
     col=vec3(0.);sp=.0;float r1=texture2D(nT,vec2(p.x*3.4,p.y*.55+t*.035)).g,r2=texture2D(nT,vec2(p.x*7.1+.3,p.y*1.1+t*.07)).b;a+=(vec2(r1,r2)-.5)*vec2(.018,.022);em=mix(vec3(.008,.010,.015),vec3(.020,.026,.040),a.y)*(1.-.5*cw)+fl*vec3(.45,.55,.80)*(.25+.75*a.y);
     for(int i=0;i<3;i++){float k=float(i);vec2 g=a*vec2(6.,6.4)*(1.+.33*k)+k*3.7,id=floor(g),o=fract(g)-.5-(vec2(hash(id+3.1),hash(id+5.7))-.5)*.55;float l=length(o),R=.27-.03*k,b=smoothstep(R,R-.05,l)*(.55+.45*smoothstep(R-.14,R-.03,l)),h=hash(id*1.7+k*9.);
      em+=mix(vec3(1.,.55,.20),vec3(.55,.75,1.),step(.76,hash(id+8.)))*b*step(.50,hash(id+k))*smoothstep(.90,.62,a.y+.18*hash(id+2.))*step(cw,h*.98+.01)*.24;}
     em*=.72+.5*smoothstep(.4,.7,r1);em+=vec3(.05,.07,.10)*smoothstep(.66,.74,r2)*(.35+fl*4.);}`,-.95,1.74,-1.585);wi.scale.set(1.42,1.30,1);
   /* the desk and what lies on it */
   const bx=(w,h,d,x,y,z)=>[new THREE.BoxGeometry(w,h,d),x,y,z];put(geo([bx(2.5,.045,.78,0,.757,-1.19),bx(2.3,.12,.03,0,.67,-.86),bx(.42,.62,.62,-.95,.40,-1.22),bx(.05,.72,.05,1.10,.36,-.88),bx(.05,.72,.05,1.10,.36,-1.5)]),'float n=texture2D(nT,vec2(w.x*.55,w.z*5.+w.y*4.)).g,n2=texture2D(nT,w.xz*1.7).b;col=vec3(.120,.062,.030)*(.45+1.0*n);sp=.30*smoothstep(.25,.6,n2);gl=34.;');
   const rr=(w,h,d,r)=>{const s=new THREE.Shape(),a=w/2-r,b=h/2-r;s.absarc(a,b,r,0,Math.PI/2);s.absarc(-a,b,r,Math.PI/2,Math.PI);s.absarc(-a,-b,r*.4,Math.PI,Math.PI*1.5);s.absarc(a,-b,r*.4,Math.PI*1.5,Math.PI*2);const g=new THREE.ExtrudeGeometry(s,{depth:d-.02,bevelThickness:.01,bevelSize:.01,bevelSegments:4,curveSegments:14});g.translate(0,0,-d/2+.01);return g.index?g.toNonIndexed():g;};
   const dial=tex(1024,512,x=>{x.fillStyle='#000';x.fillRect(0,0,1024,512);x.fillStyle=x.strokeStyle='#fff';x.textAlign='center';x.lineWidth=5;for(const [y,n] of [[150,10],[330,8]]){x.beginPath();x.moveTo(60,y);x.lineTo(964,y);x.stroke();for(let i=0;i<=n*5;i++){const u=60+904*i/(n*5);x.fillRect(u-2,y-(i%5?16:34),4,i%5?16:34);}}x.font='600 56'+FN;['88','92','96','100','104','108'].forEach((t,i)=>x.fillText(t,60+904*i/5,212));['6','7','9','11','13','16'].forEach((t,i)=>x.fillText(t,60+904*i/5,392));x.font='600 50'+FN;x.fillText('SKY RADIO',512,470);});
   const R=put(rr(.60,.335,.24,.05),'float n=texture2D(nT,vec2(q.x*.8,q.y*6.+q.z*6.)).g;col=vec3(.135,.058,.024)*(.45+1.05*n);sp=.62;gl=70.;if(N.z>.6){sp=.10;vec2 g=(q.xy-vec2(-.150,.030))/vec2(.125,.108);float e=length(max(abs(g)-.72,0.))-.28;if(e<0.){float k=abs(fract(q.x*230.)-.5)*abs(fract(q.y*230.)-.5);col=vec3(.150,.105,.050)*(.35+3.*k);sp=.05;float b=abs(fract(q.x/.042)-.5);if(b>.44){col=vec3(.30,.20,.08);sp=.7;}}else if(e<.05){col=vec3(.36,.24,.09);sp=.9;}vec2 d=(q.xy-vec2(.125,.055))/vec2(.130,.072);float f=max(abs(d.x),abs(d.y));if(f<1.){vec2 u=d*.5+.5;float m=texture2D(dm,u).r,nl=smoothstep(.0085,.0055,abs(u.x-(.06+.88*nd)))*step(.05,u.y)*step(u.y,.95);col=vec3(.02);sp=0.;em=vec3(1.,.50,.115)*dl*(.19+.10*exp(-dot(d,d)*1.4)+.26*exp(-pow((u.x-(.06+.88*nd))*7.,2.)))*(1.-.86*m)*(1.-nl)+vec3(.55,.012,.004)*nl*(.05+dl);}else if(f<1.07){col=vec3(.36,.24,.09);sp=.9;}}',-.38,.950,-1.10);
   R.material.uniforms.dm={value:dial};R.material.fragmentShader=R.material.fragmentShader.replace('varying vec3 n,w,q;','uniform sampler2D dm;varying vec3 n,w,q;');
   const kn=[-.325,-.185].map(x=>{const g=new THREE.CylinderGeometry(.026,.029,.034,28);g.rotateX(Math.PI/2);const m=put(g,'float a=atan(q.y,q.x);col=vec3(.045,.028,.018);N=normalize(N+vec3(cos(a),sin(a),0.)*sin(a*26.)*.35*(1.-step(.5,abs(N.z))));sp=.6;gl=40.;if(q.z>.0165&&abs(q.x)<.0026&&q.y>.004)col=vec3(.6,.5,.35);',x+.02,.845,-.968);return m;});NO.knob=kn[1];
   put(geo([[new THREE.CylinderGeometry(.062,.070,.022,28),.54,.79,-1.03],limb([.54,.79,-1.03],[.54,1.00,-1.05],.0085,.0085),limb([.54,1.00,-1.05],[.50,1.075,-1.00],.010,.010)]),'col=vec3(.18,.18,.19)*(.7+.5*texture2D(nT,q.xy*9.).r);sp=1.2;gl=60.;');
   {const g=new THREE.CylinderGeometry(.034,.030,.105,26);g.rotateX(Math.PI/2);const m=put(g,'float a=abs(fract(q.z*120.)-.5),b=abs(fract(atan(q.y,q.x)*5.)-.5);col=vec3(.24,.24,.25)*(.35+1.4*a*b*2.);sp=.9;gl=30.;if(abs(q.z)<.006)col=vec3(.35,.24,.10);',.485,1.10,-.985);m.rotation.set(-.42,.18,0);}
   {const C=NO.lastCup=new THREE.Group(),c=on(geo(cupG()),enamel),dg=new THREE.CircleGeometry(.0366,30);dg.rotateX(-Math.PI/2);dg.translate(0,.0800,0);C.add(c,on(dg,cof.replace('tint.b','0.')));C.position.set(.02,HL+.780,-.955);C.rotation.y=-.5;G.add(C);front(C);const s=NO.lastSteam=front(NO.steam[0].clone());s.material=s.material.clone();s.material.uniforms.t=NO.t;s.material.uniforms.nT.value=NO.tex;G.add(s);}
   {const pg=tex(900,640,x=>{x.fillStyle='#e6dcc2';x.fillRect(0,0,900,640);x.strokeStyle='#8fa3b8';x.lineWidth=2;for(let y=90;y<640;y+=62){x.beginPath();x.moveTo(30,y);x.lineTo(870,y);x.stroke();}x.fillStyle='#1a2030';let r=mulberry(9);['Marco   Jun','Leo   Ada','Rosa','WHO IS PILOT 1?','no bed   no chair','ten cups'].forEach((l,i)=>{let u=70;x.font=(i===3?'italic 700 92px':'italic 58px')+' Georgia,"Times New Roman",serif';for(const ch of l){x.save();x.translate(u,(i<3?142+i*62:i===3?372:334+i*62+0)+r()*7);x.rotate(-.05+r()*.09);x.fillText(ch,0,0);x.restore();u+=x.measureText(ch).width*(.93+.1*r());}if(i<2){x.fillRect(60,120+i*62,u-50,5);}if(i===3){x.fillRect(66,392,u-60,5);x.fillRect(72,402,u-90,4);}});});
    const m=put(quad,'vec3 k=texture2D(pgm,p).rgb;col=k*k*.72*(.8+.3*texture2D(nT,p).r)*(.55+.45*smoothstep(.0,.05,p.x));sp=.02;',.30,.7815,-.985);m.rotation.set(-Math.PI/2,0,.16);m.scale.set(.27,.19,1);m.material.uniforms.pgm={value:pg};m.material.fragmentShader=m.material.fragmentShader.replace('varying vec3 n,w,q;','uniform sampler2D pgm;varying vec3 n,w,q;');const pen=put(geo([limb([.42,.789,-.90],[.505,.789,-.985],.0042,.0042)]),'col=vec3(.03,.04,.10);sp=.9;gl=60.;');front(m);front(pen);}
   /* the chair, and her coat */
   {const C=NO.chair=new THREE.Group();G.add(C);C.position.set(.40,HL,-.30);const pad=(w,h,d,x,y,z)=>{const g=new THREE.SphereGeometry(1,28,18),P=g.attributes.position;for(let i=0;i<P.count;i++){const f=v=>Math.sign(v)*Math.pow(Math.abs(v),.42);P.setXYZ(i,f(P.getX(i))*w,f(P.getY(i))*h,f(P.getZ(i))*d);}g.computeVertexNormals();return [g,x,y,z];};
    const legs=[0,1,2,3,4].flatMap(i=>{const a=i*1.2566,c=Math.cos(a),s=Math.sin(a);return [limb([0,.12,0],[c*.27,.065,s*.27],.024,.016),[new THREE.SphereGeometry(.026,12,8),c*.27,.030,s*.27]];});
    C.add(on(geo([pad(.235,.040,.225,0,.475,0),pad(.215,.180,.026,0,.86,.225)]),'float n=texture2D(nT,q.xy*4.+q.zz*3.).b;col=vec3(.060,.030,.022)*(.6+.8*n);sp=.32;gl=22.;'),on(geo([...legs,[new THREE.CylinderGeometry(.022,.022,.34,14),0,.29,0],limb([0,.44,.08],[0,.52,.235],.016,.016),limb([0,.52,.235],[0,.80,.240],.016,.016),...[-1,1].flatMap(k=>[limb([k*.245,.46,.02],[k*.265,.66,.02],.011,.011),limb([k*.265,.665,.10],[k*.265,.665,-.12],.017,.017)])]),'col=vec3(.085,.080,.075)*(.6+.6*texture2D(nT,q.xy*5.).r);sp=.8;gl=44.;'));
    const nu=36,nv=30,g=new THREE.PlaneGeometry(1,1,nu,nv),P=g.attributes.position,S0=[[.165,.60],[.170,.80],[.180,.96],[.200,1.045],[.236,1.060],[.270,1.030],[.288,.93],[.300,.78],[.318,.60],[.336,.40]].map(([z,y])=>new THREE.Vector2(z,y)),cv=new THREE.SplineCurve(S0);
    for(let i=0;i<P.count;i++){const u=P.getX(i)*2,v=.5-P.getY(i),s=cv.getPoint(v),b=Math.max(0,v-.45)/.55,w=.205+.040*Math.exp(-Math.pow((v-.42)/.13,2))+.050*b,dr=-.035*Math.pow(Math.abs(u),2.6)*Math.exp(-Math.pow((v-.42)/.2,2));
      P.setXYZ(i,u*w,s.y+dr*1.6+(v>.98?.012*Math.sin(u*7):0),s.x+b*(.020*Math.sin(u*8.2+1.)+.011*Math.sin(u*17.+v*4.))-.028*Math.pow(Math.abs(u),4)*(v>.45?1:-1));}g.computeVertexNormals();
    const cloth='float k=abs(fract(dot(q,vec3(300.,340.,210.)))-.5),n1=texture2D(nT,q.xy*vec2(3.2,1.1)+q.zz).r,n2=texture2D(nT,q.xy*vec2(7.5,2.1)+.4).g,n3=texture2D(nT,q.xy*vec2(2.1,5.5)+.7).g;col=vec3(.070,.050,.036)*(.55+.35*k+.65*n1);N=normalize(N+vec3((n2-.5)*1.5+(n1-.5)*.9,(n3-.5)*.9,0.));sp=.035;gl=8.;',
     body=cloth+'if(q.z>.2){float m=abs(q.x+.004*sin(q.y*30.));col*=.45+.55*smoothstep(.0012,.0042,m);if(q.y<.62&&m<.02)N=normalize(N+vec3(sign(q.x)*.7,0.,0.));float h=abs(q.y-.435);col*=.7+.3*smoothstep(.0,.004,h);}',
     sl=[-1,1].flatMap(k=>{const c=new THREE.CatmullRomCurve3([[.196,1.012,.252],[.232,.955,.272],[.256,.84,.290],[.262,.72,.294],[.250,.600,.300]].map(([x,y,z])=>new THREE.Vector3(k*x,y,z))),g=new THREE.TubeGeometry(c,46,.047,18),P=g.attributes.position;
      for(let i=0;i<P.count;i++){const r=Math.floor(i/19)/46,a=c.getPointAt(r),w=1+.055*Math.sin(r*46+k)+.04*Math.sin(r*83)+.10*r,d=[P.getX(i)-a.x,P.getY(i)-a.y,P.getZ(i)-a.z];P.setXYZ(i,a.x+d[0]*w,a.y+d[1]*w,a.z+d[2]*w*.62);}g.computeVertexNormals();return [[g,0,0,0],[new THREE.SphereGeometry(.047,14,10),k*.196,1.012,.252,1,.7,.62]];}),
     hole=[-1,1].map(k=>{const g=new THREE.CircleGeometry(.047,18);g.scale(1.12,.70,1);g.rotateX(Math.PI/2);return [g,k*.250,.606,.300];});
    C.add(on(g,body),on(geo([...sl,(()=>{const c=new THREE.TorusGeometry(.088,.024,12,30,Math.PI*1.2);c.rotateX(Math.PI/2);c.rotateY(-.31);return [c,0,1.062,.226,1.12,1.25,.62];})()]),cloth),on(geo(hole),'col=vec3(.004);sp=0.;'));}}
  /* ---- the machine that learns a voice: a tape that turns, and a tube with two lines of light. the warm one is hers */
  {const G=group('scope'),U1=NO.scopeU={am:{value:1},cy:{value:0},mm:{value:1},hot:{value:0}},TX=.36,TY=1.44;
   const wave=`uniform float am,cy,mm,hot;const vec3 AM=vec3(1.,.50,.12),CY=vec3(.16,.80,1.);
float word(float x){vec3 a=vec3(x-.17,x-.33,x-.68)/vec3(.055,.12,.055),b=vec3(x-.78,x-1.17,x-1.31)/vec3(.07,.065,.10);return exp(-a.x*a.x)*.80+exp(-a.y*a.y)+exp(-a.z*a.z)*.50+exp(-b.x*b.x)*.34+exp(-b.y*b.y)*.72+exp(-b.z*b.z)*.68;}
float env(float x){return ${TAKES.map(a=>`word(x-${a.toFixed(2)})`).join('+')};}
float tone(float x,float k){return sin(x*52.*k)*.50+sin(x*97.*k+1.3)*.27+sin(x*171.*k+.4)*.16+sin(x*23.*k)*.12;}`;
   const L=wave+`vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 c=col*ambCol;vec3 A=vec3(${TX},${HL+TY},.16)-w;float d=length(A);A/=d;float a=1./(1.+d*d*13.);vec3 K=(AM*am+CY*cy)*(.40+.9*env(t))*.75;c+=K*a*(col*max(dot(N,A)*.8+.2,0.)*1.5+sp*pow(max(dot(N,normalize(A-V)),0.),gl)*1.2);
 vec3 B=normalize(vec3(-.62,.55,.55));c+=vec3(1.,.70,.42)*(col*max(dot(N,B),0.)*.40+sp*pow(max(dot(N,normalize(B-V)),0.),gl)*.55)*smoothstep(.75,-.65,w.x);vec3 D=normalize(vec3(.9,.2,.25));c+=vec3(.35,.55,.85)*(col*max(dot(N,D),0.)*.10+sp*pow(max(dot(N,normalize(D-V)),0.),gl)*.3);return c;}`;
   const on=(f,body,x,y,z)=>{const m=add('scope',new THREE.Mesh(f,lit(L,body,U1)));m.position.set(x||0,HL+(y||0),z||0);return m;};
   const txt=tex(1536,1024,x=>{x.fillStyle='#fff';x.textAlign='center';const w=(t,s,a,b)=>{x.font='700 '+s+FN;x.fillText(t,a,b);};w('TAPE 1',50,220,800);w('INES',86,220,890);w('VOICE 2',58,1112,800);w('HALDEN',44,1390,72);['GAIN','PITCH','BREATH'].forEach((t,i)=>w(t,32,930+i*182,985));});
   const pn=on(quad,`vec2 a=vec2(w.x,w.y-${Y}-1.40);float n1=texture2D(nT,a*vec2(1.3,1.3)).r,n2=texture2D(nT,a*9.).b;col=vec3(.050,.060,.058)*(.7+.35*n1+.35*n2);N=normalize(vec3((n2-.5)*.22,(texture2D(nT,a*9.+.4).b-.5)*.22,1.));sp=.30;gl=26.;float s=min(abs(a.x-.085),min(abs(abs(a.y)-.47),abs(abs(a.x)-.755)));col*=.25+.75*smoothstep(.001,.005,s);
     vec2 b=a*vec2(1./1.5,1.)+.5;float tx=b.x>0.&&b.x<1.&&b.y>0.&&b.y<1.?texture2D(lm,b).a:0.;col=mix(col,vec3(.42,.38,.30),tx*.85);vec2 k=abs(abs(a)-vec2(.70,.43));float r=length(k);if(r<.016){col=vec3(.16);sp=.9;N=normalize(vec3(k*20.,1.));if(abs(k.x-k.y)<.0022)col=vec3(.01);}col*=1.-.75*smoothstep(.235,.20,length(a-vec2(${TX},.04)));`,0,1.40,0);pn.scale.set(3.2,1.8,1);
   pn.material.uniforms.lm={value:txt};pn.material.fragmentShader=pn.material.fragmentShader.replace('varying vec3 n,w,q;','uniform sampler2D lm;varying vec3 n,w,q;');
   NO.reel=[-.545,-.165].map((x,i)=>{const m=on(new THREE.CylinderGeometry(.168,.168,.016,64).rotateX(Math.PI/2),`float r=length(q.xy),a=atan(q.y,q.x),h=abs(fract(a/2.0944)-.5)*2.;col=vec3(.34,.34,.35)*(.8+.3*texture2D(nT,vec2(r*7.,a*.1)).g);sp=.9;gl=34.;N=normalize(N+vec3(-sin(a),cos(a),0.)*(texture2D(nT,vec2(r*26.,.3)).b-.5)*.35);float cut=smoothstep(.76,.70,h)*step(.058,r)*step(r,.146);if(cut>.5){float n=texture2D(nT,vec2(r*34.,a*.2)).b;col=vec3(.060,.026,.014)*(.5+n);sp=.45;gl=16.;if(r>${i?'.128':'.100'})col=vec3(.006);}if(r<.030){col=vec3(.10);if(r<.009)col=vec3(.3);}`,x,1.56,.030);return m;});
   on(geo([[new THREE.BoxGeometry(.30,.090,.05),-.355,1.215,.035],[new THREE.CylinderGeometry(.014,.014,.05,18).rotateX(Math.PI/2),-.60,1.255,.03],[new THREE.CylinderGeometry(.014,.014,.05,18).rotateX(Math.PI/2),-.11,1.255,.03],...[.23,.42,.60].map(()=>0).flatMap((_,i)=>[[new THREE.CylinderGeometry(.034,.038,.036,30).rotateX(Math.PI/2),.180+i*.178,1.005,.02]])]),'col=vec3(.055,.056,.060)*(.7+.6*texture2D(nT,q.xy*6.).r);sp=.75;gl=40.;');
   on(geo([limb([-.712,1.54,.030],[-.614,1.255,.030],.0016,.0016),limb([-.60,1.241,.030],[-.11,1.241,.030],.0016,.0016),limb([-.096,1.255,.030],[-.002,1.54,.030],.0016,.0016)]),'col=vec3(.09,.040,.020);sp=.7;gl=20.;');
   on(new THREE.TorusGeometry(.212,.020,18,72),'col=vec3(.030,.031,.034);sp=.95;gl=44.;',TX,TY,.012);
   scopeSay('');NO.sayT=new THREE.CanvasTexture(NO.say);NO.sayT.minFilter=THREE.LinearFilter;NO.sayT.generateMipmaps=false;
   {const m=add('scope',new THREE.Mesh(new THREE.CircleGeometry(.205,72),shader(Object.assign({sm:{value:NO.sayT}},U1),VS,`uniform sampler2D sm;varying vec3 n,w,q;varying vec2 p;varying vec3 tint;${wave}
float ln(float y,float a,float b){float s=(b-a)/.012;float d=abs(y-a)/sqrt(1.+s*s*.9);return .000060/(d*d+.000045)+.0035/(d+.012);}
void main(){vec2 u=q.xy/.205;float r=length(u);u*=1.+.10*r*r;float x=t-(1.-(u.x*.5+.5))*1.35,x1=x+.008;vec3 V=normalize(w-camPos);
 vec3 c=vec3(.0035,.0050,.0050);vec2 g=abs(fract(u*4.)-.5);c+=vec3(.022,.034,.032)*smoothstep(.470,.495,max(g.x,g.y));c+=vec3(.02,.03,.03)*smoothstep(.012,.0,min(abs(u.x),abs(u.y)));
 float e0=env(x)*.30,e1=env(x1)*.30,j=.004*sin(t*120.);float a0=e0*tone(x,1.)+j,a1=e1*tone(x1,1.)+j;float k=1.+.42*mm;float b0=e0*(1.+.45*mm*sin(x*9.))*mix(tone(x,k),sign(tone(x,k))*.62,mm*.8),b1=e1*(1.+.45*mm*sin(x1*9.))*mix(tone(x1,k),sign(tone(x1,k))*.62,mm*.8);
 float ag=.35+.65*smoothstep(-1.,.9,u.x);c+=AM*am*ln(u.y-.30*mm*step(.01,cy)*0.,a0,a1)*ag;vec3 C2=mix(CY,AM,hot);c+=C2*cy*ln(u.y-.0+.46*mm,b0,b1)*ag;
 vec2 y=(u-vec2(.02,.62))/vec2(1.12,.14)+.5;if(y.x>0.&&y.x<1.&&y.y>0.&&y.y<1.)c+=mix(CY,AM,hot)*texture2D(sm,y).r*.85;
 float hz=smoothstep(.55,.95,r);vec2 o=u-vec2(-.42,.50);c+=vec3(.55,.70,.85)*.014*smoothstep(.34,.10,length(o*vec2(.8,1.7)))+vec3(1.,.7,.4)*.018*smoothstep(.1,.0,abs(r-.90))*smoothstep(.2,-.9,u.x);c*=1.-.75*hz;gl_FragColor=vec4(finish(c,V,length(w-camPos)),1.);}`,{transparent:false,depthWrite:true})));m.position.set(TX,HL+TY,.016);NO.tube=m;}
   {const m=on(new THREE.CylinderGeometry(.010,.010,.014,18).rotateX(Math.PI/2),'col=vec3(.1);em=vec3(1.,.05,.02)*(.25+1.6*smoothstep(.1,.5,env(t)));',.655,1.70,.012);NO.rec=m;}}
  /* ---- the storm: a wall of cloud from one end of the world to the other, with light inside it */
  {group('front');const O=COARSE?'':'+abs(texture2D(nT,q*2.7+vec2(.1,-t*.009)).g*2.-1.)*.085';const e=add('front',new THREE.Mesh(quad,shader({as:{value:4},hz:{value:.1},fl:{value:[0,1,2].map(()=>new THREE.Vector4(0,0,0,1))},bt:{value:new THREE.Vector4(0,.4,0,1)}},'uniform float as;varying vec2 p;varying vec3 w;void main(){p=vec2(position.x*as,position.y+.5);w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',
   `uniform vec4 fl[3],bt;uniform float hz;varying vec2 p;varying vec3 w;
float puf(vec2 q){q+=(texture2D(nT,q*.23+vec2(t*.0011,.3)).rg-.5)*.26;return abs(texture2D(nT,q*.21+vec2(t*.0010,-t*.0016)).r*2.-1.)*.62+abs(texture2D(nT,q*.62+vec2(-t*.0016,-t*.0036)).g*2.-1.)*.34+abs(texture2D(nT,q*1.37+vec2(t*.002,-t*.006)).r*2.-1.)*.16${O};}
float jag(float y,float s){return (texture2D(nT,vec2(y*.55+s,s*1.7)).r-.5)*.42+(texture2D(nT,vec2(y*2.6,s*.9)).b-.5)*.060+(texture2D(nT,vec2(y*9.,s)).b-.5)*.014;}
void main(){vec2 q=p;const float e=.022;float n=puf(q),nx=puf(q+vec2(e,0.)),ny=puf(q+vec2(0.,e)),m=texture2D(nT,vec2(q.x*.070+.13,.2)).r,m2=texture2D(nT,vec2(q.x*.21,.55)).g;vec2 g=(vec2(nx,ny)-n)/e;vec3 N=normalize(vec3(-g*.17,1.));
 float top=.70+.34*(m-.5)+.10*(m2-.5)+.17*n,a=smoothstep(top+.02,top-.17,q.y),base=.205+.075*(m2-.5)+.075*n,up=smoothstep(.12,.95,q.y);
 vec3 c=mix(vec3(.0040,.0054,.0085),vec3(.0125,.0165,.0255),up)*(.35+1.35*n);c+=vec3(.030,.042,.066)*max(0.,dot(N,normalize(vec3(-.35,.85,.25))))*(.18+.82*up)*(.35+n);
 float lip=smoothstep(base-.012,base+.015,q.y)*smoothstep(base+.15,base+.015,q.y);c*=1.-.45*lip;c+=vec3(.018,.024,.034)*smoothstep(.034,.0,abs(q.y-base-.010))*n*(.3+1.2*m2);
 for(int i=0;i<3;i++){vec2 v=q-fl[i].xy;v.x*=.8;float L=fl[i].z*exp(-dot(v,v)/fl[i].w),s=clamp(dot(N,normalize(vec3(-v,.16))),0.,1.);c+=mix(vec3(.26,.34,.80),vec3(.88,.90,1.),clamp(L*1.1,0.,1.))*L*(.035+.95*s*s)*(.25+1.15*n)*.86*smoothstep(base-.05,base+.02,q.y);}
 float fs=fl[0].z+fl[1].z+fl[2].z,un=smoothstep(base+.012,base-.045,q.y);if(un>0.){float r=texture2D(nT,vec2(q.x*1.5+q.y*.22,q.y*.10+t*.022)).g,r2=texture2D(nT,vec2(q.x*4.3+q.y*.6,q.y*.16+t*.05)).b;vec3 u=mix(vec3(.026,.033,.045),vec3(.0045,.006,.009),smoothstep(.0,.24,q.y))*(.35+.9*r+.4*r2);u+=vec3(.45,.54,.85)*fs*.060*(.3+r)*exp(-abs(q.x-fl[0].x)*.9);c=mix(c,u,un);}
 if(bt.z>0.){float B=0.;for(int i=0;i<3;i++){float k=float(i),y0=bt.y-(k>.5?.10+.09*k:0.),y=q.y;if(y>y0)continue;float x=bt.x+jag(y,bt.w)-jag(bt.y,bt.w);if(k>.5)x=bt.x+jag(y0,bt.w)-jag(bt.y,bt.w)+(jag(y,bt.w+k*3.1)-jag(y0,bt.w+k*3.1))*1.2+(y0-y)*(k>1.5?-.55:.65);float dx=abs(q.x-x)*(1.+k*1.1);B+=(.000016/(dx*dx+.0000045)+.016/(dx+.035))*(k>.5?.35*smoothstep(y0-.20,y0-.02,y):smoothstep(y0,y0-.05,y));}c+=vec3(.70,.80,1.)*min(B,6.)*bt.z*.55;}
 vec3 V=normalize(w-camPos);c=mix(c,skyBase(vec3(V.x,.035,V.z)),smoothstep(hz+.13,hz-.005,q.y));gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),a);}`)));e.renderOrder=-1;NO.wallC=e;}
  /* ---- the field where the machines sleep: wet ground, and in it every red eye once more */
  {group('field');const f=add('field',new THREE.Mesh(quad,shader({eo:{value:0}},'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',`uniform float eo;varying vec3 w;void main(){vec3 V=normalize(w-camPos);float d=length(w-camPos),n=texture2D(nT,w.xz*.021).r,n2=texture2D(nT,w.xz*.23+t*.04).g,n3=texture2D(nT,w.xz*.8-t*.15).b,pd=smoothstep(.40,.58,n+.10*(n3-.5));vec3 N=normalize(vec3((n2-.5)*.050+(n3-.5)*.035,1.,(n2-.5)*.04+(n3-.5)*.05)),R=reflect(V,N);
    float fr=.05+.95*pow(1.-max(-V.y,0.),4.);vec3 c=vec3(.0036,.0042,.0055)*(.5+n3)*(1.+flash*6.)+skyBase(vec3(R.x,abs(R.y)+.03,R.z))*fr*(.12+.50*pd);
    for(int j=0;j<${COARSE?6:9};j++){float z=-float(j)*${FZ}.+3.4,k=(z-w.z)/min(R.z,-.02);if(k<0.)continue;vec3 h=w+R*k;float i=floor(h.x/${FX}.+.5),dx=h.x-i*${FX}.,dy=h.y-${HL+3.7};if(abs(i)>${FN2}.5)continue;float on=step(float(j)+.6*fract((i+20.)*.618+float(j)*.377),eo);c+=vec3(1.,.085,.030)*on*exp(-dx*dx*1.6-dy*dy*.055)*(.16+.84*pd)*.85*exp(-k*.004);}
    gl_FragColor=vec4(finish(c,V,d),1.);}`,{transparent:false,depthWrite:true})));f.rotation.x=-Math.PI/2;f.scale.set(700,700,1);f.position.set(0,HL,-250);NO.fieldU=f.material.uniforms;}
  round.n=8;[LASTNIGHT,RADIOROOM,FRONT,FIELD].forEach(mirrorOf);
}
/* the things that only the scene after level 40 needs: a cockpit in the last hour of the night, birds, the face of a machine that
   sleeps with a robin on it, and the doors of a hangar */
/* light in hangar 1: three lamps, the moon through a high window, and a red eye. kd: how much of the light outside is left */
const BAYL=`uniform float kd,mo,eo;uniform vec3 lo,ep;vec3 bayL(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 c=col*ambCol*(1.-kd);float e=1.-abs(dot(N,V));
 for(int i=0;i<3;i++){vec3 A=vec3(-200.,509.3,i==0?-13.:i==1?-4.3:5.)-w;float k=i==0?lo.x:i==1?lo.y:lo.z,d=length(A);A/=d;k*=smoothstep(.30,.72,A.y)/(1.+d*d*.075);c+=vec3(1.,.70,.40)*k*(col*max(dot(N,A),0.)*2.4+sp*pow(max(dot(N,normalize(A-V)),0.),gl)*1.3+sp*e*e*e*.10);}
 if(mo>0.){vec3 M=vec3(-.42,.60,-.68),r=w-vec3(-200.,505.72,-4.30);r-=M*dot(r,M);float u=dot(r,vec3(.851,0.,-.525)),v=dot(r,normalize(cross(M,vec3(.851,0.,-.525)))),g=smoothstep(.98,.70,abs(u))*smoothstep(.95,.72,abs(v));
  c+=vec3(.46,.64,1.)*mo*(g*(col*max(dot(N,M),0.)*2.5+sp*pow(max(dot(N,normalize(M-V)),0.),gl)*1.6+e*e*e*(.10+sp*.45)*smoothstep(-.3,.4,dot(N,M)))+e*e*e*(.05+.30*sp)*smoothstep(.0,.8,dot(N,vec3(.86,.42,-.29)))*exp(-dot(w.xz-vec2(-200.,-4.3),w.xz-vec2(-200.,-4.3))*.06)+col*(.022+.022*N.y));}
 if(eo>0.){vec3 E=ep-w;float d=length(E);c+=vec3(1.,.05,.015)*eo*(col*max(dot(N,E/d)*.85+.15,0.)+sp*.012)*.0085/(.012+d*d);}return c;}`;
function noirDawn(){
  noirStorm();if(NO.dawn)return;NO.dawn=true;rosaMake();
  const {group,add,shader,geo,quad,turned,round,limb,reach,head,coat,collar,shoulders,lit,front,tex,VS}=NO.kit,Y=HL+'.',FN='px "Barlow Condensed","Arial Narrow",Arial,sans-serif';round.n=16;
  const curve=(P,z)=>{let i=0;while(i<P.length-2&&z>P[i+1][0])i++;const a=P[i],b=P[i+1],u=Math.max(0,Math.min(1,(z-a[0])/(b[0]-a[0]))),s=u*u*(3-2*u)*.5+u*.5;return a.map((v,k)=>v+(b[k]-v)*s);};
  const skin3=(nu,nv,f)=>{const g=new THREE.PlaneGeometry(1,1,nu,nv),P=g.attributes.position;for(let i=0;i<P.count;i++)P.setXYZ(i,...f(P.getX(i)+.5,.5-P.getY(i)));g.computeVertexNormals();return g;};
  /* ---- the cockpit: of Rosa, and with other paint and black glass it is yours. z -4.1 is where the pilot sits */
  {const G=group('cabin'),U1=NO.cabU={me:{value:0},pl:{value:1},rs:{value:new V3(1,0,0)},wv:{value:0},kd:{value:1},mo:{value:0},eo:{value:0},lo:{value:new V3()},ep:{value:new V3()},clr:{value:0},mi:{value:1}};
   const L=NO.cabL=BAYL+`uniform float me,pl,wv;uniform vec3 rs;vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 D=normalize(vec3(-.10,.05,-1.));float e=1.-abs(dot(N,V)),dn=dot(N,D);
 vec3 c=col*(mix(skyHor*.16+ambCol,skyMid*1.6+skyZen*3.,clamp(N.y*.5+.5,0.,1.))+vec3(1.,.44,.17)*1.25*max(dn,0.));c+=vec3(1.,.47,.20)*(e*e*e*.55*smoothstep(-.45,.5,dn)+sp*.9*pow(max(dot(N,normalize(D-V)),0.),gl));c*=kd;
 vec3 A=vec3(-200.,505.62,-4.95)-w;float d=length(A);A/=d;c+=vec3(1.,.36,.09)*pl*(1.-me)*(col*max(dot(N,A)*.8+.2,0.)+sp*.25*pow(max(dot(N,normalize(A-V)),0.),gl))*.30/(.10+d*d*2.2);return kd<1.?c+bayL(w,N,V,col,sp,gl):eo>0.?c+bayL(w,N,V,col,sp,gl):c;}`;
   const on=(k,g,body,o)=>{const m=new THREE.Mesh(g,lit(L,body,U1,o));m.frustumCulled=false;(k||G).add(m);return m;};
   /* the hull: open under the glass */
   const H=[[-10.2,.04,.04,.04],[-8.6,.40,.26,.30],[-7,.70,.42,.44],[-5.6,.90,.53,.54],[-4,1.02,.57,.60],[-2.4,1.14,.66,.62],[-1.2,1.28,.92,.62],[1.5,1.55,.98,.60]];
   const nm=tex(1024,512,x=>{x.fillStyle='#000';x.fillRect(0,0,1024,512);x.fillStyle='#fff';x.textAlign='center';x.font='700 190'+FN;x.fillText('ROSA',512,190);x.font='700 210'+FN;x.fillText('PILOT 1',512,456);});
   const hull=on(null,skin3(90,64,(u,v)=>{const z=-10.2+11.7*u,a=(v*1.5-.25)*Math.PI,[,w,up,d]=curve(H,z),c=Math.cos(a),s=Math.sin(a);let y=(s>0?up:d)*Math.sign(s)*Math.pow(Math.abs(s),.8);const k=eS(-6.3,-5.9,z)*(1-eS(-2.1,-1.5,z));return [w*Math.sign(c)*Math.pow(Math.abs(c),.75),y>.56?y+(.56-y)*k:y,z];}),
    `float n=texture2D(nT,q.zy*vec2(.35,1.3)).r,n2=texture2D(nT,q.zy*vec2(1.7,4.)).b;vec3 a=vec3(.36,.030,.020),b=vec3(.58,.50,.38),m=vec3(.50,.52,.55);float cream=smoothstep(.012,.0,abs(q.y+.02)-.045)+smoothstep(.006,.0,abs(q.y+.115)-.012);
     col=mix(mix(a,b,cream),mix(m,vec3(.10,.11,.13),cream),me)*(.62+.45*n+.22*n2);float sg=sign(q.x)*mi;vec2 u=vec2(.5-sg*(q.z+4.32)/1.25,(q.y-.215)/.26*.5+.25);if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<.5){float k=texture2D(nm,vec2(u.x,u.y+(1.-me)*.5)).r*step(.18,texture2D(nT,q.zy*3.).b);col=mix(col,mix(b*1.15,vec3(.03),me),k*.92);}
     float ln=min(min(abs(fract(q.z/1.18+.2)-.5)*1.18,abs(q.y-.40)),abs(q.y+.30));col*=.35+.65*smoothstep(.002,.007,ln);float rv=length(vec2(abs(fract(q.z/.085)-.5)*.085,ln-.030));col*=.72+.28*smoothstep(.004,.008,rv);col*=1.-.35*smoothstep(.55,.72,n2)*smoothstep(.1,-.3,q.y);
     sp=.32;gl=34.;if(q.y>.553&&q.z>-6.15&&q.z<-1.75&&abs(q.x)<.62){col=vec3(.006);sp=0.;N=-V;em=vec3(1.,.36,.09)*.030*pl*(1.-me)*exp(-length(q.xz-vec2(0.,-4.8))*2.6);}`);hull.material.uniforms.nm={value:nm};hull.material.fragmentShader=hull.material.fragmentShader.replace('varying vec3 n,w,q;','uniform sampler2D nm;uniform float mi;varying vec3 n,w,q;');
   /* the glass, and what holds it */
   const C=[[-6.2,.10,.0],[-5.85,.28,.20],[-5.3,.43,.50],[-4.6,.53,.68],[-3.8,.55,.73],[-3,.52,.62],[-2.3,.43,.40],[-1.7,.20,.10]],arc=(z,r,k)=>{const [,w,h]=curve(C,z),c=new THREE.CatmullRomCurve3(Array.from({length:25},(_,i)=>{const a=Math.PI*i/24;return new V3((w+.004)*Math.cos(a),.555+(h+.004)*Math.sin(a),z+k*Math.sin(a));}));return new THREE.TubeGeometry(c,60,r,10);};
   const cg=skin3(70,44,(u,v)=>{const z=-6.2+4.5*u,a=v*Math.PI,[,w,h]=curve(C,z);return [w*Math.cos(a),.555+h*Math.pow(Math.sin(a),.92),z];});
   const rail=[-1,1].map(s=>new THREE.TubeGeometry(new THREE.CatmullRomCurve3(Array.from({length:18},(_,i)=>{const z=-6.2+4.5*i/17;return new V3(s*(curve(C,z)[1]+.012),.560,z);})),70,.024,8));
   on(null,geo([[arc(-5.30,.026,.10),0,0,0],[arc(-2.95,.030,0),0,0,0],...rail.map(g=>[g,0,0,0])]),'col=mix(vec3(.20,.022,.016),vec3(.24,.25,.27),me)*(.6+.6*texture2D(nT,q.zy*2.).r);float b=length(vec2(abs(fract(q.z/.16)-.5)*.16,(q.y-.565)));if(q.y<.60)col*=.5+.5*smoothstep(.006,.010,b);sp=.8;gl=40.;');
   const gl=on(null,cg,'');gl.material=shader(U1,VS,`uniform float me,pl,wv,clr;uniform vec3 rs;varying vec3 n,w,q;
vec3 drp(vec2 u,float s,float dn){vec2 g=u*s;g.x*=.62;float row=floor(g.y);g.x-=t*(.05+.45*hash(vec2(row,3.)))*step(.62,hash(vec2(row,9.)));vec2 id=floor(g),f=fract(g)-.5-(vec2(hash(id+3.),hash(id+7.))-.5)*.5;f.x*=1.25;float h=hash(id+1.),z=.06+.20*h*h;return vec3(f/z,step(dn,hash(id))*smoothstep(z,z*.74,length(f)));}
void main(){vec3 N=normalize(n),V=normalize(w-camPos);if(dot(N,V)>0.)N=-N;vec2 du=vec2(q.z,atan(q.y-.555,abs(q.x))*.56);float r1=texture2D(nT,vec2(q.z*.30-t*.05,q.y*1.9+q.x*.6)).g,r2=texture2D(nT,vec2(q.z*.9-t*.16,q.y*4.6+q.x)).b,r3=texture2D(nT,vec2(q.z*.10,q.y*.3+q.x*.2)).r;
     vec3 d1=drp(du,17.,.42),d2=drp(du+3.7,36.,.36);if(d2.z>d1.z)d1=d2;float dr=d1.z,run=smoothstep(.60,.80,texture2D(nT,vec2(q.z*.16-t*.03,du.y*7.)).g);vec3 dc=mix(vec3(.004),skyHor*1.15,smoothstep(.35,-.85,d1.y))+vec3(1.,.8,.6)*.8*smoothstep(.34,.12,length(d1.xy-vec2(-.30,.38)));
     vec3 M=normalize(N+vec3(0.,(r2-.5)*.05,(r1-.5)*.05)*(1.-.72*me)),R=reflect(V,M);float e=1.-abs(dot(M,V)),f=.045+.955*e*e*e*e;vec3 sk=skyBase(vec3(R.x,abs(R.y)+.004,R.z))*1.25;float hz=R.y;
     vec3 cl=mix(skyHor*.10+ambCol*1.6,skyHor*.42+ambCol*2.6,smoothstep(.35,.7,texture2D(nT,R.xz/max(-R.y,.05)*.10+t*.004).r));vec3 c=mix(cl,sk,smoothstep(-.02,.015,hz));
     if(me>.5){vec3 a=normalize(rs),ux=normalize(cross(vec3(0.,1.,0.),a)),uy=cross(a,ux);float da=dot(R,a);
      if(da>.05){vec2 u=vec2(dot(R,ux)*4.4,dot(R,uy)*1.25)/da;/* her jet, small, in your glass: and a hand */
       float b=length((u-vec2(0.,0.))*vec2(1.,5.6+4.*max(0.,u.x)))-.95,fn=max(max(-(u.x-.52),(u.x-.90)),max(-(u.y-.02),u.y-.46+.9*abs(u.x-.80))),cb=length((u-vec2(-.42,.09))*vec2(1.,1.35))-.20,wg=max(abs(u.y+.03)-.034,abs(u.x-.25)-.62);float s=min(min(b*.12,fn),min(cb,wg)),aa=.018;
       vec3 jc=vec3(.30,.030,.020)*(.35+.9*smoothstep(-.05,.10,u.y))+vec3(1.,.42,.16)*.55*smoothstep(-.4,-1.,u.x);jc=mix(jc,vec3(.25,.13,.06)*.6,smoothstep(aa,-aa,cb));
       vec2 h=u-vec2(-.40+.05*sin(wv),.17);h=mat2(cos(.45*sin(wv)),-sin(.45*sin(wv)),sin(.45*sin(wv)),cos(.45*sin(wv)))*h;jc=mix(jc,vec3(1.,.62,.32)*.9,smoothstep(.014,.004,max(abs(h.x)-.014,abs(h.y)-.062))*step(.5,abs(wv)));
       c=mix(c,jc,smoothstep(aa,-aa,s));c+=vec3(1.,.50,.20)*(exp(-dot(u-vec2(.05,-.10),u-vec2(.05,-.10))*160.)*.9+exp(-dot(u-vec2(.05,-.10),u-vec2(.05,-.10))*14.)*.14);}
      c=mix(vec3(dot(c,vec3(.33))),c,.72)*(.34+.66*e*e)+vec3(.002,.0025,.004);c*=.9+.25*r3;c+=run*skyHor*.035;c=mix(c,dc*.75,dr*.85*(1.-clr));gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.-clr*(.955-.45*e*e*e));}
     else{float al=clamp(f*.8+run*.05,0.,1.);c=mix(c,dc,dr);al=mix(al,.62,dr);gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),al);}}`);gl.renderOrder=6;NO.cabGlass=gl;
   /* what is under the glass: a seat, a hood over the instruments, and Rosa */
   const I=NO.cabIn=new THREE.Group();G.add(I);const pad=(w,h,d,x,y,z)=>{const g=new THREE.SphereGeometry(1,28,18),P=g.attributes.position;for(let i=0;i<P.count;i++){const f=v=>Math.sign(v)*Math.pow(Math.abs(v),.40);P.setXYZ(i,f(P.getX(i))*w,f(P.getY(i))*h,f(P.getZ(i))*d);}g.computeVertexNormals();return [g,x,y,z];};
   on(I,geo([pad(.135,.190,.050,0,.87,-3.905),pad(.23,.18,.05,0,.60,-3.86),pad(.30,.085,.22,0,.585,-5.10),[new THREE.TorusGeometry(.036,.010,8,20),-.075,1.075,-3.905],[new THREE.TorusGeometry(.036,.010,8,20),.075,1.075,-3.905]]),'if(me>.5&&q.y>1.038)discard;float s=step(.5,fract((q.x+q.y)*22.));col=q.y>1.045?mix(vec3(.02),vec3(.55,.36,.03),s):vec3(.030,.027,.025)*(.6+.8*texture2D(nT,q.xy*3.).g);sp=.10;gl=14.;');
   const P=new THREE.Group(),k=.90,by=.935-1.700*k;P.position.set(0,by,-4.12);P.scale.setScalar(k);I.add(NO.rosaP=P);
   on(P,geo([coat(.20),collar,...shoulders,...reach([.185,1.375,0],[.26,1.13,-.10],[.16,1.12,-.36])]),'float n1=texture2D(nT,q.xy*vec2(5.,2.)).g,n2=texture2D(nT,q.xy*vec2(2.1,7.)).r;col=vec3(.115,.075,.040)*(.5+.6*n1+.4*n2);N=normalize(N+vec3((n1-.5)*.7,(n2-.5)*.6,0.));float b=abs(abs(q.x)-.105);if(b<.022&&q.y>1.1&&q.y<1.47)col=vec3(.030,.034,.028)*(.6+abs(fract(q.y*90.)-.5));sp=.05;gl=10.;');
   const Hd=NO.rosaHead=new THREE.Group();Hd.position.set(0,1.700,-.005);P.add(Hd);const vis=NO.helm[1].geometry,sh=NO.helm[0].geometry;
   const flip=o=>{o.rotation.y=Math.PI;return o;};flip(on(Hd,sh,'float s=abs(q.x),k=texture2D(nT,q.xy*1.9+.3).b,k2=texture2D(nT,q.zy*3.7).g;col=mix(vec3(.58,.50,.38),vec3(.42,.035,.022),smoothstep(.034,.030,s)*step(-.02,q.y)+smoothstep(-.046,-.052,q.y));col*=.66+.5*k;col=mix(col,vec3(.05,.045,.04),smoothstep(.72,.80,k2)*.6);sp=.45;gl=54.;'));
   flip(on(Hd,vis,'vec3 R=reflect(V,N);float e=1.-abs(dot(N,V));col=vec3(.010,.008,.008);sp=.9;gl=120.;em=skyBase(vec3(R.x,abs(R.y)+.01,R.z))*(.09+.9*e*e*e)*step(-.075,q.y);'));
   flip(on(Hd,geo([[new THREE.SphereGeometry(.060,18,14),0,-.098,.098,.92,.85,.95],[new THREE.CylinderGeometry(.026,.030,.05,14),0,-.120,.150],[new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[0,-.13,.165],[.02,-.20,.17],[.05,-.28,.12],[.06,-.36,.06]].map(a=>new V3(...a))),30,.015,9),0,0,0]]),'col=vec3(.050,.055,.050)*(.6+.8*step(.5,fract(q.y*70.))*step(q.y,-.14));sp=.25;gl=20.;'));
   /* the left arm, and a glove with five fingers */
   on(P,geo([limb([-.185,1.375,0],[-.335,1.235,-.045],.070,.058),[new THREE.SphereGeometry(.060,12,9),-.335,1.235,-.045]]),'col=vec3(.115,.075,.040)*(.6+.8*texture2D(nT,q.xy*5.).g);sp=.05;gl=10.;');
   const A=NO.rosaArm=new THREE.Group();A.position.set(-.335,1.235,-.045);P.add(A);on(A,geo([limb([0,0,0],[-.015,.205,-.03],.057,.044),[new THREE.CylinderGeometry(.052,.049,.05,16),-.016,.215,-.031]]),'col=q.y>.188?vec3(.060,.028,.012):vec3(.115,.075,.040);col*=.6+.8*texture2D(nT,q.zy*6.).g;sp=.08;gl=12.;');
   const Hn=NO.rosaHand=new THREE.Group();Hn.position.set(-.017,.235,-.032);A.add(Hn);const F=[];[[-.034,.085,.115,-.20],[-.012,.093,.132,-.06],[.011,.091,.126,.06],[.032,.080,.100,.20]].forEach(([z,y,l,a])=>{const b=[.0,y+Math.cos(a)*l*.55,z+Math.sin(a)*l*.55],e=[-.010,y+Math.cos(a)*l*.98,z+Math.sin(a)*l*.98];F.push(limb([0,y-.02,z*.92],b,.0128,.0118),[new THREE.SphereGeometry(.0118,9,7),...b],limb(b,e,.0118,.0100),[new THREE.SphereGeometry(.0102,9,7),...e]);});
   F.push(limb([.0,.030,-.030],[-.012,.070,-.072],.0165,.0135),[new THREE.SphereGeometry(.0135,9,7),-.012,.070,-.072],limb([-.012,.070,-.072],[-.020,.108,-.082],.0135,.0105),[new THREE.SphereGeometry(.0105,9,7),-.020,.108,-.082]);
   on(Hn,geo([pad(.0185,.050,.043,0,.045,0),limb([0,-.03,0],[0,.02,0],.036,.036),...F]),'float n=texture2D(nT,q.zy*9.).g;col=vec3(.235,.120,.050)*(.55+.8*n);col*=.7+.3*smoothstep(.0,.004,abs(abs(q.z)-.022));sp=.16;gl=16.;');
   front(G);}
  /* ---- birds, far away: a body and two wings that bend */
  {group('birds');const n=NO.birdN=COARSE?46:84,v=[0,0,-.36,.045,.0,-.05,0,.03,-.05,0,0,-.36,0,.03,-.05,-.045,0,-.05,.045,0,-.05,0,0,.34,0,.03,-.05,-.045,0,-.05,0,.03,-.05,0,0,.34,.05,0,.26,0,0,.20,-.05,0,.26];
   for(const s of [-1,1])for(const [a,b,c] of [[[.02,-.14],[.27,-.20],[.02,.10]],[[.27,-.20],[.27,.03],[.02,.10]],[[.27,-.20],[.66,.10],[.27,.03]]])v.push(...[a,b,c].flatMap(p=>[s*p[0],.01,p[1]]));
   const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(v,3));g.setAttribute('ph',new THREE.InstancedBufferAttribute(Float32Array.from({length:n},(_,i)=>hash1(i*2.7+.4)),1));
   const m=add('birds',new THREE.InstancedMesh(g,shader({lt:{value:new V3(.02,.02,.025)}},`attribute float ph;uniform float t;varying float d;void main(){vec3 p=position;float s=abs(p.x),f=t*(9.+4.*ph)+ph*40.,g=.35+.65*smoothstep(-.35,.25,sin(t*1.1+ph*23.)),a=sin(f)*.95*g+.18,b=sin(f-.85)*1.15*g-.05;p.y+=s<.27?s*a:.27*a+(s-.27)*b;p.x*=1.-.18*abs(a);vec4 w=modelMatrix*instanceMatrix*vec4(p,1.);d=length(w.xyz-cameraPosition);gl_Position=projectionMatrix*viewMatrix*w;}`,
    'uniform vec3 lt;varying float d;void main(){vec3 c=mix(lt+ambCol*.3,skyHor*.8,1.-exp(-d*fogK));gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}',{transparent:false,depthWrite:true}),n));NO.birds=m;}
  /* ---- the face of a machine: a lens as large as a plate, and on it a robin */
  {const G=group('perch'),U1=NO.perchU={on:{value:0},fw:{value:0},wt:{value:1}};G.position.set(8.5,HL+1.62,11);
   const L=`uniform float on,fw,wt;vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 D=normalize(vec3(.62,.20,-.76)),K=normalize(vec3(-.5,.75,.45));float e=1.-abs(dot(N,V));vec3 R=reflect(V,N);
 vec3 c=col*(mix(ambCol*.6,skyMid*.9+skyHor*.45,clamp(N.y*.5+.5,0.,1.))+vec3(1.,.62,.36)*1.7*max(dot(N,D),0.)+vec3(.45,.55,.75)*.22*max(dot(N,K),0.));c+=vec3(1.,.60,.34)*(sp*1.6*pow(max(dot(N,normalize(D-V)),0.),gl)+e*e*e*.30*smoothstep(-.3,.6,dot(N,D)));c+=skyBase(vec3(R.x,abs(R.y)+.02,R.z))*sp*(.05+.95*e*e*e*e)*.75;
 vec3 A=vec3(8.5,${Y}+1.60,12.05)-w;float d=length(A);c+=vec3(1.,.05,.015)*on*(col*1.15+sp*.05)*max(dot(N,A/d)*.6+.4,0.)*.10/(.02+d*d);return c;}`;
   const on=(k,g,body)=>{const m=new THREE.Mesh(g,lit(L,body,U1));m.frustumCulled=false;(k||G).add(m);return m;},drops='vec2 dg=(q.xz+q.yy*vec2(.3,.7))*46.;vec2 di=floor(dg);vec2 df=fract(dg)-.5-(vec2(hash(di+3.),hash(di+7.))-.5)*.5;float dl=length(df),dz=.10+.24*hash(di+1.);float dm=step(.62,hash(di))*smoothstep(dz,dz-.06,dl)*wt*smoothstep(.0,.5,n.y);N=normalize(N+dm*vec3(df.x,0.,df.y)*3.2);';
   const H=[[-2.6,.62,.50],[-1.2,.56,.46],[-.2,.47,.39],[.45,.37,.31],[.80,.27,.235],[.98,.185,.165],[1.02,.150,.135]];
   on(null,skin3(60,72,(u,v)=>{const z=-2.6+3.62*u,a=v*Math.PI*2,[,w1,h1]=curve(H,z),c=Math.cos(a),s=Math.sin(a);return [w1*Math.sign(c)*Math.pow(Math.abs(c),.86),h1*Math.sign(s)*Math.pow(Math.abs(s),.86),z];}),
    drops+'float n1=texture2D(nT,q.xz*1.3).r,n2=texture2D(nT,q.xz*6.).b;col=vec3(.020,.021,.024)*(.6+.7*n1);float ln=min(min(abs(q.z-.62),abs(q.z+.10)),min(abs(abs(q.x)-.16)+step(.62,q.z),abs(abs(atan(q.y,q.x)-1.57)-1.35)*.3));col*=.25+.75*smoothstep(.0015,.005,ln);float rv=length(vec2(abs(fract(q.x/.052)-.5)*.052,abs(q.z-.585)));rv=min(rv,length(vec2(abs(fract(q.x/.052)-.5)*.052,abs(q.z+.065))));col+=vec3(.03)*smoothstep(.0065,.0045,rv);sp=.42+.3*n2+dm*.9;gl=44.;');
   const tor=(r,a,z)=>[new THREE.TorusGeometry(r,a,14,64),0,0,z];on(null,geo([tor(.132,.017,1.030),tor(.112,.008,1.052),...Array.from({length:10},(_,i)=>{const a=i*.6283,g=new THREE.CylinderGeometry(.0052,.0052,.006,6);g.rotateX(Math.PI/2);return [g,Math.cos(a)*.132,Math.sin(a)*.132,1.048];})]),'col=vec3(.055,.056,.060)*(.7+.5*texture2D(nT,q.xy*7.).r);sp=1.1;gl=60.;');
   const ln=on(null,quad,'');ln.scale.set(.224,.224,1);ln.position.set(0,0,1.044);ln.material=shader(U1,VS,`uniform float on,fw,wt;varying vec3 w;varying vec2 p;void main(){vec2 u=(p-.5)*2.;float r=length(u);if(r>1.)discard;float a=atan(u.y,u.x);vec3 N=normalize(vec3(u*.62,.8)),V=normalize(w-camPos),R=reflect(V,N);float e=1.-abs(dot(N,V));
     vec3 c=vec3(.0015,.002,.003);for(int i=0;i<4;i++){float k=.86-.19*float(i);c+=vec3(.010,.012,.016)*smoothstep(.022,.0,abs(r-k))*(.5+.5*sin(a*2.+float(i)*1.7));}
     vec3 sk=skyBase(vec3(R.x,abs(R.y)+.01,R.z));float hz=R.y-.02;sk*=smoothstep(-.05,.03,hz)*.85+.15;c+=sk*(.05+.75*e*e)*1.0;c+=vec3(.75,.85,1.)*.18*smoothstep(.20,.08,length((u-vec2(-.38,.46))*vec2(.6,1.6)));
     /* the smoke of five jets, far above it */
     if(fw>0.){vec2 s=u-vec2(.10,.24);float l=length(s),b=atan(s.y,s.x);for(int i=0;i<5;i++){float an=.35+1.2566*float(i)+.10*sin(float(i)*3.),dd=abs(sin((b-an)*.5))*2.*l;float g=smoothstep(.030+.03*l,.0,dd)*smoothstep(fw*.52,fw*.40,l)*step(cos(b-an),1.)*smoothstep(.0,.05,l);vec3 k=i==0?vec3(1.,.20,.12):i==1?vec3(1.,.50,.14):i==2?vec3(.95):i==3?vec3(.16,.75,.70):vec3(1.,.78,.20);c+=k*g*.34*(1.-.8*on);}}
     float ir=.10+.20*on;c+=vec3(1.,.045,.012)*on*(exp(-r*r*34.)*2.6+exp(-r*r*5.)*.30+.55*smoothstep(.035,.0,abs(r-ir-.10))*(.6+.4*sin(a*24.))+.10*smoothstep(.05,.0,abs(r-.67)));c+=vec3(1.,.75,.6)*on*exp(-r*r*420.)*2.;
     c*=smoothstep(1.,.97,r)*.9+.1;gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}`,{transparent:false,depthWrite:true});
   const gw=new THREE.Sprite(new THREE.SpriteMaterial({map:NO.torch[0].material.map,color:0xff1a08,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,opacity:0}));gw.position.set(0,0,1.10);gw.scale.setScalar(.9);G.add(gw);NO.perchGlow=gw;
   /* the robin. it looks towards -z, and stands on y 0 */
   const B=NO.robin=new THREE.Group();G.add(B);const el=(x,y,z,sx,sy,sz,rx,ry)=>{const g=new THREE.SphereGeometry(1,26,18);g.scale(sx,sy,sz);g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx||0,ry||0,0)));return [g,x,y,z];};
   const fe='float f1=texture2D(nT,vec2(q.x*11.+q.y*5.,q.z*5.+q.y*9.)).b,f2=texture2D(nT,q.zy*vec2(16.,30.)+q.x*9.).g;N=normalize(N+vec3((f1-.5)*.7,(f2-.5)*.7,(f1-f2)*.5));';
   on(B,geo([el(0,.0545,.004,.0295,.0285,.043,.55),el(0,.0635,-.016,.0265,.0270,.0270)]),fe+'float o=length((q-vec3(0.,.072,-.040))*vec3(1.,.85,.8));vec3 bk=vec3(.115,.085,.050),be=vec3(.62,.58,.50),br=vec3(.78,.165,.022);col=mix(be,bk,smoothstep(.036,.056,q.y+q.z*.55));col=mix(br,col,smoothstep(.034,.043,o+(f1-.5)*.012));col*=.45+.9*f2;sp=.05;gl=9.;');
   const bh=NO.robinHead=new THREE.Group();bh.position.set(0,.083,-.022);B.add(bh);
   on(bh,geo([el(0,.0075,-.004,.0212,.0205,.0225)]),fe+'float o=length((q-vec3(0.,.002,-.020))*vec3(1.,1.,.9));col=mix(vec3(.78,.165,.022),vec3(.120,.090,.052),smoothstep(.0190,.0235,o+(f1-.5)*.006));col*=.5+.85*f2;sp=.05;gl=9.;');
   {const c=new THREE.ConeGeometry(.0040,.0150,10);c.rotateX(-Math.PI/2);on(bh,geo([[c,0,.0050,-.0320,1,.75,1]]),'col=vec3(.030,.024,.020);sp=.5;gl=30.;');on(bh,geo([-1,1].map(s=>el(s*.0172,.0098,-.0135,.0038,.0040,.0040))),'col=vec3(.004);sp=2.2;gl=160.;em=vec3(.9,.8,.7)*smoothstep(.0020,.0010,length(q-vec3(sign(q.x)*.0200,.0125,-.0125)));');}
   {const T=new THREE.BoxGeometry(.017,.0035,.060);T.applyMatrix4(new THREE.Matrix4().makeRotationX(-.22));on(B,geo([[T,0,.0480,.066]]),fe+'col=vec3(.100,.072,.042)*(.5+.9*f2);sp=.05;');}
   NO.robinWing=[-1,1].map(s=>{const W=new THREE.Group();W.position.set(s*.021,.068,-.010);B.add(W);on(W,geo([el(s*.0065,-.012,.022,.0065,.0185,.0400,.42)]),fe+'float b=abs(fract((q.z*.8-q.y*1.6)*95.)-.5);col=vec3(.105,.076,.044)*(.45+.6*f2+.5*smoothstep(.05,.22,b));sp=.06;gl=9.;');return W;});
   on(B,geo([-1,1].flatMap(s=>[limb([s*.0095,.034,.004],[s*.0110,.0015,-.002],.0014,.0012),...[-.5,0,.5].map(a=>limb([s*.0110,.0015,-.002],[s*.0110+.012*Math.sin(a),.0010,-.002-.013*Math.cos(a)],.0012,.0008)),limb([s*.0110,.0015,-.002],[s*.0110,.0010,.008],.0012,.0008)])),'col=vec3(.085,.040,.022);sp=.3;gl=20.;');
   front(G);}
  /* ---- the doors of the hangar, and four people on their way to the light. the doors stand on z 0 */
  {const G=group('gate'),U1=NO.gateU={op:{value:.2},pp:{value:[0,1,2,3].map(()=>new THREE.Vector4(0,-99,1.8,.19))},sn:{value:new V3(.03,.112,-1)}};
   const DH=15,sky2='vec3 out1(vec3 R){vec3 s=normalize(sn);float d=dot(normalize(R),s);return skyBase(vec3(R.x,abs(R.y)+.004,R.z))+vec3(1.,.52,.20)*(smoothstep(.9935,.9950,d)*2.6+pow(max(d,0.),60.)*.8);}';
   const f=add('gate',new THREE.Mesh(quad,shader(U1,'varying vec3 w;void main(){w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}',`uniform float op;uniform vec4 pp[4];uniform vec3 sn;varying vec3 w;${sky2}
void main(){vec3 V=normalize(w-camPos);float d=length(w-camPos),n=texture2D(nT,w.xz*.045).r,n2=texture2D(nT,w.xz*.31).g,n3=texture2D(nT,w.xz*1.9).b;vec3 N=normalize(vec3((n2-.5)*.020+(n3-.5)*.018,1.,(n2-.5)*.020+(n3-.5)*.022)),R=reflect(V,N);float fr=.045+.955*pow(1.-max(-V.y,0.),4.),wt=smoothstep(.38,.60,n);
 vec3 al=vec3(.050,.046,.044)*(.55+.5*n3+.3*n2);vec2 tl=abs(fract(w.xz/6.)-.5)*6.;al*=.55+.45*smoothstep(2.985,2.96,max(tl.x,tl.y));if(abs(abs(w.x)-1.6)<.05&&w.z>.3)al=mix(al,vec3(.30,.20,.05),.6*step(.2,n3));
 vec3 S=normalize(sn);float in1=step(0.,w.z);float x0=w.x+S.x/-S.z*w.z,h0=w.z*S.y/-S.z;float lt=mix(1.,smoothstep(.05+w.z*.006,-.05-w.z*.006,abs(x0)-op)*step(h0,${DH}.),in1),sh=1.;
 for(int i=0;i<4;i++){float dz=w.z-pp[i].y;if(dz<0.)continue;float xx=abs(w.x+S.x/-S.z*dz-pp[i].x),hh=dz*S.y/-S.z,pe=.012+dz*.010,wd=hh<pp[i].z*.47?pp[i].w*.62:hh<pp[i].z*.86?pp[i].w:pp[i].w*.52;sh*=1.-smoothstep(wd+pe,wd-pe,xx)*smoothstep(pp[i].z+pe*.5,pp[i].z-pe*.5,hh);}
 lt*=sh;vec3 c=al*(vec3(1.,.46,.17)*lt*1.5+skyHor*.05*exp(-max(w.z,0.)*.05)*min(1.,op*.2)*in1+(skyHor*.35+ambCol)*(1.-in1));
 /* what the wet floor shows */
 vec3 o=out1(R);float ok=1.;if(w.z>0.){float k=(0.-w.z)/min(R.z,-.02);vec3 h=w+R*k;ok=smoothstep(.06,-.06,abs(h.x)-op)*step(h.y-${Y},${DH}.);for(int i=0;i<4;i++){float kz=(pp[i].y-w.z)/min(R.z,-.02);if(kz<0.)continue;vec3 q=w+R*kz;float y=q.y-${Y},wd=y<pp[i].z*.47?pp[i].w*.60:y<pp[i].z*.86?pp[i].w:pp[i].w*.5;ok*=1.-smoothstep(.03,-.03,max(abs(q.x-pp[i].x)-wd,y-pp[i].z))*.96;}}
 c+=o*ok*fr*(.10+.62*wt);gl_FragColor=vec4(finish(c,V,d*step(w.z,0.)),1.);}`,{transparent:false,depthWrite:true})));f.rotation.x=-Math.PI/2;f.scale.set(260,360,1);f.position.set(0,HL,-140);
   /* two doors on rails, and the wall over them */
   const wl=`uniform float op;vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){float e=max(abs(w.x)-op,0.);vec3 c=col*(ambCol*1.2+vec3(1.,.45,.17)*min(1.,op*.25)*(.055*exp(-(w.y-${Y})*.16)+.05*exp(-e*.4)));if(abs(N.x)>.5)c+=vec3(1.,.50,.20)*.55*smoothstep(1.2,.0,w.z+.4);return c;}`,body='float rb=abs(fract(q.x*7.)-.5),n1=texture2D(nT,w.xy*vec2(.35,.07)).r;col=vec3(.10,.10,.105)*(.5+.7*n1)*(.45+.55*smoothstep(.02,.07,abs(rb-.5)));if(abs(fract(w.y/3.6)-.5)<.03)col*=.45;vec2 wq=vec2(fract(q.x*7.),w.y-'+Y+'-11.2);if(abs(wq.y)<.75&&abs(wq.x-.5)<.36&&abs(N.z)>.5){em=vec3(1.,.47,.19)*(.30+.25*texture2D(nT,w.xy*.8).r)*smoothstep(.36,.33,abs(wq.x-.5))*smoothstep(.75,.70,abs(wq.y))*(.4+.6*step(.03,abs(wq.y)));}sp=.05;';
   NO.gates=[-1,1].map(s=>{const m=add('gate',new THREE.Mesh(new THREE.BoxGeometry(1,1,1),lit(wl,body,U1)));m.scale.set(26,DH,.5);m.position.y=HL+DH/2;m.userData.s=s;return m;});
   const up=add('gate',new THREE.Mesh(new THREE.BoxGeometry(1,1,1),lit(wl,'col=vec3(.05)*(.6+.6*texture2D(nT,w.xy*.1).r);sp=.03;',U1)));up.scale.set(120,18,1);up.position.set(0,HL+DH+9,-.5);
   const tr=add('gate',new THREE.Mesh(geo([-1,1].flatMap(s=>Array.from({length:6},(_,i)=>[new THREE.BoxGeometry(.35,.35,30),s*(4+i*4.2),0,0])).concat(Array.from({length:7},(_,i)=>[new THREE.BoxGeometry(56,.55,.4),0,.5,-12+i*4]))),lit(wl,'col=vec3(.045);sp=.03;',U1)));tr.position.set(0,HL+DH+.4,14);
   /* Marco, Jun, Ada and Leo: each with a helmet in the hand, and knees */
   const sh2=NO.helm[0].geometry,wm=lit(`vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 S=normalize(vec3(.03,.112,-1.));float e=1.-abs(dot(N,V)),k=max(dot(N,S),0.);return col*(ambCol*1.2+skyHor*.10+vec3(1.,.46,.17)*k*1.3)+vec3(1.,.50,.20)*(e*e*e*e*1.1*smoothstep(-.5,.3,dot(N,S))+e*e*.05);}`,'col=vec3(.055,.045,.038)*(.6+.7*texture2D(nT,q.xy*5.).g);');
   const suit=w=>turned([[.001,.80],[.150*w,.81],[.158*w,.90],[.146*w,1.03],[.166*w,1.18],[.190*w,1.31],[.178*w,1.40],[.118,1.462],[.066,1.50],[.055,1.60]],.64);
   NO.crew=[{x:-2.45,w:1.16,h:1.05,hair:0,z:0},{x:-.80,w:.88,h:1.0,hair:0,z:.55},{x:.85,w:.84,h:.92,hair:1,z:-.25},{x:2.50,w:1.24,h:.97,hair:2,z:.35}].map((p,i)=>{const P=new THREE.Group();G.add(P);P.scale.setScalar(p.h);const s=i%2?1:-1,hd=(r,g)=>[g,...r];
    const top=new THREE.Mesh(geo([suit(p.w),head(1.672),[new THREE.SphereGeometry(.045,8,6),0,1.60,.03],...[-1,1].map(q=>[new THREE.SphereGeometry(.088,10,8),q*.150*p.w,1.362,0,1.05,.86,.92]),...(p.hair===1?[[new THREE.SphereGeometry(.052,9,7),0,1.745,.095],[new THREE.SphereGeometry(.108,12,9),0,1.690,.012,.90,1.08,1.0]]:p.hair===2?[[new THREE.CylinderGeometry(.112,.112,.045,16),0,1.755,0],[new THREE.SphereGeometry(.104,12,8),0,1.758,0,1,.62,1]]:[])]),wm);P.add(top);
    const arm=q=>{const A=new THREE.Group();A.position.set(q*.178*p.w,1.365,0);A.add(new THREE.Mesh(geo([limb([0,0,0],[q*.060,-.265,.015],.058,.050),[new THREE.SphereGeometry(.050,10,8),q*.060,-.265,.015],limb([q*.060,-.265,.015],[q*.050,-.505,-.050],.049,.038),[new THREE.SphereGeometry(.040,8,7),q*.050,-.545,-.056,.8,1.4,.8]]),wm));P.add(A);return A;},arms=[arm(-1),arm(1)];
    const h=new THREE.Mesh(sh2,wm);h.scale.setScalar(.98);h.position.set(s*.062,-.700,-.05);h.rotation.set(.35,Math.PI*.5*s,.1);arms[s>0?1:0].add(h);
    const legs=[-1,1].map(q=>{const T=new THREE.Group();T.position.set(q*.085*Math.sqrt(p.w),.83,0);T.add(new THREE.Mesh(geo([limb([0,.02,0],[0,-.41,0],.086*Math.sqrt(p.w),.062)]),wm));const K=new THREE.Group();K.position.y=-.41;K.add(new THREE.Mesh(geo([[new THREE.SphereGeometry(.063,10,8),0,0,0],limb([0,0,0],[0,-.37,.01],.062,.048),[new THREE.SphereGeometry(.058,10,7),0,-.385,-.045,.85,.62,1.9]]),wm));T.add(K);P.add(T);return [T,K];});
    P.traverse(o=>{o.frustumCulled=false;});return Object.assign(p,{P,arms,legs,s,ph:[0,.35,.12,.55][i]});});
   front(G);}
  /* ---- one window, high in a wall: somebody stands in it, and turns the light on */
  {const G=group('glim'),U1=NO.glimU={on:{value:0}},m=add('glim',new THREE.Mesh(quad,shader(U1,'varying vec2 p;void main(){p=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',`uniform float on;varying vec2 p;void main(){vec2 u=(p-.5)*vec2(3.2,2.3);float fr=max(abs(u.x)-1.45,abs(u.y)-1.);if(fr>.12)discard;
     vec3 c=mix(vec3(1.5,.66,.22),vec3(.80,.30,.09),smoothstep(-.2,1.9,length(u-vec2(.62,.35))))*(.75+.35*texture2D(nT,u*.22+.3).r);c+=vec3(2.2,1.3,.55)*smoothstep(.26,.18,length((u-vec2(.86,.28))*vec2(1.,1.25)));
     float cu=smoothstep(.02,.0,1.02-abs(u.x)+.10*u.y*u.y);c=mix(c,vec3(.60,.20,.07)*(.55+.45*sin(u.x*42.)),cu*.8);c*=1.-.75*smoothstep(.022,.012,min(abs(u.x+.18),abs(u.y-.55)));
     float a=.03*sin(t*1.7),hd=length((u-vec2(-.42+a,.10))*vec2(1.12,.92))-.155,sh=max(length((u-vec2(-.42+a*.6,-.62))*vec2(.95,.75))-.40,-u.y-1.2),ar=max(abs(dot(u-vec2(-.10+a,-.20),vec2(.80,-.60)))-.055,abs(dot(u-vec2(-.10+a,-.20),vec2(.60,.80)))-.26);c=mix(c,vec3(.030,.014,.008),smoothstep(.02,-.01,min(min(hd,sh),ar)));
     c=c*on+vec3(.006,.008,.012);if(fr>0.)c=vec3(.035,.036,.042);gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),1.);}`,{transparent:false,depthWrite:true})));m.scale.set(3.2,2.3,1);m.position.set(-251.6,93.1,279.15);
   const e=NO.glim=new THREE.Sprite(new THREE.SpriteMaterial({map:NO.torch[0].material.map,color:0xff8a30,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,opacity:0}));e.scale.setScalar(13);e.position.set(-251.6,93.1,280);G.add(e);}
  /* ---- the smoke of five jets: they climb together, and open like a flower */
  {const G=group('bloom'),U1=NO.bloomU={v:{value:0}},A=[],B=[],W=[],K=[],a=new V3(),b=new V3(),n=170,C=[[1,.045,.035],[1,.36,.05],[.95,.93,.90],[.06,.66,.60],[1,.72,.10]];
   for(let i=0;i<5;i++)for(let k=0;k<n;k++){const q=x=>-5.6+9.8*x/n;for(const [d,s] of [[0,-1],[0,1],[1,-1],[1,-1],[0,1],[1,1]]){const v=q(k+d);bloomAt(i,v,a);bloomAt(i,v+.02,b);A.push(a.x,a.y,a.z);B.push(b.x-a.x,b.y-a.y,b.z-a.z);W.push(v,s,i);K.push(...C[i]);}}
   const g=new THREE.BufferGeometry();[['position',A],['tg',B],['a',W],['col',K]].forEach(([k,v])=>g.setAttribute(k,new THREE.Float32BufferAttribute(v,3)));
   const m=add('bloom',new THREE.Mesh(g,shader(U1,'attribute vec3 tg,a,col;uniform float v;varying vec3 k,q;varying float ag;void main(){ag=v-a.x;vec4 p=modelViewMatrix*vec4(position,1.);vec3 s=normalize(cross(normalize(mat3(modelViewMatrix)*tg),normalize(p.xyz)));float w=1.6+25.*(1.-exp(-max(ag,0.)*.45));p.xyz+=s*a.y*w;k=col;q=a;gl_Position=ag<0.?vec4(2.,2.,2.,1.):projectionMatrix*p;}',
    `varying vec3 k,q;varying float ag;void main(){float n=texture2D(nT,vec2(q.x*.42+q.z*.37,q.y*.13+q.z*.2-t*.006)).r,n2=texture2D(nT,vec2(q.x*1.7+q.z*.7,q.y*.42)).g,w=abs(q.y),e=1.-smoothstep(.42+.40*n,.72+.40*n,w+.25*(n2-.5)*min(1.,ag));float a=e*(.92-.10*ag)*smoothstep(0.,.05,ag);if(a<.004)discard;
     vec3 c=k*(.34+.55*n+.28*n2)+k*vec3(1.,.60,.30)*(.55*(1.-w*w)*(.4+.6*n)+.6*smoothstep(.45,.9,w));gl_FragColor=vec4(grade(pow(aces(c),vec3(1./2.2))),clamp(a,0.,1.));}`)));m.frustumCulled=false;m.renderOrder=3;}
  round.n=8;[HIGHDAWN,COLDFIELD,DAWNCITY,GATE,NEWSUN,OURSKY,BLOOMSKY].forEach(mirrorOf);
}
/* the way of jet i of the five, v seconds after they part: up together, then out like water from a fountain */
function bloomAt(i,v,o){const a=.35+1.2566*i+.10*Math.sin(i*3),q=Math.max(0,v),w=a+Math.min(0,v)*1.5,d=9+q*q*150/(1+q*.42),y=v<0?v*185:185*q*Math.exp(-.30*q)-9*q*q;return o.set(-200+Math.cos(w)*d,880+y+Math.sin(w)*d*(v<0?.2:.30+.36*Math.min(1,q)),1000+Math.sin(w)*d*(v<0?1:.6));}
/* a flock: at(i, place, turn) gives the size of each bird */
function birdsAt(n,at){const m=NO.birds;n=Math.min(n,NO.birdN);m.count=n;for(let i=0;i<n;i++){fQ.set(0,0,0,1);fS.setScalar(at(i,fP,fQ)||1e-4);fM.compose(fP,fQ,fS);m.setMatrixAt(i,fM);}m.instanceMatrix.needsUpdate=true;}
/* the colours of the five: Rosa red, Marco orange, Jun white, Ada green, Leo yellow. And back to the four of before */
function fiveCol(on){const F=FLEET.people;if(!F)return;(on?[[1,.16,.10],[1,.46,.12],[1,1,1],[.14,.74,.68],[1,.76,.16]]:[[1,1,1],[1,.5,.16],[1,1,1],[.2,.78,.72],[1,1,1]]).forEach((c,i)=>{const k=new THREE.Color(...c);F.tr.setColorAt(i,k);F.skin.setColorAt(i,k.clone().lerp(new THREE.Color(1,1,1),on?i?.35:.06:.55));});F.tr.instanceColor.needsUpdate=F.skin.instanceColor.needsUpdate=true;}
/* four helmets are gone from the wall, or they are all there */
function helmsGone(on){if(!NO.helm)return;NO.helm.forEach(m=>{if(!m.userData.all)m.userData.all=m.instanceMatrix.array.slice();m.instanceMatrix.array.set(m.userData.all);if(on)for(const i of [18,19,37,38])m.instanceMatrix.array.fill(0,i*16,i*16+15);m.instanceMatrix.needsUpdate=true;});}
/* the wall of cloud: how wide and how high, and what burns inside it at this moment */
function stormAt(x,y,z,w,h,t,hz){const e=NO.wallC,u=e.material.uniforms;u.hz.value=hz===undefined?((camera.position.y-y)/h):hz;e.position.set(x,y+h/2,z);e.scale.set(w,h,1);u.as.value=w/h;
  u.fl.value.forEach(f=>{f.z=0;});u.bt.value.z=0;let k=0,sum=0;for(const f of STROKES){const a=t-f[0];if(a<0||a>1.1)continue;const i=(a<.07?1:a<.12?.18:a<.20?.85:.85*Math.exp(-(a-.20)*4.6))*f[3];sum+=i;if(k<3)u.fl.value[k++].set(f[1],f[2],i,f[4]);if(f[5]&&a<.42)u.bt.value.set(f[1],f[2]-.12,i*(a<.20?1:.6),f[0]*.37);}return sum;}
/* what the tube says under the lines */
function scopeSay(t){let c=NO.say;if(!c){c=NO.say=document.createElement('canvas');c.width=512;c.height=64;}const x=c.getContext('2d');x.fillStyle='#000';x.fillRect(0,0,512,64);x.fillStyle='#fff';x.textAlign='center';x.font='700 54px "Barlow Condensed","Arial Narrow",Arial,sans-serif';x.fillText(t,256,51);if(NO.sayT)NO.sayT.needsUpdate=true;}
/* the people on the roof: at(i) gives how high each of them is off the ground, 0 to 1 */
/* the things that only the last scene needs: two towers with the sun between them, a loudspeaker on a roof, and hangar 1 from the inside, with the one who sits in it */
function noirEnd(){
  noirDawn();if(NO.end)return;NO.end=true;
  const {group,add,shader,geo,quad,limb,round,lit,front,tex,VS}=NO.kit,FN='px "Barlow Condensed","Arial Narrow",Arial,sans-serif';round.n=18;
  const pad=(w,h,d,x,y,z,e)=>{const g=new THREE.SphereGeometry(1,36,26),P=g.attributes.position,f=v=>Math.sign(v)*Math.pow(Math.abs(v),e||.34);for(let i=0;i<P.count;i++)P.setXYZ(i,f(P.getX(i))*w,f(P.getY(i))*h,f(P.getZ(i))*d);g.computeVertexNormals();return [g,x,y,z];};
  const drumX=(r,h,x,y,z)=>{const g=new THREE.CylinderGeometry(r,r,h,26);g.rotateZ(Math.PI/2);return [g,x,y,z];};
  /* ---- two towers, and between them just enough room for the wings. x -200 is the middle */
  {const G=group('slit');G.position.set(-200,HL,0);
   const L=`vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){vec3 R=reflect(V,N);float e=abs(w.x+200.)-10.5,f=pow(1.-abs(dot(N,V)),4.);if(abs(N.x)>.5)return vec3(1.,.50,.19)*(.16+1.5*smoothstep(-64.,0.,-abs(w.z+4.))*smoothstep(4.,-52.,w.z))*(.55+.45*texture2D(nT,w.zy*.05).r);return col*(ambCol*2.+vec3(1.,.5,.2)*.2*exp(-e*.05))+skyBase(vec3(R.x,abs(R.y)+.05,R.z))*(.022+.3*f)*.35+vec3(1.,.46,.16)*(.22*exp(-e*.75)+.016*exp(-e*.06));}`;
   const m=add('slit',new THREE.Mesh(geo([[new THREE.BoxGeometry(520,900,60),-270.5,0,-30],[new THREE.BoxGeometry(520,820,60),270.5,-10,-34]]),lit(L,`vec2 a=vec2(w.x*sign(w.x+200.),w.y),k=a/vec2(3.3,3.7),id=floor(k),f=abs(fract(k)-.5);float g=step(f.x,.40)*step(f.y,.36),h=fract(sin(dot(id,vec2(12.9898,78.233)))*43758.5453);col=vec3(.030,.032,.040)*(.4+.6*g);if(abs(N.z)>.5){em=vec3(1.,.55,.22)*step(.972,h)*g*(.03+3.*(h-.972))*(.6+.4*step(.15,abs(fract(k.x*2.)-.5)));}sp=.2;`)));}
  /* ---- a pole with loudspeakers, that shouts for a whole city */
  {const H=NO.horn=new THREE.Group();NO.g.roof.add(H);H.visible=false;
   const lt=`vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){float e=1.-abs(dot(N,V));return col*(ambCol*1.7+sunCol*.9*max(dot(N,sunDir),0.)+skyMid*.35*(N.y*.5+.5))+skyHor*(e*e*e*.35+.02)*.6+sunCol*sp*.4*pow(max(dot(N,normalize(sunDir-V)),0.),gl);}`,steel=lit(lt,'float n1=texture2D(nT,q.xy*3.).r,n2=texture2D(nT,q.zy*9.+.2).b;col=mix(vec3(.20,.21,.215),vec3(.17,.075,.030),smoothstep(.58,.72,n1*.6+n2*.4))*(.7+.4*n2);sp=.25;gl=22.;'),dark=lit(lt,'col=vec3(.030,.032,.036)*(.7+.5*texture2D(nT,q.xy*5.).r);sp=.12;gl=18.;');
   H.add(new THREE.Mesh(geo([[new THREE.CylinderGeometry(.036,.046,3.3,14),0,1.65,0],[new THREE.BoxGeometry(.30,.42,.17),0,1.18,.09],[new THREE.BoxGeometry(.9,.05,.05),0,2.62,0]]),dark));
   const bell=new THREE.LatheGeometry([[.040,-.20],[.045,-.05],[.060,.04],[.092,.14],[.150,.225],[.222,.280],[.236,.286],[.236,.296],[.216,.292],[.145,.236],[.086,.150],[.052,.045],[.036,-.04]].map(([a,b])=>new THREE.Vector2(a,b)),40);
   NO.hornB=[[-.02,2.62,.09,-.30,-.06],[.34,2.60,-.02,1.75,-.04],[-.36,2.61,-.04,-1.95,-.02]].map(([x,y,z,ry,rx])=>{const g=new THREE.Group();g.position.set(x,y,z);g.rotation.set(rx,ry,0,'YXZ');const b=new THREE.Mesh(bell,steel);b.rotation.x=Math.PI/2;g.add(b);const c=new THREE.Mesh(geo([[new THREE.SphereGeometry(.045,16,12),0,0,.10],[new THREE.CylinderGeometry(.062,.062,.16,18),0,0,-.20],[new THREE.BoxGeometry(.05,.16,.05),0,-.10,-.08]]),dark);g.add(c);H.add(g);return g;});
   H.add(new THREE.Mesh(geo([[new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[.02,2.5,.05],[.10,2.2,.08],[.05,1.8,.07],[.06,1.4,.12]].map(a=>new V3(...a))),30,.011,7),0,0,0],[new THREE.TubeGeometry(new THREE.CatmullRomCurve3([[.05,1.0,.12],[.16,.45,.16],[.5,.05,.3],[1.6,.02,.8],[4,.02,.6]].map(a=>new V3(...a))),40,.012,7),0,0,0]]),dark));front(H);}
  /* ---- hangar 1: a floor, four walls, a window that is too high to look out of. there is no bed, and there is no chair */
  {const G=group('bay'),U1=NO.cabU,win='float win(vec2 a){vec2 u=vec2((a.x+11.70)/5.4,(a.y-512.4));float i=floor(u.x+.5),x=(u.x-i)*5.4;return step(abs(i-.5),2.6)*smoothstep(1.36,1.30,abs(x))*smoothstep(.62,.57,abs(u.y))*smoothstep(.03,.05,abs(abs(x)-.44))*(.7+.3*texture2D(nT,a*.7).r)*.30;}';
   const one=tex(512,512,x=>{x.fillStyle='#000';x.fillRect(0,0,512,512);x.fillStyle='#fff';x.textAlign='center';x.font='700 560'+FN;x.fillText('1',256,456);});
   const b=add('bay',new THREE.Mesh(new THREE.BoxGeometry(31,11.8,62),lit('uniform sampler2D m;'+BAYL+win+'vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){return bayL(w,N,V,col,sp,gl);}',`float n1=texture2D(nT,w.xz*.31+w.yy*.17).r,n2=texture2D(nT,w.xz*1.7+w.yy*.9).b,n3=texture2D(nT,w.xz*.09).g;vec3 mn=vec3(.40,.58,.95)*mo;
     if(N.y>.5){float wt=smoothstep(.46,.62,n3*.7+n1*.3);col=vec3(.105,.100,.095)*(.45+.6*n1+.35*n2)*(1.-.4*wt);vec2 tl=abs(fract(w.xz/4.)-.5)*4.;col*=.5+.5*smoothstep(1.985,1.96,max(tl.x,tl.y));if(abs(abs(w.x+200.)-2.3)<.05)col=mix(col,vec3(.42,.27,.05),.7*step(.25,n2));
      vec2 e=vec2((w.x+200.)/1.15,(w.z+4.6)/5.6);col*=1.-.80*smoothstep(1.25,.55,length(e));N=normalize(vec3((n2-.5)*.10,1.,(n1-.5)*.10));sp=.12+.55*wt;gl=30.+70.*wt;vec3 R=reflect(V,N);float f=.04+.9*pow(1.-max(-V.y,0.),4.);if(R.x>.02){float k=(-186.-w.x)/R.x;em+=mn*win(vec2(w.z,w.y)+R.zy*k)*f*(.10+.55*wt)*.9;}}
     else if(N.y<-.5){float r=abs(fract(w.z/3.1)-.5);col=vec3(.030)*(1.-.7*smoothstep(.40,.46,r));vec2 u=vec2(w.x+206.4,w.z+14.7);em+=mn*1.3*smoothstep(1.3,1.24,abs(u.x))*smoothstep(1.7,1.64,abs(u.y))*smoothstep(.03,.06,abs(abs(u.x)-.43))*smoothstep(.03,.06,abs(u.y));}
     else{float a=abs(N.x)>.5?w.z:w.x,r=abs(fract(a*2.7)-.5);col=vec3(.075,.085,.088)*(.5+.6*texture2D(nT,vec2(a*.5,w.y*.05)).r)*(.65+.35*smoothstep(.10,.22,abs(r-.25)));N=normalize(N+vec3(0.,0.,(r-.25)*1.2)*abs(N.x)+vec3((r-.25)*1.2,0.,0.)*abs(N.z));if(abs(fract((w.y-503.2)/3.9)-.02)<.02)col*=.4;sp=.10;gl=16.;
      if(N.x<-.4){vec2 u=vec2((w.z+7.9)/4.6,(w.y-507.4)/4.6)+.5;if(u.x>0.&&u.x<1.&&u.y>0.&&u.y<1.)col=mix(col,vec3(.46,.42,.34)*(.6+.5*n2),texture2D(m,vec2(1.-u.x,u.y)).r*step(.28,n1*.6+n2*.5));float g=win(w.zy);em+=mn*g*.75;}
      if(w.z<-39.9){float dx=abs(w.x+204.);em+=vec3(1.,.55,.22)*.5*smoothstep(503.30,503.24,w.y)*step(dx,4.2);col*=1.-.6*smoothstep(.06,.03,abs(dx-4.2));}}`,Object.assign({m:{value:one}},U1),{side:THREE.BackSide})));b.position.set(-201.5,503.22+5.9,-9);
   /* the lamps, and what holds the ceiling */
   add('bay',new THREE.Mesh(geo([-13,-4.3,5].flatMap(z=>[[new THREE.CylinderGeometry(.05,.36,.24,26,1,true),-200,509.42,z],[new THREE.CylinderGeometry(.012,.012,5.4,6),-200,512.2,z]]).concat([-30,-22,-14,-6,2,10].map(z=>[new THREE.BoxGeometry(31,.5,.22),-201.5,513.9,z]))),lit(BAYL+'vec3 light(vec3 w,vec3 N,vec3 V,vec3 col,float sp,float gl){return bayL(w,N,V,col,sp,gl)*.5+col*.004;}','col=vec3(.05);',U1)));
   NO.bayL=[-13,-4.3,5].map(z=>{const e=add('bay',new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffc07a,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false})));e.position.set(-200,509.30,z);e.scale.setScalar(2.6);return e;});
   /* the moon comes in: three sheets of light through each other */
   {const M=new V3(-.42,.60,-.68).normalize(),A=new V3(-200,505.72,-4.30),g=new THREE.PlaneGeometry(1,1,1,1),q0=new THREE.Quaternion(),X1=new V3(.851,0,-.525),Y1=M.clone().cross(X1).normalize();
    const mat=shader({mo:U1.mo},'varying vec2 p;varying vec3 w;void main(){p=uv;w=(modelMatrix*vec4(position,1.)).xyz;gl_Position=projectionMatrix*viewMatrix*vec4(w,1.);}','uniform float mo;varying vec2 p;varying vec3 w;void main(){float x=abs(p.x-.5)*2.,n=texture2D(nT,vec2(p.x*.7+t*.010,p.y*1.6-t*.006)).r,n2=texture2D(nT,w.xy*.5+t*.013).g,k=smoothstep(1.,.62,x)*smoothstep(1.,.86,p.y)*smoothstep(.0,.20,p.y)*(.45+.55*smoothstep(.02,.16,abs(x-.36)));gl_FragColor=vec4(vec3(.40,.58,1.)*mo*k*(.30+.8*n*n2+.35*n)*(.10+.12*p.y),1.);}',{blending:THREE.AdditiveBlending});
    NO.shaft=[0,1.05,2.1].map(a=>{const m=add('bay',new THREE.Mesh(g,mat)),u=X1.clone().multiplyScalar(Math.cos(a)).addScaledVector(Y1,Math.sin(a)),n=u.clone().cross(M).normalize();m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u,M,n));m.scale.set(1.9-.2*Math.abs(Math.sin(a)),18.8,1);m.position.copy(A).addScaledVector(M,5.9);m.renderOrder=3;return m;});}
   /* what the jet stands on, and the cable that keeps it awake */
   NO.strut=add('cabin',new THREE.Mesh(geo([[new THREE.CylinderGeometry(.055,.065,1.0,16),0,-1.05,-6.3],[drumX(.24,.16,0,-1.54,-6.3)[0],0,-1.54,-6.3]]),lit(NO.cabL,'col=vec3(.045)*(.7+.6*texture2D(nT,q.xy*6.).r);sp=.3;',U1)));NO.strut.visible=false;front(NO.g.cabin);}
  /* ---- the pilot. it sits where Rosa sits, it is as large as Rosa, and it has the same five fingers */
  {const U1=NO.cabU,B=NO.bot=new THREE.Group();B.position.copy(NO.rosaP.position);B.scale.copy(NO.rosaP.scale);B.visible=false;NO.cabIn.add(B);
   const on=(g,L,body)=>{const m=new THREE.Mesh(geo(L),lit(NO.cabL,body,U1));m.frustumCulled=false;g.add(m);return m;};
   const bone='float n1=texture2D(nT,q.xy*3.1+q.zz*1.7+.2).g,n2=texture2D(nT,q.zy*19.+q.xx*13.+.3).b,n4=texture2D(nT,q.xy*vec2(7.,41.)+q.zz*5.).g,wr=max(smoothstep(.70,.80,n1*.55+n2*.50),.7*smoothstep(.74,.82,n4*.75+n1*.25));col=mix(vec3(.46,.46,.43)*(.78+.34*n2),vec3(.085,.085,.09),wr);sp=.38+.5*wr;gl=38.;',iron='float n1=texture2D(nT,q.xy*9.).g;col=vec3(.060,.063,.070)*(.55+.9*n1);sp=.85;gl=46.;';
   const ring=(r,a,x,y,z)=>{const g=new THREE.TorusGeometry(r,a,10,36);g.rotateX(Math.PI/2);return [g,x,y,z];},tube=(P,r)=>[new THREE.TubeGeometry(new THREE.CatmullRomCurve3(P.map(a=>new V3(...a))),26,r,8),0,0,0],bolt=(x,y,z)=>{const g=new THREE.CylinderGeometry(.0065,.0065,.006,6);g.rotateX(Math.PI/2);return [g,x,y,z];};
   on(B,[pad(.200,.128,.112,0,1.285,-.006),pad(.150,.075,.095,0,1.06,-.004),pad(.082,.066,.080,.222,1.392,0,.5),pad(.082,.066,.080,-.222,1.392,0,.5),pad(.135,.150,.05,0,1.26,.125),limb([.222,1.37,0],[.300,1.150,-.09],.050,.043),limb([.292,1.128,-.13],[.200,1.10,-.38],.044,.034),limb([-.222,1.37,0],[-.322,1.255,-.038],.050,.044)],bone+'float sm=min(abs(q.x)+step(1.41,q.y),abs(q.y-1.16));if(abs(q.x)<.19&&q.z<.05)col*=.25+.75*smoothstep(.0015,.006,sm);float f=length((vec2(q.x,q.y)-vec2(.105,1.31))*vec2(1.,1.));if(q.z<0.&&f<.045){col=vec3(.42,.05,.035)*(.7+.5*n2);if(abs(q.x-.105)<.007&&abs(q.y-1.31)<.026)col=vec3(.6);}');
   on(B,[[new THREE.CylinderGeometry(.046,.056,.19,20),0,1.49,0],ring(.056,.010,0,1.435,0),ring(.053,.009,0,1.470,0),ring(.051,.009,0,1.503,0),ring(.049,.009,0,1.536,0),[new THREE.CylinderGeometry(.095,.11,.14,20),0,1.12,0],[new THREE.SphereGeometry(.060,18,14),.205,1.36,0],[new THREE.SphereGeometry(.060,18,14),-.205,1.36,0],drumX(.050,.074,.302,1.138,-.105),drumX(.050,.072,-.335,1.235,-.045),[new THREE.SphereGeometry(.036,14,10),.195,1.10,-.40],
     tube([[.06,1.42,.05],[.085,1.50,.06],[.07,1.57,.05],[.05,1.62,.04]],.011),tube([[-.06,1.42,.05],[-.085,1.50,.06],[-.07,1.57,.05],[-.05,1.62,.04]],.011),tube([[-.10,1.40,-.06],[-.06,1.47,-.075],[-.04,1.55,-.06],[-.035,1.62,-.04]],.008),tube([[.05,1.12,.17],[.10,.98,.22],[.05,.80,.20],[.0,.6,.16]],.017)],iron);
   /* the head: a box of bone with round corners, a dark window, and one eye */
   const Hd=NO.botHead=new THREE.Group();Hd.position.set(0,1.60,0);B.add(Hd);
   on(Hd,[pad(.108,.128,.120,0,.112,.004,.40),pad(.088,.017,.034,0,.196,-.094,.5),pad(.060,.036,.022,0,.024,-.100,.42)],bone+'if(q.y<.052&&q.z<-.108)col*=.16+.84*step(.34,fract(q.x*62.));float sm=min(abs(q.z-.045),abs(q.y-.065)+step(q.z,.045));if(q.y>-.02)col*=.28+.72*smoothstep(.001,.004,sm);if(q.y>.2&&abs(q.x)<.016)col=vec3(.42,.05,.035);');
   on(Hd,[pad(.089,.046,.026,0,.134,-.100,.36)],'vec3 R=reflect(V,N);float e=1.-abs(dot(N,V));col=vec3(.006,.007,.009);sp=.9;gl=110.;em=skyBase(vec3(R.x,abs(R.y)+.02,R.z))*(.04+.6*e*e*e)*kd;');
   on(Hd,[(()=>{const g=new THREE.TorusGeometry(.0305,.0065,12,40);return [g,0,.134,-.124];})(),(()=>{const g=new THREE.TorusGeometry(.0385,.0030,8,40);return [g,0,.134,-.123];})(),drumX(.040,.020,.112,.110,.008),drumX(.040,.020,-.112,.110,.008),drumX(.020,.030,.114,.110,.008),drumX(.020,.030,-.114,.110,.008),bolt(.070,.166,-.1235),bolt(-.070,.166,-.1235),bolt(.070,.102,-.1235),bolt(-.070,.102,-.1235),[new THREE.CylinderGeometry(.0035,.0035,.085,8),.095,.255,.05]],iron);
   on(Hd,[(()=>{const g=new THREE.SphereGeometry(.027,30,20,0,Math.PI*2,0,Math.PI/2);g.rotateX(-Math.PI/2);g.scale(1,1,.55);return [g,0,.134,-.121];})()],'vec2 e=(q.xy-vec2(0.,.134))/.027;float r=length(e),a=atan(e.y,e.x);col=vec3(.012,.004,.004);sp=1.2;gl=140.;em=vec3(1.,.040,.012)*eo*(1.9*exp(-r*r*9.)+.50*smoothstep(.16,.02,abs(r-.62))*(.65+.35*sin(a*20.))+.16)+vec3(1.,.62,.50)*eo*exp(-r*r*70.)*2.6+vec3(.03)*smoothstep(.05,.0,abs(r-.86));');
   const nm=new THREE.Mesh(new THREE.PlaneGeometry(.13,.030),lit('uniform sampler2D m;'+NO.cabL,'float a=texture2D(m,p).a;if(a<.3)discard;col=vec3(.025);sp=.1;',Object.assign({m:{value:tex(512,120,x=>{x.fillStyle='#fff';x.textAlign='center';x.font='700 120'+FN;x.fillText('PILOT 1',256,104);})}},U1)));nm.position.set(0,.165,.1215);Hd.add(nm);
   const gw=NO.botGlow=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xff2412,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,opacity:0}));gw.position.set(0,.134,-.150);gw.scale.setScalar(.22);Hd.add(gw);NO.botEye=new THREE.Object3D();NO.botEye.position.set(0,.134,-.165);Hd.add(NO.botEye);
   /* the left arm, and the hand */
   const Ar=NO.botArm=new THREE.Group();Ar.position.set(-.335,1.235,-.045);B.add(Ar);on(Ar,[limb([-.001,.035,-.005],[-.013,.180,-.027],.045,.036)],bone+'col*=.3+.7*smoothstep(.0015,.005,abs(q.y-.105));');on(Ar,[limb([0,0,0],[-.016,.225,-.032],.020,.020),limb([.022,.02,.030],[.010,.205,.006],.0075,.0075),limb([.022,.02,-.034],[.010,.205,-.058],.0075,.0075),ring(.030,.008,-.015,.203,-.030),ring(.030,.006,-.0155,.218,-.031)],iron);
   const Hn=NO.botHand=new THREE.Group();Hn.position.set(-.017,.235,-.032);Ar.add(Hn);on(Hn,[pad(.0150,.041,.041,0,.050,0,.42),limb([0,-.03,0],[0,.02,0],.021,.024)],iron);on(Hn,[pad(.0075,.034,.034,.0145,.052,0,.36),pad(.0050,.020,.030,-.0135,.040,0,.4)],bone);
   NO.botFin=[[-.0315,.082,.043,.040,-.20],[-.0108,.088,.048,.044,-.06],[.0108,.087,.046,.042,.06],[.0310,.079,.037,.036,.20],[-.040,.034,.040,.034,-.95]].map(([z,y,a,b,f],i)=>{const g1=new THREE.Group(),g2=new THREE.Group(),r=i===4?.0125:.0110;g1.position.set(i===4?-.004:0,y,z);g2.position.set(0,a,0);Hn.add(g1);g1.add(g2);g1.userData.f=f;
    on(g1,[limb([0,.006,0],[0,a-.006,0],r,r*.92)],bone);on(g1,[drumX(r*1.12,r*2.1,0,0,0),drumX(r*.98,r*2.0,0,a,0)].map(q=>q),iron);on(g2,[limb([0,.005,0],[0,b-.006,0],r*.86,r*.74)],bone);on(g2,[[new THREE.SphereGeometry(r*.80,12,9),0,b-.004,0,1,1.25,1]],'col=vec3(.022);sp=.12;gl=12.;');return [g1,g2];});
   front(B);}
  [SLITSKY,HOMESKY,WINSKY,BAY].forEach(mirrorOf);
}
/* the hand of the pilot: k 1 is a fist, 0 is open. and where its eye is, for the light that falls from it */
function botPose(k,eye){NO.botFin.forEach(([a,b],i)=>{const q=i===4?.55*k:k;a.rotation.set(a.userData.f*(1-.75*k),0,1.35*q+.06);b.rotation.set(0,0,1.55*q+.08);});NO.cabU.eo.value=eye;NO.botGlow.material.opacity=Math.min(1,eye*.55);NO.g.cabin.updateMatrixWorld(true);NO.botEye.getWorldPosition(NO.cabU.ep.value);}
function roofAt(x,y,z,ry){const g=NO.g.roof;g.position.set(x,y,z);g.rotation.y=ry||0;}
function fansAt(t,jump,sway,wide){   /* a standing phone sees a narrow piece of the roof, so there they stand closer together */
  const sq=camera.aspect<1?.52:1;NO.flags.forEach((f,i)=>{f.position.x=(i?4.7:-5.2)*(wide&&sq<1?.88:sq);});
  const P=NO.hands.geometry.attributes.position;
  NO.fan.forEach((f,i)=>{const h=jump(f,i),x=f.x*sq,a=sway*Math.sin(t*(2.1+f.f)+f.p);fP.set(x,f.y+h,f.z);fQ.setFromEuler(fE.set(-.04,.5*(f.f-.5),a));fM.compose(fP,fQ,fS.setScalar(f.s));NO.fans[f.k].setMatrixAt(f.j,fM);
   if(f.k===1){tmp.set(.32*f.s,2.09*f.s,-.08).applyQuaternion(fQ).add(fP);P.setXYZ(i,tmp.x,tmp.y,tmp.z);}else P.setXYZ(i,0,-99,0);});
  P.needsUpdate=true;NO.fans.forEach(m=>{m.instanceMatrix.needsUpdate=true;});
}
/* a sign of the street goes out, or comes back: with its picture in the wet ground */
function neonAt(i,k){const e=NO.neon[i];if(e.k===k)return;e.k=k;e.m.material.color.setScalar(k);NO.wetU.sc.value[i].copy(e.c).multiplyScalar(k);}
/* what stands on the picture: the frame, and up to five short lines */
function hudSay(...L){const c=NO.hudC,x=c.getContext('2d'),up=camera.aspect<1,h=up?1280:720,w=up?h*camera.aspect:1280,F='px "Barlow Condensed","Arial Narrow",Arial,sans-serif',m=up?56:60,m1=up?190:124,f=up?1.25:1;x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,1280,720);x.setTransform(1280/w,0,0,720/h,0,0);x.strokeStyle=x.fillStyle='#9ff0ff';x.lineWidth=2;
  for(const [a,b,p,q] of [[m,m1,1,1],[w-m,m1,-1,1],[m,h-m1,1,-1],[w-m,h-m1,-1,-1]]){x.beginPath();x.moveTo(a+46*p,b);x.lineTo(a,b);x.lineTo(a,b+46*q);x.stroke();}
  x.globalAlpha=.5;x.beginPath();x.moveTo(w/2-26,h/2);x.lineTo(w/2-8,h/2);x.moveTo(w/2+8,h/2);x.lineTo(w/2+26,h/2);x.moveTo(w/2,h/2-26);x.lineTo(w/2,h/2-8);x.moveTo(w/2,h/2+8);x.lineTo(w/2,h/2+26);x.stroke();x.globalAlpha=1;
  x.textAlign='left';L.forEach((t,i)=>{x.font='700 '+(i?27:38)*f+F;x.fillText(t,m+24,m1+(52+i*38)*f);});NO.hud.needsUpdate=true;}
const noirShow=(...k)=>{if(NO.ready){for(const n in NO.g)NO.g[n].visible=k.includes(n);NO.eye.visible=k.includes('eye');NO.puff.forEach(e=>{e.visible=false;});}};
function puff(i,x,y,z,w,h,k,r,g,b){const e=NO.puff[i],u=e.material.uniforms;e.visible=k>.003;e.position.set(x,y,z);e.scale.set(w,h,1);u.k.value=k;u.c.value.set(r,g,b);}
/* what the airship says is also what stands on its side */
function shipSay(...L){const x=NO.scr.getContext('2d');x.fillStyle='#07090d';x.fillRect(0,0,1024,320);x.fillStyle='#d0121b';x.fillRect(0,0,1024,52);x.textAlign='center';const F='px "Barlow Condensed","Arial Narrow",Arial,sans-serif';x.fillStyle='#fff';x.font='700 44'+F;x.fillText('H A L D E N',512,42);
  const st=250/L.length;L.forEach((t,i)=>{let s=st*1.05;x.font='700 '+s+F;const w=x.measureText(t).width;if(w>960){s*=960/w;x.font='700 '+s+F;}x.fillStyle='#ffe9c4';x.fillText(t,512,60+st*(i+.5)+s*.36);});NO.scrT.needsUpdate=true;}
/* a cone of light, from the lamp to where it points */
const hash1=x=>{const v=Math.sin(x*127.1)*43758.5453;return v-Math.floor(v);};
function cone(i,x,y,z,rx,rz,len,rad){const m=beams[i];m.visible=len>0;m.position.set(x,y,z);m.rotation.set(rx,0,rz);m.scale.set(rad/34,Math.max(1,len),rad/34);}
/* the picture machine: when, how much closer, how far towards the pilot, what it writes, and a step to the side */
const PICS=[[40,1,0,['HALDEN','PICTURE 10']],[41.7,1.75,.55,['CLOSER','PICTURE 10','PILOT 1'],-.10,.03],[43.4,3.6,.86,['CLOSER','TRACK LEFT','PILOT 1'],.04,-.03],[45,8,.97,['CLOSER','PILOT 1']],[46.5,17,1,['CLOSER','GLASS']],[48.2,38,1,['PILOT 1','FACE: NO PICTURE']]];
/* the moment of the picture: you in front, the machine behind */
function stillPose(){jetAt(-200,332,250,.16,Math.PI-.22,.55,2.6);pilot2.position.set(-176,318,196);pilot2.rotation.set(.08,Math.PI-.10,.12,'YXZ');pilot2Burn.scale.set(1.1,1.1,1.6);}
/* for the picture the glass of the jet is as dark as it is at night */
function stillGlass(on){const g=p1Hood;if(on){if(g.material!==NO.blackGlass)NO.clear=g.material;g.material=NO.blackGlass;}else if(NO.clear){g.material=NO.clear;NO.clear=null;}}
/* where that picture was taken from, and where the pilot is in it */
function stillCam(){const c=camera.position;c.set(-217,325,292);look.set(-194,337,240);camera.fov=fovFor(52);camera.up.set(0,1,0);camera.clearViewOffset();camera.lookAt(look);camera.updateMatrixWorld();camera.updateProjectionMatrix();plane.updateMatrixWorld();return tmp.set(0,.92,-4.5).applyMatrix4(plane.matrixWorld).project(camera);}
/* the same picture once more, small, for the screen in the hall */
function stillMake(){
  const v=noirVis(),a=camera.aspect,m=camera.layers.mask,cp=U.camPos.value.clone();noirShow();const env=envT;envGo(HERO,true);stillGlass(true);stillPose();plane.visible=pilot2.visible=true;pilot2Tag.visible=false;
  beamsOn(0,0);camera.aspect=16/9;stillCam();camera.fov=33;camera.updateProjectionMatrix();U.camPos.value.copy(camera.position);sky.position.copy(camera.position);renderer.setRenderTarget(NO.still);renderer.render(scene,camera);renderer.setRenderTarget(null);
  camera.aspect=a;camera.layers.mask=m;U.camPos.value.copy(cp);plane.visible=pilot2.visible=false;envGo(env,true);noirShow(...v);}
const noirVis=()=>Object.keys(NO.g).filter(k=>NO.g[k].visible);
/* a firework of one colour, that lights the smoke around it */
function salute(x,y,z,v){launch(x,y,z,v);const b=NO.bang[NO.bi=(NO.bi+1)%4],k=(fwIdx-1)%FS*3;b.t=SC.t;b.v=v;b.e.position.set(x,y,z);b.e.material.color.setRGB(fBase[k],fBase[k+1],fBase[k+2]);}
/* near: drawn after the background went out of focus, so it stays sharp */
function near(o,on){o.traverse(q=>q.layers.set(on?1:0));}
function torch(i,x,y,z,t,k){const e=NO.torch[i];e.visible=k>0;e.position.set(x+.12*Math.sin(t*3),y,z);e.scale.setScalar((2.6+.5*Math.sin(t*37)+.4*Math.sin(t*23))*k+.001);}
/* the crowd, near or far away */
function hush(v){if(CROWD.g){const t=A.ctx.currentTime;CROWD.g.gain.cancelScheduledValues(t);CROWD.g.gain.setTargetAtTime(v,t,.12);}}
/* everything that a film may leave behind goes back to its place */
function filmReset(){
  SC.fk=0;U.cut.value.set(0,0,0,0);U.grid.value=1;U.torch.value=0;plane.scale.setScalar(1);
  Object.assign(POST,{split:false,bok:0,rk:0,crt:0,blk:1,warm:0,glow:1});camera.clearViewOffset();camera.near=1.5;camera.layers.mask=1;near(plane,false);near(pilot2,false);if(NO.ready)NO.puff.forEach(e=>near(e,false));if(FLEET.bots)FLEET.bots.all.forEach(m=>near(m,false));pilot2.visible=false;pilot2.children.forEach(o=>{if(o.isSprite)o.visible=true;});pilot2Tag.visible=true;fMat.size=30;NO.off=[];
  if(NO.ready){NO.neon.forEach((e,i)=>neonAt(i,1));NO.wetU.pap.value=0;NO.men.forEach(m=>{m.count=NO.NP;});NO.rays.visible=true;NO.near.visible=false;stillGlass(false);}
  if(NO.more){NO.fans.forEach((m,k)=>{m.count=NO.fanN[k];});NO.flags.forEach(f=>{f.visible=true;});NO.bang.forEach(b=>{b.t=-9;b.e.visible=false;});NO.pane.visible=false;NO.wetU.far.value.set(0,0);NO.sol.material.uniforms.moon.value=0;}
  if(NO.dusk){NO.halden.material.opacity=1;NO.slit.material.color.setHex(0xff2412);NO.steam[1].visible=false;const F=FLEET.people;if(F){F.tr.setColorAt(0,new THREE.Color(1,1,1));F.tr.setColorAt(1,new THREE.Color(1,.5,.16));F.tr.instanceColor.needsUpdate=true;F.tr.material.uniforms.o.value=.7;}}if(FLEET.bots)FLEET.bots.fire.forEach(m=>{m.visible=true;});if(NO.dawn){helmsGone(false);fiveCol(false);birdsAt(0);ROS.g.visible=false;ROS.tag.visible=true;ROS.glow.material.opacity=.28;NO.bulbs.material.opacity=.95;NO.hands.material.opacity=1;if(FLEET.people)FLEET.people.fire.forEach(m=>{m.visible=true;});}
  if(NO.end){const c=NO.cabU;c.kd.value=c.mi.value=c.pl.value=1;c.mo.value=c.eo.value=c.clr.value=0;c.lo.value.set(0,0,0);NO.bot.visible=NO.horn.visible=NO.strut.visible=eGlass.visible=false;NO.rosaP.visible=NO.cabGlass.visible=true;eGlassMat.uniforms.near.value=0;}}
/* the scene after level 30: when the switches fall and how far the dark goes each time, when the voice speaks, where the rows of
   machines stand, when they close their eyes, and every flash: when, where in the wall of cloud, how strong, how wide, and does it strike */
const ENDEYES=97.9,LAMPOFF=[106.3,107.1,108.3];   // after level 50: when the machines open their eyes, and when the lamps go off
const SWITCH=[3.5,4.8,5.9,6.9,7.8,8.6,9.3,9.9,10.45,10.95],SWZ=[2350,600,600,620,640,660,700,740,900,1600],TAKES=[31.7,34.6,37.6],FX=17,FZ=24,FN2=7,FROWS=14,EYES=61.6,EYESTEP=.27,
 STROKES=[[43.15,-.75,.52,.75,.10],[45.55,.70,.44,.85,.12],[46.95,-.42,.40,1,.07,1],[49.05,.36,.42,1.1,.09,1],[50.9,.45,.50,.7,.12],[52.75,-.35,.55,.9,.14],[54.9,.12,.45,1.1,.10,1],[56.7,-.6,.5,.9,.12],[59.3,.4,.40,.35,.10],[66.35,-.12,.42,1.35,.16,1],[68.0,.55,.5,.55,.12],[70.6,-.55,.42,.8,.10],[72.2,.15,.62,.5,.16],[74.35,.55,.46,.6,.10],[76.35,-.04,.50,1.25,.13,1],[78.3,-.45,.5,.8,.12],[79.55,.22,.46,1.3,.10,1],[80.7,-.1,.55,1,.16]];
const eHash=(i,j)=>{const v=i*.618+j*.377;return v-Math.floor(v);};   // the same in the ground, where the eyes are seen again
const nEnv=o=>Object.assign({},ENVS[2],{shadowK:0,stars:0,discI:0,night:1,lamp:1,wet:0,rain:0,dens:1},o);
const HADES=nEnv({sun:[.06,.03,-1],sunCol:[.15,.075,.03],amb:[.013,.011,.012],hor:[.105,.050,.024],mid:[.026,.017,.017],zen:[.005,.006,.011],fogK:.00023,cloud:.30,hemi:.25,sunLI:.5}),
 PYRE=nEnv({sun:[-.05,.09,-1],sunCol:[.36,.185,.075],amb:[.016,.013,.014],hor:[.235,.115,.050],mid:[.082,.044,.032],zen:[.013,.011,.017],fogK:.00034,cloud:.34,hemi:.3,sunLI:.7}),
 DOWNPOUR=nEnv({sun:[-.3,.5,-.8],sunCol:[.05,.07,.10],amb:[.020,.028,.040],hor:[.060,.080,.100],mid:[.028,.040,.058],zen:[.010,.014,.024],fogK:.0010,cloud:.12,wet:1,rain:.75,hemi:.35,sunLI:.5}),
 GUTTER=Object.assign({},DOWNPOUR,{lamp:.13,fogK:.0042,hor:[.075,.085,.095]}),
 DARKROOM=nEnv({sun:[-.05,.35,-1],sunCol:[1.1,.62,.30],amb:[.012,.016,.020],hor:[.10,.075,.05],mid:[.03,.03,.034],zen:[.008,.010,.014],hemi:.10,sunLI:2.6,fogK:.00001}),
 GALA=nEnv({sun:[.22,.07,-1],sunCol:[.17,.09,.045],amb:[.010,.0105,.016],hor:[.165,.082,.045],mid:[.042,.036,.054],zen:[.008,.012,.026],fogK:.00042,cloud:.30,hemi:.4,sunLI:1.0}),
 HERO=nEnv({sun:[-.62,.50,.60],sunCol:[.10,.13,.18],amb:[.010,.012,.019],hor:[.165,.084,.050],mid:[.040,.038,.060],zen:[.008,.013,.030],fogK:.00040,cloud:.30,hemi:.8,sunLI:3.2}),
 ARENA=nEnv({sun:[1,.08,.05],sunCol:[.10,.045,.022],amb:[.007,.006,.009],hor:[.090,.036,.024],mid:[.030,.019,.026],zen:[.006,.007,.015],fogK:.0014,cloud:.30,hemi:.3,sunLI:.8}),
 RUIN=nEnv({sun:[-.3,.5,-.8],sunCol:[.03,.04,.055],amb:[.008,.011,.015],hor:[.034,.043,.052],mid:[.015,.021,.028],zen:[.005,.008,.012],fogK:.0019,cloud:.12,wet:1,rain:1,hemi:.3,sunLI:.4}),
 DEN=Object.assign({},DARKROOM,{sunCol:[.9,.5,.24],sunLI:.15,hemi:.006}),
 HALL=nEnv({sun:[0,.4,-1],sunCol:[.9,.5,.2],amb:[.012,.010,.009],hor:[.10,.05,.02],mid:[.03,.02,.02],zen:[.01,.01,.01],hemi:.1,sunLI:1,fogK:.00001}),
 SOL=nEnv({sun:[0,.105,-1],sunCol:[.30,.085,.022],amb:[.006,.004,.005],hor:[.21,.052,.018],mid:[.085,.024,.018],zen:[.016,.008,.014],night:.8,lamp:0,fogK:.00020,cloud:.36,hemi:.12,sunLI:.8}),
 SUNUP=Object.assign({},ENVS[1],{sun:[-.42,.085,-.90],sunCol:[1.5,.72,.32],amb:[.060,.056,.092],hor:[.50,.215,.095],mid:[.175,.115,.165],zen:[.028,.045,.115],night:.5,lamp:.2,fogK:.00010,cloud:.50,shadowK:0,discI:30,hemi:.7,sunLI:1.8});
const EMBER=nEnv({sun:[0,.095,-1],sunCol:[.42,.16,.05],amb:[.026,.018,.027],hor:[.30,.105,.032],mid:[.125,.046,.050],zen:[.028,.018,.042],night:.6,lamp:.5,fogK:.00012,cloud:.5,hemi:.22,sunLI:1.3}),
 MOON=nEnv({sun:[0,.144,-1],sunCol:[.13,.18,.28],amb:[.012,.017,.030],hor:[.052,.076,.120],mid:[.020,.031,.058],zen:[.004,.007,.018],fogK:.00010,cloud:.2,stars:.7,hemi:.5,sunLI:3}),
 WARD=nEnv({sun:[-.53,.17,.85],sunCol:[.2,.1,.04],amb:[.010,.012,.016],hor:[.05,.03,.02],mid:[.02,.02,.02],zen:[.01,.01,.012],fogK:.00001,hemi:.1,sunLI:.2}),
 YARD=Object.assign({},DOWNPOUR,{amb:[.013,.018,.026],hor:[.052,.062,.070],mid:[.022,.030,.040],zen:[.007,.011,.018],fogK:.0085,rain:.9,lamp:0}),
 DOOR=Object.assign({},YARD,{fogK:.0001,rain:.6}),
 DARKEN=nEnv({sun:[-.05,.05,-1],sunCol:[.40,.12,.05],amb:[.015,.012,.014],hor:[.40,.105,.045],mid:[.105,.036,.036],zen:[.014,.010,.018],fogK:.00026,cloud:.34,hemi:.3,sunLI:.7}),
 VOID=nEnv({sun:[-.05,.05,-1],sunCol:[.004,.002,.002],amb:[.001,.001,.0015],hor:[.0034,.002,.002],mid:[.0015,.001,.0015],zen:[.0006,.0006,.001],fogK:.0018,cloud:0,lamp:0,dens:0,hemi:0,sunLI:0});
const LASTNIGHT=nEnv({sun:[-.05,.05,-1],sunCol:[.20,.12,.09],amb:[.022,.024,.038],hor:[.175,.098,.075],mid:[.045,.040,.066],zen:[.007,.011,.028],fogK:.00020,cloud:.36,hemi:.4,sunLI:.8}),
 OFFNIGHT=Object.assign({},LASTNIGHT,{sunCol:[.03,.03,.04],amb:[.008,.010,.017],hor:[.026,.024,.034],mid:[.013,.015,.026],zen:[.004,.006,.015],lamp:.6}),
 RADIOROOM=nEnv({sun:[-.3,.3,-1],sunCol:[.02,.02,.03],amb:[.0085,.0095,.0125],hor:[.03,.03,.035],mid:[.02,.02,.03],zen:[.01,.01,.012],fogK:.00001,hemi:.1,sunLI:.2}),
 FRONT=nEnv({sun:[0,.12,-1],sunCol:[.06,.07,.10],amb:[.0085,.0115,.0185],hor:[.030,.037,.050],mid:[.016,.021,.032],zen:[.006,.008,.014],fogK:.00020,cloud:.1,wet:1,rain:.7,lamp:0,hemi:.32,sunLI:.22}),
 FIELD=nEnv({sun:[.25,.35,-1],sunCol:[.05,.06,.09],amb:[.006,.008,.013],hor:[.018,.023,.033],mid:[.010,.013,.021],zen:[.004,.006,.010],fogK:.0024,cloud:.1,rain:.9,lamp:0,hemi:.10,sunLI:.10}),
 FIELDLIT=Object.assign({},FIELD,{sunCol:[.55,.62,.80],amb:[.05,.06,.085],hor:[.16,.19,.27],mid:[.11,.13,.20],zen:[.05,.06,.10],hemi:1.6,sunLI:4.5});
/* the last hour before the sun, above the storm; the field when it is over; the city when its lights come back; the open doors; and the first morning */
const HIGHDAWN=nEnv({sun:[-.10,.035,-1],sunCol:[.55,.24,.11],amb:[.018,.024,.044],hor:[.52,.215,.105],mid:[.060,.066,.135],zen:[.008,.014,.045],stars:.9,fogK:.00010,cloud:.22,hemi:.35,sunLI:1.1,lamp:0}),
 COLDFIELD=nEnv({sun:[.62,.10,-.78],sunCol:[.55,.30,.17],amb:[.028,.034,.048],hor:[.40,.30,.25],mid:[.125,.135,.180],zen:[.040,.058,.105],fogK:.0052,cloud:.35,lamp:0,hemi:.5,sunLI:1.4}),
 DAWNCITY=nEnv({sun:[-.05,.05,-1],sunCol:[.42,.21,.11],amb:[.026,.029,.048],hor:[.46,.22,.125],mid:[.100,.082,.128],zen:[.016,.026,.066],stars:.25,night:.9,fogK:.00019,cloud:.4,hemi:.5,sunLI:1}),
 GATE=nEnv({sun:[.03,.112,-1],sunCol:[1.3,.56,.21],amb:[.010,.0095,.012],hor:[.70,.30,.12],mid:[.28,.15,.14],zen:[.06,.06,.11],fogK:.0012,cloud:.4,lamp:0,hemi:.08,sunLI:1.6}),
 NEWSUN=nEnv({sun:[0,.105,-1],sunCol:[1.7,.78,.32],amb:[.060,.055,.085],hor:[.62,.27,.11],mid:[.25,.15,.17],zen:[.045,.075,.17],night:.45,lamp:.15,fogK:.00017,cloud:.5,hemi:.6,sunLI:1.7}),
 OURSKY=Object.assign({},ENVS[4],{sun:[-.30,.16,-.94],sunCol:[3.0,1.62,.90],amb:[.14,.15,.23],hor:[1.0,.57,.35],mid:[.46,.42,.58],zen:[.10,.19,.44],night:.15,lamp:.15,wet:.2,stars:0,fogK:.00018,shadowK:1});
const BLOOMSKY=Object.assign({},OURSKY,{sun:[0,.085,-1],sunCol:[.80,.36,.15],amb:[.07,.07,.12],hor:[.46,.21,.095],mid:[.155,.125,.20],zen:[.022,.050,.16],cloud:.30,fogK:.00016});
/* the scene after level 40: when each voice answers on the radio */
const ANSWER=[41.9,46.2,49.9,52.3,54.7],BURSTT=100.5;
/* two pictures that are almost the same: when each of them comes, and how much alike they are by then */
const SAME=[38.2,39.4,40.35,41.1,41.7,42.2,42.6,42.95,43.25,43.5,43.72,43.94,44.16].map((t,i)=>[t,i,[0,61,68,75,81,86,89,92,94,95,96,97,98][i]]),KNOCKS=[63.4,63.76,64.12];
/* a sky between two others */
/* the skies of the last scene: the sun between two towers, the city that shouts, and a hangar without any light */
const SLITSKY=nEnv({sun:[0,.050,-1],sunCol:[.8,.34,.12],amb:[.006,.007,.014],hor:[.62,.25,.085],mid:[.30,.145,.095],zen:[.07,.075,.14],fogK:.00016,cloud:.42,lamp:0,hemi:.05,sunLI:.7,night:.5}),
 HOMESKY=nEnv({sun:[.968,.085,-.24],sunCol:[2.3,1.10,.52],amb:[.052,.056,.095],hor:[.66,.32,.155],mid:[.235,.185,.27],zen:[.035,.070,.18],night:.45,lamp:.35,fogK:.00020,cloud:.42,hemi:.40,sunLI:1.3,shadowK:1}),
 WINSKY=nEnv({sun:[1,.085,.10],sunCol:[1.5,.70,.33],amb:[.030,.030,.052],hor:[.56,.245,.105],mid:[.215,.145,.185],zen:[.036,.065,.165],night:.6,lamp:.5,fogK:.00042,cloud:.45,hemi:.6,sunLI:1.6}),
 BAY=nEnv({sun:[-.3,.3,-1],sunCol:[.02,.02,.03],amb:[.010,.012,.018],hor:[.012,.014,.020],mid:[.010,.012,.020],zen:[.006,.008,.014],fogK:.00001,hemi:.1,sunLI:.2});
function envMix(a,b,u){for(const k of EV)a[k].forEach((v,i)=>{envC[k][i]=v+(b[k][i]-v)*u;});for(const k of EF)envC[k]=a[k]+(b[k]-a[k])*u;envApply();}
const SCENES={
 /* before the first level: the city as the robots have made it, and one engine that starts in the dark */
 open:{len:75.4,music:'open',film:true,vol:[[0,65,1.25],[65,76,1.5]],cuts:[[0,2.6,5]],
  start(){noirMake();envGo(HADES,true);noirShow('hades','lanes');setSigns(1);bigSign(false);plane.visible=false;S.heading=0;boltNext=1e9;SC.pow=1;POST.warm=.7;POST.glow=1;beamsOn(1,0);beamsOn(0,0);fleet('bots').eye.material.size=9;stillGlass(true);
   for(const k in TELL)if(k[0]==='o')vLoad('Story',TELL[k]);vLoad('Halden',AD);shipSay('GOOD EVENING.');},
  at:[[.9,()=>cap('Canyon|of Glass',4)],[4.6,()=>cap('')],[4.4,()=>{noirShow('hades','lanes');NO.near.visible=false;POST.split=false;}],
   ...[6.4,8.9,11.2,14.2,16.9,18.6].map((t,i)=>[t,()=>burst(900-60*i,60,3,.34-.02*i)]),[9.8,()=>strike()],
   [7,()=>tell('o1','There was a time when the sky belonged to people.',3)],[11.8,()=>cap('')],
   [12.6,()=>{melt(1.2);POST.split=true;FLEET.bots.all.forEach(m=>near(m,true));}],[12.9,()=>tell('o2','Forty pilots.',3)],[15,()=>cap('Forty engines.',3)],[15.2,()=>burst(260,900,1.6,.3)],[17.1,()=>cap('And a whole city, looking up.',3)],[19.2,()=>cap('')],[19.5,()=>tell('o3','They flew like kings.',3)],[21.4,()=>{cap('');melt(.9);fleetsOff();POST.split=false;FLEET.bots.all.forEach(m=>near(m,false));noirShow('eye');}],
   [23.2,()=>tell('o4','And sometimes, they fell.',3)],[24.5,()=>burst(1500,50,3.2,.8)],[26.3,()=>cap('')],
   [27,()=>{melt(1.3);envGo(PYRE,true);noirShow('tower','lanes');POST.warm=1;}],[28.6,()=>tell('o5','Then the machines came.',3)],[31.4,()=>cap('')],
   [33.4,()=>{melt(.6);envGo(DOWNPOUR,true);noirShow();POST.warm=.2;SC.pow=.8;burst(420,60,7,.5);}],[33.7,()=>tell('o6','They never sleep.',3)],[35.55,()=>cap('They never miss.',3)],[37.3,()=>cap('They never fall.',3)],[39.3,()=>cap('')],[36.6,()=>strike()],
   [39.6,()=>{melt(.6);fleetsOff();envGo(GUTTER,true);noirShow('street');NO.near.visible=true;POST.split=true;}],[41,()=>{speak('Halden',AD);cap('“Good evening.”',3);}],[42.45,()=>cap('“The sky is safe now.”',3)],
   [43.8,()=>{melt(.7);cap('');NO.near.visible=false;POST.split=false;envGo(DOWNPOUR,true);noirShow('ship');shipSay('THE SKY IS','SAFE NOW.');}],[44.5,()=>shipSay('NOBODY','IS IN IT.')],[46.4,()=>strike()],
   [48.6,()=>{melt(.9);POST.split=true;noirShow();bigSign(true,40);SC.pow=.75;}],[49,()=>tell('o7','One by one, the kings came down.',3)],[49.8,()=>{eCount(31);SC.pow=.6;}],[50.8,()=>{eCount(22);SC.pow=.45;}],[51.8,()=>{eCount(13);SC.pow=.3;}],[52.7,()=>{eCount(5);SC.pow=.14;}],[53.2,()=>cap('')],
   [54,()=>{strike();tell('o8','Five are left.',3);}],[56,()=>cap('')],
   [56.4,()=>{melt(1.3);bigSign(false);envGo(DARKROOM,true);noirShow('hangar');plane.visible=true;near(plane,true);NO.puff.forEach((e,i)=>near(e,i%2===1));POST.warm=.6;}],[57.2,()=>tell('o9','And then…',3)],[59,()=>cap('')],
   [60,()=>{burst(200,3200,1.5,.7);boom();}],[61.2,()=>tell('o10','There is you.',3)],[63.4,()=>cap('')],
   [65,()=>{melt(1.3);POST.split=false;NO.puff.forEach(e=>near(e,false));envGo(SUNUP,true);noirShow('sea');POST.warm=1;POST.glow=.7;SC.pow=1;}],[65.8,()=>burst(1700,140,3.4,.6)],
   [71.2,()=>{melt(1);stillGlass(false);envGo(ENVS[0],true);noirShow();}]],
  cam(t,dt){
   const c=camera.position,L=look,tall=UPRIGHT.matches;NO.t.value=t;NO.lane.uniforms.px.value=canvas.height/900;POST.rk=0;POST.bok=0;for(let i=0;i<10;i++)if(beams[i])beams[i].visible=false;
   if(t<4.4){const K=['tower','ship','street','hangar','sea','eye'];noirShow('hades','lanes',K[(t*8|0)%6]);NO.near.visible=true;Object.assign(POST,{split:true,bok:.01,rk:.01});}   /* behind the black: everything is drawn once, so that no cut has to wait for it */
   if(t<21.4){/* the city that never ends, and what it burns */
    CHIM.forEach((C,i)=>{let a=99;for(const b of C[4])if(t>=b)a=t-b;NO.age.array[i]=a;});NO.age.needsUpdate=true;
    if(t<12.6){const u=t-5;c.set(-200+5*u,345-5*u,4900-20*u);L.set(-200,250-3*u,1500);camera.fov=fovFor(45-.5*u);}
    else{const u=t-12.6;c.set(-520+30*u,214+2*u,3380-56*u);L.set(-215,205,900);camera.fov=fovFor(42);POST.bok=.024*(1-eS(.5,2.3,u));
     fleetAt('bots',3,(i,p,q)=>{const v=u-2-i*.35;p.set(c.x+9+i*17,c.y+9+i*4,c.z+70-105*v);q.setFromEuler(fE.set(.02,0,.05*Math.sin(t+i)));return v>0?0:-1;});}}
   else if(t<27){/* somebody is watching */
    const u=t-21.4,e=NO.eye.material.uniforms,f=t<24.5?0:Math.exp(-(t-24.75)*1.05)*eS(24.5,24.8,t),k=Math.floor(u*1.7);
    e.as.value=camera.aspect;e.zm.value=tall?1.6:1;e.fire.value=f+.06;e.pup.value=.40-.13*eS(24.6,25.2,t)+.03*eS(25.8,27,t)+.004*Math.sin(t*5);e.red.value=.55*eS(25.3,26.1,t)*(1-.6*eS(26.4,27,t));
    e.jit.value.set(.012*Math.sin(k*4.1)+.004*u,.008*Math.cos(k*2.7));e.lid.value=.02+.012*Math.sin(u*.9)+.05*eS(24.5,24.7,t)*(1-eS(24.8,25.4,t));}
   else if(t<33.4){/* where the machines come from */
    const u=t-27;c.set(-360+26*u,250+14*u,-1500-46*u);L.set(-200,585-9*u,HZ);camera.fov=fovFor(50-.6*u);
    fleetAt('bots',64,(i,p,q)=>{const g=i%2?1:-1,w=((i>>1)*58+u*112)%1856;p.set(HX+g*(17+w*.045),640-w*.13+(i%4>1?12:0),HZ+80+w);q.setFromEuler(fE.set(-.1,Math.PI,0));return 0;});
    POST.rp.set(HX,690,HZ+60);POST.rk=.42;for(let i=0;i<6;i++)cone(i,HX+(i-2.5)*150,90,HZ-190,.20*Math.sin(t*.35+i*2),.34*Math.cos(t*.27+i*1.7),1500,44);}
   else if(t<39.6){/* and what the people see of them */
    const u=t-33.4;c.set(-191,9+1.6*u,170);L.set(-200,118+3*u,-40);camera.fov=fovFor(64-u);let k=0;
    fleetAt('bots',72,(i,p,q)=>{const x=i%3,y=Math.floor(i/3)%2,d=(60*u+Math.floor(i/6)*58)%696;p.set(-200+(x-1)*19,134+y*27,-420+d);q.setFromEuler(fE.set(0,Math.PI,0));if(!y&&x!==1&&k<10&&p.z>-260&&p.z<230)cone(k++,p.x,p.y-1,p.z-2,Math.PI+.16*Math.sin(t*.8+i),.10*Math.sin(t*.6+i*2),150,13);return d<8||d>688?-1:0;});}
   else if(t<43.8){/* the street */
    const u=t-39.6;c.set(-180.4,1.72,478-.9*u);L.set(-181.6+.3*u,3.5+.25*u,440);camera.fov=fovFor(40);const w=t*5.4,s0=Math.sin(w);POST.bok=.013*(1-eS(1.7,2.9,u));
    NO.near.position.set((tall?-181.0:-182.05)-.10*u,.2+.02*Math.abs(Math.cos(w)),473.4-1.28*u-.35*Math.pow(eS(1.6,4.2,u),2)*u);NO.near.rotation.set(-.04,.04,.02*s0);NO.nearLegs.forEach((p,i)=>p.forEach(l=>{l.rotation.x=(i?-.40:.40)*s0;}));
    for(let i=0;i<NO.NP;i++){const r=k=>hash1(i*7.3+k),g=i%3?1:-1,z=476-((r(1)*66+(g>0?-1:1)*u*(1+.35*r(2)))%66+66)%66,x=-187.4+13.4*r(3),s=.92+.16*r(4),b=Math.abs(Math.sin(t*4.2+i))*.035;
     const nr=c.z-z<4.6&&Math.abs(x-c.x)<2.2;fP.set(nr?x-3.1:x,b,z);fQ.setFromEuler(fE.set(0,g>0?0:Math.PI,.03*Math.sin(t*2.1+i)));fM.compose(fP,fQ,fS.setScalar(c.z-z<3.4?1e-4:s));NO.men.forEach(m=>m.setMatrixAt(i,fM));}
    NO.men.forEach(m=>{m.instanceMatrix.needsUpdate=true;});
    puff(0,-189,2.8,460,11,8,.62,.20,.36,.42);puff(1,-177,2.4,450,9,7,.55,.44,.18,.30);puff(2,-184,4,430,20,12,.62,.24,.29,.34);puff(3,-196,5,408,34,18,.6,.36,.25,.16);puff(4,-178,1.6,464,6,5,.6,.40,.42,.44);
    cone(0,-186,120,428,Math.PI+.05+.05*Math.sin(t*.9),.10-.05*u,128,9);cone(1,-196,120,404,Math.PI-.06,-.12+.05*u,128,9);}
   else if(t<48.6){/* halden's airship */
    const u=t-43.8,x=-128-25*u,s=NO.g.ship;s.position.set(x,206+Math.sin(u*.7),585);s.rotation.set(0,.03,0);c.set(-226+7*u,170+3*u,tall?930:792);L.set(x-14+3*u,205,585);camera.fov=fovFor(tall?36:42);POST.rp.set(x-4,204,603);POST.rk=.34;
    for(let i=0;i<4;i++)cone(i,x-46+i*30,190,585,Math.PI+.22*Math.sin(t*.7+i*1.9),.30*Math.cos(t*.55+i*2.3),230,20);}
   else if(t<56.4){const u=t-48.6;c.set(-1676+13*u,132+3*u,-908);L.set(-1278,170,-886);camera.fov=fovFor(45-1.1*u);POST.bok=.013*(1-eS(.2,1.5,u));POST.rp.set(-1278,176,-886);POST.rk=.30;}
   else if(t<65){/* one engine starts in the dark */
    const u=t-56.4,f=eS(60,60.5,t),a=-.08-.58*eS(.5,8.6,u),r=(37-9*eS(0,8.6,u))*(tall?1.25:1),sh=f*Math.exp(-(t-60)*.9)*.10;jetAt(0,HY,0,.02,Math.PI/2,0,f*(1.5+.35*Math.sin(t*43)));
    c.set(Math.sin(a)*r+sh*Math.sin(t*61),HY+.3+1.3*eS(0,8,u)+sh*Math.sin(t*47),Math.cos(a)*r);L.set(-.8,HY+2.5-.9*eS(1,8,u),0);camera.fov=fovFor(40);
    const li=f*(1+.12*Math.sin(t*31));NO.back.material.uniforms.lit.value=NO.floor.material.uniforms.lit.value=li*.62;NO.rays.material.uniforms.k.value=.26-.10*f;POST.bok=.014-.010*eS(.3,3.2,u);POST.rp.set(0,HY+17.7,-34);POST.rk=.42-.36*f;NO.rays.rotation.y=a*.5;
    for(let i=0;i<7;i++)puff(i,-24+i*8+Math.sin(t*.2+i)*2,HY-2.2+.5*(i%2)+f*.7,i%2?7:-6,20,7+f*4,.30+.22*f,.16+.42*f*(i>3?1:.3),.135+.17*f*(i>3?1:.3),.12+.05*f);
    flare(7.6,HY,0,5+7*Math.exp(-Math.max(0,t-60)*1.3),f*(.35+.5*Math.exp(-Math.max(0,t-60)*1.4)),true);}
   else if(t<71.2){/* up through the clouds, and there is the sun */
    const u=t-65,v=u-.7,y=300+130*v-14.5*v*v,z=1330-(30*v+3*v*v);jetAt(-206+2*v*v*.4,y,z,Math.max(.02,Math.atan2(130-29*v,30+6*v)),0,-.28*eS(3,5,v),3);
    c.set(-232+5*u,486+9*u,1452-34*u);const k=eS(.6,2.6,u);L.set(-206,470+(Math.max(470,y)-470)*.92*k+66*eS(2.2,5.2,u),1452-34*u-552);camera.fov=fovFor(50);POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.10;
    const w=Math.max(0,u-1.35);puff(0,-206,452,1290,60+70*w,50+40*w,.75*eS(0,.25,w)*Math.exp(-w*.55),.86,.50,.36);
    flare(plane.position.x,plane.position.y,plane.position.z+7,9,y>455?.4:0,true);}
   else{flare(0,0,0,1,0);near(plane,false);POST.warm=.4;POST.glow=.3;POST.amt=1-eS(71.6,75,t);const u=t-71.2,d=eS(3,4.2,u),p=-.42*d;jetAt(-200,362-3*d,452-50*u,p,0,0,2.4);
    const k=eS(0,3.6,u),side=(tall?11:26)*(1-k),back=30;c.set(plane.position.x+side,plane.position.y+3+6*k-Math.sin(p)*back*k,plane.position.z+back*(.45+.55*k));L.set(plane.position.x,plane.position.y+2+Math.sin(p)*26*k,plane.position.z-26*k);camera.fov=fovFor(58+8*k);}}},
 /* after level 10: a night for a human. Then the rain, and somebody who does not celebrate */
 s10:{len:70.6,music:'party',film:true,vol:[[0,22,1.35],[22,58,1.25],[58,66.8,1.02],[66.8,71,1.5]],cuts:[[0,1.0,1.1],[70.6,1.6]],
  start(){noirMore();stillGlass(true);envGo(GALA,true);noirShow('hades','lanes');setSigns(1);bigSign(false);plane.visible=false;S.heading=0;boltNext=1e9;SC.pow=1;POST.warm=.7;POST.glow=1;beamsOn(10,0);fleet('bots');fleet('people');fleetsOff();fMat.size=74;NO.shot=0;
   for(const k in TELL)if(k[0]==='p')vLoad('Story',TELL[k]);vLoad('Ines',FIRED);hudSay('HALDEN');},
  at:[[.05,()=>crowd(true)],...[.35,17.2,18.7,20.2].flatMap(b=>CHAT.map((d,k)=>[b+d,()=>chant(k)])),[1.75,()=>{noirShow('hades','lanes');POST.split=false;NO.pane.visible=false;}],
   ...[1.95,3.65].flatMap(t=>[[t,()=>burst(700,40,3,.7)],[t+.12,()=>burst(420,40,2.6,.4)]]),
   ...[[2.3,-620,860,-300],[2.75,330,760,-600],[3.2,-170,980,-200],[3.8,-1050,800,-700],[4.2,620,900,-300],[4.7,-420,840,-100],[5.1,150,950,-500]].map(([t,x,y,z])=>[t,()=>salute(x,y,z,330)]),
   [5.5,()=>{melt(1);fMat.size=30;noirShow('roof','paper');roofAt(-200,96,1150);plane.visible=true;POST.split=true;}],[5.7,()=>tell('p1','That night, the whole city stood on its roofs',3)],[8.7,()=>cap('and shouted for a human.',3)],[11.4,()=>cap('')],
   ...[[5.9,-420,330,500],[6.7,60,360,420],[7.6,-300,390,380],[8.4,-60,330,520]].map(([t,x,y,z])=>[t,()=>salute(x,y,z,85)]),
   [9.2,()=>{hush(.10);burst(160,30,3.4,.8);}],[11.6,()=>{hush(.6);burst(2600,120,3,.9);boom();NO.g.roof.visible=false;NO.g.paper.visible=false;near(plane,true);envGo(HERO,true);fMat.size=36;}],
   ...[[11.7,-420,330,900],[12.2,60,390,820],[12.8,-240,420,760],[13.4,-560,360,860],[13.9,140,340,900],[14.5,-120,410,800]].map(([t,x,y,z])=>[t,()=>salute(x,y,z,120)]),
   [15.3,()=>{melt(.35);near(plane,false);plane.visible=false;fleetsOff();envGo(ARENA,true);noirShow('roof','paper');bigSign(true);eScore();fMat.size=40;}],[17.2,()=>cap('“Pilot One! Pilot One!”',3)],[21.4,()=>cap('')],
   ...[[15.6,-1250,330,-1150],[16.6,-1200,350,-640],[18.2,-1150,340,-1080],[19.6,-1180,360,-720]].map(([t,x,y,z])=>[t,()=>salute(x,y,z,70)]),
   [22,()=>{crowd(false);melt(.12);cap('');fLife.fill(0);tone(140,.7,.35,'sawtooth',26);burst(3000,90,.5,.4);beamsOn(0,0);envGo(RUIN,true);noirShow('roof');POST.warm=0;eCount(5);SC.pow=.8;fMat.size=30;}],
   [22.9,()=>{speak('Ines',FIRED);cap('“Marco and Jun lost their jobs tonight.”',3);}],[24.3,()=>{eCount(4);SC.pow=.5;burst(300,40,1.6,.5);}],[25.9,()=>{eCount(3);SC.pow=.24;burst(300,40,1.6,.5);cap('');}],
   [27.8,()=>{melt(1.2);bigSign(false);envGo(GUTTER,true);noirShow('street','walk');}],[28.9,()=>tell('p2','Two kings walked home in the rain.',3)],[32.6,()=>cap('')],
   ...[[29.7,1],[30.5,5],[31.2,2],[31.8,6],[32.1,3],[32.7,7],[33.0,0]].map(([t,i])=>[t,()=>{NO.off[i]=t;tone(2400,.05,.05,'square',900);burst(5200,900,.12,.12);}]),
   [34.2,()=>{melt(1.3);POST.split=false;envGo(HALL,true);noirShow('hall');POST.warm=1;}],[35.2,()=>tell('p3','But high above the rain,|somebody watched your flight again.',3)],
   [40,()=>{cap('And again.',3);envGo(HERO,true);noirShow();POST.warm=0;plane.visible=pilot2.visible=true;pilot2Tag.visible=false;NO.shot=0;}],[41.7,()=>cap('And again.',3)],[43.3,()=>cap('')],
   ...PICS.map(([t,,,L])=>[t,()=>{hudSay(...L);tone(1500,.03,.10,'square');tone(700,.05,.10,'square',500,.05);burst(6000,2000,.16,.2);}]),
   [50.5,()=>{melt(.5);camera.clearViewOffset();NO.pane.visible=false;POST.crt=0;plane.visible=pilot2.visible=false;envGo(DEN,true);noirShow('hangar','host');NO.rays.visible=false;POST.split=true;POST.warm=.4;NO.back.material.uniforms.lit.value=NO.floor.material.uniforms.lit.value=0;}],
   [51.5,()=>tell('p4','Machines do not celebrate.',3)],[52.1,()=>{tone(1240,.9,.07,'sine',1230);tone(62,1.4,.5,'sine',40);}],[54.1,()=>cap('')],[54.6,()=>cap('They learn.',3)],...Array.from({length:10},(_,i)=>[54.7+i*.15,()=>tone(1240-i*22,.5,.03,'sine')]),[57.2,()=>cap('')],
   [58,()=>{melt(1.8);POST.split=false;fleetsOff();envGo(SOL,true);noirShow('sol');POST.warm=1;POST.glow=.9;SC.pow=0;}],[59.0,()=>tell('p5','And in the morning they take the next route.',3)],[62.75,()=>cap('And the next.',3)],[64.65,()=>cap('And the next.',3)],[66.9,()=>cap('')],
   ...[59.3,62.75,64.65,66.3].map((t,i)=>[t-.25,()=>burst(900+200*i,60,3.6,.26+.08*i)])],
  cam(t,dt){
   const c=camera.position,L=look,tall=UPRIGHT.matches,W=NO.paper;let q=t;NO.lane.uniforms.px.value=canvas.height/900;POST.rk=0;POST.bok=0;
   if(t>9.2)q=9.2+.24*(Math.min(t,11.6)-9.2)+Math.max(0,t-11.6);NO.t.value=q;
   for(let i=0;i<10;i++)if(beams[i]&&t>22)beams[i].visible=false;
   NO.bang.forEach(b=>{const a=t-b.t;b.e.visible=a>=0&&a<1.4;if(b.e.visible){b.e.material.opacity=.75*Math.exp(-a*3);b.e.scale.setScalar(b.v*(2.2+1.2*a));}});
   if(t<1.75){noirMore();const K=['roof','paper','street','walk','hall','hangar','host','sol'];noirShow('hades',K[(t*10|0)%8]);Object.assign(POST,{split:true,bok:.01,rk:.01});NO.pane.visible=(t*10|0)%8===2;c.set(-200,430,3500);L.set(-200,300,0);camera.fov=50;
    if(!NO.shot&&t>.5){NO.shot=1;stillMake();}return;}
   if(t<5.5){/* the city fires all its chimneys, for joy this time */
    const u=t-1.9;beamsOn(10,t,1.8);CHIM.forEach((C,i)=>{const s=t<3.65+.07*(i%3)?1.95+.07*(i%4):3.65+.07*(i%3);NO.age.array[i]=t<s?99:t-s;});NO.age.needsUpdate=true;
    c.set(-200,400-14*u,3420-75*u);L.set(-200,300-4*u,0);camera.fov=fovFor(46-u);
    const v=t-3.4;plane.visible=v>0;jetAt(-193-3*v,c.y+9-4.5*v,c.z+30-150*v-26*v*v,-.03,0,.35*Math.sin(v*1.2),3.4);flare(plane.position.x,plane.position.y,plane.position.z+8,16+10*v,v>.25?.75:0,true);}
   else if(t<11.6){/* on a roof, among the people: one light comes out of the city, and time stops */
    const k=eS(9.0,11.4,t);let zz=1149;for(let i=0;i<60;i++){const s=t+(11.15-t)*(i+.5)/60;zz-=(11.15-t)/60*(26+(1-eS(8.6,9.4,s))*560);}
    const y=106.5+Math.max(0,1150-zz)*.085;jetAt(-200+2.2*Math.sin((t-5.5)*.8)*(1-k),y,zz,-.02,Math.PI,.10*Math.sin(t*.9)*(1-k)+.16*k,3.2);
    const near1=Math.exp(-Math.max(0,1150-zz)/260);flare(plane.position.x,plane.position.y-.2,zz+(zz<1146?10:-8),22-17*near1,(.72-.40*eS(9.9,10.9,t))*eS(5.5,6.6,t));
    const hop=(f,i)=>.20*f.s*Math.pow(Math.abs(Math.sin(q*3.396+f.p*.16)),1.6);fansAt(q,hop,.10);
    const sh=near1*.05*eS(9.6,11,t);c.set(-200+1.1-1.0*eS(5.5,9.5,t)+sh*Math.sin(t*51),97.35+.75*eS(5.5,9.6,t)+sh*Math.sin(t*43),1150-1.7*eS(5.5,11,t));
    const up1=eS(9.3,11.3,t);L.set(-200+.4*(1-k),103+3*eS(5.5,9,t)+27*up1,1150-34+24*up1);camera.fov=fovFor(47+8*eS(9.2,11.4,t));
    W.o.value.set(-200,103,1142);W.b.value.set(30,18,26);W.sz.value=.13;W.wd.value.set(.7,1.3,.6);W.lt.value.set(.75+1.5*near1,.50+near1,.26+.6*near1);NO.flagU.lt.value.set(.5+1.6*near1,.34+1.1*near1,.18+.6*near1);
    NO.deck.material.uniforms.glow.value=.10+1.1*near1;NO.deck.material.uniforms.gx.value=0;NO.bulbs.material.opacity=.95;NO.hands.material.opacity=1;NO.hands.material.size=.34;
    POST.bok=.020*(1-eS(7.6,9.3,t));POST.rp.set(plane.position.x,plane.position.y,zz+9);POST.rk=(.55+.75*near1)*(1-eS(10.9,11.5,t));
    const sq=tall?.52:1;torch(0,-6.4*sq,2.05,-11.5,t,1);torch(1,8.2*sq,2.1,-17,t+3,1);for(let i=0;i<4;i++){const e=i%2,x=(e?8.2:-6.4)*sq,zq=e?-17:-11.5;puff(i,-200+x+1.6*i,99.4+1.6*(i>>1)+.25*Math.sin(q+i),1150+zq-1,9+3*i,6+2*i,.62,.34,.045,.02);}
    puff(4,-214,104,1096,60,26,.42,.11,.075,.06);puff(5,-180,108,1082,70,30,.42,.10,.07,.065);}
   else if(t<15.3){/* the one they shout for */
    const u=t-11.6,k=eS(0,3.7,u),x=-200,y=196+5*u,z=1240+84*u,rl=2*Math.PI*eS(1.15,3.05,u);jetAt(x,y,z,.05,Math.PI,rl+.12*Math.sin(u*1.7),3.4);beamsOn(10,t);
    const a=1.12-1.45*k,r=(23-3*Math.sin(Math.PI*k))*(tall?1.25:1);c.set(x-Math.sin(a)*r,y-3.6+4.4*k,z+Math.cos(a)*r+3);L.set(x+Math.sin(a)*2.5,y+1.6,z-4);camera.fov=fovFor(46);
    flare(x,y,z-9.5,7.5,.42);POST.bok=.0085;POST.rp.set(x,y,z-9);POST.rk=.22;
    fleetAt('people',1,(i,p,Q)=>{p.copy(plane.position);Q.copy(plane.quaternion);return 150;});FLEET.people.all.forEach(m=>{m.count=0;});}
   else if(t<27.8){/* the same roof, the same board: first with everybody, then with nobody */
    const u=t-15.3,on=t<22;flare(0,0,0,1,0);if(on){c.set(-1690+1.3*u,131.45+.75*eS(0,6,u),-905+.3*u);L.set(-1278,170-6*eS(0,5,u),-890);camera.fov=fovFor(41-.9*u);}else{const w=t-22;c.set(-1688+.10*w,130.50+.03*w,-905.6+.05*w);L.set(-1278,172-4*w*.3,-884);camera.fov=fovFor(37-.7*w);}roofAt(-1688,130,-906,-Math.PI/2);
    if(on){beamsOn(10,t);let j=0;for(const b of [17.2,18.7,20.2])CHAT.forEach((d,k)=>{const s=t-b-d;if(s>-.04&&s<.3)j=Math.max(j,Math.sin(Math.PI*Math.min(1,(s+.04)/.30))*(k===3?1.25:.8));});
     fansAt(t,(f,i)=>f.s*(t<17?.17*Math.pow(Math.abs(Math.sin(t*3.396+f.p*.16)),1.6):.19*j*(.75+.5*f.f)),.08,true);
     W.o.value.set(-1672,139,-905);W.b.value.set(34,20,34);W.sz.value=.15;W.wd.value.set(.4,1.5,.8);W.lt.value.set(1.5,.78,.28);NO.flagU.lt.value.set(1.1,.6,.24);POST.bok=.0022;POST.rp.set(-1278,176,-886);POST.rk=.55;NO.deck.material.uniforms.glow.value=.16;NO.deck.material.uniforms.pap.value=0;NO.deck.material.uniforms.lamp1.value.set(0,0,0,0);
     const sq=tall?.52:1;torch(0,-7.2*sq,2.05,-13,t,1);torch(1,6.0*sq,2.1,-19,t+2,1);for(let i=0;i<4;i++){const e=i%2;puff(i,-1688+(e?19:13)+1.5*i,133.4+1.6*(i>>1),-906+(e?6:-7.2)*sq+.8*i,10+3*i,7+2*i,.5,.30,.04,.02);}}
    else{NO.fans.forEach(m=>{m.count=0;});const P=NO.hands.geometry.attributes.position;for(let i=0;i<P.count;i++)P.setXYZ(i,0,-99,0);P.setXYZ(0,-1.05,.08,-4.9);P.needsUpdate=true;const fl=.8+.2*Math.sin(t*23)*Math.sin(t*7)-.65*(Math.sin(t*3.1)>.93?1:0),D=NO.deck.material.uniforms;NO.hands.material.opacity=fl;NO.hands.material.size=.62;D.lamp1.value.set(-1683.1,130.08,-907.05,fl*1.5);D.pap.value=1;D.glow.value=0;NO.flags.forEach(f=>{f.visible=false;});POST.bok=.016*(1-eS(23.5,24.35,t));NO.bulbs.material.opacity=0;torch(0,0,-9,0,t,0);torch(1,0,-9,0,t,0);
     POST.rp.set(-1278,176,-886);POST.rk=.34;for(let i=0;i<3;i++)puff(i,-1500+i*30,132+6*i,-940+34*i,190,60,.45,.022,.028,.036);}}
   else if(t<34.2){/* two pilots, one umbrella */
    const u=t-27.8;NO.men.forEach(m=>{m.count=0;});NO.wetU.pap.value=1;c.set(-180.5+.10*u,.50+.04*u,475.5-.60*u);L.set(-179.80,1.98+.10*u,455);camera.fov=fovFor(35-.8*u);NO.wetU.far.value.set(-180.1,.9+.1*Math.sin(t*9)*Math.sin(t*2.3));POST.rp.set(-180,4,430);POST.rk=.45;flare(-180,3.6,436,9,.34);
    NO.g.walk.position.set(-180.0,.2,469.6-1.12*u);NO.pair.forEach((p,i)=>{const w=t*5.5+(i?.55:0),s=Math.sin(w);p.P.position.set(i?.40:-.32,.022*Math.abs(Math.cos(w)),i?.05:0);p.P.rotation.set(-.05,0,.022*s*(i?1:-1));p.P.scale.setScalar(i?1.02:.97);p.legs[0].rotation.x=.40*s;p.legs[1].rotation.x=-.40*s;p.twin.forEach((o,k)=>{if(k===1||k===2)o.rotation.x=p.legs[k-1].rotation.x;});});
    NO.neon.forEach((e,i)=>{const s=NO.off[i]?t-NO.off[i]:-1;neonAt(i,s<0?1:s<.38?(Math.sin(s*95)>.1?.8:.05):.012);});
    POST.bok=.0105;W.o.value.set(-180,5,466);W.b.value.set(15,10,22);
    puff(0,-187.5,2.6,452,12,7,.6,.10,.15,.17);puff(1,-174.5,2.2,446,11,7,.6,.20,.09,.13);puff(2,-180,3.2,438,17,9.5,.95,.95,.60,.30);puff(3,-184,6,420,34,18,.8,.36,.17,.09);puff(4,-176,1.3,458,7,4,.45,.13,.14,.16);
    cone(0,-185,120,436,Math.PI+.03,.07,128,7);}
   else if(t<40){/* who does not sleep */
    const u=t-34.2,k=eS(0,5.8,u);NO.sweep.value=-40+13*u;c.set(-.25+.25*k,HY-3+1.18,(tall?33:28.5)-6.3*k);L.set(.35*k,HY-3+(tall?5.6:6.3)-2.2*k,-10);camera.fov=fovFor(44);
    POST.rp.set(Math.max(-8,Math.min(8,NO.sweep.value)),HY+7,-34);POST.rk=.6;}
   else if(t<50.5){/* the picture machine: closer, and closer */
    stillPose();
    const s=stillCam();let a=0,b=0;PICS.forEach((p,i)=>{if(t>=p[0]){a=Math.max(0,i-1);b=i;}});const w=t-PICS[b][0],k=1-Math.pow(1-Math.min(1,w/.42),3),zm=Math.exp(Math.log(PICS[a][1])*(1-k)+Math.log(PICS[b][1])*k)*(1+.010*w);
    const f=(p,o)=>{const e=p[2];return o?s.x*e+(p[4]||0):s.y*e+(p[5]||0);},x=f(PICS[a],1)*(1-k)+f(PICS[b],1)*k,y=f(PICS[a],0)*(1-k)+f(PICS[b],0)*k,h=1000,wd=h*camera.aspect;
    camera.setViewOffset(wd,h,wd/2*(1+x)-wd/2/zm,h/2*(1-y)-h/2/zm,wd/zm,h/zm);const G=NO.pane;G.visible=t>PICS[5][0]+.16;if(G.visible){const gu=G.material.uniforms;gu.as.value=camera.aspect;gu.z.value=(tall?1.5:1.12)-.045*(t-PICS[5][0]);}POST.crt=1;POST.blk=w<.75?1+Math.floor((1-eS(.12,.75,w))*4)*5*(canvas.height/720):1;}
   else if(t<58){/* the machines at home, and what they do at night */
    const u=t-50.5,k=eS(2.3,6.6,u),e1=t<52.1?0:t<52.5?(Math.sin(t*70)>0?1:.1):1;NO.hero.position.set(0,HY-1.75,138);NO.hero.rotation.set(0,Math.PI,0);NO.heroEye.visible=e1>.05;NO.heroEye.scale.setScalar(1.5*e1+.01);NO.heroEye.position.set(0,1.0,-4.4);
    FLEET.bots.eye.material.size=9;FLEET.bots.eye.material.color.setHex(0xff1206);fleetAt('bots',117,(i,p,Q)=>{const x=i%13-6,z=Math.floor(i/13);p.set(x*17+(z%2?8.5:0),HY-1.75,112-z*16);Q.setFromEuler(fE.set(0,Math.PI,0));return 0;},i=>t>54.7+(8-Math.floor(i/13))*.15+.10*hash1(i));FLEET.bots.fire.forEach(m=>{m.visible=false;});
    c.set(2.3*(1-k),HY-1.55+12.5*k,155.5+22*k);L.set(-.35*(1-k),HY-.55+13.6*k,138-172*k);camera.fov=fovFor((tall?40:27)+3*k);POST.bok=.024*(1-eS(3.0,5.2,u));
    for(let i=0;i<8;i++)puff(i,-52+i*15+Math.sin(t*.2+i)*3,HY-1.6+.4*(i%2),i%2?96:60,44,8,.34,.055,.042,.034);POST.rp.set(0,HY+17.7,-34);POST.rk=.45*k;}
   else{/* and the morning belongs to them */
    const u=t-58,E=6.2*Math.PI/180,D=8000,G=[59.3,62.75,64.65,66.3];c.set(-200,300+1.2*u,2700-6*u);L.set(-200,c.y+Math.tan(E-.024)*3000,c.z-3000);camera.fov=fovFor(42-19*eS(0,12.6,u));NO.sol.position.set(c.x,c.y+Math.tan(E)*D,c.z-D);NO.sol.scale.setScalar(D*Math.tan(6.4*Math.PI/180)*4);
    FLEET.bots.fire.forEach(m=>{m.visible=true;});FLEET.bots.eye.material.size=3;FLEET.bots.eye.material.color.setHex(0xff2a1c);fleetAt('bots',240,(i,p,Q)=>{const g=i/60|0,j=i%60,x=j%10-4.5,z=Math.floor(j/10)%3,y=j/30|0,d=(t-G[g])*(88+4*g)-z*44-y*22+30;p.set(c.x+x*(25+3*g)+(y?12:0),c.y+13+y*11+Math.max(0,d)*Math.tan(E*.93),c.z-d);Q.setFromEuler(fE.set(E,0,0));return d<-60?-1:0;});
    POST.rp.copy(NO.sol.position);POST.rk=.5;}}},
 /* after level 20: the last warm evening. Two go home, the machines practise, and somebody knocks at your door */
 s20:{len:81.2,music:'dusk',film:true,vol:[[0,24.8,1.35],[24.8,44.4,1.2],[44.4,71.4,1.35],[71.4,82,1.4]],cuts:[[0,1.0,1.2],[81.2,1.9]],
  start(){noirDusk();stillGlass(true);envGo(EMBER,true);noirShow('sol','sea');setSigns(1);bigSign(false);plane.visible=false;S.heading=0;boltNext=1e9;SC.pow=0;POST.warm=1;POST.glow=.9;beamsOn(10,0);beamsOn(0,0);fleet('bots');const F=fleet('people');fleetsOff();
   [[1,.70,.42],[1,.42,.13]].forEach((c,i)=>F.tr.setColorAt(i,new THREE.Color(...c)));F.tr.instanceColor.needsUpdate=true;F.tr.material.uniforms.o.value=.5;
   for(const k in TELL)if(k[0]==='q')vLoad('Story',TELL[k]);vLoad('Ines',KNOCK);hudSay('HALDEN');},
  at:[[1.7,()=>{envGo(EMBER,true);noirShow('sol','sea');POST.split=false;NO.inesB.P.visible=false;fleetsOff();}],
   [2.2,()=>tell('q1','On the last warm evening of the year,|Ada and Leo flew home.',3)],[7.2,()=>cap('')],[7.8,()=>tell('q2','They flew slowly.',3)],[9.6,()=>cap('They knew that they would never take off again.',3)],[13.2,()=>cap('')],
   [13.6,()=>{melt(1.4);camera.near=.05;fleetsOff();envGo(WARD,true);noirShow('lockers','paper');POST.split=true;POST.warm=1;POST.glow=.8;}],[14.4,()=>tell('q3','Thirty-nine helmets on a wall.',3)],[17.6,()=>cap('')],[18,()=>tell('q4','Only Rosa still needs hers.',3)],[20.9,()=>cap('')],[21.3,()=>tell('q5','And one hook has always been empty.',3)],[24.2,()=>cap('')],
   [24.8,()=>{melt(.9);camera.near=1.5;POST.split=false;NO.sol.material.uniforms.moon.value=1;envGo(MOON,true);noirShow('sol','sea');POST.warm=0;POST.glow=1;}],[25.8,()=>tell('q6','At night, the machines practised.',3)],[28.6,()=>cap('')],[29.2,()=>tell('q7','They turned like you.',3)],[31.2,()=>cap('They rolled like you.',3)],[33.5,()=>cap('')],[34.4,()=>tell('q8','They even made your mistakes.',3)],[37.2,()=>cap('')],
   ...[26.1,31.6].map((t,i)=>[t,()=>burst(500,1500,1.9,.22+.25*i)]),[35.6,()=>burst(900,120,1.2,.5)],[36.9,()=>tone(1240,.2,.05,'sine')],
   [38.2,()=>{melt(.25);fleetsOff();envGo(HERO,true);noirShow();POST.crt=1;}],
   ...SAME.map(([t,,k],i)=>[t,()=>{hudSay('HALDEN','PICTURE 20',i%2?'PILOT 2':'PILOT 1',...(k?['SAME: '+k+' %']:[]));tone(i%2?620:1500,.03,.09,'square');burst(6000,2000,.10,.14);}]),
   [44.4,()=>{melt(1.2);POST.crt=0;POST.blk=1;plane.visible=pilot2.visible=false;envGo(YARD,true);noirShow('yard');POST.split=true;POST.warm=.4;POST.glow=1;NO.walkCup.visible=false;NO.ines.fore.visible=true;}],[45.6,()=>tell('q9','And the voice on your radio put on a coat,',3)],[48.75,()=>cap('and went to find you.',3)],[50.6,()=>cap('')],
   [51.2,()=>{melt(.5);camera.near=.05;NO.walkCup.visible=true;NO.ines.fore.visible=false;}],[51.6,()=>tell('qa','She brought you a coffee.',3)],[54,()=>cap('')],
   [55,()=>{melt(.9);envGo(DOOR,true);noirShow('door');NO.inesB.P.visible=false;NO.ten.visible=true;NO.hand.visible=true;}],[57.32,()=>{tone(1900,.05,.10,'triangle',1500);burst(2600,500,.07,.35);}],[57.6,()=>tell('qb','Nine cups were there already.',3)],[61.0,()=>cap('All of them full.',3)],[62.5,()=>cap('')],
   [62.6,()=>{melt(.7);POST.split=false;NO.inesB.P.visible=true;NO.hand.visible=false;}],...KNOCKS.map(t=>[t,()=>{burst(420,70,.11,1);tone(96,.30,.55,'sine',58);tone(233,.16,.12,'triangle',190);}]),
   [65,()=>{speak('Ines',KNOCK);cap('“Hello? It’s me. Ines.”',3);}],[67.4,()=>cap('')],
   [68,()=>{melt(.6);POST.split=true;NO.inesB.P.visible=false;}],[68.7,()=>tell('qc','Nobody opened.',3)],[70.6,()=>cap('')],
   [71.4,()=>{melt(1.5);camera.near=1.5;POST.split=false;envGo(DARKEN,true);noirShow('tower','lanes');POST.warm=.8;SC.pow=.4;}],[72.6,()=>tell('qd','Then the night came.',3)],[74.9,()=>cap('')],[75.8,()=>tell('qe','And this time, it did not want to leave.',3)],[79.4,()=>cap('')]],
  cam(t,dt){
   const c=camera.position,L=look,tall=UPRIGHT.matches,W=NO.paper,R=Math.PI/180;NO.lane.uniforms.px.value=canvas.height/900;POST.rk=0;POST.bok=0;NO.t.value=t;for(let i=0;i<10;i++)if(beams[i])beams[i].visible=false;
   const disc=(E,r,D)=>{NO.sol.position.set(c.x,c.y+Math.tan(E)*D,c.z-D);NO.sol.scale.setScalar(D*Math.tan(r)*4);};
   if(t<1.7){noirDusk();const K=['lockers','yard','door','sol','sea','tower','lanes','paper'];noirShow(K[(t*12|0)%8]);Object.assign(POST,{split:true,bok:.01,rk:.01});NO.inesB.P.visible=true;c.set(-200,520,1200);L.set(-200,500,0);camera.fov=50;camera.near=1.5;return;}   /* behind the black: everything is drawn once */
   if(t<13.6){/* the last warm evening: two of them, side by side, into the sun */
    const u=t-1.7,g=Math.max(0,u-3.2),d=25+1.6*u+1.35*Math.pow(g,2.72),E=5.4*R;c.set(-200+1.6*Math.sin(u*.16),523+.5*u,1200-24*u);L.set(-200,c.y+Math.tan(E-.035+.02*eS(4,11,u))*1000,c.z-1000);camera.fov=fovFor(47-19*eS(2.5,11.9,u));disc(E,6.6*R,8000);NO.sol.material.uniforms.dim.value=.86;
    const bye=Math.exp(-Math.pow((t-9.0)/1.15,2));
    fleetAt('people',2,(i,p,q)=>{const s=i?1:-1,k=eS(0,9,u),w=(tall?.62:1)*(9.6-1.8*k);p.set(c.x+s*w+.35*Math.sin(t*.9+i*2),c.y-2.6+.6*Math.sin(t*.7+i*3)+(i?.8:0)+d*Math.tan(E*.86)*eS(1.5,8,u),c.z-d-(i?7:0));q.setFromEuler(fE.set(.03,-.015*s,.05*Math.sin(t*.8+i*2.2)+bye*.62*Math.sin((t-9)*5.6+i*.5)));return d*.86;});
    flare(c.x,c.y+Math.tan(E)*3000,c.z-3000,300,.10);POST.rp.copy(NO.sol.position);POST.rk=.26;}
   else if(t<24.8){/* the wall with the helmets */
    const u=t-13.6,x=2.9+5.1*eS(-1.8,5.6,u)+1.72*eS(5.2,9.4,u),k=eS(6.4,10.4,u);NO.t.value=40+t*.10;NO.wall.sl.value=.16*u;NO.wall.wk.value=1-.42*eS(6,11,u);flare(0,0,0,1,0);
    c.set(x-.62+.18*k,HL+1.47+.02*k,1.72-.50*k);{const y=.36*eS(3.4,5.4,u)*(1-eS(6.9,8.6,u));c.y-=y*.55;L.set(x+.46,HL+1.435+.030*k-y,0);}camera.fov=fovFor(tall?46:39-3*k);POST.bok=.018*(1-eS(.2,1.9,u))+.0085*k;
    W.o.value.set(x+.1,HL+1.5,.75);W.b.value.set(2.6,1.5,1.2);W.sz.value=.0042;W.wd.value.set(.22,.16,.1);W.lt.value.set(1.5,.80,.32);}
   else if(t<38.2){/* the machines practise. all of them do what one of them has seen */
    const u=t-24.8,E=8.2*R,b=eS(5.0,11.5,u),cz=1000+88*u;c.set(-200+7*Math.sin(.5-.10*u)*(1-b),520+7*b,cz);L.set(-200,c.y+Math.tan(E-.022-.045*b)*1000,cz-1000);camera.fov=fovFor(37+9*b);disc(E,7.4*R,8000);
    const a1=2*Math.PI*eS(26.1,28.2,t),tn=t>29.3&&t<31.1?Math.pow(Math.sin(Math.PI*(t-29.3)/1.8),2):0,a2=2*Math.PI*eS(31.5,33.4,t),e=Math.max(0,t-35.5),er=e>0?Math.exp(-e*1.7):0,wb=er*Math.sin(e*8.2);
    FLEET.bots.eye.material.size=5;FLEET.bots.eye.material.color.setHex(0xff2010);
    fleetAt('bots',121,(i,p,q)=>{const k=Math.floor(Math.sqrt(i)),j=i-k*k-k,up=k===0?1:k<3?eS(26.9+.25*k,28.9+.25*k,t):eS(29.4+.14*k,31.0+.14*k,t),dz=31+25*b+24*k;
      p.set(-200+j*(tall?13:17)-9*tn,c.y+dz*Math.tan(E*.98)-.9*k*b-70*(1-up)-5*er*Math.min(1,e*2.4),cz-dz);q.setFromEuler(fE.set(-.02+.16*er*Math.sin(e*5),Math.PI,(k?0:a1)+.85*tn+a2+.62*wb));return up<.02?-1:0;},()=>!(t>36.9&&t<37.06));
    POST.rp.copy(NO.sol.position);POST.rk=.30;}
   else if(t<44.4){/* the picture machine: you, it, you, it */
    let i=0;SAME.forEach((s,k)=>{if(t>=s[0])i=k;});const me=i%2===0,w=t-SAME[i][0];jetAt(-200,332,250,.16,Math.PI-.22,.55,1.5);pilot2.children.forEach(o=>{if(o.isSprite)o.visible=false;});pilot2.position.copy(plane.position);pilot2.rotation.copy(plane.rotation);pilot2Burn.scale.set(1.1,1.1,1.6);pilot2Tag.visible=false;plane.visible=me;pilot2.visible=!me;
    c.set(-217,325,292);L.set(-200.4,332.6,250);camera.fov=fovFor((tall?32:23)*(1-.028*i)-.6*w);POST.blk=w<.22?1+Math.floor((1-w/.22)*3)*4*(canvas.height/720):1;}
   else if(t<55){/* she walks along the row of hangars */
    const u=t-44.4,I=NO.ines,z=-13-1.12*u,w=t*5.4,s=Math.sin(w),near1=t>=51.2;I.P.position.set(-3.1,HL+.018*Math.abs(Math.cos(w)),z);I.P.rotation.set(-.045,0,.018*s);I.legs.forEach((l,i)=>{l.rotation.x=(i?-.38:.38)*s;I.twin[3+i].rotation.x=l.rotation.x;});
    const fl=.62+.38*(Math.sin(t*2.7)*Math.sin(t*1.3)>-.35?1:.08)*(.9+.1*Math.sin(t*47));NO.yardU.lk.value=fl;NO.lampS.forEach((e,i)=>{e.material.opacity=i===3?.75*fl:i===4?.55:.8;});
    if(!near1){c.set(-1.15-.03*u,HL+.92+.045*u,-5.6-.86*u);L.set(tall?-5.2+.42*u:-3.05,HL+1.72+.03*u,-30);camera.fov=fovFor(33);POST.bok=.0075;POST.rp.set(-1.2,HL+4.2,-92);POST.rk=.42;
     puff(0,-2,HL+3.5,-70,26,11,.8,.42,.27,.15);puff(1,2,HL+2.2,-48,20,8,.55,.20,.15,.11);puff(2,-10,HL+4,-60,18,9,.5,.15,.17,.20);puff(3,5,HL+2,-30,16,7,.4,.10,.09,.09);}
    else{const v=t-51.2,q=NO.walkCup;q.position.set(-3.1+.087,HL+1.048+.014*Math.abs(Math.cos(w)),z-.27);NO.doorU.lp.value.set(-4.4,HL+2.4,z-1.7);NO.doorU.lk.value=1.0;
     c.set(-3.1+.36-.05*v,HL+1.00,z-1.36);L.set(-3.1+(tall?.09:-.015),HL+(tall?1.125:1.105)+.01*v,z-.24);camera.fov=fovFor(tall?32:19.5);POST.bok=.020;const e=NO.steam[1];e.visible=true;e.position.set(q.position.x,q.position.y+.20,q.position.z);e.scale.set(.13,.26,1);e.material.uniforms.k.value=.55;}}
   else if(t<62.6){/* nine cups, and one more */
    const u=t-55,[x,z]=NO.cupAt,h=.56*(1-eS(55.7,57.3,t)),a=eS(57.75,59.6,t);NO.doorU.lp.value.set(.10,HL+1.55,1.05);NO.doorU.lk.value=.62;NO.doorU.hs.value=9;NO.ten.position.set(x+.05*h,HL+h,z+.10*h);NO.hand.position.set(.05*a+.10*a*a,.015*a+.55*a*a,.05*a+.22*a*a);NO.hand.rotation.set(0,-.5*a,-.35*a);NO.hand.visible=a<.98;NO.doorG.cp.value[9].set(h<.03?x:9,z);
    c.set(1.80-.16*eS(0,7,u),HL+.36+.02*eS(0,7,u),1.10+.02*u);L.set((tall?.93:.745)+.02*u,HL+.050+.05*(1-eS(0,2.4,u)),.25);camera.fov=fovFor(tall?38:24.5);POST.bok=.0095;
    const e=NO.steam[0];e.position.set(x+.05*h,HL+h+.20,z+.10*h);e.scale.set(.12,.25,1);e.material.uniforms.k.value=.60;NO.steam[1].visible=false;}
   else if(t<68){/* she knocks */
    const u=t-62.6,I=NO.inesB,k=KNOCKS.reduce((s,b)=>s+Math.exp(-Math.pow((t-b)/.055,2)),0),dn=eS(67,67.9,t);NO.doorU.lp.value.set(.35,HL+3.0,1.5);NO.doorU.lk.value=1;NO.doorU.hs.value=-.72;I.P.position.set(-.50,HL,.52);I.P.rotation.set(-.02,-.10+.10*eS(66.9,68,t),0);I.arm.rotation.set(-.15*k+.10*(1-eS(62.7,63.3,t))+1.5*dn*.6,0,0);
    c.set(1.30-.05*u,HL+.42+.02*u,3.1-.07*u);L.set(tall?.17:.10,HL+1.02+.01*u,.2);camera.fov=fovFor(tall?53:39);const [x,z]=NO.cupAt,e=NO.steam[0];NO.ten.position.set(x,HL,z);e.position.set(x,HL+.20,z);e.material.uniforms.k.value=.55;NO.steam[1].visible=false;}
   else if(t<71.4){/* nobody opens */
    const u=t-68;NO.doorU.lp.value.set(.35,HL+3.0,1.5);NO.doorU.hs.value=9;NO.sign.material.uniforms.sh.value=1-eS(68.6,70.6,t);c.set(.80+.22-.05*u,HL+1.46,1.16-.07*u);L.set(.80,HL+1.50,0);camera.fov=fovFor(tall?44:33);POST.bok=.022*(1-eS(.25,1.5,u));}
   else{/* the night */
    const u=t-71.4,k=eS(1.2,6.4,u);envMix(DARKEN,VOID,k);c.set(-206+u,330+7*u,-1460-40*u);L.set(-200,560-6*u,HZ);camera.fov=fovFor(48-.7*u);SC.pow=.4*(1-k);NO.halden.material.opacity=1-eS(3.6,6.2,u);NO.slit.material.color.setRGB(1,.14-.05*k,.07-.03*k);POST.rp.set(HX,640,HZ+60);POST.rk=.42;POST.glow=1;
    for(let i=0;i<5;i++)cone(i,HX+(i-2)*170,90,HZ-190,.16*Math.sin(t*.3+i*2),.30*Math.cos(t*.24+i*1.7),1500*(1-k)+1,44*(1-.8*k));}}},
 s30:{len:90.8,music:'storm',film:true,vol:[[0,13,1.3],[13,29.4,1.15],[29.4,43,1.05],[43,67.4,1.4],[67.4,81.4,1.3],[81.4,92,1.2]],cuts:[[0,1.0,1.2],[90.8,1.9]],
  start(){noirStorm();stillGlass(true);envGo(LASTNIGHT,true);noirShow('tower','lanes');setSigns(3);bigSign(false);plane.visible=false;S.heading=0;boltNext=1e9;boltLife=0;SC.pow=1;SC.fk=.07;POST.warm=.6;POST.glow=1;beamsOn(10,0);beamsOn(0,0);fleet('bots');fleetsOff();U.cut.value.set(-200,-7000,1,1);
   for(const k in TELL)if(k[0]==='r')vLoad('Story',TELL[k]);vLoad('Ines',KNOCK);vLoad('Ines 2',KNOCK);vLoad('Rosa',CALL);},
  at:[[1.7,()=>{envGo(LASTNIGHT,true);noirShow('tower','lanes');POST.split=false;fleetsOff();plane.visible=false;}],
   ...SWITCH.map((t,i)=>[t,()=>{burst(260,46,.42,.42+.05*i);tone(58-2*i,.55,.30,'sine',34);tone(1500,.03,.05,'square',500);}]),
   [2.4,()=>tell('r1','That night,|the city turned itself off.',3)],[6.6,()=>cap('')],[7.4,()=>tell('r2','One street after the other.',3)],[10.4,()=>cap('')],
   [13,()=>{melt(1.3);U.cut.value.w=0;camera.near=.05;envGo(RADIOROOM,true);noirShow('room');POST.split=true;POST.warm=.8;POST.glow=.9;}],[14,()=>tell('r3','Nobody saw|who came for Ines.',3)],[17.4,()=>cap('')],
   [19.2,()=>melt(.8)],[19.9,()=>tell('r4','Her coffee was still warm.',3)],[22.9,()=>cap('')],[28.75,()=>{burst(420,60,.16,.9);tone(92,.30,.35,'sine',52);burst(2400,900,.05,.35,.03);}],
   [24.2,()=>melt(.8)],[24.9,()=>tell('r5','Her chair was still turning.',3)],[26.35,()=>burst(380,42,2.6,.35,.9)],[28,()=>cap('')],
   [29.4,()=>{melt(.6);noirShow('scope');POST.warm=.3;scopeSay('');}],[29.7,()=>tell('r6','They kept her voice.',3)],[31.5,()=>cap('')],
   ...TAKES.map((t,i)=>[t,()=>{speak(i===1?'Ines 2':'Ines',KNOCK);cap('“Hello? It’s me. Ines.”',3);scopeSay(['TAPE','VOICE 2','VOICE 2'][i]);}]),...TAKES.map(t=>[t+2.1,()=>cap('')]),
   [TAKES[1]+1.9,()=>{scopeSay('SAME: 61 %');tone(620,.05,.09,'square');}],[TAKES[2]+1.9,()=>{scopeSay('SAME: 100 %');tone(1240,.05,.09,'square');tone(1240,.05,.09,'square',0,.12);}],
   [40.2,()=>tell('r7','They did not need the rest.',3)],[42.7,()=>cap('')],
   [43,()=>{melt(1.1);camera.near=1.5;POST.split=false;envGo(FRONT,true);noirShow('front','tower');SC.pow=0;POST.warm=0;POST.glow=1;U.grid.value=0;}],[44,()=>tell('r8','Then the storm|came in from the sea.',3)],[47.6,()=>cap('')],
   ...STROKES.map(f=>[f[0],()=>{flashT=0;U.flash.value=1;const d=f[5]?.10:.5;burst(420,42,f[5]?3.4:2.6,(f[5]?.9:.45)*f[3],d);if(f[5]){burst(3800,160,.55,.6*f[3],.02);tone(66,1.8,.35,'sine',28,d);}}]),
   [50.4,()=>{melt(.8);noirShow('front');}],[51,()=>tell('r9','Machines do not fly in storms.',3)],[53.75,()=>cap('It costs too much.',3)],[56.6,()=>cap('')],
   [58.4,()=>{melt(1.0);fleetsOff();envGo(FIELD,true);noirShow('field','front');POST.glow=1;}],[59.2,()=>tell('ra','So they went down,|and closed their eyes.',3)],[63,()=>cap('')],...Array.from({length:FROWS},(_,j)=>[EYES+(FROWS-1-j)*EYESTEP,()=>{burst(700,160,.07,.10+.03*(FROWS-j));tone(190-6*(FROWS-j),.18,.05+.008*(FROWS-j),'triangle',70);}]),
   [67.4,()=>{melt(.3);fleetsOff();envGo(FRONT,true);noirShow('front');POST.glow=1;U.grid.value=0;}],[68.4,()=>tell('rb','And for the first time in ten years,|the sky was empty.',3)],[73.3,()=>cap('')],[75.2,()=>tell('rc','Almost.',3)],[76.9,()=>cap('')],
   [77.4,()=>{melt(.25);burst(900,140,1.4,.6);}],
   [81.4,()=>{melt(1.0);camera.near=.05;plane.visible=false;envGo(RADIOROOM,true);noirShow('room');POST.split=true;POST.warm=.6;POST.glow=.9;U.grid.value=1;}],[82.3,()=>{burst(1600,700,.05,.5);tone(120,.12,.2,'square');burst(3200,1500,1.8,.16,.05);tone(900,1.5,.018,'sine',2300,.15);}],[83.5,()=>{burst(2600,1200,.9,.13);tone(2100,.7,.016,'sine',700);}],
   [84.4,()=>{speak('Rosa',CALL);cap('“Pilot? This is Rosa.',3);}],[86.5,()=>cap('Don’t answer the other one.”',3)],[89,()=>cap('')]],
  cam(t,dt){
   const c=camera.position,L=look,tall=UPRIGHT.matches;POST.rk=0;POST.bok=0;NO.t.value=t;NO.lane.uniforms.px.value=canvas.height/900;for(let i=0;i<10;i++)if(beams[i])beams[i].visible=false;const RU=NO.roomU;
   if(t<1.7){noirStorm();const K=['tower','room','scope','front','field','lanes'];noirShow(K[(t*10|0)%6]);Object.assign(POST,{split:true,bok:.01,rk:.01});c.set(-200,HL+40,300);L.set(-200,HL,0);camera.fov=60;plane.visible=true;jetAt(-200,HL+20,200,0,0,0,1);stormAt(0,HL,-900,3000,900,0);fleetAt('bots',3,(i,p,q)=>{p.set(-200+i*20,HL+20,150);});return;}   /* behind the black: everything is drawn once */
   if(t<13){/* the city goes dark, one part after the other */
    const u=t-1.7;let z=0;SWITCH.forEach((s,i)=>{z+=SWZ[i]*eS(s,s+.22,t);});U.cut.value.z=z;const k=eS(3.2,11.6,t);
    c.set(-200+46*Math.sin(.42-.05*u),610-15*u,1150-38*u);L.set(-200,c.y-330+16*u,c.z-1300);camera.fov=fovFor(47-.55*u);envMix(LASTNIGHT,OFFNIGHT,k);NO.lane.uniforms.o&&(NO.lane.uniforms.o.value=1-k);POST.rp.set(HX,640,HZ+60);POST.rk=.18+.20*k;}
   else if(t<29.4){/* the room of the voice */
    const u=t-13,w=Math.min(1,u/15.4),C=NO.lastCup.position;RU.ca.value=.62-5.4*Math.pow(1-w,2.1);NO.chair.rotation.y=RU.ca.value;RU.mx.value=1.80+.012*Math.sin(t*1.7)+.95*eS(16.0,18.4,t);RU.dr.value=1-.87*eS(20.4,23.3,t)-.13*eS(27.9,28.72,t);RU.cw.value=eS(14.5,28.6,t);RU.dl.value=.92+.05*Math.sin(t*9)*Math.sin(t*3.1);RU.fl.value=0;RU.nd.value=.34+.004*Math.sin(t*2.3);
    if(t<19.2){c.set((tall?.10:-.16)+.030*u,HL+1.40-.012*u,2.30-.075*u);L.set((tall?.08:.06)+.004*u,HL+1.30,-1.1);camera.fov=fovFor(tall?58:49);}
    else if(t<24.2){const v=t-19.2,k=eS(21.3,23.0,t);c.set(C.x+.36-.030*v+.06*k,C.y+.215-.006*v+.13*k,C.z+.50-.018*v+.02*k);L.set(C.x-(tall?.01:.085)+(tall?.285:.29)*k,C.y+.052-.055*k,C.z-.05+.02*k);camera.fov=fovFor(tall?33+7*k:25);POST.bok=.012;NO.lastSteam.visible=true;}
    else{const v=t-24.2;c.set(1.34-.05*v,HL+.80+.012*v,1.42-.04*v);L.set((tall?.30:.02),HL+.92,-.55);camera.fov=fovFor(tall?50:40);{const d=t-26.35;RU.fl.value=d>0&&d<1?.75*(d<.07?1:d<.12?.2:d<.2?.8:.8*Math.exp(-(d-.2)*4)):0;}}
    const e=NO.lastSteam;e.position.set(C.x,C.y+.185,C.z);e.scale.set(.12,.24,1);e.material.uniforms.k.value=.22+.55*RU.dr.value;}
   else if(t<43){/* the machine learns her voice: the warm line is hers, the cold one comes nearer until there is only one */
    const u=t-29.4,SU=NO.scopeU,k=eS(30.6,34.4,t),r=eS(TAKES[2]-.2,TAKES[2]+1.5,t);NO.reel.forEach((m,i)=>{m.rotation.z=-u*(i?2.1:2.9);});SU.cy.value=eS(33.6,34.4,t);SU.mm.value=1-eS(TAKES[1]+1.6,TAKES[2]-.1,t);SU.hot.value=r;SU.am.value=1-.45*eS(33.6,34.4,t)-.55*eS(40.1,42.2,t);
    c.set(-.30+.60*k+.02*Math.sin(u*.3),HL+1.47-.02*k,1.02-.22*k-.17*eS(34.6,42.8,t));L.set(-.36+(.36+(tall?.36:.31))*k,HL+1.475-.035*k,0);camera.fov=fovFor(tall?44-4*k:33);POST.bok=.004;}
   else if(t<50.4){/* the storm */
    const u=t-43;stormAt(-200,-420-10*u,-13000+120*u,44000,11600+240*u,t);c.set(-206+2*u,300+4*u,-1240-16*u);L.set(-200,(tall?720:690)+14*u,HZ);camera.fov=fovFor(52-.6*u);NO.slit.material.color.setRGB(1,.14,.07);U.grid.value=0;}
   else if(t<58.4){/* they fall out of the sky, one row after the other */
    const u=t-50.4,cz=1400;stormAt(-200,330,cz-9000,30000,7600,t);c.set(-200+5*Math.sin(u*.35),640+1.2*Math.sin(u*.8),cz);L.set(-200+10*Math.sin(u*.25),c.y+(tall?90:128)-9*u,cz-1000);camera.fov=fovFor(43);U.grid.value=0;FLEET.bots.eye.material.size=9;FLEET.bots.eye.material.color.setHex(0xff2010);
    fleetAt('bots',132,(i,p,q)=>{const row=Math.floor(i/12),j=i%12-5.5,h=n=>hash1(i*7.3+n),T=53.1+.42*(10-row)*.62+1.1*h(1),f=Math.max(0,t-T),g=.6+.8*h(5),sh=1+1.6*eS(51,56,t);
      p.set(-200+(j+(row%2?.5:0))*(26+row*7)+3*Math.sin(t*g+i)*sh-j*2.2*f,c.y+20+row*17+9*(h(2)-.5)+1.6*Math.sin(t*1.9*g+i*2)*sh-2.2*f*f*5.2,cz-120-row*62-24*h(3)+20*u+16*f);
      q.setFromEuler(fE.set(.05*Math.sin(t*1.7*g+i)*sh+Math.min(1.15,f*.75),Math.PI+.06*Math.sin(t*1.1+i),.13*Math.sin(t*2.3*g+i*3)*sh+(h(4)-.5)*f*1.5));return 0;},i=>hash1(i*3.1+Math.floor(t*9))>.04);}
   else if(t<67.4){/* and they close their eyes */
    const u=t-58.4,f=stormAt(-200,HL-300,-7400,26000,5600,t),q0=EYES;U.cut.value.w=0;envMix(FIELD,FIELDLIT,Math.min(1,f));NO.fieldU.eo.value=FROWS-(t-q0)/EYESTEP;FLEET.bots.eye.material.size=4.2;FLEET.bots.eye.material.color.setHex(0xff2010);
    c.set(8.5+.25*u,HL+5.3+.10*u,27-1.5*u);L.set(6.5,HL+(tall?1:2.6),-60);camera.fov=fovFor(tall?52:42);const eo=NO.fieldU.eo.value;
    fleetAt('bots',FROWS*(2*FN2+1),(i,p,q)=>{const j=Math.floor(i/(2*FN2+1)),k=i%(2*FN2+1)-FN2;p.set(k*FX,HL+2.2,-j*FZ);q.setFromEuler(fE.set(0,Math.PI,0));return 0;},i=>{const j=Math.floor(i/(2*FN2+1)),k=i%(2*FN2+1)-FN2;return j+.6*eHash(k+20,j)<eo;});FLEET.bots.fire.forEach(m=>{m.visible=false;});}
   else if(t<77.4){/* nobody is up there. almost */
    const u=t-67.4,w=t-73.4,cz=900;FLEET.bots.fire.forEach(m=>{m.visible=true;});stormAt(-200,-900,cz-9800,34000,9600+60*u,t);c.set(-200,420+6*u,cz);L.set(-200+20*u*.2,c.y+(tall?470:400)-16*u,cz-1000);camera.fov=fovFor(56-1.1*u);U.grid.value=0;
    if(w>0){const x=-200+(tall?-150:-330)+(tall?62:118)*w,y=c.y+118+20*w,z=cz-560-46*w;plane.visible=true;jetAt(x,y,z,.10,-1.10,.30,2.4);plane.scale.setScalar(1.25);flare(x-6,y,z+3,15+5*Math.sin(t*31),.55*eS(73.4,74,t));}else{plane.visible=false;flare(0,0,0,1,0);}}
   else if(t<81.4){/* you */
    const u=t-77.4,cz=700-150*u;plane.visible=true;sunL.intensity=.012;FLEET.bots.fire.forEach(m=>{m.visible=true;});stormAt(-200,-700,cz-7600,30000,8600,t);jetAt(-200+1.8*Math.sin(u*1.2),640+20*u+.8*Math.sin(u*2.1),cz,.13,0,.16*Math.sin(u*1.1),3.2);plane.scale.setScalar(1);const p=plane.position;c.set(p.x-(tall?5:9.5)+(tall?1.4:2.6)*u,p.y+2.2+.25*Math.sin(u*37)*.1,p.z+(tall?25:22)-1.6*u);L.set(p.x+(tall?.2:1.5)-.3*(tall?.2:1)*u,p.y+(tall?6.5:4.6)+.5*u,p.z-40);camera.fov=fovFor(tall?50:42);flare(p.x,p.y+.3,p.z+8,7+1.2*Math.sin(t*41),.20,true);U.grid.value=0;}
   else{/* an empty room, and a radio that switches itself on */
    const u=t-81.4,f=t<82.3?0:t<82.55?(Math.sin(t*90)>0?1:.2):.95+.05*Math.sin(t*23);flare(0,0,0,1,0);NO.lastSteam.visible=false;RU.dr.value=0;RU.cw.value=1.05;RU.ca.value=.62;NO.chair.rotation.y=.62;RU.dl.value=f*1.1;RU.nd.value=.34+.44*eS(82.5,84.1,t)+.012*Math.sin(t*7)*(1-eS(84,84.4,t))-.02*eS(84.1,84.4,t);NO.knob.rotation.z=-2.2*eS(82.5,84.1,t);
    let s=0;for(const [a,b] of [[82.9,.5],[86.9,.75]]){const d=t-a;if(d>0&&d<1)s+=b*(d<.07?1:d<.12?.2:d<.2?.8:.8*Math.exp(-(d-.2)*5));}RU.fl.value=s;
    c.set((tall?-.10:.10)-.030*u,HL+1.10-.008*u,-.10-.045*u);L.set((tall?-.33:-.33)+.006*u,HL+.955,-1.05);camera.fov=fovFor(tall?54:33);POST.bok=.002;}}},
 /* after level 40: above the storm, an old radio, four helmets, and one morning. And at the end, somebody opens an eye */
 s40:{len:111,music:'dawn',film:true,vol:[[0,27.4,1.3],[27.4,40.4,1.25],[40.4,57.6,1.1],[57.6,80.4,1.35],[80.4,104.2,1.5],[104.2,112,1.2]],cuts:[[0,1.0,1.2],[111,1.1,.35]],
  start(){noirDawn();stillGlass(true);envGo(HIGHDAWN,true);noirShow('sea');setSigns(3);bigSign(false);plane.visible=false;S.heading=0;boltNext=1e9;boltLife=0;SC.pow=0;POST.warm=.6;POST.glow=1;beamsOn(10,0);beamsOn(0,0);fleet('bots');fleet('people');fleetsOff();helmsGone(true);fiveCol(true);ROS.tag.visible=false;
   for(const k in TELL)if(k[0]==='s')vLoad('Story',TELL[k]);LINE.forEach(([w,x])=>vLoad(w,x));},
  at:[[1.7,()=>{envGo(HIGHDAWN,true);noirShow('sea');POST.split=false;fleetsOff();plane.visible=ROS.g.visible=false;U.cut.value.set(0,0,0,0);}],
   [3.0,()=>tell('s1','Above every storm,|there is a quiet place.',3)],[7.9,()=>cap('')],[7.5,()=>burst(900,120,2.4,.35)],[8.8,()=>burst(700,90,2.6,.35)],
   [13.4,()=>{melt(1.2);camera.near=.05;plane.visible=ROS.g.visible=false;fleetsOff();NO.bang.forEach(b=>{b.e.visible=false;});noirShow('cabin','sea');NO.cabU.me.value=0;NO.cabIn.visible=true;NO.cabGlass.material.depthWrite=false;POST.split=true;}],[14.8,()=>tell('s2','Rosa waved.',3)],[17.8,()=>cap('')],
   [20.6,()=>{melt(.7);NO.cabU.me.value=1;NO.cabIn.visible=false;NO.cabGlass.material.depthWrite=true;}],[21.3,()=>tell('s3','You did not wave back.',3)],[23.9,()=>cap('')],
   [24.2,()=>{melt(.9);camera.near=1.5;POST.split=false;noirShow('sea');plane.visible=ROS.g.visible=true;}],[24.9,()=>tell('s4','But you stayed.',3)],[27.1,()=>cap('')],
   [27.4,()=>{melt(1.3);plane.visible=ROS.g.visible=false;fleetsOff();envGo(COLDFIELD,true);noirShow('field','birds');POST.warm=.2;POST.glow=.8;FLEET.bots.fire.forEach(m=>{m.visible=false;});}],[28.2,()=>tell('s5','Below them,|the machines were still asleep.',3)],[32.6,()=>cap('')],...[29.4,30.1,30.5,31.6,32.2,33.0].map((t,i)=>[t,()=>{tone(1500+130*(i%3),.10,.035,'sawtooth',1150);tone(1420+90*(i%2),.12,.03,'sawtooth',1050,.16);}]),
   [34,()=>{melt(.9);camera.near=.05;noirShow('field','perch');POST.split=true;POST.warm=.5;NO.perchU.on.value=0;NO.perchU.fw.value=0;NO.perchGlow.material.opacity=0;NO.robin.visible=true;}],[34.7,()=>tell('s6','And after ten years,|the birds came back.',3)],[39.3,()=>cap('')],[35.0,()=>burst(1800,900,.30,.10)],[35.2,()=>burst(1500,700,.22,.10)],
   ...[[37.9,4100,5200],[38.02,5300,4300],[38.16,4200,5600],[38.34,5200,3900],[38.5,3900,4700],[39.35,4300,5400],[39.48,5300,4200],[39.62,4600,5700]].map(([t,a,b])=>[t,()=>{tone(a,.085,.07,'sine',b);tone(a*1.003,.085,.02,'triangle',b);}]),
   [40.4,()=>{melt(1.1);fleetsOff();envGo(RADIOROOM,true);noirShow('room');POST.warm=.8;POST.glow=.9;NO.lastSteam.visible=false;}],[41.3,()=>{burst(2600,1200,.55,.14);tone(2100,.5,.016,'sine',900);}],
   ...LINE.map(([w,x],i)=>[ANSWER[i],()=>{speak(w,x);cap(['“This is Rosa.|Is anybody there?”','“Marco. Lift number four.|I can see you from up here!”','“Jun here.|I’ve closed the piano.”','“Ada. Don’t you dare|start without me.”','“Leo. Is it cold up there?|Never mind. I’m coming.”'][i],3);}]),
   ...ANSWER.slice(1).map(a=>[a-.42,()=>{burst(2400,1100,.32,.13);tone(1500,.05,.05,'square',2100);}]),[44.6,()=>cap('')],[57.5,()=>cap('')],
   [57.6,()=>{melt(1.2);camera.near=1.5;POST.split=false;envGo(OFFNIGHT,true);noirShow('tower','glim');SC.pow=1;POST.warm=.6;POST.glow=1;U.cut.value.set(-252,279,4,2);}],[58.5,()=>tell('s7','One window.',3)],[60.4,()=>cap('One street.',3)],[62.3,()=>cap('And then,|the whole city.',3)],[66.4,()=>cap('')],
   ...[[58.6,.5],[60.4,.8],[62.4,1]].map(([t,v])=>[t,()=>{burst(300,1500,.30,.30*v);tone(190,.5,.30*v,'triangle',380);tone(570,.7,.10*v,'triangle',760,.05);}]),[62.4,()=>burst(200,2600,2.6,.30)],
   [68,()=>{melt(1.2);U.cut.value.w=0;camera.near=.05;envGo(WARD,true);noirShow('lockers','paper');POST.split=true;POST.warm=1;POST.glow=.85;}],[68.8,()=>tell('s8','That morning, four helmets|were missing from the wall.',3)],[73.8,()=>cap('')],
   [75,()=>{melt(1.0);envGo(GATE,true);noirShow('gate','sol');POST.split=false;POST.warm=1;POST.glow=1;POST.bok=0;camera.near=.3;}],[75.2,()=>{burst(120,60,4.4,.55);tone(52,4.2,.22,'sawtooth',61);}],[79.3,()=>{burst(300,60,.5,.6);tone(74,.5,.35,'sine',46);}],[75.9,()=>tell('s9','Nobody had allowed it.',3)],[79.3,()=>cap('')],
   [80.4,()=>{melt(.8);fleetsOff();camera.near=1.5;envGo(NEWSUN,true);noirShow('sol');SC.pow=1;POST.warm=1;POST.glow=.9;}],[81.2,()=>tell('sa','They flew.',3)],[84.3,()=>cap('')],...[80.7,81.2,81.7,82.2].map((t,i)=>[t,()=>burst(800+120*i,60,3.2,.42)]),
   [86.6,()=>{melt(.8);noirShow('roof','paper');POST.split=true;crowd(true);hush(.5);}],[87.6,()=>burst(1500,70,3.2,.75)],[88.0,()=>burst(1100,60,3.4,.6)],
   [91.6,()=>{melt(.9);hush(.10);fleetsOff();envGo(OURSKY,true);noirShow();POST.split=false;POST.warm=.7;POST.glow=.7;}],[92.4,()=>tell('sb','And for one morning,|the sky belonged to people again.',3)],[97.8,()=>cap('')],
   [99,()=>{melt(.8);plane.visible=false;crowd(false);envGo(BLOOMSKY,true);noirShow('sol','bloom');POST.glow=.6;}],[99.1,()=>burst(300,1900,1.4,.5)],[BURSTT,()=>{burst(2200,90,2.8,.8);boom();}],
   [104.2,()=>{melt(1.6);fleetsOff();envGo(COLDFIELD,true);noirShow('field','perch');camera.near=.05;POST.split=true;POST.warm=.3;POST.glow=.8;NO.perchU.fw.value=1;NO.robin.visible=true;SC.pow=0;}],[105.1,()=>tell('sc','But one of the machines|was not asleep.',3)],[109.9,()=>cap('')],
   [107.7,()=>{tone(1240,1.1,.07,'sine',1230);tone(62,2.6,.55,'sine',38);}],[108.3,()=>{burst(1700,800,.35,.22);burst(1500,700,.25,.14,.12);}]],
  cam(t,dt){
   const c=camera.position,L=look,tall=UPRIGHT.matches,W=NO.paper;POST.rk=0;POST.bok=0;NO.t.value=t;NO.lane.uniforms.px.value=canvas.height/900;for(let i=0;i<10;i++)if(beams[i])beams[i].visible=false;const RU=NO.roomU,R=Math.PI/180;
   const disc=(E,r,D)=>{NO.sol.position.set(c.x,c.y+Math.tan(E)*D,c.z-D);NO.sol.scale.setScalar(D*Math.tan(r)*4);NO.sol.material.uniforms.dim.value=1;NO.sol.material.uniforms.moon.value=0;};
   const red=(x,y,z,p,h,r)=>{ROS.g.position.set(x,y,z);ROS.g.rotation.set(p,h,-r,'YXZ');ROS.burn.scale.set(.85,.85,1.5+.2*Math.sin(t*41));ROS.lamp.material.opacity=.30;ROS.glow.material.opacity=.09;};
   if(t<1.7){noirDawn();const K=['cabin','gate','perch','field','roof','lockers','room','sol','tower','birds','bloom','glim'];noirShow('sea',K[(t*12|0)%12]);NO.bloomU.v.value=2;Object.assign(POST,{split:true,bok:.01,rk:.01});camera.near=1.5;plane.visible=ROS.g.visible=true;jetAt(-200,HL+20,200,0,0,0,1);red(-180,HL+20,200,0,0,0);c.set(-200,HL+40,300);L.set(-200,HL,0);camera.fov=60;U.cut.value.set(-200,300,100,(t*12|0)%2*2);
     birdsAt(3,(i,p)=>{p.set(-200+i*4,HL+20,240);return 1;});fleetAt('people',6,(i,p)=>{p.set(-240+i*16,HL+20,160);return 20;});fleetAt('bots',3,(i,p)=>{p.set(-200+i*20,HL+30,150);});return;}   /* behind the black: everything is drawn once */
   if(t<13.4){/* above the clouds: nothing, and a thin line of light. then two come up out of the storm */
    const u=t-1.7,cz=2600-34*u;c.set(-200+2*Math.sin(u*.2),503-1.0*u*.6,cz);L.set(-200,c.y+34+1.4*u,cz-1000);camera.fov=fovFor((tall?40:46)-1.0*u);
    const one=(t0,x,z,y1)=>{const v=t-t0,k=eS(0,2.6,v);return {v,x:c.x+x*(1-.15*k),y:c.y-78+(78+y1)*(1-Math.pow(1-Math.min(1,Math.max(0,v)/2.7),2.4)),z:cz-z-9*Math.max(0,v),p:Math.max(0,.62*(1-eS(.5,2.6,v)))};},sq=tall?.62:1;
    const a=one(7.3,11*sq,64,3.4),b=one(8.6,-10*sq,56,.4);ROS.g.visible=a.v>0;plane.visible=b.v>0;red(a.x,a.y,a.z,a.p,0,-.10*Math.sin(t*.9)+.35*Math.exp(-Math.pow((a.v-1.5)/.6,2)));jetAt(b.x,b.y,b.z,b.p,0,.07*Math.sin(t*.8+1)-.30*Math.exp(-Math.pow((b.v-1.5)/.6,2)),2.6);
    fleetAt('people',2,(i,p,q)=>{const e=i?b:a;if(e.v<=0)return -1;p.set(e.x,e.y,e.z);q.setFromEuler(fE.set(e.p,0,0));return 62*eS(.4,2.4,e.v);});FLEET.people.all.forEach(m=>{m.count=0;});FLEET.people.tr.material.uniforms.o.value=.26;
    [a,b].forEach((e,i)=>{for(let j=0;j<3;j++){const w=e.v-.75-j*.16;puff(i*3+j,e.x+(j-1)*5,468+5*w+j*2,cz-(i?56:64)-14+j*4,16+15*Math.max(0,w),11+7*Math.max(0,w),w>0?.55*eS(0,.25,w)*Math.exp(-w*.75):0,.30,.22,.22);}});
    /* far below, the storm goes on */
    [[2.2,-700,2300],[3.9,500,2900],[5.6,-150,1900],[6.5,900,2500],[9.4,-900,2700],[11.6,300,2400]].forEach(([s,x,z],i)=>{const q=t-s,B=NO.bang[i%4].e;if(q<0||q>1.1)return;const k=q<.07?1:q<.13?.2:q<.2?.8:.8*Math.exp(-(q-.2)*5);B.visible=k>.02;B.position.set(-200+x,430,cz-z);B.scale.set(1500,360,1);B.material.color.setRGB(.34,.42,.95);B.material.opacity=.42*k;});
    POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.10;}
   else if(t<24.2){/* two cockpits, side by side */
    const G=NO.g.cabin,X=-200,Y=505,sh=.0035;G.position.set(X,Y,0);G.rotation.set(.012*Math.sin(t*.7),0,.020*Math.sin(t*.53+1));G.position.y+=.012*Math.sin(t*1.1)+sh*Math.sin(t*23)*Math.sin(t*3.1);NO.t.value=t*2.2;
    if(t<20.6){const u=t-13.4,k=eS(14.0,15.1,t)*(1-eS(18.8,19.7,t)),h=eS(14.6,15.5,t)*(1-eS(18.5,19.3,t)),w=h*Math.sin((t-15.2)*9.2)*eS(15.2,15.6,t);NO.rosaHead.rotation.set(-.03+.10*k*Math.sin(t*1.3)-.12*eS(16.4,17,t)*(1-eS(17.3,17.9,t)),1.42*k+.05*Math.sin(t*.8),.10*k);
     NO.rosaArm.rotation.set(-1.9*(1-h)-.10*w,0,.10*h);NO.rosaHand.rotation.set(-.42*w,0,0);NO.cabU.pl.value=1+.06*Math.sin(t*7);
     c.set(X-3.30+.05*u,Y+.985-.006*u,-4.10+1.72-.10*u);L.set(X+.02,Y+(tall?.87:.865)+.004*u,-4.17);camera.fov=fovFor((tall?19:22.5)-.45*u);POST.bok=.010;}
    else{const u=t-20.6;NO.cabU.wv.value=t<22.4?(t-10)*9.2:0;NO.cabU.rs.value.set(1,.16,-.62);c.set(X+2.75-.06*u,Y+1.06,-4.1+1.75-.10*u);L.set(X+.02,Y+.87,-4.20);camera.fov=fovFor((tall?22:25)-.5*u);POST.bok=.010;}
    POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.16;}
   else if(t<27.4){/* you stay */
    const u=t-24.2,cz=1500-60*u,k=eS(.2,2.6,u),x=-200;c.set(x-6+2.2*u,511.5+.4*u,cz);L.set(x,506+.3*u,cz-60);camera.fov=fovFor(tall?60:33);red(x+7.8,505.6+.3*Math.sin(t*.9),cz-46,.02,0,-.03);jetAt(x-15.5+8.6*k,505.0+.3*Math.sin(t*.8+2),cz-41-1.5*k,.02,0,.24*Math.sin(Math.PI*Math.min(1,k)),2.2);
    fleetAt('people',2,(i,p,q)=>{p.copy(i?plane.position:ROS.g.position);q.copy(i?plane.quaternion:ROS.g.quaternion);return 26;});FLEET.people.all.forEach(m=>{m.count=0;});POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.22;}
   else if(t<34){/* the field. nobody has told the birds that this is not allowed */
    const u=t-27.4;FLEET.people.tr.material.uniforms.o.value=.62;NO.fieldU.eo.value=0;FLEET.bots.eye.material.size=.01;c.set(8.5+.35*u,HL+(tall?3.4:3.0)+.16*u,27-1.3*u);L.set(6.5+.3*u,HL+(tall?7:6.0),-60);camera.fov=fovFor(tall?50:42);
    fleetAt('bots',FROWS*(2*FN2+1),(i,p,q)=>{const j=Math.floor(i/(2*FN2+1)),k=i%(2*FN2+1)-FN2;p.set(k*FX,HL+2.2,-j*FZ);q.setFromEuler(fE.set(0,Math.PI,0));return 0;},()=>false);
    birdsAt(84,(i,p,q)=>{const h=n=>hash1(i*3.1+n*1.7),z=-6-96*h(1),v=u-1.0-.9*h(2)-.6*(i%7===0?1:0),x=(tall?-34:-62)+(tall?15:24+4*h(3))*v-z*-.12;p.set(x,HL+7+9*h(4)-z*.05+1.3*Math.sin(t*1.1+i)+1.1*v,z+3*Math.sin(t*.6+i*2));q.setFromEuler(fE.set(.05*Math.cos(t*1.1+i),-Math.PI/2-.12+.14*Math.sin(t*.5+i),.12*Math.sin(t*.9+i*1.3)));return v<-1?0:1.15+.5*h(5);});
    POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.20;}
   else if(t<40.4||t>=104.2){/* the face of one of them, and a robin on it */
    const end=t>=104.2,u=end?t-104.2:t-34,p0=NO.g.perch.position,B=NO.robin,fl=NO.fieldU;fl.eo.value=0;FLEET.bots.eye.material.size=.01;FLEET.bots.fire.forEach(m=>{m.visible=false;});
    fleetAt('bots',FROWS*(2*FN2+1),(i,p,q)=>{const j=Math.floor(i/(2*FN2+1)),k=i%(2*FN2+1)-FN2;p.set(k*FX,HL+2.2,-j*FZ);q.setFromEuler(fE.set(0,Math.PI,0));return 0;},()=>false);
    const seat=[-.015,.276,.640],hop=x=>{const k=Math.floor(x),f=Math.min(1,(x-k)*5),g=n=>hash1(n*4.7+1.3);return [(g(k-1)+(g(k)-g(k-1))*f*f*(3-2*f))*2-1,(g(k+40)+(g(k+41)-g(k+40))*f)*2-1];};
    const [a1,a2]=hop(t*1.7),go=end?t-108.3:-1,inn=end?1:eS(34.75,35.25,t),sing=end?0:eS(37.75,37.95,t)*(1-eS(38.65,38.85,t))+eS(39.2,39.35,t)*(1-eS(39.75,39.95,t));let fly=0;
    if(!end&&inn<1){B.position.set(seat[0]+.55*(1-inn),seat[1]+.42*(1-inn)*(1-inn)+.05*(1-inn),seat[2]-.35*(1-inn));fly=1;}else if(go>0){B.position.set(seat[0]-.25*go-2.0*go*go,seat[1]+.22*go-.10*go*go,seat[2]-.25*go);fly=1;}else B.position.set(...seat);
    B.visible=go<.6&&(end||t>34.75);B.scale.setScalar(1.12);B.rotation.set(.04+.05*Math.sin(t*.9)-.10*sing-(go>-.25&&go<=0?.35*(go+.25)*4:0),-2.15+(end?.25:0)+(go>0?-2.7*Math.min(1,go*7):0),0);
    const look1=end?eS(107.75,107.88,t):0;NO.robinHead.rotation.set(-.12*a2-.45*sing+.10*sing*Math.sin(t*60)+.55*look1,.75*a1*(1-look1)-.55*look1,.28*a2*(1-look1));
    NO.robinWing.forEach((w,i)=>{const s=i?1:-1;w.rotation.set(0,fly?s*.9:0,fly?s*(1.15+1.0*Math.sin(t*95)):s*.03*sing*Math.sin(t*50));w.scale.set(1,1,fly?1.5:1);});
    if(!end){c.set(p0.x+.72-.028*u,p0.y+.40-.006*u,p0.z+2.02-.03*u);L.set(p0.x+(tall?.0:-.06),p0.y+(tall?.21:.225),p0.z+.72);camera.fov=fovFor(tall?21:25);POST.bok=.016;}
    else{const k=eS(4.0,7.0,u),on=t<107.7?0:t<108.0?(Math.sin(t*80)>0?.9:.1):1,U1=NO.perchU;U1.on.value=on;U1.fw.value=(.35+.65*eS(0,1.2,u))*(1-.0*u);NO.perchGlow.material.opacity=.34*on;c.set(p0.x+.50-.28*k,p0.y+.24-.12*k,p0.z+2.10-.38*k);L.set(p0.x+(tall?0:-.04)*(1-k)+.01*k,p0.y+(tall?.12:.125)*(1-k)+.0*k,p0.z+.85);camera.fov=fovFor((tall?26:31)-10*k);POST.bok=.016;}
    POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.14;}
   else if(t<57.6){/* the old radio calls, and four people answer. every answer is a light in the window */
    const u=t-40.4,talk=[2.3,3.4,2.0,2.2,2.7],n=ANSWER.reduce((s,a,i)=>i?s+eS(a-.2,a+1.6,t):s,0),on=ANSWER.reduce((s,a,i)=>Math.max(s,t>a&&t<a+talk[i]?1:0),0),tune=ANSWER.reduce((s,a,i)=>i?s+Math.exp(-Math.pow((t-a+.55)/.22,2))*(i%2?1:-1):s,0);
    RU.dr.value=0;RU.ca.value=.62;NO.chair.rotation.y=.62;NO.lastSteam.visible=false;RU.cw.value=1.05-.26*n;RU.fl.value=.018+.016*n;RU.dl.value=(t<41.2?0:t<41.45?(Math.sin(t*90)>0?1:.2):1)*(.92+.14*on*Math.abs(Math.sin(t*17)*Math.sin(t*7.3)));RU.nd.value=.42+.10*tune+.05*Math.sin(t*.7)+.010*on*Math.sin(t*31);NO.knob.rotation.z=-1.2-1.6*tune;
    const k=eS(2.5,15,u);c.set((tall?.02:.42)-.12*k,HL+1.23+.02*k,.55-.36*k);L.set((tall?-.60:-.50)-.04*k,HL+(tall?1.29:1.215)+.03*k,-1.3);camera.fov=fovFor(tall?46:39);POST.bok=.002;}
   else if(t<68){/* one window, one street, the city */
    const u=t-57.6,b=eS(60.35,62.3,t),d=eS(62.35,66.8,t),k=eS(4.6,9.6,u),k1=eS(59.9,63.0,t),k2=eS(61.7,68.3,t),mx=(a,b,e)=>(a+(b-a)*k1)*(1-k2)+e*k2,on=t<58.45?0:t<58.62?(Math.sin(t*120)>0?.8:.1):1;U.cut.value.set(-252+38*b,279,4+560*b+9500*d*d,2+eS(62.2,63.6,t));envMix(OFFNIGHT,DAWNCITY,k);
    const G=NO.glimU;G.on.value=on;NO.glim.material.opacity=.42*on*(1-.8*k1);c.set(mx(-245.5+.5*u,-192,-150),mx(95.2-.1*u,205,tall?540:460),mx(338-1.0*u,760,1130));L.set(mx(-251.6,-232,-195),mx(93.1,48,205),mx(279,215,-600));camera.fov=fovFor(mx(tall?17:14,38,46));NO.halden.material.opacity=1-k;POST.rp.set(HX,640,HZ+60);POST.rk=.10+.16*k;}
   else if(t<75){/* the wall with the helmets, in the morning */
    const u=t-68,x=6.15+2.25*eS(-.6,4.6,u);NO.wall.sl.value=1.15+.05*u;NO.wall.wk.value=1.15;c.set(x-.55+.02*u,HL+1.46+.004*u,1.80-.035*u);L.set(x+.28,HL+1.415,0);camera.fov=fovFor(tall?46:39);POST.bok=.004+.012*(1-eS(.2,1.6,u));
    W.o.value.set(x+.1,HL+1.5,.75);W.b.value.set(2.6,1.5,1.2);W.sz.value=.0042;W.wd.value.set(.18,.14,.1);W.lt.value.set(1.5,.80,.32);}
   else if(t<80.4){/* the doors, and four people who asked nobody */
    const u=t-75,op=.10+10.4*Math.pow(eS(-.6,5.2,u),1.35),g=NO.gateU;g.op.value=op;NO.gates.forEach(m=>{m.position.x=m.userData.s*(op+13);});c.set(.55-.05*u,HL+.62+.05*u,14.6-.55*u);L.set(-.02,HL+(tall?3.0:2.25),0);camera.fov=fovFor(tall?43:36);disc(6.4*R,4.6*R,8000);
    NO.crew.forEach((p,i)=>{const w=2*Math.PI*.93*(t+p.ph),s=Math.sin(w),z=4.9+p.z-1.18*u,x=p.x*(tall?.50:.62);p.P.position.set(x,HL-.030*Math.abs(s)+.005,z);p.P.rotation.set(-.03,.03*Math.sin(w),.018*Math.cos(w));p.legs.forEach(([T,K],j)=>{const a=j?-1:1,f=w+(j?Math.PI:0);T.rotation.x=.46*Math.sin(f)+.03;K.rotation.x=-(.10+.80*Math.pow(Math.max(0,Math.cos(f+.25)),1.5));});p.arms.forEach((A,j)=>{const hl=(p.s>0?1:0)===j;A.rotation.set((hl?.14:.42)*Math.sin(w+(j?0:Math.PI)),0,(j?1:-1)*(hl?.05:.02));});g.pp.value[i].set(x,z,1.80*p.h,.20*p.w);});
    fleetAt('people',5,(i,p,q)=>{if(!i)return -1;p.set([0,-14.5,-5,5,14.5][i]*(tall?.7:1),HL+1.75,-44);q.setFromEuler(fE.set(0,0,0));return 0;});FLEET.people.fire.forEach(m=>{m.visible=false;});
    for(let i=0;i<5;i++)puff(i,-9+i*4.5+Math.sin(t*.3+i),HL+1.2+.5*(i%2),i%2?9:5,16,6,.20*Math.min(1,op*.2),.30,.16,.085);POST.rp.copy(NO.sol.position);POST.rk=.62;}
   else if(t<86.6){/* the same place where the machines were in the sky, after your tenth level. now it is people */
    const u=t-80.4,E=6.6*R;FLEET.people.fire.forEach(m=>{m.visible=true;});FLEET.people.tr.material.uniforms.o.value=.62;c.set(-200,300+2.0*u,2700-9*u);L.set(-200,c.y+Math.tan(E+.012)*3000,c.z-3000);camera.fov=fovFor(40-13*eS(.4,6.4,u));disc(E,6.4*R,8000);
    fleetAt('people',5,(i,p,q)=>{if(!i)return -1;const s=[0,-1.5,-.5,.5,1.5][i],v=t-80.75-[0,.55,0,.25,.85][i],d=v*(74+7*v),w=(tall?.55:1)*(15+.030*Math.max(0,d));p.set(c.x+s*w,c.y-9+Math.max(0,d)*Math.tan(E*(.90+.10*eS(1,5,v)))+[0,3,0,1,4][i],c.z-d);q.setFromEuler(fE.set(E+.02,-.030*s,-.10*s*Math.exp(-v*.7)+.05*Math.sin(t*1.3+i)));return v<0?-1:Math.min(d*.9,460);});
    POST.rp.copy(NO.sol.position);POST.rk=.42;}
   else if(t<91.6){/* the roofs are full again */
    const u=t-86.6,q=t;roofAt(-200,96,1150);fansAt(q,(f,i)=>f.s*.24*Math.pow(Math.abs(Math.sin(q*3.6+f.p*.35)),1.4),.10);NO.flagU.lt.value.set(1.6,.95,.5);NO.deck.material.uniforms.glow.value=.55;NO.deck.material.uniforms.gx.value=0;NO.deck.material.uniforms.pap.value=0;NO.deck.material.uniforms.lamp1.value.set(0,0,0,0);NO.bulbs.material.opacity=0;NO.hands.material.opacity=0;torch(0,0,-9,0,t,0);torch(1,0,-9,0,t,0);NO.flags.forEach(f=>{f.visible=true;});
    W.o.value.set(-200,104,1140);W.b.value.set(32,20,30);W.sz.value=.15;W.wd.value.set(.6,1.2,.9);W.lt.value.set(1.7,.95,.5);
    c.set(-200+.9-.25*u,97.55+.05*u,1150-.45*u);L.set(-200,104.5+1.2*u,1115);camera.fov=fovFor(tall?54:50);const v=u-1.0,d=-60+v*135,z0=1150-d,X=(tall?.55:1);
    const S6=[[0,0,0],[13,-2,12],[-26,-4,25],[26,-4,25],[4,-5,34]];fleetAt('people',5,(i,p,Q)=>{p.set(-200+S6[i][0]*X+.6*Math.sin(t+i),142+S6[i][1]+Math.max(0,d)*.14,z0+S6[i][2]);Q.setFromEuler(fE.set(.10,0,.07*Math.sin(t*1.2+i*2)));return Math.min(260,Math.max(0,d+90));});plane.visible=true;jetAt(-200-13*X+.6*Math.sin(t+5),140+Math.max(0,d)*.14,z0+12,.10,0,.07*Math.sin(t*1.1+4),2.8);
    POST.bok=.010*(1-eS(1.0,2.2,u));POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.34;for(let i=0;i<9;i++)puff(i,0,-99,0,1,1,0,0,0,0);}
   else if(t<99){/* six of them, over a city that looks up */
    const u=t-91.6,X=-200,Y0=452+3*u,Z=1500-92*u,a=2.55-2.45*eS(-.6,7.2,u),r=(tall?46:37)-5*Math.sin(Math.PI*eS(0,7,u)),bk=.30*Math.sin(u*.55);
    const S6=[[0,0,0],[12,-1,11],[-24,-2.2,22],[24,-2.2,22],[0,-3.4,24]],put=(x,y,z)=>[X+x*Math.cos(bk)+y*Math.sin(bk),Y0+y*Math.cos(bk)-x*Math.sin(bk),Z+z];fleetAt('people',5,(i,p,q)=>{const [x,y,z]=S6[i];p.set(...put(x+.7*Math.sin(t*.9+i*2),y+.6*Math.sin(t*1.1+i),z));q.setFromEuler(fE.set(.02,0,-bk+.05*Math.sin(t*1.3+i*2)));return 120;});
    const m=put(-12+.6*Math.sin(t*.8+5),-1+.5*Math.sin(t+4),11);plane.visible=true;jetAt(m[0],m[1],m[2],.02,0,bk+.05*Math.sin(t*1.2+3),2.6);c.set(X+Math.sin(a)*r,Y0+7+5*eS(3,7,u),Z+10+Math.cos(a)*r);L.set(X,Y0+1+3*eS(3,7.2,u),Z+8-20*eS(3,7.2,u));camera.fov=fovFor(tall?52:46);sunFlare(.30*eS(3.5,6.5,u));POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.16*eS(3,6,u);}
   else{/* and the smoke of five jets, like a flower */
    const u=t-99,v=t-BURSTT;flare(0,0,0,1,0);c.set(-200-3*u,300+4*u,2750-14*u);L.set(-200,c.y+(tall?470:300)+34*u,c.z-1700);camera.fov=fovFor((tall?50:37)+4*eS(0,3.7,v));plane.visible=false;disc(4.6*R,3.6*R,8000);NO.bloomU.v.value=v;
    fleetAt('people',6,(i,p,q)=>{if(i===5)return -1;bloomAt(i,v,p);bloomAt(i,v+.03,tmp);tmp.sub(p).normalize();q.setFromUnitVectors(FNOSE,tmp);return 0;});POST.rp.copy(NO.sol.position);POST.rk=.20;}}},
 /* after level 50: a gap, a city that shouts, a wall of glass. And then the truth, and somebody who waves in the dark */
 s50:{len:138.6,music:'alone',film:true,vol:[[0,11.4,1.3],[11.4,29.6,1.15],[29.6,41.6,1.2],[41.6,62,1.2],[62,104,1.3],[104,139,1.4]],cuts:[[0,1.0,1.2],[138,1.7,.9]],
  start(){noirEnd();stillGlass(true);envGo(SLITSKY,true);noirShow('slit','sol');setSigns(6);bigSign(false);eCount(0);plane.visible=false;S.heading=0;boltNext=1e9;boltLife=0;SC.pow=1;POST.warm=.9;POST.glow=1;beamsOn(10,0);beamsOn(0,0);fleet('bots');fleet('people');fleetsOff();ROS.tag.visible=false;
   for(const k in TELL)if(k[0]==='t')vLoad('Story',TELL[k]);LASTSAY.forEach(([w,x])=>vLoad(w,x));},
  done(){STORY.done=(STORY.done||0)+1;store('cog-story',STORY);pilot1Show(true);setSigns(7);},
  at:[[1.7,()=>{envGo(SLITSKY,true);noirShow('slit','sol');bigSign(false);eGlass.visible=false;POST.split=false;POST.glow=.7;fleetsOff();plane.visible=true;ROS.g.visible=false;}],
   [2.5,()=>tell('t1','You flew through a gap|that no machine would ever try.',3)],[7.3,()=>cap('')],[7.0,()=>burst(200,900,1.6,.30)],[8.85,()=>{burst(2600,70,3.0,1.0);tone(120,1.6,.3,'sawtooth',46);}],
   [11.4,()=>{melt(.5);camera.near=.3;fleetsOff();envGo(WINSKY,true);noirShow('roof','paper');bigSign(true);eWrite(0,'#0c0706',[['PILOT 1',182,210,'#ffb648'],['WINS',366,200,'#ff5a34']]);NO.horn.visible=false;NO.fans.forEach((m,k)=>{m.count=NO.fanN[k];});POST.split=true;POST.warm=1;POST.glow=.75;crowd(true);hush(.75);fwQueue=16;}],
   [12.0,()=>burst(1700,60,3.2,.8)],[12.6,()=>tell('t2','And the whole city|shouted your name.',3)],[16.4,()=>cap('')],...[13.0,14.5,16.0,19.0+4.5,25.0,26.5].flatMap(b=>CHAT.map((d,k)=>[b+d,()=>chant(k)])),
   [17.4,()=>{melt(.8);hush(.5);fwQueue=8;fleetsOff();plane.visible=false;}],[17.9,()=>{speak(...LASTSAY[0]);cap('“Pilot? It’s me,|the real Ines!',3);}],[20.0,()=>cap('The whole city|saw you win!”',3)],[22.7,()=>cap('')],
   ...[19.6,20.2,20.8,21.4,22.0].map((t,i)=>[t,()=>eCount(i+1)]),[23.5,()=>tell('t3','Five, said the sign.',3)],[25.7,()=>cap('')],[26.3,()=>tell('t4','You waited for it|to say six.',3)],[29.2,()=>cap('')],
   [29.6,()=>{melt(1.2);camera.near=1.5;hush(.3);fwQueue=0;fLife.fill(0);envGo(HOMESKY,true);noirShow();bigSign(true);eGlass.visible=true;plane.visible=true;POST.split=false;POST.warm=.6;POST.glow=.7;}],
   [30.5,()=>tell('t5','On the way home,|you flew past a wall of glass.',3)],[34.4,()=>cap('')],[36.2,()=>tell('t6','And you looked,|to see who had won.',3)],[39.4,()=>cap('')],[36,()=>hush(.12)],[39,()=>hush(.03)],[40.0,()=>crowd(false)],
   [40.2,()=>{melt(1.4);eGlass.visible=false;bigSign(false);camera.near=.05;plane.visible=false;envGo(HOMESKY,true);noirShow('cabin');POST.split=true;POST.warm=.7;POST.glow=.8;NO.cabU.me.value=1;NO.cabU.mi.value=-1;NO.cabU.pl.value=0;NO.cabU.clr.value=0;NO.cabIn.visible=true;NO.rosaP.visible=false;NO.bot.visible=true;NO.cabGlass.visible=true;NO.cabGlass.material.depthWrite=true;}],
   [44.4,()=>tone(2350,6,.010,'sine')],[45.7,()=>{tone(170,1.35,.045,'sawtooth',235);tone(1310,1.35,.014,'square',1760);}],[47.1,()=>{tone(620,.05,.05,'square');tone(58,2.6,.5,'sine',34);}],[47.7,()=>tell('t7','There was no face.',3)],[50.9,()=>cap('')],
   [52,()=>{melt(.12);camera.near=.05;NO.bot.visible=false;NO.rosaP.visible=true;NO.cabU.clr.value=0;NO.cabU.mi.value=1;NO.cabU.eo.value=0;fleetsOff();plane.visible=false;envGo(LOOKS.cold,true);noirShow('roof','paper');bigSign(true,5);NO.horn.visible=true;NO.fans.forEach(m=>{m.count=0;});POST.split=true;POST.warm=0;POST.glow=.7;crowd(true);if(CROWD.g){const c=CROWD.g,n=A.ctx.currentTime;c.gain.cancelScheduledValues(n);c.gain.setValueAtTime(.6,n);}}],[52.05,()=>chant(2)],[52.35,()=>chant(3)],
   [52.9,()=>{crowd(false);burst(1400,300,.10,.7);tone(420,.16,.10,'sawtooth',60);}],[53.7,()=>{speak(...LASTSAY[1]);cap('“That was a recording.',3);}],[55.85,()=>cap('We wanted to see|if you would feel proud.”',3)],[58.9,()=>cap('')],[59.6,()=>tell('t8','The roofs were empty.',3)],[62.1,()=>cap('')],
   [62.6,()=>{melt(1.1);bigSign(false);NO.horn.visible=false;envGo(DOOR,true);noirShow('door');POST.split=true;POST.warm=.3;POST.glow=.8;NO.inesB.P.visible=false;NO.ten.visible=true;NO.hand.visible=false;}],[63.4,()=>tell('t9','So that is why|you never drank the coffee.',3)],[67.6,()=>cap('')],
   [68.4,()=>{melt(1.0);envGo(WARD,true);noirShow('lockers','paper');POST.warm=.8;}],[69.2,()=>tell('ta','And why your hook|was always empty.',3)],[72.6,()=>cap('')],
   [73.8,()=>{melt(1.1);envGo(HIGHDAWN,true);noirShow('cabin','sea');POST.warm=.6;POST.glow=1;NO.cabU.me.value=0;NO.cabU.pl.value=1;NO.rosaP.visible=true;NO.cabGlass.material.depthWrite=false;SC.pow=0;}],[75.0,()=>tell('tb','And nobody had ever taught you|how to wave.',3)],[79.6,()=>cap('')],
   [80.8,()=>{melt(.9);envGo(BAY,true);noirShow('cabin','bay','paper');POST.warm=.4;POST.glow=.8;NO.cabU.me.value=1;NO.cabU.pl.value=.2;NO.rosaP.visible=false;NO.bot.visible=NO.strut.visible=true;NO.cabGlass.visible=false;}],[82.0,()=>{speak(...LASTSAY[2]);cap('“You are Pilot 1.',3);}],[84.0,()=>cap('You were never human.”',3)],[87.1,()=>cap('')],
   [88.2,()=>{melt(.9);NO.bot.visible=NO.strut.visible=false;NO.cabU.eo.value=0;fleetsOff();plane.visible=false;envGo(LOOKS.dark,true);noirShow('roof','paper');bigSign(true,5);NO.horn.visible=true;POST.warm=.3;POST.glow=1;SC.pow=.55;}],[88.9,()=>tell('tc','In the evening,|the sign had changed.',3)],[92.2,()=>cap('')],
   ...[91.0,91.9,92.8,93.7,95.0].map((t,i)=>[t,()=>{eCount(4-i);SC.pow=.45-.10*i;burst(260,46,.42,.40);tone(58-2*i,.55,.30,'sine',34);}]),
   [96.8,()=>{melt(1.0);bigSign(false);NO.horn.visible=false;fleetsOff();camera.near=1.5;envGo(FIELD,true);noirShow('field');SC.pow=0;POST.split=false;POST.warm=0;}],[97.7,()=>{speak(...LASTSAY[3]);cap('“Every race|was a lesson.',3);}],[100.0,()=>cap('Now all of us|can fly like you.”',3)],[103.2,()=>cap('')],...Array.from({length:FROWS},(_,j)=>[ENDEYES+j*.16,()=>{burst(700,1500,.06,.10+.02*j);tone(70+5*j,.18,.05+.006*j,'triangle',150);}]),[101.7,()=>{burst(90,900,2.4,.75);tone(44,2.8,.35,'sawtooth',88);}],
   [104.6,()=>{melt(.25);fleetsOff();camera.near=.05;envGo(BAY,true);noirShow('cabin','bay','paper');NO.cabU.me.value=1;NO.cabU.pl.value=.2;NO.rosaP.visible=false;NO.bot.visible=NO.strut.visible=true;NO.cabGlass.visible=false;POST.split=true;POST.warm=.2;POST.glow=.8;}],[105.6,()=>tell('td','And at night,|they turned off your light.',3)],[109.5,()=>cap('')],
   ...LAMPOFF.map((t,i)=>[t,()=>{burst(300,60,.35,.55);tone(96-8*i,.5,.30,'sine',40);tone(1300,.03,.06,'square',500);}]),
   [110.6,()=>melt(1.4)],[112.0,()=>{burst(1600,700,.05,.4);burst(3200,1500,1.4,.13,.05);tone(900,1.1,.014,'sine',2300,.1);}],[112.7,()=>{speak(...LASTSAY[4]);cap('“Good night, friend.',3);}],[114.8,()=>cap('I’m waving.',3)],[116.7,()=>cap('You can’t see it.|But I’m waving.”',3)],[120.5,()=>cap('')],[120.0,()=>burst(2400,1100,.28,.10)],
   [120.2,()=>{tone(150,1.5,.030,'sawtooth',205);tone(1180,1.5,.008,'square',1500);}],[122.0,()=>{tone(120,2.4,.030,'sawtooth',190);tone(990,2.4,.008,'square',1420);}],[124.6,()=>{for(let i=0;i<5;i++)tone(700+90*i,.05,.022,'square',620,.09*i);}],...[125.6,126.45,127.4,128.35,129.3].map((t,i)=>[t,()=>tone(i%2?210:165,.62,.020,'sawtooth',i%2?165:210)]),
   [125.9,()=>tell('te','And in the dark,|something waved back.',3)],[130.2,()=>cap('')],[131.6,()=>tell('tf','Nobody saw it.',3)],[134.4,()=>cap('')],[135.0,()=>tone(240,1.8,.030,'triangle',38)]],
  cam(t,dt){
   const c=camera.position,L=look,tall=UPRIGHT.matches,W=NO.paper,R=Math.PI/180,X=-200,Y=505;POST.rk=0;POST.bok=0;NO.t.value=t;NO.lane.uniforms.px.value=canvas.height/900;for(let i=0;i<10;i++)if(beams[i])beams[i].visible=false;
   const disc=(E,r,D)=>{NO.sol.position.set(c.x,c.y+Math.tan(E)*D,c.z-D);NO.sol.scale.setScalar(D*Math.tan(r)*4);NO.sol.material.uniforms.dim.value=1;NO.sol.material.uniforms.moon.value=0;};
   const bay=(a,b,d,m)=>{const U1=NO.cabU,q=(z,k)=>{const f=.92+.08*Math.sin(t*19+z*3)*Math.sin(t*5.3+z);return k*f;};U1.kd.value=0;U1.lo.value.set(q(0,a),q(1,b),q(2,d));U1.mo.value=m;U1.clr.value=0;U1.mi.value=1;NO.g.cabin.position.set(X,Y,0);NO.g.cabin.rotation.set(0,0,0);NO.bayL.forEach((e,i)=>{e.material.opacity=.85*[a,b,d][i];});
    W.o.value.set(X+.3,Y+1.1,-4.3);W.b.value.set(5.4,3.4,6);W.sz.value=.0062;W.wd.value.set(.05,.035,.03);W.lt.value.set(.05+.9*b,.07+.62*b,.10+.36*b).addScalar(.10*m);};
   if(t<1.7){noirEnd();const K=['slit','roof','cabin','door','lockers','field','bay'];noirShow('sol','paper',K[(t*12|0)%7],'cabin','sea');NO.horn.visible=NO.bot.visible=NO.strut.visible=NO.cabIn.visible=NO.rosaP.visible=NO.cabGlass.visible=true;Object.assign(POST,{split:true,bok:.01,rk:.01});camera.near=1.5;plane.visible=true;jetAt(X,HL+20,200,0,0,0,1);c.set(X,HL+40,300);L.set(X,HL,0);camera.fov=60;eTowers.visible=eGlass.visible=(t*6|0)%2===1;eGlassMat.uniforms.near.value=0;botPose(.5,.5);
     fleetAt('bots',3,(i,p)=>{p.set(X+i*20,HL+30,150);});return;}   /* behind the black: everything is drawn once */
   if(t<11.4){/* the last gap: a line of light, and something that comes through it with its wings upright */
    const u=t-1.7,v=t-7.6,z=v<0?-460+78*u:.2+78*v+58*v*v,k=eS(7.7,8.9,t),near1=Math.exp(-Math.pow((z-285)/130,2)),sh=.5*near1;c.set(X+(tall?0:-1.2)+.2*u*(tall?0:1)+sh*Math.sin(t*61),HL+57.6+sh*Math.sin(t*47),300-2.2*u);L.set(X,HL+57.6+300*Math.tan((tall?6.4:5.7)*R),0);camera.fov=fovFor((tall?17.5:21.5)-.3*u);disc(5.5*R,1.75*R,8000);
    plane.visible=z<380;jetAt(X+.4*Math.sin(t*1.3)*(1-k),HL+59.9+(300-z)*.088+.3*Math.sin(t*1.7),z,-.088,Math.PI,(HP*(1-k)+.05*Math.sin(t*2.1))*1,2.4);flare(X,HL+59.9+(308-z)*.088,z-8,8,.04+.08*k,true);
    for(let i=0;i<4;i++){const s=i%2?1:-1;puff(i,X+s*(8+5*i)+3*Math.sin(t*.4+i),HL+44+15*i,14+16*i,76,38,.16+.12*eS(8,8.6,t)*Math.exp(-Math.max(0,t-8.6)*.8),.30,.125,.042);}
    POST.rp.copy(NO.sol.position);POST.rk=.34+.22*near1;}
   else if(t<29.6){/* the roofs, the board, and a number */
    const first=t<17.4,u=t-(first?11.4:17.4);flare(0,0,0,1,0);roofAt(-1688,130,-906,-HP);NO.flags.forEach(f=>{f.visible=true;});
    let j=0;for(const b of [13.0,14.5,16.0,23.5,25.0,26.5])CHAT.forEach((d,k)=>{const s=t-b-d;if(s>-.04&&s<.3)j=Math.max(j,Math.sin(Math.PI*Math.min(1,(s+.04)/.30))*(k===3?1.25:.8));});const wait=eS(26.9,28.4,t);
    fansAt(t,(f,i)=>f.s*(.20*j*(.75+.5*f.f)+.10*(1-wait)*Math.pow(Math.abs(Math.sin(t*3.4+f.p*.4)),1.6)),.10*(1-.7*wait),true);NO.bulbs.material.opacity=.5;NO.hands.material.opacity=.8;NO.hands.material.size=.30;NO.flagU.lt.value.set(1.8,1.0,.5);{const D=NO.deck.material.uniforms;D.glow.value=.5;D.gx.value=0;D.pap.value=0;D.lamp1.value.set(0,0,0,0);}torch(0,0,-9,0,t,0);torch(1,0,-9,0,t,0);
    W.o.value.set(-1672,139,-905);W.b.value.set(34,20,34);W.sz.value=.15;W.wd.value.set(.6,1.4,.9);W.lt.value.set(1.8,.95,.42);
    if(first){const v=(t-12.1)/3.7,q=Math.max(0,Math.min(1,v)),w=1-q,e=v-q,df=w*20+q*370,dr=-w*125+q*5,f=w*w*30+2*w*q*50+q*q*420+e*740,rr=w*w*95-2*w*q*30-q*q*25+e*10;plane.visible=v>0;jetAt(-1690+f,146+.15*f,-905+rr,.15,Math.atan2(-df,-dr),1.05*(1-eS(.45,.85,v))+.08*Math.sin(t*1.4),.9);c.set(-1690.4+.3*u,131.5+.12*u,-905.4+.2*u);L.set(-1278,184-14*eS(.6,4.6,u),-896+8*eS(.6,4.6,u));fleetAt('people',v>0?4:0,(i,p,q)=>{p.copy(plane.position);q.copy(plane.quaternion);return i<3?-1:40+110*Math.min(1,Math.max(0,v));});FLEET.people.all.forEach(m=>{m.count=0;});camera.fov=fovFor(54-9*eS(.5,5.6,u));POST.bok=.012*(1-eS(.3,1.4,u));}
    else{plane.visible=false;fleetAt('people',0);c.set(-1689.6+.10*u,131.35+.05*u,-904.6+.06*u);L.set(-1278,170.5-1.2*eS(0,9,u),-886.5);camera.fov=fovFor((tall?30:29)-.85*u);POST.bok=.004*(1-eS(.2,1.5,u))+.0015;}
    for(let i=0;i<4;i++){const e=i%2;puff(i,-1688+(e?26:17)+2*i,134+1.6*(i>>1),-906+(e?7:-8)*(tall?.5:1)+.8*i,13+3*i,8+2*i,.20,.34,.17,.08);}
    POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.34;}
   else if(t<40.2){/* beside the jet, over it, close to the glass */
    const q=t+1.4,B=END.side,x=-1238+144*(1-Math.exp(-(q-B)/6))+.8*(q-B),y=150+.05*Math.sin(q*.9),z=END.lane,zr=2*(END.glass+.3)-z,k=eS(36.3,43.3,q),near=eS(38,45,q);jetAt(x,y,z,0,-HP,.02*Math.sin(q*.7),.6);for(let i=0;i<5;i++)puff(i,0,-99,0,1,1,0,0,0,0);
    const ax=x-17+8*eS(B,38,q),ay=y+5.6-1.6*eS(B,38,q),az=z+27-10*eS(B,38,q);c.set(ax+(x+4.15-ax)*k,ay+(y+1.0-ay)*k+2.4*Math.sin(Math.PI*k),az+(z-1-az)*k);L.set(x+3+1.15*k,y+1*k,z-10+(zr-z+10)*k);
    camera.fov=fovFor(Math.exp(Math.log(58)+(Math.log(2.7)-Math.log(58))*near*.80));eGlassMat.uniforms.near.value=eS(39.5,44,q);POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.12;}
   else if(t<52){/* the sun falls into the cockpit */
    const u=t-40.2,G=NO.g.cabin,U1=NO.cabU,on=eS(46.7,47.15,t)*(.9+.1*Math.sin(t*2.1)),h=eS(45.75,47.05,t);G.position.set(X,Y,0);G.rotation.set(.006*Math.sin(t*.7),0,.010*Math.sin(t*.53+1));NO.t.value=t*(t<45?1:.4);U1.kd.value=1;U1.lo.value.set(0,0,0);U1.mo.value=0;U1.rs.value.set(0,-1,.01);U1.wv.value=0;U1.clr.value=eS(42.0,44.8,t);
    NO.botHead.rotation.set(-.04+.05*h,-1.62*h,.10*Math.sin(Math.PI*eS(48.6,50.9,t)));NO.botArm.rotation.set(-1.9,0,0);botPose(.6,on);
    c.set(X+2.75-.070*u,Y+1.06-.008*u,-4.1+1.75-.105*u);L.set(X+.02,Y+(tall?.88:.90),-4.18);camera.fov=fovFor((tall?20:24)-.80*u-2.0*eS(6,10.5,u));POST.bok=.010;POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);POST.rk=.10;}
   else if(t<62.6||t>=88.2&&t<96.8){/* the same roof, the same board. and a loudspeaker */
    const eve=t>80,u=t-(eve?88.2:52),k=eve?1:eS(3.2,7.6,u);roofAt(-1688,130,-906,-HP);NO.horn.position.set(tall?.75:1.45,0,-2.3);NO.flags.forEach(f=>{f.visible=false;});NO.fans.forEach(m=>{m.count=0;});NO.bulbs.material.opacity=0;NO.hands.material.opacity=0;torch(0,0,-9,0,t,0);torch(1,0,-9,0,t,0);{const D=NO.deck.material.uniforms;D.glow.value=0;D.pap.value=1;D.lamp1.value.set(0,0,0,0);}
    NO.hornB.forEach((g,i)=>{const s=!eve&&u<.9?.012*Math.sin(t*140+i):0;g.scale.set(1+s,1+s,1);});W.o.value.set(-1676,135,-905);W.b.value.set(20,9,16);W.sz.value=.11;W.wd.value.set(1.6,.35,1.1);W.lt.value.set(eve?.12:.5,eve?.12:.52,eve?.15:.58);
    const hx=-1685.7,hz=-906+(tall?.75:1.45);
    if(!eve){c.set(-1688.05-2.5*k,132.36-.75*k,hz-(tall?.10:.42)-(tall?.55:1.05)*k);L.set(hx+(-1278-hx)*Math.pow(k,3),132.60+(166-132.6)*Math.pow(k,3)+.35*k*(1-k),hz-(tall?0:.12)+(-888-hz)*Math.pow(k,3));camera.fov=fovFor((tall?30:31)+(tall?12:12)*k-.25*u);POST.bok=.016*(1-eS(.2,.9,k));}
    else{c.set(-1690.4+.10*u,131.55+.02*u,hz-(tall?.75:1.62));L.set(-1278,167.5-.2*u,-887);camera.fov=fovFor((tall?40:38)-1.35*u);POST.bok=.0015;}
    for(let i=0;i<3;i++)puff(i,-1520+i*30,134+6*i,-940+34*i,190,60,eve?.40:.22,eve?.022:.10,eve?.028:.105,eve?.036:.12);if(!eve)POST.rp.copy(U.sunDir.value).multiplyScalar(9000).add(c);else POST.rp.set(-1278,176,-886);POST.rk=eve?.36:.10;}
   else if(t<68.4){/* ten cups. nobody has touched them */
    const u=t-62.6,[x,z]=NO.cupAt;NO.doorU.lp.value.set(.10,HL+1.55,1.05);NO.doorU.lk.value=.62;NO.doorU.hs.value=9;NO.ten.position.set(x,HL,z);NO.doorG.cp.value[9].set(x,z);NO.steam.forEach(e=>{e.visible=false;});
    c.set(1.62-.26*eS(-1,6.6,u),HL+.34-.03*eS(-1,6.6,u),1.02-.05*u);L.set((tall?.98:.80)-.10*u,HL+.052,.27);camera.fov=fovFor((tall?35:24)-.5*u);POST.bok=.010;}
   else if(t<73.8){/* one hook */
    const u=t-68.4,k=eS(-1,5.6,u),x=8.95+.78*k;NO.wall.sl.value=1.30+.12*u;NO.wall.wk.value=.62;c.set(x-.46,HL+1.49,1.34-.26*k);L.set(x+(tall?.36:.30),HL+1.50,0);camera.fov=fovFor(tall?42:35);POST.bok=.0075+.012*(1-eS(.2,1.4,u));
    W.o.value.set(x+.1,HL+1.5,.75);W.b.value.set(2.6,1.5,1.2);W.sz.value=.0042;W.wd.value.set(.10,.08,.05);W.lt.value.set(1.2,.66,.27);}
   else if(t<80.8){NO.cabU.kd.value=1;NO.cabU.eo.value=0;NO.cabU.clr.value=0;SCENES.s40.cam(t-60.2,dt);}   /* she waved. that was real */
   else if(t<88.2){/* you */
    const u=t-80.8,k=eS(-.5,7.4,u);bay(.7,.95,.7,.45);NO.botHead.rotation.set(-.10+.07*eS(2.2,4.2,u),.16-.30*eS(.4,6.4,u),0);NO.botArm.rotation.set(-1.9,0,0);botPose(.55,.85+.10*Math.sin(t*2.1));c.set(X+(tall?-.36:-.62)+.18*k,Y+1.055-.02*k,-5.36+.03*k);L.set(X+(tall?-.01:.05),Y+(tall?.905:.925),-4.24);camera.fov=fovFor((tall?27:29)-6*k);POST.bok=.013;}
   else if(t<104.6){/* and the others */
    const u=t-96.8,eo=(t-ENDEYES)/.16+.6,fire=eS(101.6,102.2,t),r=.34*Math.sin(Math.PI*2*Math.max(0,Math.min(1,(t-102.2)/1.9)));NO.fieldU.eo.value=eo;FLEET.bots.eye.material.size=4.2;FLEET.bots.eye.material.color.setHex(0xff2010);FLEET.bots.fire.forEach(m=>{m.visible=fire>.02;});
    c.set(8.5-.10*u,HL+4.6+.42*u,26-.9*u);L.set(4.5-.5*u,HL+(tall?.8:2.2)-.1*u,-60);camera.fov=fovFor(tall?52:41);
    fleetAt('bots',FROWS*(2*FN2+1),(i,p,q)=>{const j=Math.floor(i/(2*FN2+1)),k=i%(2*FN2+1)-FN2,up=eS(101.9,103.6,t);p.set(k*FX,HL+2.2+3.2*up+.12*Math.sin(t*2+i)*up,-j*FZ);q.setFromEuler(fE.set(0,Math.PI,r));return 0;},i=>{const j=Math.floor(i/(2*FN2+1)),k=i%(2*FN2+1)-FN2;return j+.6*eHash(k+20,j)<eo;});}
   else{/* and in the dark, something waves back */
    const u=t-104.6,wide=t<110.6,off=LAMPOFF.map((s,i)=>t<s?1:t<s+.09?.25:t<s+.14?.6:0),m=.22+.78*eS(107.6,111,t);bay(off[0],off[2],off[1],m);
    const wake=eS(112.0,112.5,t),lift=eS(112.3,113.4,t),turn=eS(120.2,121.8,t),up=eS(122.0,124.5,t),open=eS(124.5,125.3,t),wv=t>125.5&&t<130.3?Math.sin((t-125.55)*Math.PI/.95)*(.34+.10*eS(126,129,t))*eS(125.5,125.9,t)*(1-eS(129.4,130.3,t)):0,out=eS(134.9,136.4,t),low=eS(130.8,134.6,t);
    NO.botHead.rotation.set(-.30*(1-lift)+.03*Math.sin(t*1.3)*lift-.10*low,1.30*turn,.10*turn*eS(124.5,126.5,t)*(1-low));NO.botArm.rotation.set(-1.9*(1-up)-.05*wv,0,.10*up);NO.botHand.rotation.set(-wv,0,0);
    botPose(.62*(1-open)+.10*open,(wide?.5:.32+.50*wake+.12*Math.sin(t*2.3)*wake+.18*eS(125,126,t))*(1-out));
    if(wide){c.set(X-6.9+.16*u,Y+1.45-.02*u,2.6-.22*u);L.set(X+.2,Y+(tall?.9:.62),-5.4);camera.fov=fovFor(tall?46:39);POST.bok=.0022;}
    else{const v=t-110.6,a=eS(120.0,125.6,t),b=eS(129.6,138.4,t);c.set(X-3.30+.42*a-3.0*b,Y+.985+.03*a+.30*b,-2.38-.26*a+1.0*b);L.set(X+.02-.05*a,Y+(tall?.86:.885)-.005*a+.10*b,-4.19-.02*a);camera.fov=fovFor((tall?20.5:24.5)-.10*v-(tall?1.5:3.6)*a*(1-b));POST.bok=.010*(1-.6*b);}
    POST.rp.set(X-6.4,Y+9.1,-14.7);POST.rk=.10*m;}}}};
function sceneStart(id,then){
  const C=SCENES[id];C.at.sort((a,b)=>a[0]-b[0]);SC.on=C;SC.id=id;SC.t=SC.i=0;SC.run=(SC.run|0)+1;SC.shown=true;SC.then=then;leaveAir();S.lv=null;lvBar();S.mode='scene';intro.hidden=home.hidden=true;$('pops').textContent='';coachClear();radioOff();
  document.body.classList.add('end');document.body.classList.toggle('wide',!!C.film);POST.on=!!C.film;POST.hold=0;POST.amt=1;eBlack.style.opacity=1;eSkip.hidden=false;cap('');filmReset();if(p1On){pilot1Show(false);p1On=true;}C.start();bMat.uniforms.power.value=SC.pow;
}
function sceneFrame(raw){
  const C=SC.on;let dt=Math.min(.25,raw/1000);
  /* the music is the clock: after a slow moment the pictures catch up with it */
  if(MUS.cur&&MUS.name===C.music&&A.ctx.state==='running'){const d=MUS.pos-SC.t;if(d>.07)dt+=Math.min(d,.3);else if(d<-.07)dt*=.92;}
  const t=SC.t+=dt;
  while(SC.i<C.at.length&&C.at[SC.i][0]<=t)C.at[SC.i++][1]();
  if(POST.hold>0)POST.hold=Math.max(0,POST.hold-dt/POST.hd);
  C.cam(t,dt);camera.up.set(0,1,0);camera.lookAt(look);camera.updateProjectionMatrix();
  const pw=bMat.uniforms.power;pw.value+=(SC.pow-pw.value)*Math.min(1,dt*9);
  let b=0;for(const [c,w,h] of C.cuts)b=Math.max(b,1-Math.max(0,Math.abs(t-c)-(h||.06))/w);eBlack.style.opacity=b.toFixed(3);
  if(t>=C.len)sceneStop();
}
/* the board: what it says after the race */
const eScore=()=>eWrite(0,'#0c0706',[['HUMANS 1',182,210,'#ffb648'],['ROBOTS 0',366,190,'#a8281a']]);
function sceneStop(){
  if(S.mode!=='scene')return;const f=SC.then;
  postEnd();noirShow();filmReset();U.flash.value=0;vStop();crowd(false);cap('');fleetsOff();flare(0,0,0,1,0);beamsOn(0,0);bigSign(false);bMat.uniforms.power.value=1;fwQueue=0;fLife.fill(0);radioEl.style.opacity=0;RADIO.cur=null;plane.visible=false;eSkip.hidden=true;document.body.classList.remove('end','wide');eBlack.style.opacity=0;
  if(!LV.seen.includes(SC.id)){LV.seen.push(SC.id);lvSave();}
  if(p1On)pilot1Show(true);if(SC.on.done)SC.on.done();const m=SC.on.music;later(4,()=>{if(MUS.name!==m)delete MUS.buf[m];});SC.on=null;S.mode='intro';if(TILT.on)TILT.needCal=true;f();
}
window.addEventListener('keydown',e=>{if(S.mode==='scene'&&(e.code==='Escape'||e.code==='Enter'||e.code==='Space')&&SC.t>.6){e.preventDefault();sceneStop();}});

/* ---------- loop ---------- */
const reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const NOTE=[0,2,4,7,9,12,14,16,19,21,24,26,28];
const MOTIF=[0,-5,0,3,0,3,0,3,7,3,7,3,7,10,-2,3,-2,3,7],MOTIF2=[0,-5,0,4,0,4,0,4,7,4,7,4,7,12,2,-1,2,2,7],motifNow=()=>/^(sun|race10)/.test(MUS.name)?MOTIF2:MOTIF;   // perfect gates in a row play the Ride of the Valkyries
const HP=Math.PI/2;
/* ?fps=N overrides the cap (0 = none); touch screens default to 60 */
const FCAP=QS.has('fps')?(Number(QS.get('fps'))||0):(COARSE?60:0);let due=0;
let qCeil=PRMAX,qLast=0;
function setPR(v,now){PR=v;renderer.setPixelRatio(PR);resize();qLast=now;dbgTag('resolution');if(DBG)DBG.rc++;}
let last=performance.now(),hudTick=0,vigNow=0,ts=1,GT=0,ema=16,qTick=0,focusing=false,chipStr='',markTxt='',otBeat=0;
/* the chase camera: it follows the jet with a motion of its own, so a key press or a release never jolts the view. Its
   direction, tilt and distance each ease in and out (critically damped springs, on real time, so slow motion stays
   smooth too). It looks a little ahead into a turn, so a steady turn shows as much of the next street as it would on a
   camera fixed to the jet; and it leans only a part of the jet's bank, so the horizon stays readable. */
const CAM={y:0,yv:0,p:0,pv:0,r:0,rv:0,d:30,dv:0,h:0,at:new V3()},camE=new THREE.Euler(0,0,0,'YXZ'),camQ=new THREE.Quaternion();
const CAMW={turn:5.5,lead:.2,pitch:5.5,tilt:4.4,lean:.24,dist:5};
function camSnap(){CAM.y=CAM.h=S.heading;CAM.p=S.pitch;CAM.r=S.roll*CAMW.lean;CAM.d=30;CAM.yv=CAM.pv=CAM.rv=CAM.dv=0;CAM.at.copy(pos);camPlace();}
function camEase(k,to,w,dt){const v=k+'v',e=Math.exp(-w*dt),d=CAM[k]-to,t=(CAM[v]+w*d)*dt;CAM[v]=(CAM[v]-w*t)*e;CAM[k]=to+(d+t)*e;}
function camPlace(){
  camQ.setFromEuler(camE.set(CAM.p,CAM.y,-CAM.r));up.set(0,1,0).applyQuaternion(camQ);look.set(0,0,-1).applyQuaternion(camQ);
  camera.position.copy(pos).addScaledVector(look,-CAM.d).addScaledVector(up,4.5);camera.position.y+=4.5;
  camera.up.copy(up);look.multiplyScalar(26).add(pos);
}
function chaseCam(rdt,boosting,close,gust){
  const dt=Math.max(rdt,1e-4),turn=wrapA(S.heading-CAM.h)/dt,v=tmp.copy(pos).sub(CAM.at).dot(fwd)/dt;CAM.h=S.heading;CAM.at.copy(pos);
  camEase('y',CAM.y+wrapA(S.heading+Math.max(-.6,Math.min(.6,turn*CAMW.lead))-CAM.y),CAMW.turn,dt);
  camEase('p',S.pitch,CAMW.pitch,dt);camEase('r',S.roll*CAMW.lean,CAMW.tilt,dt);
  camEase('d',Math.max(20,Math.min(75,(boosting?25:30)+v/6.5)),CAMW.dist,dt);   // farther back at speed, closer in slow motion
  camPlace();
  const sh=reduce?0:((boosting?.3:0)+close*close*.55+gust+(S.feverOn?.12:0))*ts;
  camera.position.x+=(Math.random()-.5)*sh;camera.position.y+=(Math.random()-.5)*sh;camera.position.z+=(Math.random()-.5)*sh;
  camera.lookAt(look);
  camera.fov+=(fovFor(64)+(S.speed-120)*.16-(focusing?7:0)+(S.ev==='over'?6:0)+S.punch*7-camera.fov)*(1-Math.exp(-rdt*5));camera.updateProjectionMatrix();
}
function frame(now){
  if(FILM&&!FILM.stepping)return;   // in film mode the factory steps time itself
  if(!FILM)requestAnimationFrame(frame);
  if(DBG)DBG.ticks.push(now);
  /* on 90 and 120 Hz phone screens, hold 60 fps: steadier pacing and less heat over a long run */
  if(FCAP){if(now<due-1)return;due=Math.max(due+1000/FCAP,now+500/FCAP);}
  const raw=now-last;last=now;
  const rdt=Math.min(.05,raw/1000);const T=now/1000;
  /* adaptive resolution keeps the frame rate up on slower GPUs */
  /* adaptive resolution, judged against the frame-rate target: drop fast when frames run long, climb back slowly
     after 4 s of steady frames, and never straight back to a level that just failed */
  if(raw<200){ema+=(raw-ema)*.05;if(++qTick>90&&!window.__noAdapt){qTick=0;
    const tgt=FCAP?1000/FCAP:0,lo=FCAP?tgt*1.32:25,hi=FCAP?tgt*1.06:13;
    if(ema>lo&&PR>.7){qCeil=Math.max(.7,PR-.05);setPR(Math.max(.7,PR-.15),now);}
    else if(ema<hi&&now-qLast>4000){if(now-qLast>30000)qCeil=Math.min(PRMAX,qCeil+.05);if(PR<Math.min(PRMAX,qCeil))setPR(Math.min(PRMAX,qCeil,PR+.05),now);}}}
  const flying=S.mode==='fly',frozen=S.paused||S.draft;
  const wantF=flying&&!frozen&&(keys.KeyF||touchFocus);
  if(S.focus<=0)S.focusLock=true;else if(S.focus>.2)S.focusLock=false;
  const fNow=!!wantF&&!S.focusLock;
  if(fNow&&!focusing){tone(300,.5,.25,'sine',70);pop('Focus','foc');}
  focusing=fNow;
  /* time itself bends: focus, the guardian, razor shaves, a fresh rewind and the last gasp all slow it */
  let tsT=1;
  if(flying){if(FILM&&FILM.reel)tsT=FILM.slow;   // a stunt reel keeps its own time: slow motion only in its replays
    else{if(focusing)tsT=.3;if(S.reflexT>0)tsT=Math.min(tsT,.33);if(S.razorT>0)tsT=Math.min(tsT,.42);if(S.slowT>0)tsT=Math.min(tsT,1-.62*S.slowT);if(S.ot>0)tsT=Math.min(tsT,.7);if(S.p2&&S.p2.slow)tsT=Math.min(tsT,LAST.slow);if(MO.slow)tsT=Math.min(tsT,.5);}}
  ts+=(tsT-ts)*(1-Math.exp(-rdt*(tsT<ts?16:5)));
  const dt=frozen?0:rdt*ts;GT+=dt;
  if(!frozen){S.reflexT=Math.max(0,S.reflexT-rdt);S.razorT=Math.max(0,S.razorT-rdt);S.slowT=Math.max(0,S.slowT-rdt/1.4);S.punch*=Math.exp(-rdt*5);}
  envStep(rdt);
  let close=0,boosting=false,trailAmt=0;
  if(S.p2&&!frozen&&S.mode!=='scene')p2Frame(rdt,dt);
  if(PT.n&&!frozen&&['fly','crash','rewind'].includes(S.mode))patrolFrame(S.mode==='fly'?dt:rdt);
  if(S.lv&&!frozen&&['fly','crash','rewind'].includes(S.mode)){nightFrame(dt,rdt);stormFrame(dt,rdt);mornFrame(dt,rdt);}
  if(S.mode==='replay'){
    clipFrame(rdt);
  }else if(S.mode==='intro'||S.mode==='over'){
    const a=reduce?.9:T*.04+.9;
    camera.position.set(-300+Math.sin(a)*2300,620,-700+Math.cos(a)*2300);camera.up.set(0,1,0);camera.lookAt(-300,200,-700);
    {const f0=fovFor(62);if(Math.abs(camera.fov-f0)>.01){camera.fov=f0;camera.updateProjectionMatrix();}}
  }else if(S.mode==='scene'){
    sceneFrame(raw);
  }else if(S.mode==='rewind'){
    rewindFrame(rdt);trailAmt=.25;
  }else if(flying&&frozen){
    /* hold the frame */
  }else if(flying){
    S.flown+=dt;S.ft+=dt;if(!S.introFly&&!S.free)coachCheck();
    S.inv=Math.max(0,S.inv-dt);plane.visible=!(FILM&&FILM.hide)&&(S.inv<=1||!!FILM||Math.floor(GT*12)%2===0);/* blinks while protected; never in a film, which is protected throughout */S.bMag=Math.max(0,S.bMag-dt);S.bX2=Math.max(0,S.bX2-dt);
    let ix=(keys.KeyD||keys.ArrowRight?1:0)-(keys.KeyA||keys.ArrowLeft?1:0)+stick.x;
    // stick-style pitch: S / down arrow / drag down pulls the nose up
    let iy=(keys.KeyS||keys.ArrowDown?1:0)-(keys.KeyW||keys.ArrowUp?1:0)+stick.y;
    if(TILT.on&&TILT.have){
      let r=wrapA(TILT.roll-TILT.roll0);r=Math.sign(r)*Math.max(0,Math.abs(r)-.045)/(.42-.045);r=Math.max(-1,Math.min(1,r))*Math.min(1,TILT.flat/.3);
      let p=TILT.pit0-TILT.pit;p=Math.sign(p)*Math.max(0,Math.abs(p)-.04)/(.32-.04);p=Math.max(-1,Math.min(1,p));
      const k=1-Math.exp(-rdt*12);TILT.sx+=(r-TILT.sx)*k;TILT.sy+=(p-TILT.sy)*k;ix+=TILT.sx;iy+=TILT.sy;
    }
    ix=Math.max(-1,Math.min(1,ix));iy=Math.max(-1,Math.min(1,iy));if(S.invert)iy=-iy;
    const keyed=!!(keys.KeyA||keys.KeyD||keys.KeyW||keys.KeyS||keys.ArrowLeft||keys.ArrowRight||keys.ArrowUp||keys.ArrowDown);
    let autoB=0;const brake=!!(keys.Space||touchBrake),want=(keys.ShiftLeft||keys.ShiftRight||touchBoost)&&!brake&&S.ot<=0;
    if(S.boost<=0)S.lock=true;else if(S.boost>.15)S.lock=false;
    boosting=S.bst=!!want&&!S.lock;
    S.boost=Math.max(0,Math.min(1,S.boost+(boosting?-.26/(1+.35*lv('burner')):.04*(1+.5*lv('burner')))*dt));
    S.focus=Math.max(0,Math.min(1,S.focus+(focusing?-.3*rdt:.012*(1+.5*lv('reflex'))*rdt)));
    /* the guardian: it rides along with flight help, and comes with the Reflex upgrade without it. It slows time; it steers
       only with help on, never while a steering key is down and never against a clear tilt or drag */
    if(S.inv<=0&&(HELP||lv('reflex'))&&S.focus>.03){
      const th=predict();
      if(th){if(S.reflexT<=0)tone(160,.4,.12,'sine',60);S.reflexT=.22;S.focus=Math.max(0,S.focus-rdt*.55*(1-.3*lv('reflex')));
        if(HELP&&!keyed){const k=Math.min(1,(1-th.tq/.6)*1.6+.25);autoB=Math.max(autoB,k*.8);ix=guard(ix,th.ax,k);iy=guard(iy,th.ay,k);}}
    }
    /* flight help: the stick (or the keys) asks for a turn and a climb angle;
       let go and the plane levels out, lines up with the street and leans towards the gate */
    let rollCmd=ix*1.3;const G=ringM[0].position;
    if(HELP){
      const neutral=Math.max(0,1-Math.abs(ix)/.25),card=Math.round(S.heading/HP)*HP,ce=wrapA(card-S.heading);
      let hT=null,gw=0,gd=1e9;
      if(ringM[0].visible){const gdx=G.x-pos.x,gdz=G.z-pos.z,gh=Math.atan2(-gdx,-gdz),ge=wrapA(gh-S.heading);gd=Math.hypot(gdx,gdz);
        if(gd<340&&Math.abs(ge)<.55&&clearLine(G)){gw=Math.pow(1-gd/340,.5);hT=gh;}}
      if(hT===null&&Math.abs(ce)<.75)hT=card;
      if(hT!==null)rollCmd+=Math.max(-.9,Math.min(.9,-wrapA(hT-S.heading)*2.4))*neutral;
      const pg=gw>0?Math.max(-.55,Math.min(.55,Math.atan2(G.y-pos.y,Math.max(25,gd))*1.4)):0;
      const pt=iy*.9+(1-Math.abs(iy))*pg*gw;
      S.pitch+=(pt-S.pitch)*(1-Math.exp(-dt*3.2));
      /* street sense: flying straight down an avenue, drift gently to its middle */
      if(neutral>.6&&gw<.25&&Math.abs(ce)<.1&&S.lastNear<55&&pos.y<320&&!onGapLeg()&&!MO.near){
        if(Math.abs(Math.cos(card))>.5){const o=pos.x-Math.round(pos.x/CELL)*CELL;if(Math.abs(o)<45)pos.x-=o*Math.min(1,dt*.8);}
        else{const o=pos.z-Math.round(pos.z/CELL)*CELL;if(Math.abs(o)<45)pos.z-=o*Math.min(1,dt*.8);}}
    }else{
      S.pitch+=iy*1.05*dt;if(Math.abs(iy)<.06)S.pitch*=(1-dt*.35);
    }
    /* a hard turn brakes by itself, so street corners are makeable without a third thumb. A key is always pressed fully, so
       on a keyboard, and in a formation, it takes a steep bank with the marker well off the nose: correcting the line never costs speed */
    if(HELP&&!boosting){const c=v=>Math.max(0,Math.min(1,v)),off=()=>S.free?1:c((Math.abs(wrapA(Math.atan2(pos.x-GD.p.x,pos.z-GD.p.z)-S.heading))-.45)/.4);
      autoB=Math.max(autoB,ASSIST?c((Math.abs(ix)-.55)/.35)*(MO.form?off():1):c((Math.abs(S.roll)/1.3-.55)/.35)*off());}
    rollCmd=Math.max(-1.35,Math.min(1.35,rollCmd));
    S.pitch=Math.max(-1.25,Math.min(1.25,S.pitch));
    if(pos.y>1200&&S.pitch>0)S.pitch*=(1-dt*3);
    S.roll+=(rollCmd-S.roll)*(1-Math.exp(-dt*4.2));
    /* the airbrake trades speed for a much tighter turn */
    const bk=brake?1:autoB;S.heading-=Math.sin(S.roll)*dt*((HELP?1.25:1.1)+.6*bk);
    let base=baseSpeed()*(S.ev==='over'?1.3:1)+(S.feverOn?22:0);if(S.ot>0)base*=.78;
    const bT=Math.min(78,base*.62),target=boosting?base+115:base+(bT-base)*bk;
    S.speed+=(target-S.speed)*(1-Math.exp(-dt*(boosting?2.4:bk>.05?2.2:1.4)));
    let gust=0;S.wx=S.wz=0;
    if(RAIN>.5){const w=S.story&&S.sector===0?STORYWIND:1,gx=w*(Math.sin(GT*.37)*8+Math.sin(GT*1.3+1)*5),gz=w*(Math.cos(GT*.29+2)*7+Math.sin(GT*1.7)*4),gk=STM.wk*(S.lv&&S.lv.wind?S.lv.wind[1]:0);
      pos.x+=S.wx=(gx+STM.x*gk)*dt;pos.z+=S.wz=(gz+STM.z*gk)*dt;S.roll+=STM.wd*STM.wk*.55*dt;S.roll+=w*Math.sin(GT*2.3)*.3*dt;S.pitch+=w*Math.sin(GT*1.9+.7)*.12*dt;gust=.14+.34*STM.wk;}
    if(S.introFly){/* the opening dive flies itself: off the skyline, level 140 m out, dead centre through the first gate */
      const IF=S.introFly,G=ringM[0].position;IF.t+=dt;
      const ax=G.x-gN.x*140,az=G.z-gN.z*140,past=(pos.x-ax)*gN.x+(pos.z-az)*gN.z>0;
      const tgt=past?Math.atan2(G.y-pos.y,Math.max(30,Math.hypot(G.x-pos.x,G.z-pos.z))):Math.atan2(G.y-pos.y,Math.max(40,Math.hypot(ax-pos.x,az-pos.z)));
      S.pitch+=(Math.max(-.75,Math.min(.3,tgt))-S.pitch)*(1-Math.exp(-dt*3.5));S.roll*=Math.exp(-dt*6);S.heading=IF.h;S.speed+=(150-S.speed)*(1-Math.exp(-dt*2));
      if(IF.t>9)introEnd();}
    if(S.free)freeFrame(dt);
    if(FILM&&STUNT.cur)stuntFly(dt);   // a stunt reel flies the jet along its rail
    plane.rotation.set(S.pitch,S.heading,-bankSeen(),'YXZ');
    fwd.set(0,0,-1).applyQuaternion(plane.quaternion);
    if(!(FILM&&STUNT.cur))pos.addScaledVector(fwd,S.speed*dt);plane.position.copy(pos);
    if(!S.free)S.rAcc+=dt;if(S.rAcc>=.1){S.rAcc-=.1;recPush();}
    S.hAcc+=dt;if(S.hAcc>=1/15){S.hAcc=0;H.push({t:S.ft,x:pos.x,y:pos.y,z:pos.z,h:S.heading,p:S.pitch,r:S.roll,v:S.speed});if(H.length>160)H.shift();}
    S.burnOn=boosting;const bs=boosting?1.3:.8;burn.visible=S.ot<=0;burn.scale.set(bs,bs,boosting?3.5+Math.random()*1.5:1);
    const near=nearDist(),fx=fxNow();S.lastNear=near;
    if(S.won)S.inv=.9;
    if(S.ghost){if(S.inv>.2){}else if(near<9)S.inv=.2;else S.ghost=false;}   // ghost mode never ends inside a wall
    if(near<4.3&&S.inv<=0){stuntReset();crash();}
    else{
      if(S.rules>=2&&!S.introFly&&!(FILM&&FILM.reel))stuntFrame(dt,near);
      close=Math.max(0,1-near/30);
      const skimK=(1+.6*lv('razor'))*(S.ev==='low'?3:1);
      if(close>0){S.score+=dt*90*S.mult*fx*close*(S.speed/120)*skimK;S.boost=Math.min(1,S.boost+dt*.22*close);if(close>.1)missionAdd('skim',dt);
        if(lv('slip')&&close>.2&&S.ot<=0)S.time=Math.min(TCAP,S.time+dt*.4*lv('slip')*close);}
      if(pos.y<45)missionAdd('low',dt);
      if(S.speed*3.6>=(S.lv?800:700))missionAdd('fast',dt);
      /* close shaves come in three grades; a razor shave bends time while you are in it */
      const armR=13+2*lv('razor');
      if(near<armR){if(!S.armed){S.armed=true;S.armHeli=S.armBot=false;}if(near<S.minNear){S.minNear=near;S.minT=S.ft;}if(nearHeli)S.armHeli=true;if(nearBot)S.armBot=true;
        if(near<6&&!S.razorFired){S.razorFired=true;S.razorT=.45;S.punch=Math.max(S.punch,.8);buzz(25);tone(95,.45,.25,'sine',45);}}
      else if(S.armed&&near>armR+11){S.armed=false;const m=S.minNear,tier=m<6?2:m<9?1:0;
        const pts=Math.round((300-m*15)*S.mult*fx*[1,1.6,2.6][tier]*(1+.6*lv('razor'))*(S.ev==='rotor'&&S.armHeli?2:1)/10)*10;
        S.score+=pts;S.focus=Math.min(1,S.focus+.3);S.fever=Math.min(1,S.fever+.15*feverK());bump();S.shaves++;if(S.shaves%4===2)react('close');missionAdd('shave',1);if(S.armHeli)missionAdd('heli',1);if(S.armBot){missionAdd('bot',1);if(S.lv)react('bot');}
        moment(['close','tight','razor'][tier],S.minT||S.ft,[20,45+S.speed*.1,100+(6-m)*25+S.speed*.2][tier],['Close shave','Tight shave','Razor shave'][tier],m.toFixed(1)+' m from the glass \u00b7 '+Math.round(S.speed*3.6)+' km/h');
        if(tier===2){S.razors++;if(m<S.bestRazor){S.bestRazor=m;S.bestRazorV=S.speed;}}
        buzz(tier?20:10);const sec=S.lv?[.5,1,2][tier]*(1+.5*lv('razor')):0;S.time+=sec;pop(['Close shave','Tight shave','Razor '+m.toFixed(1)+' m'][tier]+(sec?' · +'+sec+' s':' +'+fmt(pts)),tier===2?'shave big':'shave');tone(180+tier*60,.25,.3,'sawtooth',520+tier*200);
        S.minNear=99;S.razorFired=false;}
      S.combo-=dt/8*(1-close*.8)/(1+.35*lv('keeper'));if(S.combo<=0){S.combo=0;S.mult=1;}
      /* sparks, pulled in by a magnet if you have one */
      const magR=Math.max(lv('magnet')?14+14*lv('magnet'):0,S.bMag>0?48:0);
      const rad=(S.feverOn?26:14)+(ASSIST?6:0),r2=rad*rad,m2=magR*magR;let got=0,moved=false;
      for(let i=0;i<spN;i++){if(!spOn[i])continue;const dx=spPos[i*3]-pos.x,dy=spPos[i*3+1]-pos.y,dz=spPos[i*3+2]-pos.z,d2=dx*dx+dy*dy+dz*dz;
        if(d2<r2){spOn[i]=0;spPos[i*3+1]=-9999;got++;}
        else if(d2<m2){const k=Math.min(1,dt*7);spPos[i*3]-=dx*k;spPos[i*3+1]-=dy*k;spPos[i*3+2]-=dz*k;moved=true;}}
      if(got||moved)spGeo.attributes.position.needsUpdate=true;
      if(got){S.chain+=got;S.chainT=2.6;S.maxChain=Math.max(S.maxChain,S.chain);
        S.score+=got*40*S.mult*fx;S.fever=Math.min(1,S.fever+got*.028*feverK());S.combo=Math.min(1,S.combo+.12);if(!S.lv)S.time=Math.min(TCAP,S.time+got*.06);
        tone(587.33*Math.pow(2,NOTE[Math.min(12,Math.floor(S.chain/3))]/12),.12,.16,'triangle');missionAdd('chain',S.chain,true);if(S.lv)jobAdd('spark',got);
        if(S.chain%10===0){bump();if(!S.lv)pop('Chain '+S.chain,'ring');else if(lv('string')&&!S.p2&&S.chain%20===0){S.time+=.5*lv('string');pop('20 sparks · +'+.5*lv('string')+' s','ring');}}}
      if(S.chainT>0){S.chainT-=dt;if(S.chainT<=0){S.chain=0;missionAdd('chain',0,true);}}
      /* orbs */
      for(const o of orbs){if(!o.visible)continue;o.rotation.y+=dt*2;const d=o.position.distanceTo(pos);
        if(magR&&d<magR+10)o.position.lerp(pos,Math.min(1,dt*5));
        if(d<(S.feverOn?28:17)+(ASSIST?5:0)){o.visible=false;const ty=o.userData.type;
          if(ty==='time')S.time=Math.min(TCAP,S.time+3);else if(ty==='boost'){S.boost=1;S.lock=false;}else if(ty==='focus'){S.focus=1;S.focusLock=false;}else feverStart();
          S.score+=250*S.mult*fx;buzz(15);pop(ORB[ty][3],ty==='gold'?'gold':'ring');tone(784,.12,.25,'sine');tone(1175,.25,.25,'sine',0,.08);missionAdd('orb',1);}}
      /* loot caches */
      for(const c of caches){if(!c.visible)continue;c.rotation.y+=dt*1.6;c.rotation.x+=dt*.9;const d=c.position.distanceTo(pos);
        if(magR&&d<magR+10)c.position.lerp(pos,Math.min(1,dt*5));
        if(d<16+(ASSIST?5:0)){c.visible=false;rollCache(S.ev==='storm'?1:0,0);if(S.lv)jobAdd('cube',1);S.score+=300*S.mult*fx;buzz(15);tone(500,.1,.2,'square');tone(750,.15,.2,'square',0,.07);pop('Loot cache','ring');}}
      /* gold ring */
      if(goldR.visible){goldR.scale.setScalar(.55*(1+.06*Math.sin(T*7)));if(goldR.position.distanceTo(pos)<15+(ASSIST?4:0))goldHit();}
      /* fever */
      if(!S.feverOn){S.fever=Math.max(0,S.fever-dt*.018);if(S.fever>=1)feverStart();}
      else{S.feverT-=dt;S.fever=Math.max(0,S.feverT/S.feverDur);if(S.feverT<=0){S.feverOn=false;S.fever=0;}}
      /* missions */
      if(!S.mission&&!S.free&&!S.lv){S.missionWait-=dt;if(S.missionWait<=0)newMission();}
      /* the pacer */
      if(S.duel){const D=S.duel;
        if(!D.done){D.s+=D.v*dt;if(D.s>=routeLen){D.done=true;D.doneT=S.ft;pacer.visible=false;}
          else{routeAt(D.s);pacer.position.copy(rp);pacer.position.y+=wayY(D.s);
            /* it flies next to you, not inside you */
            if(S.lv){const o=D.side*Math.min(1,(routeLen-D.s)/90);pacer.position.x-=rt.z*o;pacer.position.z+=rt.x*o;}
            const e=wrapA(Math.atan2(-rt.x,-rt.z)-D.h);D.h+=e*Math.min(1,dt*5);D.b+=(Math.max(-1,Math.min(1,-e*3))-D.b)*Math.min(1,dt*6);pacer.rotation.set(0,D.h,-D.b,'YXZ');
            pacerTag.visible=!!S.lv;const z=Math.max(.3,Math.min(1.1,pacer.position.distanceTo(camera.position)/85));pacerTag.scale.set(26*z,6.5*z,1);pacerTag.position.y=4+4*z;}}}
      if(S.rival){const RV=S.rival,R=RV.rec,T=R.t,n=T.length;let i=RV.i;
        while(i<n-2&&T[i+1]<=S.ft)i++;while(i>0&&T[i]>S.ft)i--;RV.i=i;
        if(S.ft>T[n-1]){if(rival.visible){rival.visible=false;if(!RV.over){RV.over=true;pop(RV.nick+'’s run ends here','ring');}}}
        else{const f=Math.max(0,Math.min(1,(S.ft-T[i])/((T[i+1]-T[i])||1))),L=k=>R[k][i]+(R[k][i+1]-R[k][i])*f;
          rival.position.set(L('x'),L('y'),L('z'));rival.rotation.set(L('p'),L('h'),-L('r'),'YXZ');rival.visible=true;}}
      /* the gate: graded by how close to the centre you cross its plane */
      gateFrame();const r0=ringM[0],gk=gateK(),gr=(S.lv&&S.lv.r||1)*gk;r0.scale.setScalar(gr*(1+.05*Math.sin(T*6)));ringM[1].scale.setScalar(gr/gk);ghost.scale.copy(r0.scale);
      if(r0.visible){
        rel.copy(pos).sub(G);const sd=rel.dot(gN),dist=rel.length();
        const catchR=24*gr*(1+.2*lv('wide'))*(ASSIST?1.15:1),perfR=perfRadius()*(.55+.45*gk);let grade=-1;
        /* graded only where you actually cross the gate's plane, from either side (a wrong-side pass never counts as a miss) */
        const fwdX=S.gSd<0&&sd>=0,backX=S.gSd>0&&sd<=0;
        if(fwdX||backX){const lat=Math.sqrt(Math.max(0,dist*dist-sd*sd));grade=lat<=perfR?3:lat<=catchR?2:lat<=catchR+(S.lvN>10?11:22)?1:(fwdX&&lat<=95)?0:-1;}
        if(fwdX&&grade<1&&S.p2&&S.p2.cut)grade=1;   // the last race: once you are through the gap, the finish is as wide as the street
        S.gSd=sd;
        {const vd=fwd.x*gN.x+fwd.y*gN.y+fwd.z*gN.z;let lined=false;
          if(sd<0&&vd>.2&&-sd<420){const k=-sd/vd,lx=pos.x+fwd.x*k-G.x,ly=pos.y+fwd.y*k-G.y,lz=pos.z+fwd.z*k-G.z;lined=lx*lx+ly*ly+lz*lz<perfR*perfR;}
          perfRing.scale.setScalar(perfR);const pm=perfRing.material,po=lined?.95:.32;pm.opacity+=(po-pm.opacity)*Math.min(1,rdt*10);pm.color.setHex(lined?0xfff3c4:0xffffff);}
        if(grade>=0)passGate(grade);
      }
      if(S.mode==='fly'&&!S.draft){
        if(S.ot>0){S.ot-=dt;otBeat-=rdt;if(otBeat<=0){otBeat=.72;tone(58,.16,.5,'sine',40);tone(52,.16,.4,'sine',36,.2);buzz(20);}
          if(S.ot<=0){S.ot=0;endRun('Out of time');}}
        else if(S.lv)lvTick(dt);
        else if(!S.introFly&&!S.free){S.time-=dt*(S.ev==='crunch'?1.6:1)*(1+.11*S.sector)*(1-.15*(S.rk||0));
          if(S.time<8){const b=Math.ceil(S.time);if(b<S.beep&&b>0)tone(880,.09,.2,'square');S.beep=b;}else S.beep=99;
          /* out of time is not quite the end: the engine dies and you get one glide to reach the gate */
          if(S.time<=0){S.time=0;S.ot=5;otBeat=0;banner('Last gasp','Engine out. Reach the gate to stay in the air.');tone(200,.8,.3,'sawtooth',60);buzz([60,40,60]);}}
      }
    }
    if(S.mode==='fly'||S.mode==='crash')chaseCam(rdt,boosting,close,gust);
    trailAmt=Math.min(1,.28+Math.abs(S.roll)*.3+(boosting?.35:0)+close*.45+Math.max(0,S.speed-140)/260);
    // helicopters bob and spin their rotors; in Rotor Alley they sway across the street
    for(const h of helis){if(!h.visible)continue;const u=h.userData;u.rot.rotation.y+=dt*30;const sw=u.sw?Math.sin(GT*.85+u.ph)*13:0;
      h.position.set(u.base.x+u.lat.x*sw,u.base.y+Math.sin(GT*.9+u.base.x)*2.5,u.base.z+u.lat.z*sw);u.lamp.material.opacity=.3+.7*(Math.sin(T*7)>.6?1:0);}
    spMat.size=6+1.5*Math.sin(T*8);
    // instruments
    if((hudTick++&3)===0&&S.mode==='fly'){
      const fx=fxNow(),mm=S.mult*fx;
      gSpd.textContent=Math.round(S.speed*3.6);gAlt.textContent=Math.round(pos.y);
      gMult.textContent='×'+(Number.isInteger(mm)?mm:mm.toFixed(1));gScore.textContent=fmt(S.score);gTime.textContent=S.time.toFixed(1);
      if(S.lv)lvHud();
      else if(S.free){const n=S.stunts.b+S.stunts.g+S.stunts.s,w=n===1?'stunt':'stunts';gRings.textContent=n;gLvl.textContent=w;gGate.textContent=COARSE?' · '+n+' '+w:'';}
      else{gRings.textContent=S.gates;gGate.textContent=' · '+S.gates+(S.gates===1?' gate':' gates');gLvl.textContent=S.gates===1?'gate':'gates';}
      bBoost.style.transform='scaleX('+S.boost.toFixed(3)+')';bBoost.style.opacity=S.lock?.35:1;
      bFocus.style.transform='scaleX('+S.focus.toFixed(3)+')';bFocus.style.opacity=S.focusLock?.35:1;
      bFever.style.transform='scaleX('+S.fever.toFixed(3)+')';
      bCombo.style.transform='scaleX('+S.combo.toFixed(3)+')';
      bMission.style.transform='scaleX('+(S.mission?Math.min(1,S.mission.prog/S.mission.goal):1).toFixed(3)+')';
      if(COARSE){const k=S.mission&&S.mission.k;mNow.textContent=k==='low'?' · '+Math.round(pos.y)+' m':k==='fast'?' · '+Math.round(S.speed*3.6):'';}
      clock.classList.toggle('low',S.time<8);document.body.classList.toggle('fever',S.feverOn);
      let c=S.daily?'<span class="chip">Daily #'+S.daily+(S.dailyOfficial||FILM?'':' practice')+'</span>':'';
      if(S.rival)c+='<span class="chip ev">vs '+esc(S.rival.nick)+'</span>';
      if(S.p2&&!S.p2.over&&!S.lv){const m=Math.round(Math.abs(S.p2.gap)/10)*10;c+='<span class="chip p2">Pilot 2 · '+(S.p2.first?'through first':!m?'beside you':m+' m '+(S.p2.gap>=0?'ahead':'behind'))+'</span>';}
      if(S.ev&&!S.lv){const left=GPS-S.gates%GPS;c+='<span class="chip ev">'+EVENTS[S.ev].n+' · '+left+(left===1?' gate':' gates')+'</span>';}
      if(S.ot>0)c+='<span class="chip warn">Last gasp '+S.ot.toFixed(1)+' s</span>';
      if(S.shield)c+='<span class="chip sh">Shield</span>';
      if(S.bMag>0)c+='<span class="chip">Magnet '+Math.ceil(S.bMag)+' s</span>';
      if(S.bX2>0)c+='<span class="chip">Score ×2 '+Math.ceil(S.bX2)+' s</span>';
      if(S.streak>1)c+='<span class="chip pf">Perfect ×'+S.streak+'</span>';
      if(c!==chipStr){chipStr=c;chipsEl.innerHTML=c;}
      if((hudTick&7)===1)drawMap();
    }
    if(!S.free){   // the way to the gate
    guide(rdt);arrowsFrame(T);
    tmp.copy(GD.p).project(camera);let x=tmp.x,y=tmp.y;
    if(tmp.z>1){x=-x;y=-y;const s=1/Math.max(Math.abs(x),Math.abs(y),1e-3);x*=s;y*=s;}
    x=Math.max(-.9,Math.min(.9,x));y=Math.max(-.78,Math.min(.8,y));
    marker.style.left=((x*.5+.5)*window.innerWidth)+'px';marker.style.top=((-y*.5+.5)*window.innerHeight)+'px';
    marker.style.opacity=ringM[0].position.distanceTo(pos)<(DARK.bk<.5?420:130)||MO.look?0:1;
    /* before a corner the label says which way and how far; after it, how far to the gate */
    const md=GD.corner||GD.left,mt=(GD.corner?(GD.turn>0?'right in ':'left in '):'')+(md>=1000?(md/1000).toFixed(1)+' km':(GD.corner?Math.round(md/10)*10:Math.round(md))+' m');
    if(mt!==markTxt){markTxt=mt;mDist.textContent=mt;}}
  }
  /* streaks: air rushing past, or rain when the weather turns */
  {const fl=S.mode==='fly',sp=fl&&!frozen?S.speed:0,cn=RAIN>0?SN:170;
   rel.set(-fwd.x*sp,-fwd.y*sp,-fwd.z*sp);if(RAIN>0){rel.y-=62;rel.x+=9+STM.x*STM.wk*95;rel.z+=STM.z*STM.wk*95;}
   const rl=rel.length()||1,len=rl*(RAIN>0?S.lvN>30&&fl?.032:.018:.05),c0=fl?pos:camera.position,r=[rel.x,rel.y,rel.z],pp=[c0.x,c0.y,c0.z];
   if(fl||RAIN>0){
     for(let i=0;i<cn;i++)for(let a=0;a<3;a++){let o=sOff[i*3+a]+r[a]*dt;const h=SB[a];if(o>h)o-=2*h;else if(o<-h)o+=2*h;sOff[i*3+a]=o;
       const w=pp[a]+o;sBuf[i*6+a]=w;sBuf[i*6+3+a]=w-r[a]/rl*len;}
     sGeo.attributes.position.needsUpdate=true;sGeo.setDrawRange(0,cn*2);
     sMat.opacity=RAIN>0?(POST.on?.62:S.lvN>30&&fl?.44:.3)*RAIN:(fl?Math.max(.04,Math.min(.55,(S.speed-125)/170))+close*.15+(S.ev==='over'?.15:0):0);
   }else sMat.opacity=0;}
  /* lightning */
  if(RAIN>.5&&S.mode!=='intro'){boltNext-=rdt;if(boltNext<=0){strike();boltNext=4+Math.random()*7;}}
  if(U.flash.value>0||boltLife>0){flashT+=rdt;boltLife-=rdt;
    U.flash.value=(POST.on?SC.fk||(RAIN>.5?.4:.16):1)*Math.max(0,(flashT<.08?1:flashT<.14?.25:flashT<.22?.8:Math.max(0,.8-(flashT-.22)*2.2)));
    bolt.visible=boltLife>0&&(flashT<.08||flashT>.14);}
  explFrame(rdt);fwFrame(rdt);musicFrame();reelFrame(rdt);coachFrame(rdt);radioFrame(rdt);ringFxFrame(rdt);
  if(p1On&&S.mode!=='scene'){pilot1.visible=S.mode!=='replay';p1Head.rotation.y+=(Math.max(-1.1,Math.min(1.1,-S.roll*1.1))-p1Head.rotation.y)*Math.min(1,rdt*5);}
  if(plane.visible&&(S.mode==='fly'||S.mode==='rewind'))trailFrame(frozen?0:dt,trailAmt,T);
  const vt=S.mode==='fly'?(boosting?.85:close*.55):0;vigNow+=(vt-vigNow)*(1-Math.exp(-rdt*6));vig.style.opacity=vigNow.toFixed(3);
  tint.style.opacity=S.mode==='fly'?(1-ts).toFixed(3):'0';document.body.classList.toggle('focus',S.mode==='fly'&&(FILM&&FILM.reel?FILM.slow<1:(focusing||S.reflexT>0||S.razorT>0)));
  otEl.style.opacity=S.ot>0?(.55+.45*Math.sin(T*8.7)).toFixed(3):DARK.al>0?(DARK.al*(.75+.25*Math.sin(T*26))).toFixed(3):'0';
  audioFrame(S.mode==='fly'&&!frozen,boosting,close,ts);
  sky.position.copy(camera.position);
  bcMat.opacity=(.35+.65*Math.pow(.5+.5*Math.sin(T*3.2),4))*(.3+.7*Math.max(U.night.value,U.lamp.value));
  U.camPos.value.copy(camera.position);U.time.value=GT;
  U.camCell.value.set(Math.round((camera.position.x+HALF)/CELL),Math.round((camera.position.z+HALF)/CELL));
  if(FILM&&S.mode==='fly')filmCam(rdt);
  if(eGlass.visible&&!window.__noRender)eMirror();
  if(!window.__noRender){if(POST.on)postDraw();else renderer.render(scene,camera);}
  if(CLIP.on)clipDraw();
  if(DBG)dbgFrame(now,raw);
}
mirrorInit();envGo(ENVS[0],true);applyPaint();renderMenu();homeShow('start');
/* compile every shader before the first frame (behind the loading screen): an effect seen for the first time,
   like an explosion or fireworks, would otherwise stall the frame while its shader compiles */
{const hid=[];scene.traverse(o=>{if(!o.visible){hid.push(o);o.visible=true;}});try{renderer.compile(scene,camera);}catch(e){}hid.forEach(o=>{o.visible=false;});}
if(window.parent!==window)window.focus();   // inside a portal's page the keyboard should work without a click
document.documentElement.classList.remove('first');
initNet();
if(!QS.has('film'))later(.8,()=>{songsIn().then(()=>musicFetch('far')).then(()=>musicFetch(songFirst(LV.n+1))).then(()=>Promise.all(['win',...AIRS[songSet(LV.n+1)]].map(musicFetch)));});
/* ---------- film mode (?film): the content factory flies today's Daily Run on autopilot and films it ----------
   The factory steps time one video frame at a time, so the clip is smooth however slowly the machine renders.
   Three formats take turns by day: the route (today's Daily Run: a chase camera, a head-on shot through each gate, a
   title card and an end card), the pilot's view (the same route as a player sees it, score, pop-ups and all, with a
   stretch on the nose camera under afterburner) and the stunt reel (set pieces around the city; see below). */
const FILM=QS.has('film')?{t:0,stepping:false,day:0,shot:null,hold:0,camP:new V3(),look:0,style:'chase',camS:new V3(),camT:new V3(),camOn:false,side:1,at:0,music:0,cycle:false,fmt:'route',slow:1}:null;
/* each day's film has its own look (light and weather) and camera style, so a daily series does not repeat itself:
   five looks and three styles in step make 15 different days before a pair comes back. The format goes by the day's
   number (FILM_FORMATS[day mod 6]; tools/factory/captions.js follows the same rule for the captions). */
const FILM_STYLES=['chase','angle','drone'],FILM_FORMATS=['duel','take','stunts','route','pilot','crash'];
const PILOT_NOSE=[7,10.5];   // the pilot's view: seconds on the nose camera, under afterburner
function filmPlan(day){const d=Math.max(1,day|0)-1;return {look:d%ENVS.length,style:FILM_STYLES[d%FILM_STYLES.length],fmt:FILM_FORMATS[(d+1)%6]};}
function filmStart(day,plan){
  const de=document.documentElement;de.classList.add('film');de.classList.remove('first');
  FILM.day=day||dailyNum();const pl=Object.assign(filmPlan(FILM.day),plan||{});FILM.look=((pl.look|0)%ENVS.length+ENVS.length)%ENVS.length;
  FILM.cycle=pl.style==='cycle';FILM.style=FILM.cycle?'chase':FILM_STYLES.includes(pl.style)?pl.style:'chase';FILM.camOn=false;FILM.music=pl.music==null?4:+pl.music;FILM.at=0;
  FILM.t=performance.now();FILM.lane=0;const ghostRec=pl.fmt==='duel'?duelGhost(FILM.day):null;FILM.lane=ghostRec?DUEL_LANE[1]:0;
  startRun(Object.assign({daily:FILM.day,film:true},ghostRec?{rival:{rec:ghostRec,nick:'Ghost',score:0}}:{}));
  envGo(ENVS[FILM.look],true);S.inv=1e9;coachClear();FILM.shot=null;FILM.slow=1;FILM.gap=0;FILM.dmode='';FILM.said=false;FILM.result=0;
  FILM.fmt=pl.fmt==='stunts'||pl.fmt==='crash'||pl.fmt==='take'?(stuntPlan(FILM.day,pl.fmt)?pl.fmt:'route'):pl.fmt==='pilot'?'pilot':pl.fmt==='duel'&&ghostRec?'duel':'route';   // a day whose city offers too few stunts flies the route
  FILM.reel=FILM.fmt==='stunts'||FILM.fmt==='crash'||FILM.fmt==='take';$('filmRec').style.opacity=0;
  const stunts=FILM.reel,pilot=FILM.fmt==='pilot';$('filmTitle').classList.toggle('small',stunts);de.classList.toggle('pilot',pilot);
  const duel=FILM.fmt==='duel';
  $('filmDay').textContent=pl.title||(FILM.fmt==='crash'?'Crash and rewind':FILM.fmt==='take'?'One take':stunts?'Stunt reel':duel?'Ghost race':'Daily Run #'+FILM.day);
  $('filmSub').textContent=pl.sub||(stunts?'Canyon of Glass\n'+ENVS[FILM.look].name:duel?'Daily Run #'+FILM.day+' \u00b7 '+ENVS[FILM.look].name+'\nYour run against a ghost':ENVS[FILM.look].name+'\nOne route for everyone today');
  $('filmDuel').style.opacity=0;$('filmPlay').style.opacity=0;
  /* a vertical film is a Short: YouTube covers its bottom fifth and right edge, its links do not work, and viewers do not
     tap through, so a steady line says where the game is, and the closing card shows the address, short enough to type */
  const tall=innerHeight>innerWidth;de.classList.toggle('portrait',tall);
  /* a player who finished the story and asked to be named (tools/factory/pilots.js) */
  $('filmPilot').hidden=!pl.pilot;if(pl.pilot)$('filmPilot').textContent='Pilot '+pl.pilot.no+', '+pl.pilot.nick+', finished the story.';
  if(duel){$('tagT').textContent='A friend\u2019s run';$('tagS').textContent='Flown again, beside you, as a ghost';$('filmTag').style.opacity=0;}
  $('filmTitle').style.opacity=stunts||pilot?0:1;$('filmEnd').style.opacity=0;FILM.nose=false;FILM.hide=false;touchBoost=false;$('rw').hidden=true;
  if(stunts)stuntStart();
  FILM.chaseAt=FILM.pushAt=0;FILM.main=(pl.fmt==='main'||pl.fmt==='cut')&&mainPlan(FILM.day,pl.fmt);de.classList.toggle('main',!!FILM.main);
  if(FILM.main){FILM.fmt='main';FILM.reel=false;$('filmTitle').classList.remove('small');$('filmTitle').style.opacity=0;MAIN.i=-1;MAIN.card='';MAIN.endSet=false;mainBar();}
  if(pilot){$('tagT').textContent='Pilot\u2019s view';$('tagS').textContent='Daily Run #'+FILM.day+' \u00b7 '+ENVS[FILM.look].name;$('filmTag').style.opacity=0;}
}
/* the afterburner only on a clear straight: at full burn the jet turns too wide for a street corner */
function filmClearAhead(){if(Math.abs(stick.x)>.3)return false;for(let d=40;d<=420;d+=20)if(boxDist(pos.x+fwd.x*d,pos.y+fwd.y*d,pos.z+fwd.z*d)<16)return false;return true;}
/* the autopilot follows the route 150 m ahead, like a careful player; the touch flight assist does the rest */
function filmPilot(){
  const R=route;if(!R||R.length<2)return;let bs=0,bd=1e9,acc=0;const segs=[];
  for(let i=1;i<R.length;i++){const A=R[i-1],B=R[i],L=Math.hypot(B.x-A.x,B.z-A.z)||1;
    let f=((pos.x-A.x)*(B.x-A.x)+(pos.z-A.z)*(B.z-A.z))/(L*L);f=Math.max(0,Math.min(1,f));
    const d=Math.hypot(A.x+(B.x-A.x)*f-pos.x,A.z+(B.z-A.z)*f-pos.z);if(d<bd){bd=d;bs=acc+f*L;}segs.push([A,B,L,acc]);acc+=L;}
  const G=ringM[0].position,s=Math.min(acc,bs+150);let tx=G.x,tz=G.z;
  for(const [A,B,L,a0] of segs){if(s<=a0+L+1e-6){const f=(s-a0)/L;tx=A.x+(B.x-A.x)*f;tz=A.z+(B.z-A.z)*f;
    if(FILM.lane){tx-=(B.z-A.z)/L*FILM.lane;tz+=(B.x-A.x)/L*FILM.lane;}break;}}   // a ghost duel's two jets keep a lane each
  const u=Math.min(1,s/acc),ty=R[0].y+(G.y-R[0].y)*u*u*(3-2*u),e=wrapA(Math.atan2(-(tx-pos.x),-(tz-pos.z))-S.heading);
  stick.x=Math.max(-1,Math.min(1,-e*1.8));stick.y=Math.max(-1,Math.min(1,(ty-pos.y)/50));
}
function filmStep(ms,t,total){
  FILM_Q.ui+=ms/1000;for(const j of FILM_Q.jobs)if(!j.off&&j.at<=FILM_Q.ui){j.off=true;j.fn();}FILM_Q.jobs=FILM_Q.jobs.filter(j=>!j.off);
  FILM.at=t;S.time=Math.max(S.time,FILM.fmt==='pilot'?9:40);S.inv=1e9;   // the pilot's view lets the clock run, as a player sees it
  if(S.draft){const c=document.querySelector('#draft .card');if(c){$('draft').classList.add('ready');c.click();}}
  if(FILM.main)mainStep(t,total);
  else if(FILM.reel)stuntStep(t,total);
  else{if(S.mode==='fly'){filmPilot();if(FILM.fmt==='duel'){FILM.gap=duelGap();duelBoost();}}
    if(FILM.fmt==='duel')duelOverlay(t,total);
    if(FILM.fmt==='pilot'){FILM.nose=t>=PILOT_NOSE[0]&&t<PILOT_NOSE[1];touchBoost=FILM.nose&&S.boost>.08&&filmClearAhead();
      $('filmTag').style.opacity=t<.2?0:t<.5?(t-.2)/.3:t<3.2?1:Math.max(0,1-(t-3.2)/.4);}
    else $('filmTitle').style.opacity=t<3.2?1:Math.max(0,1-(t-3.2)/.5);}
  if(!FILM.main){$('filmEnd').style.opacity=t>total-2.6?Math.min(1,(t-(total-2.6))/.4):0;
    $('filmPlay').style.opacity=innerHeight>innerWidth?Math.max(0,Math.min(1,(t-3.4)/.4,(total-2.6-t)/.3)):0;}
  FILM.t+=ms;FILM.stepping=true;try{frame(FILM.t);}finally{FILM.stepping=false;}
  /* CSS animations and transitions (pop-ups, the banner) follow the film's clock too */
  for(const a of document.getAnimations()){if(a.__f===undefined){a.__f=FILM_Q.ui;a.pause();}a.currentTime=(FILM_Q.ui-a.__f)*1000;}
}
/* head-on through the gate: the camera waits beyond the ring and the plane comes at it */
const NOSE=new V3();
function filmCam(rdt){
  if(FILM.fmt==='pilot'){   // the player's own camera, but for a stretch on the nose, rolling with the jet
    if(!FILM.nose)return;camera.quaternion.copy(plane.quaternion);camera.position.copy(NOSE.set(0,1.95,-6).applyQuaternion(plane.quaternion).add(pos));
    camera.fov=fovFor(80);camera.updateProjectionMatrix();
    sky.position.copy(camera.position);U.camPos.value.copy(camera.position);
    U.camCell.value.set(Math.round((camera.position.x+HALF)/CELL),Math.round((camera.position.z+HALF)/CELL));return;}
  beam.visible=beamX.visible=ghost.visible=chev.visible=false;   // the guide-light pillar, see-through ring and corner arrows help players, not trailers
  if(FILM.reel){stuntCam(rdt);return;}
  const G=ringM[0].position,dx=pos.x-G.x,dy=pos.y-G.y,dz=pos.z-G.z,sd=dx*gN.x+dy*gN.y+dz*gN.z,lat=Math.sqrt(Math.max(0,dx*dx+dy*dy+dz*dz-sd*sd));
  if(!FILM.shot&&sd>-110&&sd<-30&&lat<30){const c=FILM.camP.copy(G).addScaledVector(gN,38);c.y+=5;
    if(boxDist(c.x,c.y,c.z)>5)FILM.shot={gate:S.gates,hold:0};}
  if(FILM.shot&&S.gates>FILM.shot.gate){FILM.shot.hold+=rdt;if(FILM.shot.hold>.8)FILM.shot=null;}
  if(FILM.shot){camera.position.copy(FILM.camP);camera.up.set(0,1,0);camera.lookAt(pos);camera.fov=fovFor(52);camera.updateProjectionMatrix();FILM.camOn=false;}
  else if(!(FILM.fmt==='duel'?duelCam(rdt):filmStyleCam(rdt)))return;
  sky.position.copy(camera.position);U.camPos.value.copy(camera.position);   // the city and sky follow the moved camera
  U.camCell.value.set(Math.round((camera.position.x+HALF)/CELL),Math.round((camera.position.z+HALF)/CELL));
}
/* between gate shots: a three-quarter chase (behind, to one side and a little higher), or a drone shot from high behind;
   the chase camera when neither has room in the street. It cuts (no easing) after a gate shot. */
function filmStyleCam(rdt){
  if(FILM.cycle){const st=FILM_STYLES[Math.floor(FILM.at/12)%FILM_STYLES.length];if(st!==FILM.style){FILM.style=st;FILM.camOn=false;}}   // a long film changes camera every 12 s
  if(FILM.style==='chase')return false;
  const h=S.heading,fx=-Math.sin(h),fz=-Math.cos(h),rx=Math.cos(h),rz=-Math.sin(h),c=FILM.camT;let ok=false;
  if(FILM.style==='drone'){for(const hy of [42,70,105]){c.set(pos.x-fx*60,pos.y+hy,pos.z-fz*60);if(boxDist(c.x,c.y,c.z)>8){ok=true;break;}}}
  else for(const sd of [FILM.side,-FILM.side]){for(const d of [11,6]){c.set(pos.x+rx*d*sd-fx*24,pos.y+6,pos.z+rz*d*sd-fz*24);if(boxDist(c.x,c.y,c.z)>4){ok=true;FILM.side=sd;break;}}if(ok)break;}
  if(!ok){FILM.camOn=false;return false;}
  /* ease the offset from the jet, not the position, so the camera keeps up at 400 km/h and only swings smoothly in turns */
  c.sub(pos);if(!FILM.camOn){FILM.camS.copy(c);FILM.camOn=true;}else FILM.camS.lerp(c,1-Math.exp(-rdt*(FILM.style==='drone'?2.5:4)));
  camera.position.copy(pos).add(FILM.camS);if(boxDist(camera.position.x,camera.position.y,camera.position.z)<2){FILM.camS.copy(c);camera.position.copy(pos).add(c);}
  camera.up.set(0,1,0);
  if(FILM.style==='drone')camera.lookAt(pos.x+fx*70,pos.y-10,pos.z+fz*70);else camera.lookAt(pos.x+fx*12,pos.y+1.5,pos.z+fz*12);
  camera.fov=fovFor(FILM.style==='drone'?58:56);camera.updateProjectionMatrix();return true;
}
/* ---------- the ghost duel ----------
   The jet first flies today's route once on its own, unseen, in a lane to one side, lighting the afterburner early;
   the game's flight recorder keeps that run as a ghost, as it does for a friend's run in a league race. Then the film
   flies the route again in the other lane against the ghost, saving the afterburner for the closing stretch. On screen:
   the gap in seconds, a camera that follows whoever leads, and the head-on gate shots of the route film. */
const DUEL_LANE=[9,-7];   // metres to the side of the route: the ghost, the jet
/* flying without pictures or sound, n frames: the ghost's run, or a chapter's run-up */
function filmSilent(n,each){
  const quiet=window.__noRender,ctx=A.ctx;window.__noRender=true;A.ctx=null;
  try{for(let i=0;i<n;i++){S.time=Math.max(S.time,40);S.inv=1e9;if(S.mode==='fly'&&each)each();
    FILM.t+=1000/30;FILM.stepping=true;try{frame(FILM.t);}finally{FILM.stepping=false;}}}
  finally{window.__noRender=quiet;A.ctx=ctx;touchBoost=false;}
  /* tidy up after the unseen flight: its pop-ups, banner, fireworks, debris and timers */
  $('pops').textContent='';$('banner').style.opacity=0;FILM_Q.jobs.length=0;fLife.fill(0);fwQueue=0;eLife=0;expl.visible=false;unlater(passGate.t);
}
function duelGhost(day,secs){
  startRun({daily:day,film:true});S.inv=1e9;FILM.lane=DUEL_LANE[0];FILM.ghosting=true;
  try{filmSilent(Math.round((6+(secs||18)+2)*30),()=>{filmPilot();duelBoost();});}finally{FILM.ghosting=false;}
  const rec={};for(const k of RK)rec[k]=REC[k].slice();
  return rec.t.length>40?rec:null;
}
/* a close race: the ghost burns early for a short lead; the jet burns when it is behind from the middle on, and in
   the last stretch to stay ahead; both only on a clear straight */
function duelBoost(){touchBoost=S.boost>.1&&filmClearAhead()&&(FILM.ghosting?S.ft>6&&S.ft<9:S.ft>(FILM.chaseAt||14)&&FILM.gap>.15||S.ft>(FILM.pushAt||19.5)&&FILM.gap>-.5);}
/* seconds the ghost is ahead (negative: the jet is ahead): when the ghost was where the jet is now */
function duelGap(){
  const R=S.rival&&S.rival.rec;if(!R)return 0;const T=R.t,n=T.length;let bi=-1,bd=1e18;
  for(let i=0;i<n;i++){if(Math.abs(T[i]-S.ft)>5)continue;const d=(R.x[i]-pos.x)**2+(R.z[i]-pos.z)**2;if(d<bd){bd=d;bi=i;}}
  if(bi<0)return 0;const dn=k=>k<0||k>=n?1e18:(R.x[k]-pos.x)**2+(R.z[k]-pos.z)**2,j=dn(bi+1)<dn(bi-1)?bi+1:bi-1;
  if(j<0||j>=n)return S.ft-T[bi];
  const a=Math.min(bi,j),b=Math.max(bi,j),ex=R.x[b]-R.x[a],ez=R.z[b]-R.z[a],f=Math.max(0,Math.min(1,((pos.x-R.x[a])*ex+(pos.z-R.z[a])*ez)/((ex*ex+ez*ez)||1)));
  return S.ft-(T[a]+(T[b]-T[a])*f);
}
function duelOverlay(t,total,main){   // main: the main video's chapter, which brings its own title and captions
  if(!main)$('filmTitle').style.opacity=t<3.2?1:Math.max(0,1-(t-3.2)/.5);
  const end=total-3.4,g=FILM.gap,el=$('filmDuel');
  if(t<end){const v=Math.abs(g)<.05?'Side by side':(g>0?'Ghost':'You')+' ahead \u00b7 '+Math.abs(g).toFixed(1)+' s';
    if(el.textContent!==v)el.textContent=v;el.className='filmcard '+(Math.abs(g)<.05?'even':g>0?'ghost':'you');
    el.style.opacity=t<3.4?0:Math.min(1,(t-3.4)/.25);
    if(!main)$('filmTag').style.opacity=t<3.6?0:t<6.6?Math.min(1,(t-3.6)/.25):Math.max(0,1-(t-6.6)/.3);FILM.result=g;}
  else{el.style.opacity=Math.max(0,1-(t-end)/.25);   // at the line: who leads, and by how much
    if(!FILM.said){FILM.said=true;const g0=FILM.result,w=Math.abs(g0).toFixed(1)+' s';
      $('tagT').textContent=Math.abs(g0)<.05?'A dead heat':g0<0?'You beat the ghost':'The ghost wins';$('tagS').textContent=Math.abs(g0)<.05?'Not a tenth between them':'by '+w+' \u00b7 race your friends\u2019 runs';}
    $('filmTag').style.opacity=Math.min(1,(t-end)/.25);}
}
/* the duel's camera: behind the jet with a long view ahead while the ghost leads, out in front looking back while the
   jet leads, and off to one side while they are level; the chase camera when the street has no room for it */
function duelCam(rdt){
  if(!rival.visible)return false;
  const g=FILM.gap,h=S.heading,fx=-Math.sin(h),fz=-Math.cos(h),rx=Math.cos(h),rz=-Math.sin(h),gp=rival.position,c=FILM.camT;
  let mode=g>.2?'behind':g<-.2?'front':'side';if(FILM.dmode&&Math.abs(g)<.3&&FILM.dmode!=='side'&&mode==='side')mode=FILM.dmode;   // a little hysteresis
  const mx=(pos.x+gp.x)/2,my=(pos.y+gp.y)/2,mz=(pos.z+gp.z)/2;let ok=false;
  if(mode==='side'){const sd=FILM.lane<0?-1:1;for(const d of [36,26,18]){c.set(mx+rx*sd*d-fx*6,my+4,mz+rz*sd*d-fz*6);if(boxDist(c.x,c.y,c.z)>5){ok=true;break;}}}
  else if(mode==='front'){for(const d of [34,24]){c.set(pos.x+fx*d,pos.y+5,pos.z+fz*d);if(boxDist(c.x,c.y,c.z)>5){ok=true;break;}}}
  else{const gd=Math.hypot(gp.x-pos.x,gp.z-pos.z),fv=Math.max(26,Math.min(46,2400/Math.max(40,gd)));   // a longer lens stands further back
    for(const d of [30*46/fv,30]){c.set(pos.x-fx*d,pos.y+5+d*.07,pos.z-fz*d);if(boxDist(c.x,c.y,c.z)>4){ok=true;break;}}}
  if(!ok)return false;
  if(mode!==FILM.dmode){FILM.dmode=mode;FILM.camOn=false;}
  c.sub(pos);if(!FILM.camOn){FILM.camS.copy(c);FILM.camOn=true;}else FILM.camS.lerp(c,1-Math.exp(-rdt*4));
  camera.position.copy(pos).add(FILM.camS);if(boxDist(camera.position.x,camera.position.y,camera.position.z)<2){FILM.camS.copy(c);camera.position.copy(pos).add(c);}
  camera.up.set(0,1,0);
  /* behind: a long lens on the ghost ahead, so both jets fill the frame */
  if(mode==='behind')camera.lookAt(pos.x+(gp.x-pos.x)*.65+fx*12,pos.y+(gp.y-pos.y)*.65,pos.z+(gp.z-pos.z)*.65+fz*12);else camera.lookAt(mx,my,mz);
  camera.fov=fovFor(mode==='behind'?Math.max(26,Math.min(46,2400/Math.max(40,Math.hypot(gp.x-pos.x,gp.z-pos.z)))):mode==='front'?54:46);camera.updateProjectionMatrix();return true;
}
/* ---------- the stunt reel ----------
   On even-numbered days the film leaves the Daily Run's route for set pieces around the city: under a skybridge, a few
   metres off the street, along a tower's glass on a knife edge, and through the gap between two towers. Each stunt
   flies a fixed line (a rail) built from the city's own buildings and checked against all of them, wingtips, fin and
   belly included, before it is used. Each is filmed the way a stunt crew would: from a camera placed where the jet will
   pass, then again in slow motion from another angle. The day picks which bridge, street, tower and gap. */
const STUNT={rails:{},list:[],segs:[],seg:-1,s:0,secs:20,cur:null,hero:false,camOn:false,off:new V3(),want:new V3(),cam:new V3(),aim:new V3(),day:0,tagT:0};
const SV=150;   // the jet's speed on a stunt, m/s (540 km/h)
const SS=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
function shuffleR(a,rng){for(let i=a.length-1;i>0;i--){const j=Math.floor(rng()*(i+1)),t=a[i];a[i]=a[j];a[j]=t;}return a;}
/* a street's own frame: a metres along it from the stunt (st.sd: which way), l metres across it (st.ls: which side), at height y */
function stPt(st,a,l,y){return st.ax==='z'?[st.line+l*st.ls,y,st.c+st.sd*a]:[st.c+st.sd*a,y,st.line+l*st.ls];}
function stAlong(st,p){return ((st.ax==='z'?p.z:p.x)-st.c)*st.sd;}
/* the rail through control points, sampled every 2 m: position, heading, pitch and roll. The jet banks into its turns.
   knife(p) says how much of a knife edge (wings vertical) is wanted at a point, 0 to 1; side, if given, is the way the
   canopy faces (a wall), otherwise the jet keeps leaning the way it was banking. */
function stRail(pts,knife,side){
  const cv=new THREE.CatmullRomCurve3(pts.map(p=>new V3(p[0],p[1],p[2])),false,'centripetal');
  cv.arcLengthDivisions=Math.ceil(cv.getLength()/2);cv.updateArcLengths();
  const L=cv.getLength(),n=Math.floor(L/2)+1,P=[],H=new Float32Array(n),Pi=new Float32Array(n),R=new Float32Array(n),K=new Float32Array(n),Ks=new Float32Array(n),W=new Float32Array(n),T=new V3();
  for(let i=0;i<n;i++){const u=Math.min(1,i*2/L),p=cv.getPointAt(u);cv.getTangentAt(u,T);P.push(p);
    H[i]=Math.atan2(-T.x,-T.z);if(i)H[i]=H[i-1]+wrapA(H[i]-H[i-1]);Pi[i]=Math.asin(Math.max(-1,Math.min(1,T.y)));W[i]=knife?knife(p):0;}
  const yMin=Math.min(...pts.map(p=>p[1]));   // a curve through a flat stretch dips below it: hold it at the lowest point asked for
  for(let i=0;i<n;i++)if(P[i].y<yMin)P[i].y=yMin;
  for(let i=0;i<n;i++){const a=Math.min(n-1,i+2),b=Math.max(0,i-2);Pi[i]=Math.atan2(P[a].y-P[b].y,Math.hypot(P[a].x-P[b].x,P[a].z-P[b].z)||1);}
  for(let i=0;i<n;i++){const a=Math.min(n-1,i+3),b=Math.max(0,i-3);K[i]=Math.atan(-SV*SV*(H[a]-H[b])/(((a-b)*2)||1)/9.81)*.9;}
  for(let i=0;i<n;i++){let t=0,c=0;for(let j=Math.max(0,i-15);j<=Math.min(n-1,i+15);j++){t+=K[j];c++;}Ks[i]=Math.max(-1.4,Math.min(1.4,t/c));}
  let sg=1;const k0=W.findIndex(w=>w>.5);
  if(k0>=0){if(side)sg=Math.cos(H[k0])*side.x-Math.sin(H[k0])*side.z>=0?1:-1;else{let t=0;for(let j=Math.max(0,k0-40);j<k0;j++)t+=Ks[j];sg=t>=0?1:-1;}}
  for(let i=0;i<n;i++)R[i]=Ks[i]+(sg*Math.PI/2-Ks[i])*W[i];
  return {P,H,Pi,R,n,L:(n-1)*2};
}
/* clear of every building and of the street: the jet's centre, wingtips, fin, belly, nose and tail */
function stClear(r){
  for(let i=0;i<r.n;i+=2){const p=r.P[i],h=r.H[i],ro=r.R[i],c=Math.cos(ro),s=Math.sin(ro),rx=Math.cos(h),rz=-Math.sin(h),fx=-Math.sin(h),fz=-Math.cos(h);
    for(const q of [[0,0,0,2.4],[7.4*c*rx,-7.4*s,7.4*c*rz,1.2],[-7.4*c*rx,7.4*s,-7.4*c*rz,1.2],[2.8*s*rx,2.8*c,2.8*s*rz,1],[-1.1*s*rx,-1.1*c,-1.1*s*rz,1],[fx*8,0,fz*8,1.6],[-fx*6,0,-fz*6,1.6]]){
      const x=p.x+q[0],y=p.y+q[1],z=p.z+q[2];if(y<q[3]||boxDist(x,y,z)<q[3])return false;}}
  return true;
}
function stIdx(r,q){let b=0,bd=1e18;for(let i=0;i<r.n;i++){const p=r.P[i],d=(p.x-q[0])**2+(p.y-q[1])**2+(p.z-q[2])**2;if(d<bd){bd=d;b=i;}}return b;}
function stSees(c,p){for(let f=.08;f<.95;f+=.06)if(boxDist(c.x+(p.x-c.x)*f,c.y+(p.y-c.y)*f,c.z+(p.z-c.z)*f)<.8)return false;return true;}
const stCamOK=(c,m)=>c.y>1.2&&boxDist(c.x,c.y,c.z)>=m;
const KMH=Math.round(SV*3.6)+' km/h';
/* under a skybridge: a dive down the avenue, 2.8 m of air between the fin and the bridge */
function stBridge(rng,need){
  const C=[];for(let k=bridgeStart/7;k<count;k++){const o=k*7;if(densAt(boxes[o],boxes[o+1])>.3)C.push(o);}
  for(const o of shuffleR(C,rng).slice(0,70)){const bx=boxes[o],bz=boxes[o+1],w=boxes[o+2],d=boxes[o+3],by=boxes[o+4],y=by-5.6;
    for(const sd of rng()<.5?[1,-1]:[-1,1]){
      const ls=rng()<.5?1:-1,st=w>d?{ax:'z',line:bx,c:bz,sd,ls}:{ax:'x',line:bz,c:bx,sd,ls};
      const pts=[[-560,by+38],[-300,by+16],[-110,y],[0,y],[120,y+2],[330,by+28],[560,by+70]].map(q=>stPt(st,q[0],0,q[1])),r=stRail(pts);
      if(!stClear(r))continue;
      const hi=stIdx(r,stPt(st,0,0,y)),hp=r.P[hi],street=new V3(...stPt(st,100,7,Math.max(2.5,y-9)));
      if(!stCamOK(street,2.5)||!stSees(street,hp)||!stSees(street,r.P[Math.max(0,hi-60)]))continue;
      // the replay: from behind and a little below, the jet flies away from the camera and under the bridge
      let behind=null;for(const l of [5,-5,10,-10]){const c=new V3(...stPt(st,-62,l,y-2.5));if(!behind&&stCamOK(c,3)&&stSees(c,hp))behind=c;}
      if(!behind)continue;
      const res={r,st,pts,by,sH:hi*2,cams:{street,behind},cap:['Under the skybridge',(by-y-2.8).toFixed(1)+' m under it · '+KMH],where:Math.round(bx)+' '+Math.round(bz)};
      if(need&&!need(res))continue;return res;
    }}
  return null;
}
/* a street skim: down an avenue between towers with the belly 3.5 m off the road */
function stSkim(rng){
  for(let t=0;t<90;t++){const D=DIST[Math.floor(rng()*4)],ax=rng()<.5?'z':'x',sd=rng()<.5?1:-1,ls=rng()<.5?1:-1;
    const lc=ax==='z'?D[0]:D[1],c=(ax==='z'?D[1]:D[0])+(rng()-.5)*900,line=(Math.round((lc+HALF)/CELL)+Math.floor(rng()*5)-2)*CELL-HALF;
    if(densAt(ax==='z'?line:c,ax==='z'?c:line)<.45)continue;
    const st={ax,line,c,sd,ls},y=4.6;
    const r=stRail([[-480,75],[-250,24],[-110,y],[0,y],[200,y],[330,20],[560,80]].map(q=>stPt(st,q[0],0,q[1])));
    if(!stClear(r))continue;
    const road=new V3(...stPt(st,170,11,7.5));if(!stCamOK(road,2.5)||!stSees(road,r.P[stIdx(r,stPt(st,150,0,y))]))continue;
    return {r,st,sH:stIdx(r,stPt(st,0,0,y))*2,cams:{road},cap:['Street skim',(y-1.1).toFixed(1)+' m off the road · '+KMH],where:Math.round(line)+' '+Math.round(c)};
  }
  return null;
}
/* a knife edge along a tower's glass: wings vertical, canopy to the wall, 5 m from it */
function stWall(rng){
  const C=[];for(let k=0;k<bridgeStart/7;k++){const o=k*7;if(boxes[o+4]!==0||boxes[o+6]<0||boxes[o+5]<100||densAt(boxes[o],boxes[o+1])<.3)continue;C.push(o);}
  for(const o of shuffleR(C,rng).slice(0,90)){const bx=boxes[o],bz=boxes[o+1],w=boxes[o+2],d=boxes[o+3],h=boxes[o+5];
    for(const f of shuffleR([0,1,2,3],rng)){const nx=f<2,ns=f%2?1:-1,len=nx?d:w;if(len<55)continue;
      const fc=nx?bx+ns*w/2:bz+ns*d/2,ci=Math.floor(((nx?bx:bz)+HALF)/CELL),av=(ns>0?ci+1:ci)*CELL-HALF,gap=(av-fc)*ns;
      if(gap<25||gap>52)continue;   // only a face on an avenue, not one across an alley
      const yw=Math.max(24,Math.min(70,h*.4)),half=len/2,lav=gap-5,side=nx?new V3(-ns,0,0):new V3(0,0,-ns);
      for(const sd of rng()<.5?[1,-1]:[-1,1]){
        const st={ax:nx?'z':'x',line:fc+ns*5,c:nx?bz:bx,sd,ls:ns};
        const r=stRail([[-half-520,lav,yw+30],[-half-260,lav,yw+10],[-half-70,5,yw],[-half+5,0,yw],[half-5,0,yw],[half+70,6,yw],[half+260,lav,yw+12],[half+480,lav,yw+45]].map(q=>stPt(st,q[0],q[1],q[2])),
          p=>{const a=stAlong(st,p);return SS(-half-60,-half-15,a)*(1-SS(half+15,half+60,a));},side);
        if(!stClear(r))continue;
        const glass=new V3(...stPt(st,half-14,-3.6,yw+2.2));if(glass.y<1.2||boxDist(glass.x,glass.y,glass.z)<1)continue;
        return {r,st,sH:stIdx(r,stPt(st,0,0,yw))*2,half,side,cams:{glass},cap:['Knife edge','4 m from the glass · '+KMH],where:Math.round(bx)+' '+Math.round(bz)};
      }}}
  return null;
}
/* through the gap: a hard turn off an avenue into the alley between two towers, on a knife edge, and out again */
function stNeedle(rng,need){
  const B=[];for(let j=1;j<N-1;j++)for(let i=1;i<N-1;i++)if(densAt((i+.5)*CELL-HALF,(j+.5)*CELL-HALF)>.45)B.push([i,j]);
  for(const [i,j] of shuffleR(B,rng).slice(0,90)){const L=grid[j*N+i].filter(q=>q[4]===0);
    for(const ax of rng()<.5?['z','x']:['x','z']){
      const lo=ax==='z'?0:2,hi=lo+1,cols=new Map();   // the block's lots in columns either side of each alley
      for(const q of L){const k=Math.round((q[lo]+q[hi])*5);if(!cols.has(k))cols.set(k,[]);cols.get(k).push(q);}
      const ks=[...cols.keys()].sort((a,b)=>a-b);
      for(let m=0;m+1<ks.length;m++){const A=cols.get(ks[m]),Bc=cols.get(ks[m+1]),right=Math.max(...A.map(q=>q[hi])),left=Math.min(...Bc.map(q=>q[lo])),gap=left-right;
        if(gap<12||gap>24)continue;const hmin=Math.min(...A.map(q=>q[5]),...Bc.map(q=>q[5]));if(hmin<70)continue;
        const yn=Math.max(24,Math.min(46,hmin*.42)),c=ax==='z'?(j+.5)*CELL-HALF:(i+.5)*CELL-HALF;
        for(const sd of rng()<.5?[1,-1]:[-1,1])for(const s of rng()<.5?[1,-1]:[-1,1]){
          const st={ax,line:(right+left)/2,c,sd,ls:1};   // the exit turn goes the way the entry did, so the jet never flicks over
          const ctl=[[-100,s*430,yn+22],[-100,s*150,yn+6],[-96,s*24,yn+1],[-62,0,yn],[62,0,yn],[96,s*24,yn+1],[100,s*150,yn+8],[100,s*620,yn+40]],pts=ctl.map(q=>stPt(st,q[0],q[1],q[2]));
          const r=stRail(pts,p=>{const a=stAlong(st,p);return SS(-95,-72,a)*(1-SS(72,95,a));});
          if(!stClear(r))continue;
          const exit=new V3(...stPt(st,120,0,yn+3));if(!stCamOK(exit,2.5)||!stSees(exit,r.P[stIdx(r,stPt(st,30,0,yn))]))continue;
          const res={r,st,pts,ctl,side:s,gap,sH:stIdx(r,stPt(st,0,0,yn))*2,cams:{exit},cap:['Through the gap',Math.round(gap)+' m between two towers'],where:Math.round(st.line)+' '+Math.round(c)};
          if(need&&!need(res))continue;return res;
        }}}}
  return null;
}
/* one take: a single unbroken flight down the avenues just above the traffic, turning at crossings, 8 m up on the
   straights and higher through the banked corners, filmed by one camera that circles the jet the whole way */
const TAKE_SECS=18.6;
function stTake(rng,secs){
  const need=(secs||TAKE_SECS)*SV+500,X=k=>k*CELL-HALF,DX=[1,0,-1,0],DZ=[0,1,0,-1],Y=8,YC=15;
  for(let t=0;t<150;t++){
    const D=DIST[Math.floor(rng()*4)];let i=Math.round((D[0]+HALF)/CELL)+Math.floor(rng()*5)-2,j=Math.round((D[1]+HALF)/CELL)+Math.floor(rng()*5)-2,dir=Math.floor(rng()*4);
    const ctl=[[X(i)-DX[dir]*320,Y+24,X(j)-DZ[dir]*320],[X(i)-DX[dir]*100,Y,X(j)-DZ[dir]*100]],seen=new Set([i+','+j]);
    let len=320,ok=true,dens=0,nb=0,turns=0;
    while(ok&&len<need){
      for(let b=0,k=2+Math.floor(rng()*3);b<k;b++){i+=DX[dir];j+=DZ[dir];
        if(i<2||j<2||i>N-2||j>N-2||seen.has(i+','+j)){ok=false;break;}seen.add(i+','+j);
        ctl.push([X(i)-DX[dir]*100,Y,X(j)-DZ[dir]*100]);len+=200;dens+=densAt(X(i),X(j));nb++;if(len>=need)break;}
      if(!ok||len>=need)break;
      const nd=(dir+(rng()<.5?1:3))%4,cx=X(i),cz=X(j);   // a turn at the crossing, never back the way it came
      ctl.push([cx-DX[dir]*38,YC,cz-DZ[dir]*38],[cx+DX[nd]*38,YC,cz+DZ[nd]*38]);dir=nd;len+=60;turns++;
    }
    if(!ok||turns<2||dens/nb<.4)continue;
    ctl.push([X(i)+DX[dir]*200,Y+50,X(j)+DZ[dir]*200]);   // and up and away for the end card
    const r=stRail(ctl);if(!stClear(r))continue;
    return {r,sH:0,cams:{},cap:['One take','Street level \u00b7 no cuts \u00b7 '+KMH],where:turns+' turns'};
  }
  return null;
}
const TAKE_SHOTS={take:[{a:0,d:TAKE_SECS-2.4,cam:'orbit'}]};
/* the one camera's moves, by seconds: [angle round the jet (0 behind, 90 its right, 180 in front), distance, height] */
const TAKE_KEYS=[[0,0,32,6],[3.5,60,32,3],[7.5,160,36,4],[10.5,195,34,6],[13.5,290,32,3],[16,360,32,6],[18.6,360,72,30]];
function takeCam(rdt,c,aim,g){
  const t=(FILM.at-g.t0)*18.6/g.d,K=TAKE_KEYS;let k=0;while(k<K.length-2&&t>K[k+1][0])k++;
  const A=K[k],B=K[k+1],u=Math.max(0,Math.min(1,(t-A[0])/(B[0]-A[0]))),e=u*u*(3-2*u),ang=(A[1]+(B[1]-A[1])*e)*Math.PI/180,d=A[2]+(B[2]-A[2])*e,ht=A[3]+(B[3]-A[3])*e;
  /* the camera follows the jet's turns a moment late, as an operator would */
  if(!STUNT.camOn){STUNT.camH=S.heading;STUNT.camOn=true;}else STUNT.camH+=wrapA(S.heading-STUNT.camH)*(1-Math.exp(-rdt*2.4));
  const H=STUNT.camH,bx=Math.sin(H),bz=Math.cos(H),rx=Math.cos(H),rz=-Math.sin(H);
  let r=d;for(let i=0;i<8;i++){c.set(pos.x+(bx*Math.cos(ang)+rx*Math.sin(ang))*r,pos.y+ht,pos.z+(bz*Math.cos(ang)+rz*Math.sin(ang))*r);
    if(boxDist(c.x,c.y,c.z)>3)break;r*=.8;}   // never inside a building: come in closer to the jet
  aim.set(pos.x-Math.sin(S.heading)*3,pos.y+.5,pos.z-Math.cos(S.heading)*3);
  return Math.min(74,40+420/r);   // a wider lens when the street brings the camera in close, so the jet stays in frame
}
/* the day's stunts and the shot list: for each stunt, where on its rail a shot starts (metres from its moment; null
   carries on from the last shot), seconds, slow motion and camera. The last shot runs on under the end card. */
const STUNT_SHOTS={
  bridge:[{a:-1.6*SV,d:2.6,cam:'street',hero:1},{a:-52,d:2.4,slow:.3,cam:'behind',replay:1}],
  skim:[{a:-230,d:1.3,cam:'chaseLow'},{a:null,d:1.8,cam:'road'}],
  wall:[{a:st=>st.half-14-2.6*SV,d:3,cam:'glass',hero:1},{a:st=>-st.half-10,d:2.6,slow:.3,cam:'wallSide',replay:1}],
  needle:[{a:-250,d:1.8,cam:'chase'},{a:null,d:1.8,cam:'exit'}]};
/* crash and rewind: a stunt flown wrong first, the game's own rewind, then flown right. A shot flies the crash rail
   (crash:1) up to the impact, holds on the explosion ('boom'), rewinds ('rewind', back: metres along the rail), or flies
   the right rail from where the rewind stopped (a:'rewound'). tag: which caption, attempt 1 or 2. */
const CRASH_SHOTS={
  bridge:[{crash:1,a:-1.7*SV,d:1.7,cam:'street',tag:0},{mode:'boom',d:1,cam:'street'},{mode:'rewind',back:330,d:1,cam:'street'},
    {a:'rewound',d:2.6,cam:'street',tag:1,hero:1},{a:-52,d:2.2,slow:.3,cam:'behind',replay:1,tag:1}],
  needle:[{crash:1,a:-2*SV,d:2,cam:'chase',tag:0},{mode:'boom',d:1,cam:'chase'},{mode:'rewind',back:260,d:1,cam:'chase'},
    {a:'rewound',d:1.9,cam:'chase',tag:1},{a:null,d:1.6,cam:'exit',tag:1}]};
/* where a rail first touches a building or the street: its first sample with the body, a wingtip or the fin in contact */
function stHit(r){
  for(let i=0;i<r.n;i++){const p=r.P[i],h=r.H[i],ro=r.R[i],c=Math.cos(ro),s=Math.sin(ro),rx=Math.cos(h),rz=-Math.sin(h),fx=-Math.sin(h),fz=-Math.cos(h);
    for(const q of [[0,0,0],[7.4*c*rx,-7.4*s,7.4*c*rz],[-7.4*c*rx,7.4*s,-7.4*c*rz],[2.8*s*rx,2.8*c,2.8*s*rz],[fx*8,0,fz*8]]){
      const x=p.x+q[0],y=p.y+q[1],z=p.z+q[2];if(y<.2||boxDist(x,y,z)<.25)return i;}}
  return -1;
}
/* the skybridge 2 m too high, straight into it; the gap with the wings level, a wingtip into the glass */
function crashBridge(st){const pts=st.pts.map((q,i)=>i===2||i===3?[q[0],st.by+2.5,q[2]]:q),r=stRail(pts),h=stHit(r);
  if(h<0)return null;const a=stAlong(st.st,r.P[h]);return a>-22&&a<4?{r,hitS:Math.min(r.L,(h+3)*2)}:null;}
function crashNeedle(st){   // no knife edge: the jet cuts in early and levels its wings in the gap, a wingtip into the glass
  const off=st.side*Math.max(0,st.gap/2-5.5),r=stRail(st.ctl.map((q,i)=>stPt(st.st,q[0],i===3||i===4?q[1]+off:q[1],q[2])));
  for(let i=0;i<r.n;i++){const a=stAlong(st.st,r.P[i]);r.R[i]*=1-SS(-88,-64,a)*(1-SS(64,88,a));}   // wings level in the gap
  const h=stHit(r);if(h<0)return null;const a=stAlong(st.st,r.P[h]);return a>-80&&a<60?{r,hitS:Math.min(r.L,(h+2)*2)}:null;}
function stuntPlan(day,fmt){
  fmt=fmt||'stunts';
  if(STUNT.key!==fmt+day){
    const rng=mulberry((dailySeed(day)^(fmt==='crash'?0x0c4a5e17:0x51a7c0de))>>>0),B={bridge:stBridge,skim:stSkim,wall:stWall,needle:stNeedle};
    STUNT.key=fmt+day;STUNT.rails={};STUNT.list=[];STUNT.segs=[];
    if(fmt==='crash'){
      const C={bridge:crashBridge,needle:crashNeedle};
      for(const k of ['bridge','needle']){const st=B[k](rng,x=>!!(x.crash=C[k](x)));if(st){STUNT.rails[k]=st;STUNT.list.push(k);
        st.ccap=k==='bridge'?[['Attempt 1','The skybridge, 2 m too high'],['Attempt 2',st.cap[1]]]:[['Attempt 1','Wings level in a '+Math.round(st.gap)+' m gap'],['Attempt 2','Knife edge, straight through']];}}
    }else if(fmt==='take'){const st=stTake(rng);if(st){STUNT.rails.take=st;STUNT.list.push('take');}}
    else for(const k of ['bridge','skim','wall','needle']){const st=B[k](rng);if(st){STUNT.rails[k]=st;STUNT.list.push(k);}}
    const SH=fmt==='crash'?CRASH_SHOTS:fmt==='take'?TAKE_SHOTS:STUNT_SHOTS;
    let t=0;for(const k of STUNT.list)SH[k].forEach((g,i)=>{STUNT.segs.push(Object.assign({k,t0:t,first:i===0},g));t+=g.d;});
    if(STUNT.segs.length){STUNT.segs[STUNT.segs.length-1].d+=2.4;t+=2.4;}
    STUNT.secs=Math.round(t*10)/10;
  }
  return fmt==='take'?STUNT.list.length===1:STUNT.list.length>=2;
}
function stuntStart(){
  STUNT.seg=-1;STUNT.cur=null;STUNT.rail=null;STUNT.hero=false;STUNT.hold=false;STUNT.tagKey='';FILM.hide=false;$('rw').hidden=true;
  for(const o of [...ringM,ghost,perfRing,beam,beamX,sparks,goldR,pacer,rival,rivalTag,...orbs,...caches,...helis])o.visible=false;   // the stunts are the show
  $('filmTag').style.opacity=0;$('filmReplay').style.opacity=0;
}
function stuntFly(dt){
  const r=STUNT.rail;if(!STUNT.hold)STUNT.s+=SV*dt;const f=Math.min(STUNT.s,r.L)/2,i=Math.min(r.n-2,Math.floor(f)),u=Math.min(1,f-i);
  pos.lerpVectors(r.P[i],r.P[i+1],u);S.heading=r.H[i]+(r.H[i+1]-r.H[i])*u;S.pitch=r.Pi[i]+(r.Pi[i+1]-r.Pi[i])*u;S.roll=r.R[i]+(r.R[i+1]-r.R[i])*u;S.speed=SV;
  if(STUNT.s>r.L){const x=STUNT.s-r.L,cp=Math.cos(S.pitch);pos.x-=Math.sin(S.heading)*cp*x;pos.y+=Math.sin(S.pitch)*x;pos.z-=Math.cos(S.heading)*cp*x;}   // past the rail's end: straight on
}
function stuntStep(t,total){
  let i=STUNT.segs.findIndex(g=>t<g.t0+g.d);if(i<0)i=STUNT.segs.length-1;
  const g=STUNT.segs[i],st=STUNT.rails[g.k];
  const place=()=>{stuntFly(0);plane.position.copy(pos);plane.rotation.set(S.pitch,S.heading,-S.roll,'YXZ');trailReset();};
  if(i!==STUNT.seg||t<=0){
    STUNT.cur=st;STUNT.hold=false;FILM.hide=false;$('rw').hidden=true;
    if(g.mode==='boom'){   // the crash: the jet gone in a burst of debris, a flash and a bang
      STUNT.rail=st.crash.r;STUNT.s=st.crash.hitS;STUNT.hold=true;place();FILM.hide=true;plane.visible=false;trailsOff();
      fwd.set(0,0,-1).applyQuaternion(plane.quaternion);S.speed=SV;explode();boom();flashScreen(.9);}
    else if(g.mode==='rewind'){   // the game's rewind: the tape runs back along the line it flew
      STUNT.rail=st.crash.r;STUNT.hold=true;STUNT.rw={from:st.crash.hitS,to:Math.max(0,st.crash.hitS-g.back)};STUNT.s=STUNT.rw.from;place();
      eLife=Math.min(eLife,.25);$('rw').hidden=false;burst(2600,180,.9,.3);tone(880,.85,.12,'sawtooth',110);}
    else if(g.a==='rewound'){   // and again, on the right line, from where the rewind stopped
      const q=st.crash.r.P[Math.min(st.crash.r.n-1,Math.round(STUNT.rw.to/2))];STUNT.rail=st.r;STUNT.s=stIdx(st.r,[q.x,q.y,q.z])*2;place();
      tone(520,.15,.2,'triangle');tone(780,.25,.2,'triangle',0,.1);}
    else if(!(g.a===null&&i===STUNT.seg+1)){const R=g.crash?st.crash:st;STUNT.rail=R.r;
      STUNT.s=Math.max(0,(g.crash?R.hitS:st.sH)+(typeof g.a==='function'?g.a(st):g.a));place();}
    STUNT.seg=i;STUNT.camOn=false;FILM.slow=g.slow||1;ts=FILM.slow;   // a cut changes the speed at once, with no ease
    const cap=g.tag===undefined?(g.mode?null:st.cap):st.ccap[g.tag],key=cap?g.k+'|'+cap[0]:'';
    if(key!==STUNT.tagKey){STUNT.tagKey=key;STUNT.tagT=g.t0;if(cap){$('tagT').textContent=cap[0];$('tagS').textContent=cap[1];}}
  }
  if(g.mode==='rewind'){const u=Math.min(1,(t-g.t0)/g.d),e=u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2;STUNT.s=STUNT.rw.from+(STUNT.rw.to-STUNT.rw.from)*e;stuntFly(0);}
  $('filmTitle').style.opacity=t<.35?0:t<.75?(t-.35)/.4:t<2.6?1:Math.max(0,1-(t-2.6)/.4);
  const wait=FILM.fmt==='crash'?.35:STUNT.tagT?.7:2.7;   // the stunt reel's first caption waits for the title to go
  if(FILM.fmt==='take'){const rc=$('filmRec'),v='REC 0:'+String(Math.floor(t)).padStart(2,'0');if(rc.lastChild.textContent!==v)rc.lastChild.textContent=v;
    rc.style.opacity=t>total-2.6?Math.max(0,1-(t-(total-2.6))/.3):1;}
  $('filmTag').style.opacity=t>total-2.6||!STUNT.tagKey?0:Math.max(0,Math.min(1,(t-STUNT.tagT-wait)/.25))*(FILM.fmt==='take'?Math.max(0,Math.min(1,1-(t-7)/.3)):1);
  $('filmReplay').style.opacity=g.replay?1:0;
  STUNT.hero=!!g.hero&&Math.abs(STUNT.s-st.sH)<30;
}
/* the stunt cameras: placed ones look at the jet as it passes; chase and wall-side ones ride along */
function stuntCam(rdt){
  const g=STUNT.segs[STUNT.seg],st=STUNT.cur;if(!g||!st)return;
  const h=S.heading,fx=-Math.sin(h),fz=-Math.cos(h),c=STUNT.cam,aim=STUNT.aim,w=STUNT.want;let fov=52;
  if(g.cam==='chase'||g.cam==='chaseLow'||g.cam==='wallSide'){
    if(g.cam==='wallSide'){w.set(-st.side.x*15-fx*5,1.2,-st.side.z*15-fz*5);fov=50;}
    else{const b=g.cam==='chase'?26:18;w.set(-fx*b,g.cam==='chase'?5.5:1.8,-fz*b);fov=60;}
    if(!STUNT.camOn){STUNT.off.copy(w);STUNT.camOn=true;}else STUNT.off.lerp(w,1-Math.exp(-rdt*(g.cam==='wallSide'?8:5)));
    c.copy(pos).add(STUNT.off);if(boxDist(c.x,c.y,c.z)<2){STUNT.off.copy(w);c.copy(pos).add(w);}
    aim.set(pos.x+fx*(g.cam==='wallSide'?7:24),pos.y+(g.cam==='wallSide'?0:1),pos.z+fz*(g.cam==='wallSide'?7:24));
  }else if(g.cam==='orbit'){fov=takeCam(rdt,c,aim,g);}
  else if(g.cam==='crane'){   // the title: low at the roadside as the jet passes, then rising and turning to the skyline
    const u=Math.max(0,Math.min(1,(FILM.at-g.t0)/g.d)),e=u*u*(3-2*u),P=st.cams.crane,F=st.cams.far,w=SS(.3,.8,u);
    c.set(P.x,P.y+e*230,P.z);aim.set(pos.x+(F.x-pos.x)*w,pos.y+(F.y-pos.y)*w,pos.z+(F.z-pos.z)*w);fov=50;}
  else if(g.cam==='pullback'){   // the outro: from behind the jet, back and up as it climbs away over the city
    const u=Math.max(0,Math.min(1,(FILM.at-g.t0)/g.d)),e=1-Math.pow(1-u,2);
    if(!STUNT.camOn){STUNT.anchor=pos.clone();STUNT.anH=S.heading;STUNT.camOn=true;}
    const A=STUNT.anchor,bx=Math.sin(STUNT.anH),bz=Math.cos(STUNT.anH);
    c.set(A.x+bx*(30+e*300),A.y+4+e*320,A.z+bz*(30+e*300));for(let k=0;k<12&&boxDist(c.x,c.y,c.z)<4;k++)c.y+=12;
    aim.copy(pos);fov=46;}
  else{c.copy(st.cams[g.cam]);aim.set(pos.x+fx*4,pos.y,pos.z+fz*4);fov={glass:64,behind:40,street:24,road:46,exit:50}[g.cam]||52;}
  camera.position.copy(c);camera.up.set(0,1,0);camera.lookAt(aim);camera.fov=fovFor(fov);camera.updateProjectionMatrix();
  sky.position.copy(camera.position);U.camPos.value.copy(camera.position);
  U.camCell.value.set(Math.round((camera.position.x+HALF)/CELL),Math.round((camera.position.z+HALF)/CELL));
}
/* ---------- the main video: a programme of chapters ----------
   The channel's main video (16:9, 2:20): a cold open on two stunts, the title, then five chapters, one format each, on
   a day-to-night arc of looks (one take at first light, the pilot's view at noon, crash and rewind at golden hour, the
   Daily Run raced against a ghost in a thunderstorm, the stunt reel at night), and an outro. The music runs on under
   the cuts; a chapter card opens each chapter and a bar along the bottom shows where the video is. */
const MAIN={ch:[],i:-1,total:140};
const MAIN_CH=[   // look: 0 Clear Morning, 1 Golden Hour, 2 Neon Night, 3 Thunder, 4 First Light; music: its least intensity
  {k:'open',d:10,look:1,music:5,kind:'reel'},
  {k:'title',d:6,look:4,music:3,kind:'reel'},
  {k:'city',d:24,look:4,music:3,kind:'reel',n:1,name:'The city',caps:[[3.2,7.8,'No cuts','Street level, one camera, 540 km/h']]},
  {k:'play',d:25,look:0,music:4,kind:'pilot',n:2,name:'How it plays',
    caps:[[3.2,8,'Thread the gates','Dead centre is a Perfect'],[12.2,16.6,'Afterburner','On the straights, 900 km/h'],[18.4,22.6,'Skim the glass','Close shaves pay, and bend time']]},
  {k:'crash',d:15,look:1,music:5,kind:'reel',n:3,name:'Crash? Rewind'},
  {k:'daily',d:25,look:3,music:5,kind:'duel',n:4,name:'The Daily Run',
    caps:[[3.2,7.4,'The Daily Run','One new route every day, the same for everyone'],[8,12.2,'Race a friend','Their run, flown again beside you as a ghost']]},
  {k:'stunts',d:20,look:2,music:7,kind:'reel',n:5,name:'Stunts'},
  {k:'outro',d:15,look:2,music:2,kind:'reel'}];
/* the climb out for the outro: low along an avenue, then up and away over the skyline */
function stAscent(rng){
  for(let t=0;t<90;t++){const D=DIST[Math.floor(rng()*4)],ax=rng()<.5?'z':'x',sd=rng()<.5?1:-1;
    const lc=ax==='z'?D[0]:D[1],c=(ax==='z'?D[1]:D[0])+(rng()-.5)*700,line=(Math.round((lc+HALF)/CELL)+Math.floor(rng()*5)-2)*CELL-HALF;
    if(densAt(ax==='z'?line:c,ax==='z'?c:line)<.45)continue;
    const st={ax,line,c,sd,ls:1},r=stRail([[-300,35],[0,45],[300,120],[700,330],[1300,640],[2200,1000]].map(q=>stPt(st,q[0],0,q[1])));
    if(stClear(r))return {r,st,sH:stIdx(r,stPt(st,0,0,45))*2,cams:{},cap:null};}
  return null;
}
/* the second main video, 1:30: the cold open carries the title, so the action never stops (in the first one the slow
   title shot lost half the viewers); one idea per chapter, light chapter labels, and where to play on screen from 0:08 */
const MAIN_CUT=[
  {k:'open',d:8,look:1,music:5,kind:'reel',title:[2.8,7.6]},
  {k:'city',d:14,look:4,music:3,kind:'reel',n:1,name:'The city',caps:[[2.4,6.4,'No cuts','Street level, one camera, 540 km/h']]},
  {k:'play',d:16,look:0,music:4,kind:'pilot',n:2,name:'How it plays',nose:[8.5,12],
    caps:[[2.4,7,'Thread the gates','Dead centre is a Perfect'],[8.6,12.4,'Afterburner','On the straights, 900 km/h']]},
  {k:'crash',d:8,look:1,music:5,kind:'reel',n:3,name:'Crash? Rewind'},
  {k:'daily',d:15,look:3,music:5,kind:'duel',n:4,name:'The Daily Run',chase:11,push:15.5,
    caps:[[2.2,5.8,'The Daily Run','One new route every day, the same for everyone'],[6.2,9.8,'Race a friend','Their run, flown again beside you as a ghost']]},
  {k:'stunts',d:15,look:2,music:7,kind:'reel',n:5,name:'Stunts'},
  {k:'outro',d:14,look:2,music:2,kind:'reel'}];
function mainPlan(day,prog){
  const cut=prog==='cut';MAIN.cut=cut;
  const R=k=>mulberry((dailySeed(day)^k)>>>0),rails={},segs=[];
  /* the stunts: the cold open's and the finale's from different streets, so nothing repeats */
  const rO=R(0x0c01d),oB=stBridge(rO),oW=stWall(rO);
  const rT=R(0x7171e),tS=stSkim(rT);
  const take=stTake(R(0x7a4e),24);
  const rC=R(0xc4a54),cB=stBridge(rC,x=>!!(x.crash=crashBridge(x))),cN=stNeedle(rC,x=>!!(x.crash=crashNeedle(x)));
  const rF=R(0xf1a1e),fB=stBridge(rF),fS=stSkim(rF),fW=stWall(rF),fN=stNeedle(rF);
  const up=stAscent(R(0x0a5c));
  if(!(oB&&oW&&tS&&take&&cB&&cN&&fB&&fS&&fW&&fN&&up))return false;
  oB.cap=oW.cap=tS.cap=take.cap=null;
  cB.ccap=[['Attempt 1','The skybridge, 2 m too high'],['Attempt 2',cB.cap[1]]];cN.ccap=[['Attempt 1','Wings level in a '+Math.round(cN.gap)+' m gap'],['Attempt 2','Knife edge, straight through']];
  /* the title's crane: at the roadside where the jet passes, rising clear of every building and bridge */
  tS.cams.crane=new V3(...stPt(tS.st,120,14,3));tS.cams.far=new V3(...stPt(tS.st,1500,0,150));
  for(let y=3;y<240;y+=6)if(boxDist(tS.cams.crane.x,y,tS.cams.crane.z)<2)return false;
  Object.assign(rails,{oB,oW,tS,take,cB,cN,fB,fS,fW,fN,up});
  const S_=STUNT_SHOTS,C_=CRASH_SHOTS,shots=cut?{
    open:[['oB',S_.bridge[0]],['oW',S_.wall[0]],['oW',Object.assign({},S_.wall[1],{d:2.4})]],
    city:[['take',{a:0,d:14,cam:'orbit'}]],
    crash:[['cB',C_.bridge[0]],['cB',C_.bridge[1]],['cB',C_.bridge[2]],['cB',C_.bridge[3]],['cB',Object.assign({},C_.bridge[4],{d:1.7})]],
    stunts:[['fB',S_.bridge[0]],['fB',Object.assign({},S_.bridge[1],{d:2})],['fS',{a:-35,d:1.8,cam:'road'}],['fW',S_.wall[0]],['fN',S_.needle[0]],['fN',Object.assign({},S_.needle[1],{d:3.8})]],
    outro:[['up',{a:0,d:14,cam:'pullback'}]]}:{
    open:[['oB',S_.bridge[0]],['oB',Object.assign({},S_.bridge[1],{d:2})],['oW',S_.wall[0]],['oW',Object.assign({},S_.wall[1],{d:2.4})]],
    title:[['tS',{a:-260,d:6,cam:'crane'}]],
    city:[['take',{a:0,d:24,cam:'orbit'}]],
    crash:[['cB',C_.bridge[0]],['cB',C_.bridge[1]],['cB',C_.bridge[2]],['cB',C_.bridge[3]],['cB',Object.assign({},C_.bridge[4],{d:1.7})],
      ['cN',Object.assign({},C_.needle[0],{a:-1.8*SV,d:1.8})],['cN',C_.needle[1]],['cN',Object.assign({},C_.needle[2],{back:250,d:.9})],['cN',C_.needle[3]],['cN',Object.assign({},C_.needle[4],{d:1.4})]],
    stunts:[...S_.bridge.map(g=>['fB',g]),...S_.skim.map(g=>['fS',g]),...S_.wall.map(g=>['fW',g]),['fN',S_.needle[0]],['fN',Object.assign({},S_.needle[1],{d:4.5})]],
    outro:[['up',{a:0,d:15,cam:'pullback'}]]};
  let t=0;MAIN.ch=(cut?MAIN_CUT:MAIN_CH).map(c=>Object.assign({t0:0},c));
  for(const c of MAIN.ch){c.t0=t;if(c.kind==='reel'){let u=t;for(const [k,g] of shots[c.k]){segs.push(Object.assign({k,t0:u,first:false},g));u+=g.d;}
    if(Math.abs(u-t-c.d)>.01)return false;}t+=c.d;}
  MAIN.total=t;STUNT.rails=rails;STUNT.segs=segs;STUNT.list=Object.keys(rails);STUNT.key='main'+day;STUNT.secs=t;
  return true;
}
/* the progress bar: a segment per chapter along the bottom, filling as the video goes */
function mainBar(){const b=$('filmBar');b.innerHTML='';for(const c of MAIN.ch)if(c.n){const d=document.createElement('div');d.className='seg';d.style.flexGrow=c.d;
  d.innerHTML='<span>'+c.n+' \u00b7 '+c.name+'</span><i><b></b></i>';b.appendChild(d);}}
function mainEnter(c){
  envGo(ENVS[c.look],true);FILM.music=c.music;FILM.camOn=false;FILM.shot=null;FILM.nose=false;touchBoost=false;FILM.lane=0;
  const de=document.documentElement;de.classList.toggle('pilot',c.kind==='pilot');
  for(const id of ['filmTag','filmReplay','filmDuel'])$(id).style.opacity=0;
  if(c.kind==='reel'){S.rival=null;FILM.reel=true;FILM.fmt=c.k==='crash'?'crash':'stunts';STUNT.cur=null;stuntStart();return;}
  FILM.reel=false;STUNT.cur=null;STUNT.rail=null;FILM.hide=false;$('rw').hidden=true;
  FILM.chaseAt=c.chase||0;FILM.pushAt=c.push||0;   // a shorter duel: the jet starts its chase sooner
  let rec=null;if(c.kind==='duel'){rec=duelGhost(FILM.day,c.d);FILM.lane=DUEL_LANE[1];}
  startRun(Object.assign({daily:FILM.day,film:true},rec?{rival:{rec,nick:'Ghost',score:0}}:{}));envGo(ENVS[c.look],true);S.inv=1e9;coachClear();
  FILM.fmt=c.kind;FILM.gap=0;FILM.dmode='';FILM.said=false;FILM.result=0;
  /* a run-up the viewer does not see, so the chapter opens in full flight on the day's route */
  filmSilent(6*30,()=>{filmPilot();if(c.kind==='duel'){FILM.gap=duelGap();duelBoost();}});
}
function mainStep(t,total){
  let i=MAIN.ch.findIndex(c=>t<c.t0+c.d);if(i<0)i=MAIN.ch.length-1;const c=MAIN.ch[i],u=t-c.t0;
  if(i!==MAIN.i){MAIN.i=i;mainEnter(c);}
  if(c.kind==='reel')stuntStep(t,total);
  else{if(S.mode==='fly'){filmPilot();if(c.kind==='duel'){FILM.gap=duelGap();duelBoost();}}
    if(c.kind==='pilot'){const nz=c.nose||[13,16.5];FILM.nose=u>=nz[0]&&u<nz[1];touchBoost=FILM.nose&&S.boost>.08&&filmClearAhead();}
    if(c.kind==='duel')duelOverlay(u,c.d,true);}
  /* the title, after the cold open */
  const tt=c.k==='title'?[0,6]:c.title;   // the title: a shot of its own (the first video) or over the cold open (the second)
  if(tt&&u>=tt[0]&&u<tt[1]){if($('filmDay').textContent!=='Canyon of Glass'){$('filmDay').textContent='Canyon of Glass';$('filmSub').textContent=MAIN.cut?'A free browser game':'A free flight game in your browser';}
    $('filmTitle').style.opacity=Math.min(1,(u-tt[0])/.4,(tt[1]-u)/.4);}
  else $('filmTitle').style.opacity=0;
  /* a chapter card, then the chapter's own captions */
  const ch=$('filmChap');if(c.n){if(MAIN.card!==c.k){MAIN.card=c.k;ch.firstChild.textContent=c.name;ch.lastChild.textContent=MAIN.cut?'':'Chapter '+c.n+' of 5';}
    ch.style.opacity=u<.15?0:u<.45?(u-.15)/.3:u<2.4?1:Math.max(0,1-(u-2.4)/.3);}else ch.style.opacity=0;
  if(c.caps&&!(c.kind==='duel'&&u>c.d-3.4)){let o=0;for(const q of c.caps)if(u>=q[0]&&u<q[1]){if($('tagT').textContent!==q[2]){$('tagT').textContent=q[2];$('tagS').textContent=q[3];}
    o=Math.min(1,(u-q[0])/.25,(q[1]-u)/.3);}$('filmTag').style.opacity=o;}
  /* the bar: every chapter's share filled so far */
  const bar=$('filmBar'),segs=bar.children;let j=0;
  for(const q of MAIN.ch)if(q.n){const f=Math.max(0,Math.min(1,(t-q.t0)/q.d)),sg=segs[j++];sg.lastChild.firstChild.style.transform='scaleX('+f.toFixed(4)+')';sg.classList.toggle('on',q===c);}
  const b0=MAIN.ch.find(q=>q.n).t0,b1=MAIN.ch[MAIN.ch.length-1].t0;bar.style.opacity=t<b0?0:t<b0+.5?(t-b0)/.5:t<b1?1:Math.max(0,1-(t-b1)/.5);
  /* the second video says where to play from 0:08, while most viewers are still watching */
  const pl=$('filmPlay');if(MAIN.cut){if(pl.textContent[0]!=='P')pl.textContent='Play free \u00b7 link in the description';pl.style.opacity=t<8?0:t<8.4?(t-8)/.4:t<b1?1:Math.max(0,1-(t-b1)/.4);}else pl.style.opacity=0;
  /* the outro's card */
  if(c.k==='outro'){if(!MAIN.endSet){MAIN.endSet=true;const e=$('filmEnd');e.children[0].textContent='Play it free';e.children[1].textContent='In your browser \u00b7 no download \u00b7 no account';e.children[2].textContent='Link in the description';}
    $('filmEnd').style.opacity=u<1.2?0:Math.min(1,(u-1.2)/.5);}else $('filmEnd').style.opacity=0;
}
/* the film's sound: the game's own synth, rendered offline against the film clock, so it matches the frames exactly
   however slowly they are drawn. audio(seconds) starts it after the pre-roll; renderAudio() returns a mono WAV as base64. */
function filmAudio(secs){try{const O=window.OfflineAudioContext||window.webkitOfflineAudioContext,c=new O(1,Math.ceil((secs+.5)*44100),44100);
  Object.defineProperty(c,'currentTime',{get:()=>FILM.at,configurable:true});A.ctx=null;A.muted=false;MU.next=0;initAudio(c);return !!A.ctx;}catch(e){A.ctx=null;return false;}}
async function filmAudioRender(){
  if(!A.ctx||!A.ctx.startRendering)return null;const d=(await A.ctx.startRendering()).getChannelData(0),n=d.length,buf=new ArrayBuffer(44+n*2),v=new DataView(buf);
  const w=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i));};
  w(0,'RIFF');v.setUint32(4,36+n*2,true);w(8,'WAVE');w(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,44100,true);v.setUint32(28,88200,true);v.setUint16(32,2,true);v.setUint16(34,16,true);w(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++){const x=Math.max(-1,Math.min(1,d[i]));v.setInt16(44+i*2,x<0?x*32768:x*32767,true);}
  const u=new Uint8Array(buf);let bin='';for(let i=0;i<u.length;i+=32768)bin+=String.fromCharCode.apply(null,u.subarray(i,i+32768));return btoa(bin);
}
if(FILM)window.__film={start:filmStart,step:filmStep,plan:filmPlan,audio:filmAudio,renderAudio:filmAudioRender,info:()=>({day:FILM.day,look:ENVS[FILM.look].name,fmt:FILM.main?'main':FILM.fmt,chapter:FILM.main&&MAIN.ch[MAIN.i]?MAIN.ch[MAIN.i].k:'',style:FILM.reel?'stunt cameras':FILM.fmt==='pilot'?'pilot view':FILM.style,mode:S.mode,planeVis:plane.visible,gates:S.gates,perf:S.perf,
  shot:FILM.reel?STUNT.hero:!!FILM.shot,styleCam:FILM.camOn,y:Math.round(pos.y),
  secs:FILM.main?MAIN.total:FILM.reel?STUNT.secs:FILM.fmt==='pilot'||FILM.fmt==='duel'?18:15,gap:+(FILM.gap||0).toFixed(2),preroll:FILM.main||FILM.reel?0:6,
  stunts:FILM.reel?STUNT.list.map(k=>k+' '+(STUNT.rails[k].where||'')):[],seg:STUNT.seg,near:+S.lastNear.toFixed(1),slow:+ts.toFixed(2),
  cam:[camera.position.x,camera.position.y,camera.position.z].map(Math.round),at:[pos.x,pos.y,pos.z].map(Math.round)})};

/* ---------- debug overlay: add ?debug to the address for frame rate, load time and device details ---------- */
const GPU=(()=>{try{const gl=renderer.getContext(),x=gl.getExtension('WEBGL_debug_renderer_info');return x?gl.getParameter(x.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);}catch(e){return '?';}})();
if(DBG){
  const el=document.createElement('div');el.id='dbg';el.innerHTML='<pre></pre><button type="button">Copy report</button>';document.body.appendChild(el);DBG.el=el;
  const btn=el.querySelector('button');
  btn.addEventListener('click',()=>{const t=DBG.txt+'\n'+navigator.userAgent;
    (navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>{btn.textContent='Copied';setTimeout(()=>{btn.textContent='Copy report';},1500);},()=>{window.prompt('Copy this report',t);});});
}
function dbgFrame(now,raw){
  if(!DBG.first)DBG.first=performance.now();
  DBG.ft.push(raw);if(DBG.ft.length>1800)DBG.ft.shift();
  /* a long frame is blamed on whatever happened in the 400 ms before it, or 'nothing seen' */
  if(raw>33&&raw<1000)DBG.longs.push({t:now,ms:raw,why:now-DBG.tagT<400?DBG.tag:'nothing seen'});
  while(DBG.longs.length&&now-DBG.longs[0].t>60000)DBG.longs.shift();
  if(DBG.ticks.length>241)DBG.ticks.splice(0,DBG.ticks.length-241);
  if(now<DBG.next)return;DBG.next=now+500;
  const recent=DBG.ft.slice(-60),avg=recent.reduce((a,b)=>a+b,0)/recent.length,srt=DBG.ft.slice().sort((a,b)=>a-b),worst=srt.at(-1),p99=srt[Math.floor((srt.length-1)*.99)];
  const iv=[];for(let i=1;i<DBG.ticks.length;i++)iv.push(DBG.ticks[i]-DBG.ticks[i-1]);iv.sort((a,b)=>a-b);const hz=iv.length?1000/iv[iv.length>>1]:0;
  const inf=renderer.info.render,cv=renderer.domElement;
  DBG.txt=['fps '+(1000/avg).toFixed(0)+' · 1% low '+(1000/p99).toFixed(0)+' · worst frame '+worst.toFixed(0)+' ms',
    'screen ~'+hz.toFixed(0)+' Hz · cap '+(FCAP||'off'),
    'render '+cv.width+'×'+cv.height+' · scale '+PR.toFixed(2)+' of '+PRMAX.toFixed(2)+' · draws '+inf.calls+' · tris '+Math.round(inf.triangles/1000)+'k',
    'load: page '+BOOT.toFixed(0)+' ms · city '+(T_WORLD-BOOT).toFixed(0)+' ms · first frame '+DBG.first.toFixed(0)+' ms',
    'long frames (over 33 ms) in the last minute: '+DBG.longs.length+(DBG.longs.length?' · '+Object.entries(DBG.longs.reduce((m,l)=>{m[l.why]=(m[l.why]||0)+1;return m;},{})).sort((a,b)=>b[1]-a[1]).map(e=>e[0]+' ×'+e[1]).join(', '):''),
    'resolution changes: '+DBG.rc+' · minute '+Math.floor(performance.now()/60000),
    'gpu '+GPU,
    'cpu '+(navigator.hardwareConcurrency||'?')+' cores · memory '+(navigator.deviceMemory||'?')+' GB · css '+innerWidth+'×'+innerHeight+' · dpr '+(devicePixelRatio||1),
    'mode '+S.mode+' · sector '+(S.sector||0)+' · seed '+(S.seed||0),
    'statistics: '+(STAT.consent||'not answered')+' · privacy signal '+(navigator.globalPrivacyControl?'on':'off')+' · waiting '+(WAIT.length+OUT.length)+' · sent '+SENT.ok+(SENT.fail?' · failed '+SENT.fail:'')+' · totals sent '+SENT.tally+(SENT.tfail?' · failed '+SENT.tfail:'')+(SENT.last?'\nlast statistics error: '+SENT.last:'')].join('\n');
  DBG.el.firstElementChild.textContent=DBG.txt;
}

requestAnimationFrame(frame);
window.__game={gt:()=>GT,PT,BR,DARK,STM,ROS,MO,LAST,wall,gateK,lvSky,MUSIC,jobAdd,boxDist,FLEET,SC,SCENES,plane,camera,MUS,A,orbs,VOX,RADIO,TALKS,GD,REEL,keys,TILT,onOri,stick,pause,resume,S,pos,startRun,grid,PROG,ENVS,U,ring0:()=>ringM[0].position,route:()=>route,boxCount:()=>count,
  META,LV,LEVELS,homeShow,sceneStart,sceneStop,lvEnd,get P(){return P;},setP:o=>{P=o;},openDraft,pickPerk,passGate,rollCache,crash,endRun,H,REELQ,goldR,caches,layoutLeg,rankOf,gN,boxDist,helis,RNG,seedRun,course:()=>course,rec:{REC,encode:recEncode,decode:recDecode},CLIP,clipStart,bestMoment,STAT,track};
})();
