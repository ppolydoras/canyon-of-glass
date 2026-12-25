/* The game moves from ppolydoras.github.io/canyon-of-glass to canyonofglass.com. The same files are served at both
   addresses, and every page loads this file first.
   At the old address it sends the visitor to the same page at the new one. A browser keeps saved progress separately for
   each address, so the progress goes along in the part of the link after #, which browsers never send to a server.
   At the new address it saves that progress before the game reads it, and takes it out of the address bar at once. */
(function(){
const MOVED=false;   // the switch: true sends everyone who opens the old address to the new one
const OLD='ppolydoras.github.io',FOLDER='/canyon-of-glass',NEW='canyonofglass.com',MARK='#progress=',MAX=400000;
const isObj=s=>{try{const v=JSON.parse(s);return !!v&&typeof v==='object'&&!Array.isArray(v);}catch(e){return false;}};
const flights=s=>{try{return Number(JSON.parse(s).runs)||0;}catch(e){return 0;}};

if(location.hostname===OLD){
  const q=new URLSearchParams(location.search);
  if(!MOVED||q.has('film')||q.has('debug'))return;
  let bag='';
  try{
    const all={};
    for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i),v=localStorage.getItem(k);if(/^cog-[a-z-]+$/.test(k)&&isObj(v))all[k]=v;}
    const pack=()=>MARK+encodeURIComponent(JSON.stringify(all));
    if(Object.keys(all).length)bag=pack();
    if(bag.length>MAX&&all['cog-net']){   // only a recorded flight that is still waiting to be sent can be this large
      const n=JSON.parse(all['cog-net']);n.pending=null;all['cog-net']=JSON.stringify(n);bag=pack();}
    if(bag.length>MAX)bag='';
  }catch(e){bag='';}
  // a link's own # part is kept, but never one that claims to be progress
  const own=location.hash.startsWith(MARK)?'':location.hash,to='https://'+NEW+(location.pathname.replace(FOLDER,'')||'/')+location.search;
  location.replace(to+(bag?bag+(own&&'&'+own.slice(1)):own));
  // the rest of this page must not start while the new one loads
  document.write('<p style="font:16px/1.5 sans-serif;color:#777;padding:24px">Canyon of Glass has moved to '+NEW+'. Taking you there…</p><plaintext hidden>');
  return;
}

if(location.hostname===NEW&&location.hash.startsWith(MARK)){
  const h=location.hash.slice(MARK.length),cut=h.indexOf('&'),bag=cut<0?h:h.slice(0,cut),own=cut<0?'':'#'+h.slice(cut+1);
  try{history.replaceState(null,'',location.pathname+location.search+own);}catch(e){}
  /* The progress is one set and is never mixed. It is used only if
     - the browser says the visitor came from the old address, so a link made by someone else cannot bring in a sign-in or progress;
     - and nothing is saved here yet, or more flights were finished at the old address than here. A second visit changes nothing. */
  try{
    if(bag.length>MAX||!document.referrer||new URL(document.referrer).hostname!==OLD)return;
    const all=JSON.parse(decodeURIComponent(bag)),keys=Object.keys(all),mine=Object.keys(localStorage).filter(k=>k.startsWith('cog-'));
    if(!keys.length||!keys.every(k=>/^cog-[a-z-]+$/.test(k)&&typeof all[k]==='string'&&isObj(all[k])))return;
    if(mine.length&&flights(all['cog-meta'])<=flights(localStorage.getItem('cog-meta')))return;
    mine.forEach(k=>localStorage.removeItem(k));
    keys.forEach(k=>localStorage.setItem(k,all[k]));
  }catch(e){}
}
})();
