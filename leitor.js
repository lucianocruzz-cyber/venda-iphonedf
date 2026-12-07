/* Leitor de aparelho pela tela Ajustes → Geral → Sobre: modelo, capacidade, série, nº do modelo, IMEI 1 e IMEI 2.
   Tudo roda no próprio celular; os arquivos do leitor ficam na pasta ocr/ deste app. */
(function(){
const BASE=new URL("./",location.href).href;

/* ---------- utilidades de imagem ----------
   Foto da câmera do iPhone vem "deitada" com a marca de rotação (EXIF); o <img> já aplica essa rotação,
   o createImageBitmap do Safari nem sempre aplica. Por isso a foto abre primeiro pelo <img>. */
async function carregarImagem(file){
  const u=URL.createObjectURL(file);
  try{
    const im=new Image(); im.decoding="async";
    await new Promise((ok,erro)=>{im.onload=ok;im.onerror=erro;im.src=u});
    try{await im.decode()}catch(e){}
    if(im.naturalWidth) return im;
  }catch(e){}finally{setTimeout(()=>URL.revokeObjectURL(u),30000)}
  try{return await createImageBitmap(file,{imageOrientation:"from-image"})}catch(e){}
  return await createImageBitmap(file);
}
function paraCanvas(img,max){
  const w=img.naturalWidth||img.width,h=img.naturalHeight||img.height,k=Math.min(1,max/Math.max(w,h));
  const c=document.createElement("canvas");c.width=Math.round(w*k);c.height=Math.round(h*k);
  const x=c.getContext("2d");x.imageSmoothingEnabled=true;x.imageSmoothingQuality="high";
  x.drawImage(img,0,0,c.width,c.height);return c;
}
/* a tela está escura (modo escuro)? olha só o meio da foto, onde está a tela, e não a mesa/fundo em volta */
function telaEscura(src){
  const x=src.getContext("2d"),w=src.width,h=src.height;
  const d=x.getImageData(Math.round(w*.2),Math.round(h*.2),Math.max(1,Math.round(w*.6)),Math.max(1,Math.round(h*.6))).data;
  let s=0,n=0;for(let i=0;i<d.length;i+=16){s+=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2];n++}
  return s/n<110;
}
/* Prepara a foto para o leitor: gira se pedir, passa para cinza, inverte se pedir e realça o texto
   comparando cada ponto com a média em volta dele (o que é mais escuro que o fundo vira preto). Assim o texto cinza da tela Sobre (os valores: série, IMEI)
   não some na foto, mesmo com reflexo ou tela mais clara de um lado. */
function preparar(src,graus,inverter,simples){
  const rot=graus%180!==0, c=document.createElement("canvas");
  c.width=rot?src.height:src.width;c.height=rot?src.width:src.height;
  const x=c.getContext("2d");
  if(graus){x.translate(c.width/2,c.height/2);x.rotate(graus*Math.PI/180);x.drawImage(src,-src.width/2,-src.height/2);x.setTransform(1,0,0,1,0,0)}
  else x.drawImage(src,0,0);
  const W=c.width,H=c.height,d=x.getImageData(0,0,W,H),p=d.data,g=new Float32Array(W*H);
  for(let i=0,j=0;j<g.length;i+=4,j++){const v=0.299*p[i]+0.587*p[i+1]+0.114*p[i+2];g[j]=inverter?255-v:v}
  if(W*H<2e7){const b=new Float32Array(g.length);for(let y=1;y<H-1;y++)for(let xx=1;xx<W-1;xx++){const j=y*W+xx;
    b[j]=(g[j]*4+g[j-1]*2+g[j+1]*2+g[j-W]*2+g[j+W]*2+g[j-W-1]+g[j-W+1]+g[j+W-1]+g[j+W+1])/16}
    for(let y=1;y<H-1;y++)for(let xx=1;xx<W-1;xx++){const j=y*W+xx;g[j]=b[j]}}
  if(simples){for(let j=0;j<g.length;j++){const k=j*4;p[k]=p[k+1]=p[k+2]=g[j];p[k+3]=255}x.putImageData(d,0,0);return c}
  // soma acumulada para tirar a média de uma janela em volta de cada ponto
  const S=new Float64Array((W+1)*(H+1));
  for(let y=0;y<H;y++){let lin=0;for(let xx=0;xx<W;xx++){lin+=g[y*W+xx];S[(y+1)*(W+1)+xx+1]=S[y*(W+1)+xx+1]+lin}}
  const r=Math.max(8,Math.round(Math.max(W,H)/70));
  for(let y=0;y<H;y++){const y0=Math.max(0,y-r),y1=Math.min(H,y+r+1);
    for(let xx=0;xx<W;xx++){const x0=Math.max(0,xx-r),x1=Math.min(W,xx+r+1);
      const m=(S[y1*(W+1)+x1]-S[y0*(W+1)+x1]-S[y1*(W+1)+x0]+S[y0*(W+1)+x0])/((y1-y0)*(x1-x0));
      let v=255+(g[y*W+xx]-m)*4;v=v<0?0:v>255?255:v;const k=(y*W+xx)*4;p[k]=p[k+1]=p[k+2]=v;p[k+3]=255}}
  x.putImageData(d,0,0);return c;
}

/* ---------- leitura com IA (Claude) ----------
   Usa a conta do Claude de quem está com o app aberto. Sem conta/sem permissão: cai no leitor do próprio celular. */
const iaP=(window.claude&&window.claude.use)?window.claude.use("sample").then(s=>s||null).catch(()=>null):Promise.resolve(null);
let iaNegada=false;
async function fotoParaIA(img,lim){
  let max=1800,q=.85,blob=null;
  for(let t=0;t<4;t++){const c=paraCanvas(img,max);blob=await new Promise(ok=>c.toBlob(ok,"image/jpeg",q));
    if(!lim.maxBytes||blob.size<=lim.maxBytes*.95)break;max=Math.round(max*.75);q=.75}
  return blob;
}
const PROMPT_IA=`Você lê etiquetas e telas de celulares para uma loja. As fotos podem ser: tela Ajustes > Geral > Sobre do iPhone (parte de cima ou de baixo), tela do *#06#, tela "Sobre o telefone" do Android, ou a etiqueta da caixa do aparelho (iPhone, Xiaomi/POCO/Redmi, Samsung, Motorola etc.).
Junte o que aparecer em TODAS as fotos e responda SÓ com um JSON neste formato:
{"marca":"","modelo":"","capacidade":"","cor":"","serie":"","nModelo":"","imei1":"","imei2":""}
Regras:
- modelo: nome comercial, ex.: "iPhone 15 Pro Max", "POCO C85", "Galaxy A15". Sem capacidade nem cor.
- capacidade: armazenamento (ROM), ex.: "256GB" ou "1TB". Nunca a RAM.
- cor: só se estiver escrita (ex.: "Black", "Preto"); senão "".
- serie: número de série (Série / Serial / SN / S/N), exatamente como escrito.
- nModelo: número do modelo (ex.: "MU773LL/A", "25078PC3EG", "SM-A155M").
- imei1 e imei2: só os 15 dígitos, sem espaços. IMEI 1 = rótulo "IMEI" ou "IMEI1"; IMEI 2 = "IMEI2". Ignore EID, ICCID e MEID.
- Copie cada caractere com cuidado. Se algum caractere estiver ilegível, deixe o campo "". Nunca invente nem complete números.`;
async function lerComIA(files,status){
  if(iaNegada) return null;
  const s=await iaP; if(!s) return null;
  const lim=await s.limits().catch(()=>null); if(!lim||!lim.images) return null;
  const imgs=[];
  for(const f of files.slice(0,lim.images.maxCount||4)){const im=await carregarImagem(f);imgs.push(await fotoParaIA(im,lim.images));if(im.close)im.close()}
  const pedir=async tier=>{status(tier==="quick"?"Lendo com IA…":"Conferindo com IA…");return s.json(PROMPT_IA,{images:imgs,modelTier:tier})};
  let j;
  try{j=await pedir("quick")}catch(e){if(e&&e.code==="not_granted")iaNegada=true;return null}
  const ok15=v=>/^\d{15}$/.test(v||"")&&luhn(v);
  const limpa=o=>{o=o&&typeof o==="object"?o:{};const d=v=>String(v||"").replace(/\D/g,"");
    return {marca:String(o.marca||"").trim(),modelo:String(o.modelo||"").trim(),cap:String(o.capacidade||"").toUpperCase().replace(/\s+/g,""),cor:String(o.cor||"").trim(),
      serie:String(o.serie||"").toUpperCase().replace(/^(S\/?N|SERIAL|S[EÉ]RIE)[:\s]*/,"").replace(/\s+/g,""),nModelo:String(o.nModelo||"").toUpperCase().replace(/\s+/g,""),imei1:d(o.imei1),imei2:d(o.imei2)}};
  let r=limpa(j);
  // IMEI que não fecha a conta (Luhn): pede de novo com a IA mais cuidadosa
  if((r.imei1&&!ok15(r.imei1))||(r.imei2&&!ok15(r.imei2))){try{const r2=limpa(await pedir("default"));["imei1","imei2"].forEach(k=>{if(ok15(r2[k]))r[k]=r2[k]});["serie","nModelo","modelo","cap"].forEach(k=>{if(!r[k]&&r2[k])r[k]=r2[k]})}catch(e){}}
  const out={votos:{},baixo:!!(r.imei1||r.imei2),errado:0,ia:true};
  let nome=r.modelo; if(nome&&r.marca&&!new RegExp(r.marca,"i").test(nome)&&!/^iphone/i.test(nome)) nome=r.marca+" "+nome;
  if(/^iphone/i.test(nome)){const n=normNome(nome);if(n)nome=n}
  if(nome){out.modelo=nome;out.cor=r.cor;out.votos.modelo=3}
  if(/^\d+(GB|TB)$/.test(r.cap)){out.cap=r.cap;out.votos.cap=3}
  if(r.serie&&/^[A-Z0-9\/\-]{6,20}$/.test(r.serie)){out.serie=r.serie;out.votos.serie=3}
  if(r.nModelo&&/^[A-Z0-9\/\-]{4,16}$/.test(r.nModelo)){out.nModelo=r.nModelo;out.votos.nModelo=3}
  for(const k of ["imei1","imei2"]){if(ok15(r[k])){out[k]=r[k];out.votos[k]=3}else if(r[k])out.errado++}
  if(out.imei1&&out.imei1===out.imei2){delete out.imei2}
  return out;
}

/* ---------- texto (tela Sobre) ---------- */
let ocr=null;
function leitorTexto(status){
  if(!window.Tesseract) return Promise.reject(new Error("O leitor de texto não carregou. Feche e abra o app de novo."));
  if(!ocr){
    status("Preparando o leitor de texto (só demora na primeira vez)…");
    // o arquivo do idioma fica como .wasm (tipo que o app serve); o "?f=" faz o leitor pedir exatamente esse arquivo
    ocr=Tesseract.createWorker("por",1,{workerPath:BASE+"ocr/worker.min.js",corePath:BASE+"ocr/",langPath:BASE+"ocr/por-traineddata.gz.wasm?f=",gzip:false,workerBlobURL:false,cacheMethod:"none"})
      .catch(e=>{ocr=null;throw new Error("O leitor de texto não abriu. Verifique a internet e tente de novo.")});
  }
  return ocr;
}
function luhn(s){let t=0;for(let i=0;i<s.length;i++){let n=+s[s.length-1-i];if(i%2){n*=2;if(n>9)n-=9}t+=n}return t%10===0}
const CAPS=["16","32","64","128","256","512"];
/* nº do modelo da Apple: M/N/F/P + 3 letras/números + 1 número + região (1 a 3 letras) + "/A". Ex.: MLPF3BZ/A, MU773LL/A */
function normNModelo(t){
  t=t.toUpperCase().replace(/[^A-Z0-9\/]/g,"");const m=t.match(/([A-Z0-9]{5,9})\/[A-Z4]?/);if(!m)return "";
  let c=m[1];
  const fixDig=x=>({O:"0",Q:"0",D:"0",I:"1",L:"1",S:"5",B:"8",Z:"2",G:"6",T:"7"}[x]||x), fixLet=x=>({0:"O",1:"L",2:"Z",5:"S",6:"B",8:"B",4:"A",7:"T"}[x]||x);
  const tenta=c=>{if(c.length<6||c.length>8)return "";
    for(let reg=1;reg<=3;reg++){const base=c.slice(0,c.length-reg);if(base.length!==5)continue;
      const p=[...base].map((x,i)=>i===0?x:(i===4?fixDig(x):x.replace("O","0").replace("I","1"))).join(""), r=[...c.slice(-reg)].map(fixLet).join("");
      if(/^[MNFP][A-Z0-9]{3}\d$/.test(p)&&/^[A-Z]{1,3}$/.test(r)) return p+r+"/A"}
    return ""};
  let v=tenta(c); if(!v&&c.length>7) v=tenta(c.replace(/O0|0O/,"0"))||tenta(c.slice(1));
  return v;
}
function normSerie(t){let s=t.toUpperCase().replace(/[^A-Z0-9]/g,"");
  if(s.length===13||s.length===11) s=s.replace(/(QO|OQ)/,"Q");
  if(s.length===11&&(s.match(/I/g)||[]).length===1) s=s.replace("I","");
  s=s.replace(/O/g,"0").replace(/I/g,"1");                 // série da Apple não usa O nem I
  return (s.length===10||s.length===12)&&/\d/.test(s)&&/[A-Z]/.test(s)?s:"";}
function normCap(t){const m=t.toUpperCase().replace(/\s+/g,"").match(/(\d{1,4})(GB|TB|G8|6B)/);if(!m)return "";
  if(m[2]==="TB"||/^[12]$/.test(m[1])&&/T/.test(m[2])) return m[1]+"TB";
  const d=m[1]; if(CAPS.includes(d)) return d+"GB";
  const c=CAPS.slice().sort((a,b)=>b.length-a.length).find(x=>d.startsWith(x)||d.endsWith(x)); return c?c+"GB":"";}
const reIph=/i?Phone\s*(1[0-7]|[2-9]|SE|XS|XR|X|Air)(\s*(Pro\s*Max|Pro|Plus|Max|mini|e))?\b/i;
function normNome(t){const m=t.match(reIph);if(!m)return "";let n=m[1].toUpperCase()==="AIR"?"Air":m[1].toUpperCase();
  let suf=m[3]?m[3].replace(/\s+/g," ").toLowerCase():"";suf={"pro max":"Pro Max",pro:"Pro",plus:"Plus",max:"Max",mini:"mini",e:"e"}[suf]||"";
  if(n==="XS"&&suf==="Max")return "iPhone XS Max";return "iPhone "+n+(suf?" "+suf:"");}

/* Lê o texto de UMA leitura e devolve os candidatos de cada campo (a votação entre várias leituras escolhe o certo) */
function lerSobre(texto){
  const c={modelo:[],cap:[],serie:[],nModelo:[],imei1:[],imei2:[],solto:[],meid:[],errado:0,baixo:false};
  const linhas=texto.split(/\n+/).map(l=>l.trim()).filter(Boolean);
  const valorDe=(i,re)=>{const l=linhas[i];const v=l.replace(re,"").trim();return v||(linhas[i+1]||"")};
  linhas.forEach((l,i)=>{
    if(/nome do modelo|model name/i.test(l)){const v=normNome(valorDe(i,/.*(nome do model[oa0]|model name)/i));if(v)c.modelo.push(v)}
    else if(reIph.test(l)&&!/^nome\s/i.test(l)){const v=normNome(l);if(v)c.modelo.push(v)}
    if(/capacidade|capacity/i.test(l)){const v=normCap(valorDe(i,/.*(capacidade|capacity)/i));if(v)c.cap.push(v)}
    if(/n[uú]mero do model|model number|\/A\b/i.test(l)){const v=normNModelo(l.replace(/.*(model[oa0]|number)/i,""));if(v)c.nModelo.push(v)}
    if(/s[eé]rie|serial/i.test(l)){const v=normSerie(valorDe(i,/.*(s[eé]rie|serial(\s*number)?)/i));if(v)c.serie.push(v)}
  });
  // IMEIs (parte de baixo da tela Sobre, ou a tela do *#06#)
  const digitos=t=>t.replace(/[Oo]/g,"0").replace(/[Il|!]/g,"1").replace(/S/g,"5").replace(/B/g,"8").replace(/Z/g,"2");
  const rotulo=/[I1l|!]\s?M\s?[E3]\s?[I1l|!]|MEID|IMEI/i, rot2=/[I1l|!]\s?M\s?[E3]\s?[I1l|!]\s*2/i;
  const numeroDaLinha=l=>l.split(/\s+/).filter(t=>{const n=(t.match(/\d/g)||[]).length;return n&&n>=t.replace(/[^A-Za-z0-9]/g,"").length*0.6}).map(t=>digitos(t).replace(/\D/g,"")).join("");
  linhas.forEach((l,i)=>{
    if(rotulo.test(l)||/\bEID\b/i.test(l)) c.baixo=true;
    if(/\b(EID|ICCID)\b/i.test(l)) return;
    let d=numeroDaLinha(l);
    if(!d&&i+1<linhas.length&&rotulo.test(l)) d=numeroDaLinha(linhas[i+1]);
    if(!d) return;
    if(/MEID/i.test(l)){if(d.length===14)c.meid.push(d);return}
    if(d.length<14||d.length>16) return;
    const v=[d.slice(0,15),d.slice(-15)].find(x=>x.length===15&&luhn(x));
    if(!v){if(rotulo.test(l)||d.length===15)c.errado++;return}
    if(rot2.test(l)) c.imei2.push(v); else if(rotulo.test(l)) c.imei1.push(v); else c.solto.push(v);
  });
  return c;
}
/* Votação: junta as leituras e escolhe, em cada campo, o valor que mais se repete */
function votar(lista){
  const conta=k=>{const m=new Map();lista.forEach(c=>new Set(c[k]).forEach(v=>m.set(v,(m.get(v)||0)+1)));return m};
  const melhor=(m,bonus)=>{let bv="",bs=0;m.forEach((n,v)=>{const s=n+(bonus?bonus(v):0);if(s>bs){bs=s;bv=v}});return [bv,bs]};
  const r={votos:{}};
  for(const k of ["modelo","cap","serie","nModelo"]){const [v,n]=melhor(conta(k));if(v){r[k]=v;r.votos[k]=n}}
  // nome do modelo "iPhone 12" e "iPhone 12 mini": se o mais longo também apareceu, fica com ele
  if(r.modelo){const m=conta("modelo");m.forEach((n,v)=>{if(v!==r.modelo&&v.startsWith(r.modelo+" ")&&n>=r.votos.modelo-1){r.modelo=v}})}
  const meids=conta("meid"), [meid,nm]=melhor(meids);
  const tac=v=>/^(35|01|86|99)/.test(v)?0.5:-1;          // IMEI de iPhone quase sempre começa com 35 ou 01
  const c1=conta("imei1"), c2=conta("imei2"), cs=conta("solto");
  const todos=new Map();[c1,c2,cs].forEach(m=>m.forEach((n,v)=>todos.set(v,(todos.get(v)||0)+n)));
  // IMEI 1: o MEID é o IMEI 1 sem o último dígito, então ele confirma o IMEI 1
  const b1=v=>tac(v)+(meid&&tac(meid)>0&&v.startsWith(meid)?2:0)+(c2.has(v)?-1.5:0);
  let [i1,s1]=melhor(new Map([...c1,...[...cs].filter(([v])=>!c1.has(v))]),b1);
  const meidOk=meid&&tac(meid)>0;
  if(meidOk&&(!i1||!i1.startsWith(meid))){const m=[...todos.keys()].find(v=>v.startsWith(meid));if(m){i1=m;s1=3}else if(!i1&&nm>=2){for(let k=0;k<10;k++)if(luhn(meid+k)){i1=meid+k;s1=1;break}}}
  if(i1&&tac(i1)<0&&s1<3){const alt=[...todos.keys()].filter(v=>v!==i1&&tac(v)>0&&!c2.has(v));if(alt.length){i1=alt[0];s1=1}}
  if(i1){r.imei1=i1;r.votos.imei1=s1}
  const [i2,s2]=melhor(new Map([...c2,...[...cs]].filter(([v])=>v!==i1)),v=>tac(v));
  if(i2){r.imei2=i2;r.votos.imei2=s2}
  r.baixo=lista.some(c=>c.baixo); r.errado=lista.reduce((t,c)=>t+c.errado,0);
  return r;
}

/* recorta só a parte da foto onde tem texto e amplia: foto tirada de longe vira letra grande */
function caixaDoTexto(data,base){
  let x0=1e9,y0=1e9,x1=-1,y1=-1,n=0;
  (data.blocks||[]).forEach(b=>(b.paragraphs||[]).forEach(p=>(p.lines||[]).forEach(l=>(l.words||[]).forEach(w=>{
    if(w.confidence<55||(w.text||"").replace(/[^A-Za-z0-9]/g,"").length<2)return;const q=w.bbox;
    x0=Math.min(x0,q.x0);y0=Math.min(y0,q.y0);x1=Math.max(x1,q.x1);y1=Math.max(y1,q.y1);n++}))));
  if(n<3){return {x:base.width*.12,y:base.height*.12,w:base.width*.76,h:base.height*.76}}   // não achou texto: pega o meio
  const mx=(x1-x0)*.06+20,my=(y1-y0)*.04+20;
  const x=Math.max(0,x0-mx),y=Math.max(0,y0-my);return {x,y,w:Math.min(base.width,x1+mx)-x,h:Math.min(base.height,y1+my)-y};
}
function recortar(img,cx,k,largura){
  const W=img.naturalWidth||img.width,H=img.naturalHeight||img.height;
  const sx=cx.x/k,sy=cx.y/k,sw=Math.min(W-sx,cx.w/k),sh=Math.min(H-sy,cx.h/k);
  let e=largura/sw; if(sh*e>3600)e=3600/sh;
  const c=document.createElement("canvas");c.width=Math.max(1,Math.round(sw*e));c.height=Math.max(1,Math.round(sh*e));
  const x=c.getContext("2d");x.imageSmoothingEnabled=true;x.imageSmoothingQuality="high";x.drawImage(img,sx,sy,sw,sh,0,0,c.width,c.height);return c;
}
/* lê cada valor sozinho: recorta a linha (série, nº do modelo, IMEI, MEID), amplia e lê aceitando só os caracteres daquele campo */
const SO_LETRAS="ABCDEFGHJKLMNPQRSTUVWXYZ0123456789";
async function lerCampos(w,data,cv){
  const c={modelo:[],cap:[],serie:[],nModelo:[],imei1:[],imei2:[],solto:[],meid:[],errado:0,baixo:false};
  const L=[];(data.blocks||[]).forEach(b=>(b.paragraphs||[]).forEach(p=>(p.lines||[]).forEach(l=>L.push(l))));
  const campos=[["serie",/s[eé]rie|serial/i,SO_LETRAS],["nModelo",/n[uú]mero do model|model number/i,SO_LETRAS+"/"],
    ["imei2",/[I1l|!]\s?M\s?[E3]\s?[I1l|!]\s*2/i,"0123456789 "],["imei1",/^(?!.*MEID)[^A-Za-z]*[I1l|!]\s?M\s?[E3]\s?[I1l|!](?!\s*2)/i,"0123456789 "],["meid",/MEID/i,"0123456789 "]];
  const tarefas=[];
  for(const [k,re,wl] of campos){
    const i=L.findIndex(l=>re.test(l.text||""));if(i<0)continue;
    const l=L[i], ws=(l.words||[]), lab=ws.findIndex(x=>re.test(x.text)||/s[eé]rie|modelo|IME|MEID/i.test(x.text));
    let vw=ws.slice(lab+1).filter(x=>(x.text||"").replace(/[^A-Za-z0-9]/g,"").length>=1);
    const tam=vw.map(x=>x.text).join("").replace(/[^A-Za-z0-9]/g,"").length;
    if(tam<6&&L[i+1]&&!campos.some(([,r2])=>r2.test(L[i+1].text||""))) vw=(L[i+1].words||[]);   // valor caiu na linha de baixo
    if(!vw.length)continue;
    let x0=1e9,y0=1e9,x1=-1,y1=-1;vw.forEach(x=>{x0=Math.min(x0,x.bbox.x0);y0=Math.min(y0,x.bbox.y0);x1=Math.max(x1,x.bbox.x1);y1=Math.max(y1,x.bbox.y1)});
    const h=y1-y0;if(h<4)continue;
    const px=h*.8,py=h*.45, sx=Math.max(0,x0-px),sy=Math.max(0,y0-py),sw=Math.min(cv.width,x1+px)-sx,sh=Math.min(cv.height,y1+py)-sy;
    const e=Math.min(4,70/h), o=document.createElement("canvas");o.width=Math.round(sw*e)+40;o.height=Math.round(sh*e)+40;
    const x=o.getContext("2d");x.fillStyle="#fff";x.fillRect(0,0,o.width,o.height);x.imageSmoothingQuality="high";x.drawImage(cv,sx,sy,sw,sh,20,20,sw*e,sh*e);
    tarefas.push([k,wl,o]);
  }
  if(!tarefas.length) return null;
  try{
    for(const [k,wl,o] of tarefas){
      await w.setParameters({tessedit_pageseg_mode:"7"});
      const t=((await w.recognize(o)).data.text||"").trim();
      if(k==="serie"){const v=normSerie(t.replace(/^.*?(s[eé]rie|serial)/i,""));if(v)c.serie.push(v)}
      else if(k==="nModelo"){const v=normNModelo(t);if(v)c.nModelo.push(v)}
      else{const d=t.replace(/\D/g,"");c.baixo=true;
        if(k==="meid"){if(d.length===14)c.meid.push(d)}
        else{const v=[d.slice(0,15),d.slice(-15)].find(z=>z.length===15&&luhn(z));if(v)c[k].push(v);else c.errado++}}
    }
  }finally{await w.setParameters({tessedit_pageseg_mode:"6"})}
  return c;
}
function montaNomeIA(r){return r.modelo+(r.cap?" "+r.cap:"")+(r.cor?" "+r.cor:"")}
const pronto=r=>r.baixo?!!(r.imei1&&r.imei2&&r.votos.imei1>=2&&r.votos.imei2>=2):!!(r.modelo&&r.serie&&r.nModelo&&r.votos.serie>=2&&r.votos.nModelo>=2&&r.votos.modelo>=2);

/* ---------- interface: botão "Ler aparelho" em cada aparelho ---------- */
function marcar(el,v,duvida){if(!el||!v)return false;el.value=v;el.classList.add("lido");el.classList.toggle("duvida",!!duvida);el.dispatchEvent(new Event("input",{bubbles:true}));return true}
const ESCONDE="position:absolute;width:1px;height:1px;opacity:0;overflow:hidden;clip:rect(0 0 0 0);pointer-events:none";
if(!document.getElementById("leitorCss")){const st=document.createElement("style");st.id="leitorCss";
  st.textContent=`input.lido.duvida{border-color:#d97706;box-shadow:0 0 0 2px rgba(217,119,6,.35)}.leitor-lista{display:flex;flex-wrap:wrap;gap:6px;font-size:13px}.leitor-lista span{padding:3px 8px;border-radius:99px;border:1px solid var(--line,#ccc)}.leitor-lista span.ok{border-color:var(--go,#15803d);color:var(--go,#15803d)}.leitor-lista span.dv{border-color:#d97706;color:#b45309}`;
  document.head.appendChild(st)}
function montarLeitor(box,alvo){
  const id="l"+Math.random().toString(36).slice(2,8);
  box.innerHTML=`<button type="button" class="btn leitor-abrir">📷 Ler aparelho</button>
    <div class="leitor" hidden style="position:relative">
      <div class="hint">No aparelho: <b>Ajustes → Geral → Sobre</b>. Tire foto da <b>parte de cima</b> e depois role e tire da <b>parte de baixo</b> (IMEI). Pode ser de qualquer distância, só não deixe reflexo em cima dos números.<br>Se o IMEI não sair: disque <b>*#06#</b> no aparelho e tire foto dessa tela.</div>
      <div class="leitor-lista"></div>
      <label class="btn leitor-cam" for="${id}c">📷 Tirar foto – parte de cima</label>
      <label class="btn" for="${id}i">Importar fotos (prints ou fotos)</label>
      <input id="${id}c" type="file" accept="image/*" capture="environment" style="${ESCONDE}">
      <input id="${id}i" type="file" accept="image/*" multiple style="${ESCONDE}">
      <div class="leitor-status" aria-live="polite"></div>
    </div>`;
  const painel=box.querySelector(".leitor"), st=box.querySelector(".leitor-status"), cam=box.querySelector(".leitor-cam"), lista=box.querySelector(".leitor-lista");
  const status=(t,k)=>{st.textContent=t;st.className="leitor-status "+(k||"")};
  const CAMPOS=[["aparelho","Modelo"],["serie","Série"],["modelo","Nº modelo"],["imei1","IMEI 1"],["imei2","IMEI 2"]];
  const atualizaLista=()=>{const a=alvo();lista.innerHTML=CAMPOS.map(([k,t])=>{const el=a[k],v=el&&el.value;return `<span class="${v?(el.classList.contains("duvida")?"dv":"ok"):""}">${v?(el.classList.contains("duvida")?"⚠︎ ":"✓ "):"○ "}${t}</span>`}).join("")};
  const proxima=()=>{const a=alvo(),cima=a.aparelho.value&&a.serie.value,baixo=a.imei1.value&&a.imei2.value;
    cam.textContent=cima&&!baixo?"📷 Tirar foto – parte de baixo (IMEI)":!cima&&baixo?"📷 Tirar foto – parte de cima":cima&&baixo?"📷 Tirar outra foto":"📷 Tirar foto – parte de cima";
    cam.classList.toggle("go",!!(cima&&!baixo))};
  box.querySelector(".leitor-abrir").addEventListener("click",()=>{painel.hidden=!painel.hidden;if(!painel.hidden){atualizaLista();proxima();leitorTexto(()=>{}).catch(()=>{})}});  // já deixa o leitor carregando
  const aplicar=(r)=>{const a=alvo(),feito=[],dv=k=>(r.votos[k]||0)<2;
    if(r.modelo){if(marcar(a.aparelho,r.ia?montaNomeIA(r):r.modelo+(r.cap?" "+r.cap:""),dv("modelo")))feito.push("modelo")}
    else if(r.cap&&a.aparelho&&a.aparelho.value&&!/\d+\s*(GB|TB)/i.test(a.aparelho.value)){marcar(a.aparelho,a.aparelho.value.trim()+" "+r.cap);feito.push("capacidade")}
    if(marcar(a.serie,r.serie,dv("serie")))feito.push("série");
    if(marcar(a.imei1,r.imei1,dv("imei1")))feito.push("IMEI 1");
    if(marcar(a.imei2,r.imei2,dv("imei2")))feito.push("IMEI 2");
    if(marcar(a.modelo,r.nModelo,dv("nModelo")))feito.push("nº do modelo");
    return feito};
  async function lerUma(w,img,qual){
    const base=paraCanvas(img,2200), esc=telaEscura(base), k=base.width/(img.naturalWidth||img.width), lidas=[];
    const rec=async cv=>{const {data}=await w.recognize(cv);lidas.push(lerSobre(data.text||""));return data};
    status("Lendo a foto"+qual+"…");
    const d1=await rec(preparar(base,0,esc));
    const cx=caixaDoTexto(d1,base);
    // leituras de novo com zoom no texto, de jeitos diferentes; a votação escolhe o que se repete
    const zoom=[()=>preparar(recortar(img,cx,k,1600),0,esc),()=>preparar(recortar(img,cx,k,1600),0,esc,true),()=>preparar(recortar(img,cx,k,2200),0,esc),
      ()=>preparar(recortar(img,cx,k,1200),0,esc,true),()=>preparar(base,0,esc,true),()=>preparar(recortar(img,cx,k,1600),0,!esc)];
    for(let i=0;i<zoom.length;i++){
      const r=votar(lidas); if(i>=2&&pronto(r)) break;
      status("Conferindo os números"+qual+"… ("+(i+2)+")");
      const cv=zoom[i](), d=await rec(cv);
      if(i<2){const cc=await lerCampos(w,d,cv);if(cc){lidas.push(cc);lidas.push(cc)}}   // leitura campo a campo vale 2 votos
    }
    let r=votar(lidas);
    if(!r.modelo&&!r.serie&&!r.imei1&&!r.imei2){   // nada: talvez a foto esteja deitada
      for(const g of [90,270,180]){status("Girando a foto"+qual+"…");await rec(preparar(base,g,esc));r=votar(lidas);if(r.modelo||r.serie||r.imei1)break}}
    return r;
  }
  async function ler(files){
    const w=await leitorTexto(status), juntos=[];
    for(let n=0;n<files.length;n++){
      const qual=files.length>1?" ("+(n+1)+" de "+files.length+")":"";
      status("Abrindo a foto"+qual+"…");
      let img;try{img=await carregarImagem(files[n])}catch(e){throw new Error("Não consegui abrir a foto. Tire de novo ou use Importar fotos.")}
      juntos.push(await lerUma(w,img,qual));
      if(img.close) img.close();
    }
    const t={votos:{},baixo:false,errado:0};
    juntos.forEach(r=>{Object.keys(r).forEach(k=>{if(k==="votos")return;if(k==="baixo"){t.baixo=t.baixo||r.baixo;return}if(k==="errado"){t.errado+=r.errado;return}
      if(r[k]&&(!t[k]||(r.votos[k]||0)>(t.votos[k]||0))){t[k]=r[k];t.votos[k]=r.votos[k]}})});
    return t;
  }
  async function processar(files){
    if(!files.length) return;
    status("Foto recebida. Lendo…");
    try{
      let r=null;
      try{r=await lerComIA(files,status)}catch(e){r=null}
      if(!r||(!r.modelo&&!r.serie&&!r.imei1&&!r.imei2)) r=await ler(files);   // sem IA (ou IA não leu): leitor do celular
      const feito=aplicar(r), a=alvo();
      atualizaLista(); proxima();
      if(!feito.length){status(r.errado?"Os números da foto saíram borrados. Tire de novo, de frente e sem reflexo em cima dos números.":"Não consegui ler a foto. Tire de frente, sem reflexo, com a tela aparecendo inteira.","bad");return}
      const falta=CAMPOS.filter(([k])=>!(a[k]&&a[k].value)).map(([,t])=>t), duv=CAMPOS.filter(([k])=>a[k]&&a[k].classList.contains("duvida")).map(([,t])=>t);
      const cima=a.aparelho.value&&a.serie.value, baixo=a.imei1.value&&a.imei2.value;
      let msg="Li: "+feito.join(", ")+".";
      if(duv.length) msg+=" Confira o que ficou amarelo ("+duv.join(", ")+").";
      if(cima&&!baixo) msg+=" Agora role a tela até o IMEI e tire a foto da parte de baixo.";
      else if(!cima&&baixo) msg+=" Agora tire a foto da parte de cima (modelo e série).";
      else if(a.imei1.value&&!a.imei2.value) msg+=" O IMEI 2 não saiu: tire a foto da parte de baixo de novo, mais perto (ou disque *#06#).";
      else if(!falta.length&&!duv.length) msg+=r.cor?" Pronto! Confira os dados.":" Pronto! Só falta digitar a cor.";
      else if(!falta.length) msg+=" Se estiver igual à tela do aparelho, está pronto.";
      status(msg,falta.length||duv.length?"bad":"ok");
    }catch(e){status((e&&e.message)||"Não consegui ler a foto. Tente de novo ou preencha à mão.","bad")}
  }
  box.querySelector("#"+id+"c").addEventListener("change",e=>{const fs=[...e.target.files];e.target.value="";processar(fs)});
  box.querySelector("#"+id+"i").addEventListener("change",e=>{const fs=[...e.target.files];e.target.value="";processar(fs)});
  // digitou à mão: some o amarelo
  Object.values(alvo()).forEach(el=>el&&el.addEventListener("input",ev=>{if(ev.isTrusted){el.classList.remove("duvida");atualizaLista();proxima()}}));
}
window.montarLeitor=montarLeitor;
})();
