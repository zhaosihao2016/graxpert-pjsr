const { execFileSync } = require( "child_process" );
const path = require( "path" );
const tests = [ "t3.js", "t4.js", "t5.js", "t6.js" ];
let failed = 0;
for ( const t of tests )
{
   process.stdout.write( "== " + t + "\n" );
   try
   {
      const out = execFileSync( process.execPath, [ path.join( __dirname, t ) ], { encoding: "utf8" } );
      process.stdout.write( out.split( "\n" ).slice( -4 ).join( "\n" ) );
      if ( !out.includes( "OK" ) && !out ) process.stdout.write( "(no output) \n" );
   }
   catch ( e )
   {
      failed += 1;
      process.stdout.write( "FAILED: " + ( e.stdout || "" ) + ( e.stderr || e.message ) + "\n" );
   }
}
process.stdout.write( failed === 0 ? "all tests passed\n" : failed + " test file(s) failed\n" );
process.exitCode = failed === 0 ? 0 : 1;
