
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



// --- real GraXpert output: e2e_nodup.fits is 192x256 for a 128x192 input -------
const real = S.readFits("C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_e2e/e2e_nodup.fits");
console.log("REAL:", real.width, real.height, real.channels);
const rc = S.cropFits(real, 128, 192);
console.log("REAL CROP:", rc.width, rc.height, "len0:", rc.data[0].length);
// padding column vs last real pixel
let maxJump = 0;
for (let c=0;c<3;c++) for (let y=0;y<192;y++) {
  const a=rc.data[c][y*128+127], b=rc.data[c][y*128+128];
  maxJump=Math.max(maxJump, Math.abs(real.data[c][y*192+128]-a));
}
console.log("pad-vs-edge max delta (mirror padding => tiny):", maxJump.toExponential(2));
const img = new S.Image(128,192,3,32,true,true);
S.copyFitsIntoWindow("C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_e2e/e2e_nodup.fits", {image:img,beginProcess(){},endProcess(){}});
console.log("INTO VIEW:", img.width, img.height, "first:", img.samples[0][0].toFixed(4), "last:", img.samples[0][128*192-1].toFixed(4));
