
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const src = fs.readFileSync("C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/GraXpertBridge.js","utf8");

// ---- mock of the PJSR surface the script touches (non-UI paths) ----
const log = [];
function mkCtx(over){
  const files = new Set();
  const base = {
    console: { writeln:(s)=>log.push(String(s)), warningln:(s)=>log.push("WARN "+s), abortEnabled:false, abortRequested:false, show:()=>{}, hide:()=>{} },
    CoreApplication: { os:"Windows", userName:"TEST", homeDir:"C:/Users/TEST/" },
    Engine: { localAppDataPath:"C:/Users/TEST/AppData/Local", arguments: over.arguments || "" },
    DataType: { ByteArray:0, UTF8String:1 },
    File: {
      exists:(p)=>files.has(p)||over.exists&&over.exists(p),
      fileExists:(p)=>files.has(p)||over.exists&&over.exists(p),
      directoryExists:(d)=>over.dirs && over.dirs.indexOf(d)>=0,
      createDirectory:()=>true, removeFile:(p)=>{files.delete(p);return true;},
      copyFile:(t,s)=>{files.add(t);log.push("copy "+s+" -> "+t);over.copied&&over.copied.push(t);return true;},
      extractName:(p)=>p.replace(/^.*\//,""),
      writeFile:(p,d)=>{files.add(p);over.written&&over.written.push([p,d]);return true;},
      readFile:(p,d)=>over.readFile?over.readFile(p):null,
    },
    FileFind: function(){ this.name=""; this.isDirectory=false; this.isFile=false;
      const list=[]; const self=this;
      this.begin=(pat,rec)=>{ self._i=0; self._list=over.list?over.list(pat):[]; return self._list.length>0; };
      this.next=()=>{ self._i++; if(self._i>=self._list.length) return false; self.name=self._list[self._i]; self.isFile=true; return true; };
      this.end=()=>{}; },
    Settings: { read:(k,t)=> over.settings===undefined?null:over.settings, write:(k,v,t)=>{ over.settings=v; return true; } },
    ExternalProcess: function(){ this.exitCode=0; this.standardOutput=""; this.standardError="";
      this.start=()=>{ log.push("RUN "+(over.argvJoin?over.argvJoin(self):"")+" EXE="+self._exe);
        if(over.onStart) over.onStart(self); return true; };
      this.waitForStarted=()=>true;
      this.waitForFinished=(ms)=>{ if(over.neverFinish) return false; self.exitCode=over.exitCode===undefined?0:over.exitCode;
        self.standardError=over.stderr||""; return true; };
      this.onStandardOutputDataAvailable=null; this.onStandardErrorDataAvailable=null;
      this.kill=()=>{ self.killed=true; }; },
    ImageWindow: { activeWindow: over.window===undefined?null:over.window, open:(p)=>over.openImage?over.openImage(p):[] },
    UndoFlag:{ NoSwapFile:1 },
    Matrix: function(){},
    Console: function(){},
    FileFind: undefined,
  };
  base.FileFind = base.FileFind;
  return base;
}
function run(over){
  const ctx = mkCtx(over||{});
  // simple ExternalProcess start capture
  const EP = ctx.ExternalProcess;
  ctx.ExternalProcess = function(){ const p = new EP(); p.start=function(exe,args){ p._exe=exe; p._args=args; log.push("RUN "+exe+" "+args.join(" ")); return true; }; return p; };
  ctx.ExternalProcess = ctx.ExternalProcess;
  const sandbox = Object.assign({}, ctx);
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  sandbox.__src = src;
  vm.runInContext(src.replace(/^#feature-/gm,"// "), sandbox, {filename:"GraXpertBridge.js"});
  return sandbox;
}
module.exports = { run, log };
