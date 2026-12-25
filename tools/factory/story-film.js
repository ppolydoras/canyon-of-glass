/* ---------- the story video ----------
   The scenes of the channel's story video (16:9, about 80 seconds), filmed in the game itself: its city, signs, skies, jets
   and sound. make-story.js puts this file inside its own copy of game.js, so it can use everything in there and the live
   game never carries it.

   A shot: d seconds; look: a sky from ENVS; signs: a chapter's signs; fly: how the jets move, me (you) and p2 (Pilot 2), each
   [line, metres along it at the start, speed next to SV, metres per second gained]; cam(u,t): where the camera is, what it looks at and how
   wide it sees; u runs from 0 to 1, t in seconds. slow: slow motion. music: the least intensity of the soundtrack.
   Rule for every shot: nothing after the gap of the last race is ever shown, and the counter never goes below 1. */
const SF={shots:[],i:-1,t:0,c:new V3(),a:new V3(),fov:50,shake:0,total:0,L:{},hits:[],quiet:false};
/* two skies of its own: the last race's morning with less haze, and a night with a brighter moon, so the jets stand out */
const SFSKY={last:Object.assign({},LASTSKY,{fogK:.00012}),open:Object.assign({},ENVS[2],{sunCol:[.34,.42,.62],amb:[.045,.058,.1],hemi:.5,sunLI:1.7})};
const sfE=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/((b-a)||1)));return t*t*(3-2*t);},sfMix=(a,b,k)=>a+(b-a)*k;

/* ---------- places: straight avenues with room for two jets, and rooftops for the signs ---------- */
function sfAvenue(seed,o){
  const rng=mulberry(seed);
  for(let t=0;t<900;t++){
    const D=DIST[o.at!=null?o.at:Math.floor(rng()*4)],ax=o.ax||(rng()<.5?'z':'x'),sd=o.sd||(rng()<.5?1:-1),lc=ax==='z'?D[0]:D[1],
      c=(ax==='z'?D[1]:D[0])+(rng()-.5)*800,line=(Math.round((lc+HALF)/CELL)+Math.floor(rng()*5)-2)*CELL-HALF;
    if(densAt(ax==='z'?line:c,ax==='z'?c:line)<(o.dens||.5))continue;
    const st={ax,line,c,sd,ls:1},m=ax==='z'?-sd:sd,R=o.lanes.map(l=>stRail(l.map(q=>stPt(st,q[0],q[1]*m,q[2]))));   // a lane's metres count to the right of the way the jets fly
    if(!R.every(stClear))continue;
    const r={st,R,m};if(o.sign){r.sign=sfSpot(st,o.sign);if(!r.sign)continue;r.R=[stRail(sfLane(-r.sign.q*m*4,r.sign.y+(o.dy||0)).map(q=>stPt(st,q[0],q[1]*m,q[2])))];if(!stClear(r.R[0]))continue;}   // its jet flies past at the sign's own height
    if(o.test&&!o.test(r))continue;
    return r;
  }
  throw new Error('no avenue for seed '+seed);
}
/* a rooftop beside the avenue where a sign stands clear and can be seen from the camera's place; the game's own rule for its signs */
function sfSpot(st,o){
  let best=null,bs=1e9;
  for(let a=o.from;a<=o.to;a+=10)for(const q of o.side?[o.side]:[-1,1])for(let off=32;off<=70;off+=6){
    const [x,,z]=stPt(st,a,q*off,0),i=Math.floor((x+HALF)/CELL),j=Math.floor((z+HALF)/CELL);if(i<0||j<0||i>=N||j>=N)continue;
    let top=0;for(const e of grid[j*N+i])if(x>e[0]+2&&x<e[1]-2&&z>e[2]+2&&z<e[3]-2&&e[5]>top)top=e[5];
    if(top<16)continue;const y=top+5+BDH/2+(o.up||0),sc=Math.abs(y-o.y)+off*.5;if(sc>=bs)continue;
    const [tx,,tz]=stPt({ax:st.ax,line:0,c:0,sd:st.sd,ls:1},1,0,0);
    let ok=true;for(const [h,v] of [[0,0],[-15,12],[15,12],[-15,-10],[15,-10]])if(boxDist(x-tz*h,y+v,z+tx*h)<3.5){ok=false;break;}
    if(!ok)continue;
    const cam=stPt(st,a-(o.back||90),(o.camL||0)*q,y+(o.camY||0));
    for(const [h,v] of [[0,0],[-15,12],[15,12],[-15,-11],[15,-11]])for(let k=1;k<14&&ok;k++){const f=k/14.4;if(boxDist(sfMix(cam[0],x-tz*h,f),sfMix(cam[1],y+v,f),sfMix(cam[2],z+tx*h,f))<1.6)ok=false;}
    if(boxDist(cam[0],cam[1],cam[2])<4||cam[1]<4)ok=false;
    if(ok){bs=sc;best={x,y,z,top,tx,tz,a,q,off};}}
  return best;
}
/* the sign turns a little towards the street, so the camera sees it square on */
function sfBoard(n,B,c,yaw){
  const o=boards[n];boardFree(o);o.c=c;o.face.geometry=boardGeo[c];o.g.position.set(B.x,B.y,B.z);o.g.rotation.y=Math.atan2(-B.tx,-B.tz)+(yaw==null?.3:yaw)*B.q*(B.tx?-B.tx:B.tz);
  const h=B.y-BDH/2-B.top;o.g.children.forEach((m,i)=>{if(i>1){m.scale.y=h+2;m.position.y=-BDH/2-h/2+1;}});o.g.visible=true;
}
/* chapter 5 without its counter: the sign of the last race takes its place everywhere in the city */
function sfSigns(n){
  if(n===adSet)return;setSigns(n);
  if(n===5){const x=adCv.getContext('2d'),w=adCv.width/4,h=adCv.height/2;x.drawImage(adCv,0,0,w,h,2*w,h,w,h);adTex.needsUpdate=true;}
}
const sfLane=(l,y,k)=>[[-620,l,y+(k||0)],[-300,l,y],[0,l,y],[300,l,y],[700,l,y+(k||0)]];

/* ---------- the flight lines ---------- */
function sfPlaces(){
  const L=SF.L;
  /* the opening: side by side down an avenue */
  L.duo=sfAvenue(11,{dens:.55,lanes:[sfLane(11,69),sfLane(-8,62)]});
  /* under a skybridge, one behind the other */
  {const rng=mulberry(7);const b=stBridge(rng,x=>{const f=l=>stRail(x.pts.map(q=>{const p=new V3(...q);if(x.st.ax==='z')p.x+=l;else p.z+=l;return [p.x,p.y,p.z];}));
    x.R=[f(8),f(-8)];return x.R.every(stClear);});L.arch=b;}
  /* the title: down the avenues over the traffic, round the corners */
  {let bs=-1;for(let k=0;k<60;k++){const x=stTake(mulberry(2300+k),12);if(!x)continue;let d=1;for(let i=190;i<560;i+=10)d=Math.min(d,densAt(x.r.P[i].x,x.r.P[i].z));
    let w=0;for(let i=230;i<430;i+=4)w=Math.max(w,Math.abs(x.r.H[i]-x.r.H[230]));if(w>1&&d>bs){bs=d;L.city=x;}}}
  L.meet=sfAvenue(31,{dens:.5,lanes:[sfLane(0,70)],sign:{from:60,to:240,y:74,back:92,camL:-.1}});
  L.count=sfAvenue(47,{dens:.55,lanes:[sfLane(0,80)],sign:{from:40,to:260,y:86,back:70}});
  L.pay=sfAvenue(53,{dens:.5,lanes:[sfLane(-4,66)],sign:{from:60,to:240,y:70,back:92}});
  {const rng=mulberry(5);L.crash=stBridge(rng,x=>!!(x.crash=crashBridge(x)));}
  L.night=sfAvenue(67,{dens:.55,lanes:[sfLane(0,26,14)],sign:{from:60,to:240,y:44,back:92}});
  L.wall=stWall(mulberry(71));
  L.storm=sfAvenue(83,{dens:.55,lanes:[sfLane(5,54),sfLane(-9,58)]});
  L.up=stAscent(mulberry(97));
  /* the last avenue: to the gap, and Pilot 2's way out of it */
  wallSet(true);const X=LAST.x0,Z=LAST.z,Y=128;
  L.gap={R:[stRail([[X-900,Y+60,Z+30],[X-300,Y+14,Z+14],[X+200,Y,Z+6],[X+620,Y,Z],[X+900,Y,Z],[X+1300,Y+10,Z]]),
    stRail([[X-900,Y+60,Z+12],[X-300,Y+14,Z],[X+200,Y+2,Z+10],[X+600,Y+3,Z+12],[X+735,Y+6,Z+38],[X+796,Y+14,Z+120],[X+800,Y+24,Z+260],[X+800,Y+40,Z+600]])]};
  const near=L.gap.R.map(r=>{let m=1e9,at=0;for(let i=200;i<Math.min(r.n,870);i++){const p=r.P[i],d=boxDist(p.x,p.y,p.z);if(d<m){m=d;at=i*2;}}return m.toFixed(1)+' m at '+at;});SF.note='nearest wall on the last avenue: '+near.join(', ');wallSet(false);
}

/* ---------- the jets ---------- */
function sfOn(r,s,o){
  const f=Math.max(0,Math.min(s,r.L))/2,i=Math.min(r.n-2,Math.floor(f)),u=Math.min(1,f-i);
  o.p.lerpVectors(r.P[i],r.P[i+1],u);o.h=sfMix(r.H[i],r.H[i+1],u);o.t=sfMix(r.Pi[i],r.Pi[i+1],u);o.r=sfMix(r.R[i],r.R[i+1],u);
  if(s>r.L){const x=s-r.L,c=Math.cos(o.t);o.p.x-=Math.sin(o.h)*c*x;o.p.y+=Math.sin(o.t)*x;o.p.z-=Math.cos(o.h)*c*x;}
}
const sfA={p:new V3(),h:0,t:0,r:0},sfB={p:new V3(),h:0,t:0,r:0};
function sfFly(dt){
  const g=SF.g;if(!g||!g.fly)return;SF.ft+=dt;const f=g.fly,T=SF.ft,go=q=>q[1]+SV*(q[2]==null?1:q[2])*T+(q[3]||0)*T*T/2;
  if(g.hold!=null)sfOn(f.me[0],SF.held,sfA);else if(f.me)sfOn(f.me[0],go(f.me),sfA);
  if(f.me){pos.copy(sfA.p);S.heading=sfA.h;S.pitch=sfA.t;S.roll=g.bank?g.bank(sfA.r):sfA.r;S.speed=SV;}
  if(f.p2){sfOn(f.p2[0],go(f.p2),sfB);const w=GT*1.7;
    pilot2.position.copy(sfB.p);pilot2.rotation.set(sfB.t,sfB.h,-sfB.r-Math.sin(w)*.05,'YXZ');pilot2Burn.scale.set(.9,.9,1.4+Math.random()*.5);
    if(!f.me){pos.copy(sfB.p);S.heading=sfB.h;S.pitch=sfB.t;S.roll=sfB.r;S.speed=SV;}}
}

/* ---------- the camera ---------- */
/* a place next to a jet: metres to its right, up, and in front, level with the ground */
function sfBy(o,r,u,f,out){const h=o.h,fx=-Math.sin(h),fz=-Math.cos(h);return (out||SF.c).set(o.p.x-fz*r+fx*f,o.p.y+u,o.p.z+fx*r+fz*f);}
function sfCam(rdt){
  const g=SF.g;if(!g||!g.cam)return;const t=SF.t-g.t0,u=t/g.d;SF.shake=g.shake==null?.35:g.shake;
  g.cam(u,t,rdt);
  const c=SF.c,T=SF.t;if(boxDist(c.x,c.y,c.z)<1.5)(SF.bad=SF.bad||new Set()).add(g.n);
  /* the red light: small and inside the dark canopy close by, and one that still shows far away */
  const e=g.eye?1:0;pilot2Eye.material.depthTest=!e;pilot2Eye.position.set(0,e?.95:1.5,e?-4.4:-3.4);pilot2Eye.scale.setScalar(e?Math.max(2.1,c.distanceTo(sfB.p)*.036):Math.max(1.6,Math.min(5,c.distanceTo(sfB.p)*.04)));sfCore.visible=!!e;
  camera.position.copy(c);camera.up.set(0,1,0);camera.lookAt(SF.a);
  /* a hand on the camera, and the air of a jet going by */
  const near=Math.min(c.distanceTo(sfA.p),SF.g.fly&&SF.g.fly.p2?c.distanceTo(sfB.p):1e9),k=(SF.shake+Math.max(0,1-near/26)*(g.rush||0))*.004;
  camera.rotateX(k*(Math.sin(T*7.1)+.6*Math.sin(T*17.3+1)));camera.rotateY(k*(Math.sin(T*5.7+2)+.6*Math.sin(T*15.1)));camera.rotateZ(k*.6*Math.sin(T*4.3));
  camera.fov=fovFor(SF.fov);camera.updateProjectionMatrix();
  sky.position.copy(camera.position);U.camPos.value.copy(camera.position);
  U.camCell.value.set(Math.round((camera.position.x+HALF)/CELL),Math.round((camera.position.z+HALF)/CELL));
}
const sfCore=new THREE.Sprite(new THREE.SpriteMaterial({map:dotTex,color:0xffb0a0,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false,depthTest:false}));sfCore.scale.setScalar(.7);sfCore.position.set(0,.95,-4.4);sfCore.renderOrder=3;pilot2.add(sfCore);
stuntFly=sfFly;stuntCam=sfCam;
/* softer rain than in the game, so the music stays in front; no engine, wind or rain while the picture is black */
{const f=audioFrame;audioFrame=(a,b,c,d)=>{f(a&&!SF.quiet,b,c,d);if(A.ctx&&A.rain)A.rain.g.gain.setTargetAtTime(SF.quiet?0:RAIN*.04,A.ctx.currentTime,.3);};const m=musicFrame;musicFrame=()=>{if(!SF.mute)m();};}

/* a sign, with the camera drifting towards it; k: which avenue, side: how far it stands from the middle of the street */
const sfSignCam=(P,from,to,fov,dy,down)=>(u)=>{const B=P.sign,e=u*.75+sfE(0,1,u)*.25,b=sfMix(from,to,e);SF.c.set(...stPt(P.st,B.a-b,B.q*sfMix(2,8,e),B.y+(dy||0)));{const k=down?.42:.08;SF.a.set(sfMix(B.x,P.st.ax==='z'?P.st.line:B.x,k),B.y-1+(down||0),sfMix(B.z,P.st.ax==='x'?P.st.line:B.z,k));};SF.fov=fov;};

/* ---------- the shots ---------- */
function sfShots(){
  const L=SF.L,A=s=>s+620,O='open',
  counter=(n,look,signs)=>({n,d:1.7,look,signs,music:2,board:[L.count.sign,2],fly:{me:[L.count.R[0],A(-250)]},cam:sfSignCam(L.count,58,47,38,-2,0),shake:.25});
  const an=B=>stIdx(L.arch.r,stPt(L.arch.st,0,0,L.arch.by-5.6))*2;
  return [
  /* ----- opening ----- */
  {n:'jet',eye:1,bars:1,d:3.2,look:O,signs:0,music:3,slow:.55,rush:.4,fly:{me:[L.duo.R[0],140,1.16],p2:[L.duo.R[1],190]},
   cam(u){if(SF.o.thumb){const q=SF.o.thumb;sfBy(sfB,q[0],q[1],q[2]);sfBy(sfB,q[3],q[4],q[5],SF.a);SF.fov=q[6];return;}const e=sfE(0,1,u);sfBy(sfB,sfMix(-9,-17,e),sfMix(2.6,4.2,e),sfMix(15,9,e));sfBy(sfB,sfMix(0,3,e),sfMix(.9,.4,e),sfMix(2.5,-1.5,e),SF.a);SF.fov=sfMix(34,46,e);}},
  {n:'arch',d:2.1,look:O,music:5,rush:3,fly:{me:[L.arch.R[0],an()-1.15*SV],p2:[L.arch.R[1],an()-1.15*SV+24]},
   cam(){SF.c.copy(L.arch.cams.street);SF.a.copy(sfA.p).lerp(sfB.p,.5);SF.fov=30;}},
  {n:'title',d:4.3,look:O,music:5,fly:{me:[L.city.r,380],p2:[L.city.r,426]},
   cam(u,t,rdt){const h=SF.camH=SF.fresh?sfA.h:SF.camH+wrapA(sfA.h-SF.camH)*(1-Math.exp(-rdt*3)),o={p:sfA.p,h};let b=sfMix(26,34,u);for(let k=0;k<8;k++){sfBy(o,3,sfMix(7,11,u),-b);if(boxDist(SF.c.x,SF.c.y,SF.c.z)>3)break;b*=.8;}SF.a.copy(sfA.p).lerp(sfB.p,.4);SF.a.y+=2.5;SF.fov=52;}},
  /* ----- chapter 1, noon ----- */
  {n:'meet',d:4.8,look:0,signs:1,music:2,board:[L.meet.sign,0],rush:2,fly:{me:[L.meet.R[0],A(L.meet.sign.a-98-110),.62]},cam:sfSignCam(L.meet,98,76,34,-1,-6)},
  {n:'race',d:SF.o.race||5.8,look:0,signs:1,music:4,play:1},
  counter('five',0,1),
  /* ----- chapter 2, golden hour ----- */
  {n:'pay',d:5,look:1,signs:2,music:2,board:[L.pay.sign,1],rush:2,fly:{p2:[L.pay.R[0],A(L.pay.sign.a-98-110),.62]},cam:sfSignCam(L.pay,98,76,34,-1,-6)},
  {n:'hit',d:1.7,look:1,signs:2,music:5,rush:.5,fly:{me:[L.crash.crash.r,L.crash.crash.hitS-1.7*SV]},cam(u){sfBy(sfA,-3,4.5,-25);SF.a.copy(sfA.p);SF.a.y+=2;sfBy(sfA,0,2,24,SF.a);SF.fov=54;}},
  {n:'boom',d:1,look:1,signs:2,music:0,hold:1,boom:1,fly:{me:[L.crash.crash.r,0]},cam(u){SF.c.copy(L.crash.cams.street);SF.a.copy(sfA.p);SF.fov=sfMix(34,30,u);}},
  {n:'error',d:1.1,look:1,signs:2,music:0,board:[L.meet.sign,3],error:1,cam:sfSignCam(L.meet,60,50,38,-2,0),shake:1.2},
  {n:'back',d:1.1,look:1,signs:2,music:0,hold:1,rewind:300,fly:{me:[L.crash.crash.r,0]},cam(){sfBy(sfA,-3,4.5,-25);sfBy(sfA,0,2,24,SF.a);SF.fov=54;}},
  {n:'again',d:2.5,look:1,signs:2,music:6,rush:1,again:1,fly:{me:[L.crash.r,0]},cam(u,t){const e=sfE(.3,1.5,t);sfBy(sfA,-3*(1-e),sfMix(4.5,.7,e),sfMix(-25,-21,e));sfBy(sfA,0,sfMix(2,1,e),24,SF.a);SF.fov=sfMix(54,60,e);}},
  counter('three',1,2),
  /* ----- chapter 3, night ----- */
  {n:'night',d:3.6,look:2,signs:3,music:2,board:[L.night.sign,0],rush:2,fly:{me:[L.night.R[0],A(L.night.sign.a-98-80),.62]},cam:sfSignCam(L.night,98,80,34,-1,-6)},
  {n:'ines2',d:5.2,look:2,signs:3,music:0,slow:.7,fly:{me:[L.duo.R[0],120]},
   cam(u){sfBy(sfA,sfMix(-13,-4,u),sfMix(16,9,u),sfMix(-34,-44,u));sfBy(sfA,0,-3,20,SF.a);SF.fov=44;}},
  counter('one',2,3),
  /* ----- chapter 4, the storm ----- */
  {n:'glass',d:1.6,look:3,signs:4,music:4,strike:.2,rush:2,fly:{me:[L.wall.r,L.wall.sH+L.wall.half-14-.95*SV]},cam(){SF.c.copy(L.wall.cams.glass);SF.a.copy(sfA.p);SF.fov=60;}},
  {n:'wall',d:2.2,look:3,signs:4,music:4,strike:.9,slow:.5,fly:{me:[L.wall.r,L.wall.sH-L.wall.half-20]},
   cam(u){const q=L.wall.side,h=sfA.h,k=sfMix(24,17,u);SF.c.set(sfA.p.x-q.x*7+Math.sin(h)*k,sfA.p.y+sfMix(5,2,u),sfA.p.z-q.z*7+Math.cos(h)*k);sfBy(sfA,0,0,14,SF.a);SF.fov=54;}},
  {n:'behind',eye:1,d:4.8,look:3,signs:4,music:5,strike:2.1,rush:.5,fly:{me:[L.storm.R[0],260,.95],p2:[L.storm.R[1],105,1.15]},
   cam(u){sfBy(sfA,sfMix(3,7,u),sfMix(3.4,2.6,u),sfMix(24,20,u));SF.a.copy(sfA.p).lerp(sfB.p,.35);SF.a.y-=1.2;SF.fov=40;}},
  /* ----- the last race ----- */
  {n:'towers',d:4.8,look:'last',signs:5,wall:1,music:4,fly:{me:[L.gap.R[0],640,.66],p2:[L.gap.R[1],668,.68]},
   cam(u){sfBy(sfA,sfMix(-22,-6,u),sfMix(9,7,u),sfMix(-40,-34,u));SF.a.copy(sfA.p).lerp(sfB.p,.6);SF.a.y+=sfMix(4,-1,u);SF.fov=40;}},
  {n:'turn',d:3.6,look:'last',signs:5,wall:1,music:6,fly:{me:[L.gap.R[0],1130],p2:[L.gap.R[1],1163]},
   cam(u){sfBy(sfA,0,6,-26);SF.a.set(sfA.p.x+60,sfA.p.y-3,sfA.p.z);SF.fov=54;}},
  {n:'gap',cont:1,bars:1,d:2.2,look:'last',signs:5,wall:1,music:7,slow:.34,fly:{me:[L.gap.R[0],1670]},bank:r=>r+(Math.PI/2-r)*sfE(.1,.75,(SF.t-SF.g.t0)/SF.g.d),
   cam(u){sfBy(sfA,0,sfMix(6,1.5,sfE(0,1,u)),sfMix(-26,-17,u));SF.a.set(sfA.p.x+60,sfA.p.y+sfMix(-3,1,sfE(0,.8,u)),sfA.p.z);SF.fov=sfMix(54,60,u);}},
  {n:'black',d:2.6,look:'last',signs:5,black:1,music:0},
  /* ----- the end card ----- */
  {n:'end',d:12.5,look:'open',signs:0,music:2,shake:.15,fly:{me:[L.up.r,0]},
   cam(u){const P=L.up.r.P[0],h=L.up.r.H[0],e=1-Math.pow(1-u,1.7),b=30+e*190,sx=Math.sin(h),sz=Math.cos(h);SF.c.set(P.x+sx*b,P.y+6+e*215,P.z+sz*b);for(let k=0;k<12&&boxDist(SF.c.x,SF.c.y,SF.c.z)<4;k++)SF.c.y+=12;
     SF.a.set(P.x-sx*340,sfMix(P.y+40,105,e),P.z-sz*340);SF.fov=48;}},
  ];
}

/* ---------- the words ----------
   [shot, seconds after its start, seconds on screen, kind, text, voice]. The voices' lines are the game's own, some of them
   shortened. big: the narrator. */
const SF_WORDS=[
  ['jet',.45,2.45,'big','This jet has no pilot.'],
  ['arch',.05,1.95,'big','You have to beat it.'],
  ['title',.25,3.8,'title'],
  ['meet',.4,4.3,'says','Later today you race a robot. It doesn\u2019t need coffee. You do.','Ines','on your radio'],
  ['race',.3,5.2,'tag','Race Pilot 2','First through gate 4 wins'],
  ['pay',.3,4.6,'says','Marco and Jun lost their jobs last night. Robots fly their routes now.','Ines','on your radio'],
  ['back',.15,3.3,'big','You get another try.'],
  ['night',.3,2.7,'says','Wait, someone\u2019s at my door.','Ines','on your radio'],
  ['ines2',.4,4.7,'says','Good evening, pilot. Ines does not work here any more. I am Ines 2.','Ines 2','on your radio'],
  ['glass',.15,3.5,'says','Robots don\u2019t fly in storms. We do.','Rosa','a pilot'],
  ['behind',.3,4.4,'says','Pilot 2 is out here too. It learned to fly in storms from you.','Rosa','a pilot'],
  ['towers',.4,4.2,'says','Pilot 2 has learned every turn you have ever made.','Ines 2','on your radio'],
  ['turn',.2,3.4,'says','See that gap? No robot would ever try it.','Rosa','a pilot'],
  ['black',.35,2.1,'big mid','Would you?'],
  ['end',1.1,11.4,'end'],
];
{const s=document.createElement('style');s.textContent=`
.sf{position:fixed;left:0;right:0;z-index:30;pointer-events:none;opacity:0;color:#f4efe4;text-align:center}
.sf.big{bottom:11.5vh;font:700 6.4vw/1 var(--display);text-transform:uppercase;letter-spacing:.02em;text-shadow:0 .2vw .5vw rgba(5,7,14,.85),0 .25vw 2.4vw rgba(5,7,14,.9),0 0 5vw rgba(5,7,14,.6)}
.sf.big.mid{top:50%;bottom:auto;transform:translateY(-50%);font-size:8vw}
.sf.title{top:8vh;text-shadow:0 .25vw 2vw rgba(0,0,0,.7)}
.sf.title b{display:block;font:700 9.4vw/.92 var(--display);text-transform:uppercase;letter-spacing:.02em}
.sf.title span{display:inline-block;margin-top:1.2vw;padding:.6vw 1.6vw .7vw;background:#ffb347;color:#0b0e17;text-shadow:none;font:700 2.7vw/1 var(--display);letter-spacing:.1em;text-transform:uppercase}
.sf.says{left:50%;right:auto;transform:translateX(-50%);bottom:7vh;width:max-content;max-width:62vw;text-align:left;text-wrap:balance;padding:1.05vw 2vw 1.25vw 1.7vw;background:rgba(11,14,23,.84);border-left:.42vw solid #ffb347;font:700 3.4vw/1.16 var(--display);letter-spacing:.02em}
.sf.says b{display:block;margin-bottom:.45vw;font:500 1.42vw/1.3 var(--data);letter-spacing:.12em;text-transform:uppercase;color:#ffb347}
.sf.says b i{font-style:normal;color:rgba(244,239,228,.72);letter-spacing:.06em;text-transform:none}
.sf.says.bot{border-color:#ff5a4d}.sf.says.bot b{color:#ff7a6e}
.sf.says.old{border-color:#8fd06a}.sf.says.old b{color:#a6e07f}
.sf.tag{left:3.2vw;right:auto;bottom:9vh;text-align:left;padding:1vw 1.9vw 1.15vw 1.5vw;background:rgba(11,14,23,.72);border-left:.42vw solid #ff5a4d}
.sf.tag b{display:block;font:700 4.2vw/1 var(--display);text-transform:uppercase;letter-spacing:.02em}
.sf.tag span{display:block;margin-top:.6vw;font:600 2vw/1.1 var(--display);letter-spacing:.06em}
.sf.end{top:10vh}
.sf.end::before{content:'';position:fixed;inset:0 0 38vh;z-index:-1;background:linear-gradient(rgba(8,10,20,.82),rgba(8,10,20,.72) 55%,rgba(8,10,20,0))}
.sf.end b{display:block;font:700 7.4vw/.95 var(--display);text-transform:uppercase;letter-spacing:.02em;text-shadow:0 .25vw 2vw rgba(0,0,0,.6)}
.sf.end strong{display:inline-block;margin-top:1.6vw;padding:.8vw 2vw .9vw;background:#ffb347;color:#0b0e17;font:700 3vw/1 var(--display);letter-spacing:.04em;text-transform:uppercase}
.sf.end span{display:block;margin-top:1.4vw;font:700 2.5vw/1.2 var(--display);letter-spacing:.05em;text-shadow:0 .15vw 1vw rgba(0,0,0,.8)}
#sfPlay{left:auto;right:2.6vw;top:3.6vh;padding:.55vw 1vw .6vw;background:rgba(11,14,23,.55);border-left:.25vw solid var(--ring);font:600 1.45vw/1.1 var(--display);letter-spacing:.06em;text-transform:uppercase}
.film.pilot #sfPlay{top:auto;bottom:4vh}
/* the thumbnail: the robot's jet, close, and three words */
.film.thumb .sf,.film.thumb .lbox,.film.thumb #ab{display:none!important}
#sfThumb{position:fixed;left:0;right:0;text-align:center;white-space:nowrap;top:4vh;z-index:31;font:700 22vw/.84 var(--display);text-transform:uppercase;letter-spacing:.005em;color:#f4efe4;text-shadow:0 .4vw .8vw rgba(5,7,14,.9),0 .4vw 4vw rgba(5,7,14,.85)}
#sfThumb b{font-weight:700;color:#ff5a4d}
#sfBlack{position:fixed;inset:0;background:#000;opacity:0;z-index:25;pointer-events:none}
.film.sfm #map,.film.sfm .mission,.film.sfm #reel,.film.sfm #pops,.film.sfm #banner,.film.sfm:not(.bars) .lbox{display:none!important}
`;document.head.appendChild(s);}
const sfBlack=document.createElement('div');sfBlack.id='sfBlack';document.body.appendChild(sfBlack);
const sfPlay=document.createElement('div');sfPlay.id='sfPlay';sfPlay.className='sf';sfPlay.textContent='Play free \u00b7 link in the description';document.body.appendChild(sfPlay);

/* ---------- a stretch of real play: the race against Pilot 2, flown by the film's autopilot ---------- */
function sfRace(){
  const keep=storyStart;
  storyStart=()=>{radioOff();boardsOff();setSigns(1);S.story=null;S.p2={c:RACES[0],v:0,tm:0,tape:[],told:false,fin:false,L:[],i:-1,d:0,end:1e9,gap:0,h:0,b:0,p:0,off:0,up:0,side:8,first:false,over:false,won:false,cut:false,in:false,slow:false,log:[],pa:0,pv:112,fresh:true,back:0};
    const q=S.p2;q.d=q.gap=q.lead=P2LEAD;q.gates=P2GATES;pilot2Tag.userData.say('Pilot 2');};
  FILM.reel=false;STUNT.cur=null;FILM.fmt='pilot';FILM.nose=false;FILM.lane=0;FILM.look=0;document.documentElement.classList.add('pilot');
  try{startRun({daily:SF.day,film:true});}finally{storyStart=keep;}
  S.daily=0;envGo(ENVS[0],true);S.inv=1e9;coachClear();
  filmSilent(Math.round(SF.pre*30),filmPilot);$('banner').style.opacity=0;
}

/* ---------- the timeline ---------- */
function sfEnter(g){
  const de=document.documentElement,sk=typeof g.look==='string'?SFSKY[g.look]:ENVS[g.look];
  FILM.look={last:4,open:2}[g.look]??g.look;S.rival=null;S.p2=null;S.duel=null;eLife=0;expl.visible=false;fwQueue=0;fLife.fill(0);$('rw').hidden=true;SF.fresh=true;crashSigns(false);FILM.hide=false;touchBoost=false;
  if(g.play){sfRace();SF.g=g;return;}
  de.classList.remove('pilot');boardsOff();$('pops').textContent='';
  if(!FILM.reel||SF.i<0){FILM.reel=true;FILM.fmt='stunts';}
  stuntStart();STUNT.cur=STUNT;pilot2Tag.visible=false;
  if(g.signs!=null)sfSigns(g.signs);
  wallSet(!!g.wall);if(g.board)sfBoard(0,g.board[0],g.board[1]);
  envGo(sk,true);de.classList.toggle('bars',!!g.bars);SF.g=g;SF.ft=0;FILM.slow=g.slow||1;ts=FILM.slow;SF.camH=0;
  if(g.fly){
    if(g.boom){SF.held=SF.L.crash.crash.hitS;FILM.hide=true;}
    if(g.rewind)SF.held=SF.L.crash.crash.hitS;
    if(g.again){const q=SF.rewTo,p=SF.L.crash.crash.r.P[Math.round(q/2)];g.fly.me[1]=stIdx(SF.L.crash.r,[p.x,p.y,p.z])*2;}
    sfFly(0);pilot2.visible=!!g.fly.p2;FILM.hide=FILM.hide||!g.fly.me;plane.position.copy(pos);plane.rotation.set(S.pitch,S.heading,-S.roll,'YXZ');if(!g.cont)trailReset();if(FILM.hide)trailsOff();   // cont: the shot goes straight on from the one before
    }
  else{pilot2.visible=false;FILM.hide=true;trailsOff();}
  if(g.boom){fwd.set(0,0,-1).applyQuaternion(plane.quaternion);explode();boom();crashSigns(true);}
  if(g.error)crashSigns(true);
  if(g.rewind){$('rw').hidden=false;burst(2600,180,.9,.3);tone(880,.85,.12,'sawtooth',110);SF.rewTo=Math.max(0,SF.held-g.rewind);SF.rewFrom=SF.held;}
  if(g.again){tone(520,.15,.2,'triangle');tone(780,.25,.2,'triangle',0,.1);}
  boltNext=g.strike||99;
}
function sfStep(ms,t){
  FILM_Q.ui+=ms/1000;for(const j of FILM_Q.jobs)if(!j.off&&j.at<=FILM_Q.ui){j.off=true;j.fn();}FILM_Q.jobs=FILM_Q.jobs.filter(j=>!j.off);
  FILM.at=SF.t=t;S.time=Math.max(S.time,40);S.inv=1e9;
  let i=SF.shots.findIndex(g=>t<g.t0+g.d-1e-6);if(i<0)i=SF.shots.length-1;const g=SF.shots[i];
  if(i!==SF.i){sfEnter(g);SF.i=i;}
  if(!g.play&&fwQueue){SF.fw=(SF.fw||'')+g.n+' ';fwQueue=0;}   // no prizes in the scenes, so no fireworks
  FILM.music=g.music;SF.mute=!!g.black;SF.quiet=!!g.black;
  if(g.rewind){const u=(t-g.t0)/g.d,e=u<.5?2*u*u:1-Math.pow(-2*u+2,2)/2;SF.held=sfMix(SF.rewFrom,SF.rewTo,e);}
  if(g.play&&S.mode==='fly'){S.draft&&$('cards').children[0].click();filmPilot();}
  for(const h of SF.hits)if(!h.done&&t>=h.t){h.done=true;h.f();}
  /* the words */
  for(const w of SF.words){const u=t-w.t0;let o=u<0||u>w.d?0:Math.min(1,u/(w.k==='big'||w.k==='big mid'?.12:.22),(w.d-u)/.2);if(w.k==='end')o=u<0?0:Math.min(1,u/.5);
    w.e.style.opacity=o.toFixed(3);if(w.k==='big')w.e.style.transform='scale('+(1+.05*Math.max(0,1-u/.22)+.012*Math.max(0,u)).toFixed(4)+')';}
  const end=SF.shots[SF.shots.length-1].t0,first=SF.shots.find(q=>q.n==='meet').t0,blk=SF.shots.find(q=>q.black);
  sfPlay.style.opacity=t<first+.3?0:t<blk.t0-7?Math.min(1,(t-first-.3)/.4):Math.max(0,1-(t-blk.t0+7)/.4);
  sfBlack.style.opacity=t>=blk.t0-1e-6&&t<end?1:t>=end?Math.max(0,1-(t-end)/.9):0;
  {const f=$('flash');f.style.transition='none';f.style.opacity=g.boom?.9*Math.pow(Math.max(0,1-(t-g.t0)/.8),2):0;}
  FILM.t+=ms;FILM.stepping=true;try{frame(FILM.t);}finally{FILM.stepping=false;}SF.fresh=false;
  for(const a of document.getAnimations()){if(a.__f===undefined){a.__f=FILM_Q.ui;a.pause();}a.currentTime=(FILM_Q.ui-a.__f)*1000;}
}
function sfStart(o){
  o=SF.o=o||{};SF.day=o.day||21;SF.pre=o.pre||12.2;const de=document.documentElement;de.classList.add('film','sfm');de.classList.remove('first');
  if(PR!==devicePixelRatio)setPR(devicePixelRatio,0);   // full sharpness
  FILM.t=performance.now();FILM.day=SF.day;FILM.style='chase';FILM.cycle=false;FILM.music=3;FILM.at=0;FILM.main=false;FILM.fmt='stunts';FILM.reel=true;FILM.slow=1;FILM.hide=false;
  startRun({daily:SF.day,film:true});S.inv=1e9;coachClear();
  for(const id of ['filmTitle','filmTag','filmEnd','filmPlay','filmRec','filmReplay','filmDuel','filmChap','filmBar'])$(id).style.opacity=0;
  sfPlaces();SF.shots=sfShots();let t=0;for(const g of SF.shots){g.t0=t;t=Math.round((t+g.d)*30)/30;g.d=t-g.t0;}SF.total=t;SF.i=-1;
  if(o.thumb){de.classList.add('thumb');const e=document.createElement('div');e.id='sfThumb';e.innerHTML='No <b>pilot</b>';document.body.appendChild(e);}
  SF.words=SF_WORDS.map(([n,at,d,k,x,y,z])=>{const g=SF.shots.find(q=>q.n===n),e=document.createElement('div');e.className='sf '+k;
    if(k==='says'){const b=document.createElement('b');b.textContent=y+' ';const i=document.createElement('i');i.textContent='\u00b7 '+z;b.appendChild(i);e.append(b,x);if(y==='Ines 2')e.classList.add('bot');if(y==='Rosa')e.classList.add('old');}
    else if(k==='tag'){const b=document.createElement('b'),s=document.createElement('span');b.textContent=x;s.textContent=y;e.append(b,s);}
    else if(k==='title')e.innerHTML='<b>Canyon of Glass</b><span>A free browser game</span>';
    else if(k==='end')e.innerHTML='<b>Canyon of Glass</b><strong>Play it free</strong><span>In your browser \u00b7 no download \u00b7 no account \u00b7 link in the description</span>';
    else e.textContent=x;
    document.body.appendChild(e);
    if(k==='says'){const q=document.createRange();q.selectNodeContents(e.lastChild);const w=q.getBoundingClientRect().width,c=getComputedStyle(e);e.style.boxSizing='border-box';e.style.maxWidth='none';e.style.width=Math.ceil(w+parseFloat(c.paddingLeft)+parseFloat(c.paddingRight)+parseFloat(c.borderLeftWidth)+2)+'px';}   // no wider than its words
    return {t0:g.t0+at,d,k,e,who:y};});
  /* the sounds of the edit */
  const at=n=>SF.shots.find(g=>g.n===n).t0,H=(t,f)=>SF.hits.push({t,f}),thud=()=>{tone(62,1.3,.55,'sine',28);burst(420,40,1.1,.22);},whoosh=()=>burst(300,2600,.35,.22);
  SF.hits=[];H(.02,thud);H(at('arch'),whoosh);H(at('title')+.2,thud);
  for(const w of SF.words)if(w.k==='says')H(w.t0,()=>{if(w.who==='Ines 2'){tone(990,.09,.12,'square');tone(990,.09,.12,'square',0,.16);}else if(w.who==='Rosa'){burst(3200,700,.35,.2);tone(620,.07,.12,'square',0,.2);}else{tone(1250,.05,.12,'square');tone(1650,.06,.1,'square',0,.07);}});
  for(const n of ['five','three','one'])H(at(n)+.05,()=>{tone(180,.12,.4,'square',90);thud();});
  H(at('night')+3,()=>burst(5200,900,.6,.3));H(at('gap'),()=>{tone(110,2.2,.28,'sawtooth',420);burst(200,5200,2.2,.4);});H(at('black'),()=>{tone(48,2.4,1,'sine',26);burst(900,40,1.6,.8);});
}
window.__film={start:(d,o)=>sfStart(Object.assign({day:d},o)),step:sfStep,audio:filmAudio,renderAudio:filmAudioRender,
  info:()=>({t:+SF.t.toFixed(2),total:SF.total,shot:SF.g&&SF.g.n,mode:S.mode,bad:[...(SF.bad||[])].join(),note:SF.note,fw:SF.fw||'',p2:pilot2.visible,at:[pos.x,pos.y,pos.z].map(Math.round),gates:S.gates,turn:GD.corner?Math.round(GD.corner):0,gap:S.p2?Math.round(S.p2.gap):null,
    shots:SF.shots.map(g=>[g.n,+g.t0.toFixed(2),+g.d.toFixed(2)])})};
