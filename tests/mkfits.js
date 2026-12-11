
// build a small RGB FITS by hand (BITPIX -32, big endian), the shape GraXpert writes
const fs = require("fs");
const W = 3, H = 2;
function card(k, v, c) { let s = (k + " ").padEnd(8) + "= " + String(v); return s.padEnd(80).slice(0,80); }
let hdr = [
  card("SIMPLE", "T"),
  card("BITPIX", -32),
  card("NAXIS", 3),
  card("NAXIS1", W),
  card("NAXIS2", H),
  card("NAXIS3", 3),
].join("");
hdr += "END".padEnd(80);
const pad = (2880 - (hdr.length % 2880)) % 2880;
hdr += " ".repeat(pad);
const buf = Buffer.alloc(hdr.length + W*H*3*4);
buf.write(hdr, 0, "latin1");
let off = hdr.length;
for (let c = 0; c < 3; ++c) for (let i = 0; i < W*H; ++i) { buf.writeFloatBE(c*0.1 + i*0.01, off); off += 4; }
fs.writeFileSync("C:/Users/DELL/Documents/deepseek-harness/default-workspace/graxpert-pjsr/_ref/sample.fits", buf);
console.log("fits bytes", buf.length, "hdr", hdr.length);
