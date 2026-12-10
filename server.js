const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const PORT=process.env.PORT||8080;
const DATA=process.env.DATA_FILE||path.join(__dirname,'data.json');
const ADMIN_PASS=process.env.ADMIN_PASSWORD||'Bm@111admin',ADMIN_USER=(process.env.ADMIN_USER||'bmadmin').toLowerCase();
const eq=(a,b)=>{a=Buffer.from(String(a));b=Buffer.from(String(b));return a.length===b.length&&crypto.timingSafeEqual(a,b)};
let db={users:{},tx:[],sessions:{},reqs:[]};
try{db=JSON.parse(fs.readFileSync(DATA))}catch{}
db.reqs=db.reqs||[];
const save=()=>fs.writeFile(DATA,JSON.stringify(db),()=>{});
const rnd=()=>crypto.randomInt(0,1e9)/1e9;
const hash=(p,s)=>crypto.scryptSync(p,s,32).toString('hex');
const WHEEL=[100,10,1000,50,5,500,20,2];
const WHEEL_CD=6*3600e3, SIGNUP=18,REF_BONUS=10;
function tx(u,amt,type){u.coins=Math.round((u.coins+amt)*100)/100;db.tx.unshift({t:Date.now(),user:u.name,amt,type,bal:u.coins});db.tx.length=Math.min(db.tx.length,2000)}
const send=(res,c,o)=>{res.writeHead(c,{'content-type':'application/json'});res.end(JSON.stringify(o))};
const body=req=>new Promise(r=>{let b='';req.on('data',d=>{b+=d;if(b.length>1e5)req.destroy()});req.on('end',()=>{try{r(JSON.parse(b||'{}'))}catch{r({})}})});
const pub=u=>({name:u.name,coins:u.coins,vip:u.vip||0,nextSpin:(u.lastSpin||0)+WHEEL_CD});
const auth=req=>{const t=(req.headers.authorization||'').replace('Bearer ','');const n=db.sessions[t];return n&&db.users[n]&&!db.users[n].banned?db.users[n]:null};
const isAdmin=req=>eq(req.headers['x-admin']||'',ADMIN_PASS);
const newTok=n=>{const t=crypto.randomBytes(24).toString('hex');db.sessions[t]=n;return t};
const types={'.html':'text/html;charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'};

// games: fair RNG, house edge ~4%
const games={
 dice(u,b,p){const target=Math.min(95,Math.max(5,+p.target||50));const roll=Math.floor(rnd()*10000)/100;const win=p.over?roll>100-target:roll<target;const mult=96/target;return{roll,win,payout:win?b*mult:0}},
 flip(u,b,p){const r=rnd()<.5?'H':'T';const win=r===p.pick;return{result:r,win,payout:win?b*1.96:0}},
 slots(u,b){const S=['🍒','🍋','🔔','⭐','💎','7️⃣'];const w=[30,25,18,12,8,4];const pick=()=>{let x=rnd()*97,i=0;for(;i<5&&x>=w[i];i++)x-=w[i];return S[i]};
  const r=[pick(),pick(),pick()];const m={'🍒':5,'🍋':8,'🔔':12,'⭐':20,'💎':40,'7️⃣':100};let mult=0;
  if(r[0]===r[1]&&r[1]===r[2])mult=m[r[0]]/3;else if(r[0]===r[1]||r[1]===r[2]||r[0]===r[2])mult=.5;
  return{reels:r,win:mult>1,payout:b*mult}},
};
const crash={}; // per-user crash rounds
function crashPoint(){const e=rnd();return Math.max(1,Math.floor(96/(1-e*0.9999))/100)}

http.createServer(async(req,res)=>{
 const url=new URL(req.url,'http://x');const p=url.pathname;
 if(p.startsWith('/api/')){
  const b=req.method==='POST'?await body(req):{};
  if(p==='/api/register'){const n=String(b.name||'').trim().toLowerCase();if(n===ADMIN_USER)return send(res,400,{error:'এই নাম আগে থেকেই আছে'});if(!/^[a-z0-9_]{3,20}$/.test(n)||String(b.password||'').length<4)return send(res,400,{error:'ইউজারনেম ৩-২০ অক্ষর (a-z, 0-9, _) ও পাসওয়ার্ড ৪+ অক্ষর দিন'});
   if(db.users[n])return send(res,400,{error:'এই নাম আগে থেকেই আছে'});const salt=crypto.randomBytes(8).toString('hex');
   const u=db.users[n]={name:n,salt,pw:hash(b.password,salt),coins:0,created:Date.now(),lastSpin:0,vip:0};tx(u,SIGNUP,'signup bonus');const inv=db.users[String(b.ref||'').toLowerCase()];if(inv&&inv!==u){u.ref=inv.name;tx(inv,REF_BONUS,'invite bonus: '+n)}save();return send(res,200,{token:newTok(n),user:pub(u)})}
  if(p==='/api/login'){const n=String(b.name||'').trim().toLowerCase();if(n===ADMIN_USER){return eq(b.password||'',ADMIN_PASS)?send(res,200,{admin:true,key:ADMIN_PASS}):send(res,400,{error:'ভুল ইউজারনেম বা পাসওয়ার্ড'})}const u=db.users[n];if(!u||hash(String(b.password||''),u.salt)!==u.pw)return send(res,400,{error:'ভুল ইউজারনেম বা পাসওয়ার্ড'});if(u.banned)return send(res,403,{error:'অ্যাকাউন্ট বন্ধ'});save();return send(res,200,{token:newTok(n),user:pub(u)})}
  if(p.startsWith('/api/admin/')){
   if(!isAdmin(req))return send(res,401,{error:'unauthorized'});
   if(p==='/api/admin/users'){const us=Object.values(db.users).map(u=>({name:u.name,coins:u.coins,banned:!!u.banned,created:u.created,vip:u.vip||0}));return send(res,200,{users:us,reqs:db.reqs.slice(0,200),tx:db.tx.slice(0,200),stats:{users:us.length,coins:us.reduce((a,u)=>a+u.coins,0)}})}
   if(p==='/api/admin/req'){const r=db.reqs.find(x=>x.id===b.id);if(!r||r.status!=='pending')return send(res,400,{error:'রিকোয়েস্ট পাওয়া যায়নি বা আগেই হয়ে গেছে'});
    const ru=db.users[r.user];if(b.action==='approve'){tx(ru,r.amount,'apply approved');r.status='success'}else r.status='failed';r.done=Date.now();save();return send(res,200,{status:r.status})}
   const u=db.users[String(b.name||'').toLowerCase()];if(!u)return send(res,404,{error:'ইউজার পাওয়া যায়নি'});
   if(p==='/api/admin/coins'){const a=+b.amount;if(!isFinite(a)||!a)return send(res,400,{error:'সংখ্যা দিন'});if(u.coins+a<0)return send(res,400,{error:'ব্যালেন্সের চেয়ে বেশি কাটা যাবে না'});tx(u,a,'admin '+(a>0?'grant':'deduct')+(b.note?': '+b.note:''));save();return send(res,200,{ok:1})}
   if(p==='/api/admin/ban'){u.banned=!u.banned;save();return send(res,200,{banned:u.banned})}
   if(p==='/api/admin/vip'){u.vip=Math.max(0,Math.min(10,+b.vip||0));save();return send(res,200,{ok:1})}
   if(p==='/api/admin/resetspin'){u.lastSpin=0;save();return send(res,200,{ok:1})}
   return send(res,404,{})}
  const u=auth(req);if(!u)return send(res,401,{error:'লগইন করুন'});
  if(p==='/api/me')return send(res,200,{user:pub(u),tx:db.tx.filter(t=>t.user===u.name).slice(0,50),wheel:WHEEL});
  if(p==='/api/apply'){const a=Math.floor(+b.amount);if(!(a>=1)||a>100000)return send(res,400,{error:'১ থেকে ১,০০,০০০ এর মধ্যে সংখ্যা দিন'});
   if(db.reqs.filter(x=>x.user===u.name&&x.status==='pending').length>=3)return send(res,400,{error:'আগের রিকোয়েস্ট শেষ হওয়া পর্যন্ত অপেক্ষা করুন'});
   db.reqs.unshift({id:crypto.randomBytes(5).toString('hex'),user:u.name,amount:a,note:String(b.note||'').slice(0,100),status:'pending',t:Date.now()});save();return send(res,200,{ok:1})}
  if(p==='/api/requests')return send(res,200,{reqs:db.reqs.filter(x=>x.user===u.name).slice(0,30)});
  if(p==='/api/spin'){if(Date.now()<(u.lastSpin||0)+WHEEL_CD)return send(res,400,{error:'এখনো সময় হয়নি',user:pub(u)});
   const i=crypto.randomInt(0,WHEEL.length);u.lastSpin=Date.now();tx(u,WHEEL[i],'lucky wheel');save();return send(res,200,{index:i,prize:WHEEL[i],user:pub(u)})}
  if(p==='/api/play/crash/start'){const bet=Math.floor(+b.bet);if(!(bet>=1)||bet>u.coins)return send(res,400,{error:'ব্যালেন্স কম / বেট ভুল'});if(crash[u.name])return send(res,400,{error:'রাউন্ড চলছে'});
   tx(u,-bet,'crash bet');crash[u.name]={bet,cp:crashPoint(),t0:Date.now()};save();return send(res,200,{user:pub(u)})}
  if(p==='/api/play/crash/state'||p==='/api/play/crash/cash'){const r=crash[u.name];if(!r)return send(res,400,{error:'রাউন্ড নেই'});
   const cur=Math.floor(Math.pow(Math.E,(Date.now()-r.t0)/1e3*0.12)*100)/100; // grows over time
   if(cur>=r.cp){delete crash[u.name];return send(res,200,{crashed:true,at:r.cp,user:pub(u)})}
   if(p.endsWith('cash')){delete crash[u.name];tx(u,r.bet*cur,'crash win x'+cur);save();return send(res,200,{cashed:true,mult:cur,payout:r.bet*cur,user:pub(u)})}
   return send(res,200,{mult:cur})}
  const m=p.match(/^\/api\/play\/(dice|flip|slots)$/);
  if(m){const bet=Math.floor(+b.bet);if(!(bet>=1)||bet>u.coins)return send(res,400,{error:'ব্যালেন্স কম / বেট ভুল'});
   tx(u,-bet,m[1]+' bet');const r=games[m[1]](u,bet,b);r.payout=Math.floor(r.payout*100)/100;if(r.payout)tx(u,r.payout,m[1]+' win');save();r.user=pub(u);return send(res,200,r)}
  return send(res,404,{error:'not found'})}
 let f=p==='/'?'/index.html':p==='/admin'?'/admin.html':p;
 const fp=path.join(__dirname,'public',path.normalize(f).replace(/^(\.\.[\/\\])+/,''));
 if(!fp.startsWith(path.join(__dirname,'public'))||!fs.existsSync(fp)||fs.statSync(fp).isDirectory()){res.writeHead(404);return res.end('404')}
 res.writeHead(200,{'content-type':types[path.extname(fp)]||'application/octet-stream'});fs.createReadStream(fp).pipe(res);
}).listen(PORT,'0.0.0.0',()=>console.log('bmbet111 on',PORT));
