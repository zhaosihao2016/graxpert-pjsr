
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

const f = S.readFits(FITS);
console.log("FITS:", f.width, f.height, f.channels, "plane0:", Array.from(f.data[0]).map(v=>v.toFixed(2)).join(","));
const win = S.fitsToNewWindow(f, "T");
console.log("WINDOW:", win.mainView.image.width, win.mainView.image.height, win.mainView.image.numberOfChannels);
console.log("P0:", win.mainView.image.samples[0].map(v=>v.toFixed(2)).join(","));
const view = { image: new S.Image(f.width,f.height,3,32,true,true), beginProcess(){}, endProcess(){} };
S.copyFitsIntoWindow(FITS, view);
console.log("COPY-IN OK:", view.image.samples[2].map(v=>v.toFixed(2)).join(","));
// geometry mismatch must be refused
const bad = { image: new S.Image(4,4,3,32,true,true) };
try { S.copyFitsIntoWindow(FITS, bad); console.log("BAD: accepted mismatch!"); }
catch(e){ console.log("GEOMETRY GUARD:", e.message); }
S.fitsToTiff(FITS, "C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_ref/out.tif");
console.log("TIFF written:", written.length, JSON.stringify(written[0]));
