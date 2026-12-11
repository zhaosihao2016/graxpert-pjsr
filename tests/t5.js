
const fs = require("fs"), vm = require("vm");
const SRC = fs.readFileSync("C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/GraXpertBridge.js","utf8");
const FITS = "C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_ref/sample.fits";
const written = [];
const sandbox = {
  console:{writeln(){},warningln(){},abortEnabled:false,abortRequested:false},
  CoreApplication:{os:"Windows",userName:"T",homeDir:"C:/Users/T/"},
  Engine:{localAppDataPath:"C:/Users/T/AppData/Local",arguments:"x"},
  DataType:{ByteArray:0,UTF8String:1},
  File:{
    exists:(p)=>fs.existsSync(p),
    directoryExists:(p)=>fs.existsSync(p)&&fs.statSync(p).isDirectory(),
    createDirectory:(p)=>{fs.mkdirSync(p,{recursive:true});return true;},
    removeFile:(p)=>{try{fs.unlinkSync(p);return true;}catch(e){return false;}},
    copyFile:(t,s)=>{fs.copyFileSync(s,t);return true;},
    readFile:(p)=>fs.readFileSync(p,"latin1"),
    extractName:(x)=>{const n=x.replace(/^.*[\/\\]/,"");const d=n.lastIndexOf(".");return d>0?n.substring(0,d):n;},
    extractExtension:(x)=>{const n=x.replace(/^.*[\/\\]/,"");const d=n.lastIndexOf(".");return d>=0?n.substring(d+1):"";},
  },
  FileFind:function(){this.begin=()=>false;this.next=()=>false;this.end=()=>{};},
  Settings:{read:()=>null,write:()=>true},
  ExternalProcess:function(){},
  UndoFlag:{NoSwapFile:1},
  Image:function(w,h,c,b,f,color){this.width=w;this.height=h;this.numberOfChannels=c;this.isColor=!!color;this.samples=[];
    this.setSamples=(a,ch)=>{ if(a.length!==w*h) throw new Error("setSamples length "+a.length+" vs "+w*h); this.samples[ch]=Array.from(a); };
    this.saveAs=function(p){ const args=Array.prototype.slice.call(arguments);
      written.push({path:p,color:args[1],bw:args[2],alpha:args[5],format:args[6],bits:args[7],float:args[8],ch:this.numberOfChannels});
      fs.writeFileSync(p,"TIFF-STUB"); return true; };},
  ImageWindow:function(img,id){ this.mainView={id:"v",image:img,beginProcess(){},endProcess(){}}; this.shown=false;
    this.show=()=>{this.shown=true;}; this.forceClose=()=>{}; },
  Matrix:function(){},
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(SRC.replace(/^#feature-/gm,"// ").replace(/\nmain\(\);\s*$/,"\n"), sandbox, {filename:"x"});
const S = sandbox;


// --- padded output: 128x192 content inside a 192x256 FITS -------------------
function makeFitsFile( path, w, h, ch, samples )
{
   const cards=[];
   function card(k,v){ let s=k.padEnd(8," "); s += typeof v==="string" ? "'"+(v.padEnd(8," ")).slice(0,8)+"'" : String(v).padStart(20," "); return s.padEnd(80," "); }
   cards.push(card("SIMPLE","T"), card("BITPIX",-32), card("NAXIS",3), card("NAXIS1",w), card("NAXIS2",h), card("NAXIS3",ch), card("EXTEND","T"), card("END",""));
   const hdr = Buffer.from(cards.join(""), "latin1");
   const padLen = (2880 - hdr.length % 2880) % 2880;
   const hdrBuf = Buffer.concat([hdr, Buffer.alloc(padLen, 0x20)]);
   const data = [];
   for (let c=0;c<ch;c++) for (let y=0;y<h;y++) for (let x=0;x<w;x++) data.push(samples[c][y*w+x]);
   const db = Buffer.alloc(data.length*4);
   data.forEach((v,i)=>db.writeFloatBE(v, i*4));
   const dpad = (2880 - db.length % 2880) % 2880;
   fs.writeFileSync(path, Buffer.concat([hdrBuf, db, Buffer.alloc(dpad,0)]));
}
const CW=128, CH=192, FW=192, FH=256;
const content=[[],[],[]], padded=[[],[],[]];
for (let c=0;c<3;c++)
{
   content[c]=[]; padded[c]=[];
   for (let y=0;y<FH;y++) for (let x=0;x<FW;x++)
   {
      let v = 0.5 + 0.001*((x+y+c*7)%97);
      if (y>=CH || x>=CW) v = 9.0;  // padding marker
      padded[c].push(v);
      if (y<CH && x<CW) content[c].push(v);
   }
}
const padPath = "C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_ref/padded.fits";
makeFitsFile(padPath, FW, FH, 3, padded);

const pf = S.readFits(padPath);
console.log("PADDED FITS:", pf.width, pf.height, pf.channels, "corner:", pf.data[0][0].toFixed(3), pf.data[0][1*FW+1].toFixed(3));
const cropped = S.cropFits(pf, CW, CH);
console.log("CROPPED:", cropped.width, cropped.height, cropped.channels, "len:", cropped.data[0].length);
let mism=0;
for (let c=0;c<3;c++) for (let i=0;i<CW*CH;i++) if (Math.abs(cropped.data[c][i]-content[c][i])>1e-6) mism++;
console.log("CROP PIXEL MISMATCHES:", mism, "(expect 0)");

// readFitsForView: geometry 192x256 vs view 128x192 -> cropped, no throw
const img = new S.Image(CW, CH, 3, 32, true, true);
const view = { image: img, beginProcess(){}, endProcess(){} };
S.copyFitsIntoWindow(padPath, view);
let vm2=0;
for (let i=0;i<CW*CH;i++) if (Math.abs(img.samples[0][i]-content[0][i])>1e-6) vm2++;
console.log("VIEW PIXEL MISMATCHES:", vm2, "(expect 0)", "sample[0][0]=", img.samples[0][0].toFixed(3));

// larger target than GraXpert returned -> must throw
const bigger = { image: new S.Image(FW, FH, 3, 32, true, true), beginProcess(){}, endProcess(){} };
try { S.copyFitsIntoWindow(FITS, bigger); console.log("BIGGER: no crop needed -> OK (same size as sample 3x2? no)"); }
catch(e){ console.log("BIGGER GUARD:", e.message); }

// channel mismatch still refused
const grayscale = { image: new S.Image(3, 2, 1, 32, false, false), beginProcess(){}, endProcess(){} };
try { S.copyFitsIntoWindow(FITS, grayscale); console.log("CHANNEL: accepted!"); }
catch(e){ console.log("CHANNEL GUARD:", e.message); }

// fitsToTiff with crop
written.length=0;
S.fitsToTiff(padPath, "C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_ref/pad_out.tif", CW, CH);
console.log("TIFF crop:", written.length, JSON.stringify(written[0]));
