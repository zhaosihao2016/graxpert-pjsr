
import vm from "node:vm";
import { src } from "./syntax_check.mjs";
try { new vm.Script(src.replace(/^#feature-/gm, "// "), {filename:"GraXpertBridge.js"}); console.log("SYNTAX OK", src.length, "bytes"); }
catch (e) { console.log("SYNTAX FAIL:", e.message); }
