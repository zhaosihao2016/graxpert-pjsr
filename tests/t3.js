
const fs = require("fs"), vm = require("vm");
const src = fs.readFileSync("C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/GraXpertBridge.js","utf8");
const sandbox = {
  console:{writeln(){},warningln(){},abortEnabled:false,abortRequested:false},
  CoreApplication:{os:"Windows",userName:"T",homeDir:"C:/Users/T/"},
  Engine:{localAppDataPath:"C:/Users/T/AppData/Local",arguments:"x"},
  DataType:{ByteArray:0,UTF8String:1},

  FileFind:function(){this.begin=()=>false;this.next=()=>false;this.end=()=>{};},
  Settings:{read:()=>null,write:()=>true},
  ExternalProcess:function(){},
  File:{exists:()=>false,directoryExists:()=>false,createDirectory:()=>true,removeFile:()=>true,copyFile:()=>true,
        extractName:(x)=>{var n=x.replace(/^.*[\/\\]/,"");var d=n.lastIndexOf(".");return d>0?n.substring(0,d):n;},
        extractExtension:(x)=>{var n=x.replace(/^.*[\/\\]/,"");var d=n.lastIndexOf(".");return d>=0?n.substring(d+1):"";}},
  ImageWindow:{activeWindow:null,open:()=>[]},
  UndoFlag:{NoSwapFile:1},
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
const body = src.replace(/^#feature-/gm,"// ").replace(/\nmain\(\);\s*$/,"\n");
vm.runInContext(body, sandbox, {filename:"x"});
const S = sandbox;
console.log("TOK1:", JSON.stringify(S.splitArguments('-i="D:/in" -flow="a -b 0.3, c"')));
console.log("TOK2:", JSON.stringify(S.splitArguments('--flow="background-extraction -correction Division" -i D:/in')));
const L = new S.Line("background-extraction -correction Division -smoothing 0.3");
console.log("LINE:", L.toString());
console.log("PARAM:", L.parameterText());
console.log("ARGS:", JSON.stringify(S.TOOLS["background-extraction"].args(L.values,"OUT",false)));
console.log("DESCRIBE:", L.describe());
const D = new S.Line("deconv-stellar -psfsize 0.25 -batch_size 8");
console.log("DECONV:", D.toString(), "|", D.heading(), "|", D.describe());
console.log("NAMING:", new S.FolderNaming("","_graxpert","").nameFor("a.tif"), new S.FolderNaming("x_","","tif").nameFor("b_fit.xisf"));

// round trip: a line saved and read back must describe the same command
const A = new S.Line("denoising -strength 0.8 -ai_version 3.0.2 -batch_size 16");
const B = new S.Line(A.toString());
console.log("ROUNDTRIP:", A.toString(), "==", B.toString(), A.toString() === B.toString());
console.log("A.ARGS:", JSON.stringify(S.TOOLS.denoising.args(A.values,"O",true)));
console.log("B.ARGS(step):", JSON.stringify(S.TOOLS.denoising.args(B.values,"O",false)));
console.log("B.ARGS(batch):", JSON.stringify(S.TOOLS.denoising.args(B.values,"O",true)));
const C = new S.Line("background-extraction -bg -correction division");
console.log("BG ARGS:", JSON.stringify(S.TOOLS["background-extraction"].args(C.values,"O",false)));
console.log("FLAGS:", C.toString(), "|", JSON.stringify(C.values));
// unknown command should be reported, not crash
const U = new S.Line("foo-bar -x 1");
console.log("UNKNOWN tool:", U.tool, "| describe:", U.describe());
